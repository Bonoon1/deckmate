import { ACTIONS, plainText, problemWith, readChoice, type Action } from "../chat/ai.ts";
import { allData, cardLines, deckLine, matchupLines, sourceNote } from "../chat/data.ts";
import { pickIdea, readIdeas, testIdeas } from "../chat/ideas.ts";
import { EMPTY_CONTEXT, type Block, type ChatContext, type Reply } from "../chat/respond.ts";
import { TEXT } from "../chat/text.ts";
import { DECK_SIZE, type BuiltDeck } from "../engine/index.ts";
import { currentDeck, type App } from "./app.ts";
import type { LiveErrorCode } from "./live.ts";
import type { Chat, Message } from "./store.ts";

/** Sends one step to this app's own server. */
export type Post = (path: string, body: unknown) => Promise<{ data: unknown } | { error: LiveErrorCode }>;
export interface Answer {
  reply: Reply;
  /** Why this answer is not, or not fully, written by the AI. */
  note: string;
}

const SIMPLE = "so the simple chat answered.";
const NOTES: Partial<Record<LiveErrorCode, string>> = {
  busy: `Gemini's free limit is reached, ${SIMPLE}`,
  timeout: `Gemini took too long, ${SIMPLE}`,
  offline: `There is no connection, ${SIMPLE}`,
  locked: `Gemini is locked on this device, ${SIMPLE}`,
  refused: `Gemini refused the key, ${SIMPLE}`,
  unavailable: `Gemini is overloaded right now, ${SIMPLE}`,
};
const noteFor = (code: LiveErrorCode) => NOTES[code] ?? `Gemini did not give a usable answer, ${SIMPLE}`;
const REFUSED = "Gemini's explanation did not match the calculation, so you see only the calculated result.";

const field = (x: unknown, key: string): unknown => (typeof x === "object" && x !== null ? (x as Record<string, unknown>)[key] : undefined);

/** A short text version of what was said; names of players are never in it. */
const recentText = (m: Message): string =>
  (m.from === "me"
    ? `player: ${m.text}`
    : `app: ${m.blocks.map((b) => (b.type === "text" ? b.text : `[deck: ${b.title}]`)).join(" ")}`
  ).slice(0, 400);

/** The deck a change starts from: the result so far, or the deck that was there before. */
function baseFor(app: App, reply: Reply, before: ChatContext): BuiltDeck | null {
  const { intent, context } = reply;
  if (intent === "build" || intent === "add" || intent === "without") {
    // Without a new deck there is nothing to build on, unless a card still has to go.
    if (context.deck && (intent === "without" || context.deck !== before.deck)) return app.search.measure(context.deck);
    return null;
  }
  return (intent === "improve" || intent === "cheaper") && before.deck ? app.search.measure(before.deck) : null;
}

/**
 * The AI picks a calculation and thinks of changes, the engine works them out,
 * and the AI explains the result. Whatever goes wrong, the fixed rules answer.
 */
export async function askAi(app: App, message: string, chat: Chat, post: Post, onStep: (step: string) => void = () => {}): Promise<Answer> {
  const { engine } = app;
  const { respond, answer, compare, read } = app.chat;
  const simple = (note: string): Answer => ({ reply: respond(message, chat.context), note });
  const send = async (step: string, body: object) => post("/api/chat", { step, message, ...body });

  const mine = currentDeck(app);
  const own: ChatContext | null = mine.cards.length === DECK_SIZE ? { ...EMPTY_CONTEXT, deck: mine } : null;
  const names = (context: ChatContext | null) => context?.deck?.cards.map(engine.cardName) ?? null;

  onStep("Thinking…");
  const chosen = await send("choose", {
    cards: [...engine.catalog.values()].map((c) => c.name),
    deck: names(chat.context),
    ownDeck: names(own),
    recent: chat.messages.slice(-4).map(recentText),
  });
  if ("error" in chosen) return simple(noteFor(chosen.error));
  const choice = field(chosen.data, "choice");
  const name = field(choice, "name");
  const found =
    typeof name === "string" && Object.hasOwn(ACTIONS, name)
      ? readChoice({ name: name as Action, arguments: (field(choice, "arguments") ?? {}) as Record<string, unknown> }, read)
      : null;
  if (!found) return simple(noteFor("unexpected"));

  const { parsed, ownDeck } = found;
  const { lang, intent } = parsed;
  const t = TEXT[lang];
  const before = own && (ownDeck || !chat.context.deck) && intent !== "build" ? own : chat.context;
  let reply = answer(parsed, before);
  const question = intent === "question";
  // One ready-made sentence, such as "you do not own this card", needs no explanation.
  const ready = reply.blocks.length === 1 && reply.context.deck === before.deck && !(intent === "why" && before.deck);
  if (!question && ready && !baseFor(app, reply, before)) return { reply, note: "" };

  let facts: string;
  let reason = "";
  if (question) facts = `What this chat can do: ${t.help}\n${allData(app, before.deck, t.currentTitle)}`;
  else {
    const base = baseFor(app, reply, before);
    const extra: string[] = [];
    if (base) {
      onStep("Thinking of changes, this can take half a minute…");
      const { locked, excluded } = reply.context;
      const invented = await send("invent", {
        locked: locked.map(engine.cardName),
        excluded: excluded.map(engine.cardName),
        data: allData(app, base.deck, "Current deck"),
      });
      onStep("Working them out…");
      // Without ideas the calculated answer is still complete, so a failure here is not a problem.
      const ideas = "data" in invented ? readIdeas(field(invented.data, "ideas"), read) : [];
      const tested = testIdeas(app, base, ideas, { locked, excluded, cheaper: intent === "cheaper" });
      const best = pickIdea(tested);
      tested.forEach((idea) => {
        const what = idea === best ? `Shown to the player as "${t.aiTitle}"` : "Also tested, not shown";
        extra.push(`${what}: ${compare(lang, base, idea.built).join(" ")}`);
      });
      if (best && base.metrics.exactGames && !best.built.metrics.exactGames)
        extra.push(
          `A fairer comparison, because the old deck has its own results in the collected battles and a new deck has none yet: by its cards alone the old deck is predicted to win ${base.metrics.cardsWinRate.toFixed(1)}%, and "${t.aiTitle}" ${best.built.metrics.cardsWinRate.toFixed(1)}%.`,
        );
      if (best) {
        const known = reply.blocks.some((b) => b.type === "deck" && b.deck.cards.toSorted().join() === best.built.deck.cards.toSorted().join());
        if (!known) {
          const [change, ...swaps] = compare(lang, base, best.built);
          const blocks: Block[] = [
            { type: "text", text: [t.aiIdea(change!), ...swaps].join("\n") },
            { type: "deck", title: t.aiTitle, deck: best.built.deck },
          ];
          // Follow-up questions go on with the best deck, not with one that scores lower.
          const shown = reply.context.deck && app.search.measure(reply.context.deck).metrics.score;
          const next = intent === "improve" && best.better && best.built.metrics.score > (shown ?? -Infinity) ? best.built.deck : reply.context.deck;
          reply = { ...reply, blocks: [...reply.blocks, ...blocks], context: { ...reply.context, deck: next } };
        }
        reason = best.reason;
      }
    }
    const shownDecks = reply.blocks.filter((b) => b.type === "deck");
    const decks = shownDecks.length || !before.deck ? shownDecks : [{ title: t.currentTitle, deck: before.deck }];
    facts = [
      ...reply.blocks.flatMap((b) => (b.type === "text" ? [b.text] : [])),
      ...decks.flatMap((b) => [deckLine(app, b.title, b.deck), ...matchupLines(app, b.title, b.deck)]),
      ...extra,
      ...cardLines(app, new Set([...decks.flatMap((b) => b.deck.cards), ...(base?.deck.cards ?? [])])),
      sourceNote(app),
    ].join("\n");
  }

  onStep("Writing…");
  let problem: string | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const explained = await send("explain", { language: lang, facts, reason, question, problem });
    if ("error" in explained)
      return question ? simple(noteFor(explained.error)) : { reply, note: noteFor(explained.error).replace(SIMPLE, "so you see only the calculated result.") };
    const raw = field(explained.data, "text");
    const text = plainText(typeof raw === "string" ? raw : "");
    problem = problemWith(text, facts, message, read, engine.cardName);
    if (!problem) {
      const decks = question ? [] : reply.blocks.filter((b) => b.type === "deck");
      return { reply: { ...reply, blocks: [{ type: "text", text }, ...decks] }, note: "" };
    }
  }
  return question ? simple(`Gemini's answer could not be checked, ${SIMPLE}`) : { reply, note: REFUSED };
}
