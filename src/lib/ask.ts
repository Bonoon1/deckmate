import { ACTIONS, plainText, problemWith, readChoice, soundPart, wronglyCheaper, type Action } from "../chat/ai.ts";
import { allData, countBattles, knowledgeLines } from "../chat/data.ts";
import { readIdeas, testIdeas, type TestedIdea } from "../chat/ideas.ts";
import { EMPTY_CONTEXT, type Block, type ChatContext, type Reply } from "../chat/respond.ts";
import { TEXT } from "../chat/text.ts";
import { DECK_SIZE, type BuiltDeck, type CardId, type Deck } from "../engine/index.ts";
import { isTool } from "../chat/parse.ts";
import { currentDeck, type App } from "./app.ts";
import { here, type Work } from "./jobs.ts";
import { loadKnowledge } from "./knowledge.ts";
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
const CALCULATED = "so you see only the calculated result.";
const REFUSED = "Part of Gemini's explanation did not match the figures, so it was left out.";
const NO_IDEAS = `Gemini's own ideas broke a deck rule or used cards that are too low in level, ${CALCULATED}`;
const MAX_OTHERS = 3;

const field = (x: unknown, key: string): unknown => (typeof x === "object" && x !== null ? (x as Record<string, unknown>)[key] : undefined);

/** A short text version of what was said; names of players are never in it. */
const recentText = (m: Message): string =>
  (m.from === "me"
    ? `player: ${m.text}`
    : `app: ${m.blocks.map((b) => (b.type === "text" ? b.text : `[deck: ${b.title}]`)).join(" ")}`
  ).slice(0, 700);

/** The deck Gemini proposed last, so that "yes, that one" works. */
function lastIdea(chat: Chat): Deck | null {
  const titles = Object.values(TEXT).map((t) => t.aiTitle);
  for (const m of chat.messages.toReversed())
    if (m.from === "app") for (const b of m.blocks) if (b.type === "deck" && titles.includes(b.title)) return b.deck;
  return null;
}

/** The deck a change starts from: the result so far, or the deck that was there before. */
function baseFor(app: App, reply: Reply, before: ChatContext): BuiltDeck | null {
  const { intent, context } = reply;
  if (intent === "build" || intent === "add" || intent === "without") {
    // Without a new deck there is nothing to build on, unless a card still has to go.
    // A new deck is always shown, also when it has the same cards as the one before.
    const changed = reply.blocks.some((b) => b.type === "deck");
    if (intent === "without" && !context.excluded.some((id) => context.deck?.cards.includes(id)) && !changed) return null;
    if (context.deck && (intent === "without" || changed)) return app.search.measure(context.deck);
    return null;
  }
  return (intent === "improve" || intent === "cheaper") && before.deck ? app.search.measure(before.deck) : null;
}

export interface Asking {
  /** Hears what is happening, to show while the player waits. */
  onStep?: (step: string) => void;
  /** Where the searching happens. */
  work?: Work;
  /** The decks the player kept in the app. */
  saved?: readonly Deck[];
}

/**
 * The AI picks a calculation, the engine works it out, and the AI adds its own
 * changes and advice. The app writes every figure about a changed deck itself.
 * Whatever goes wrong, the fixed rules answer.
 */
export async function askAi(app: App, message: string, chat: Chat, post: Post, { onStep = () => {}, work = here, saved = [] }: Asking = {}): Promise<Answer> {
  // The AI cannot read a deck link, so the app opens it first.
  const linked = app.chat.openLink(message, chat.context);
  if (linked) {
    const t = TEXT[linked.context.lang];
    const { reply, note } = await askAi(app, linked.message || t.rateThis, { ...chat, context: linked.context }, post, { onStep, work, saved });
    return { reply: { ...reply, blocks: [{ type: "text", text: TEXT[reply.context.lang].linkRead }, ...reply.blocks] }, note };
  }
  const { engine } = app;
  const { read } = app.chat;
  const simple = async (note: string): Promise<Answer> => ({ reply: await work(app, { type: "respond", message, context: chat.context, saved }), note });
  const recent = chat.messages.slice(-4).map(recentText);
  const send = async (step: string, body: object) => post("/api/chat", { step, message, recent, ...body });

  const mine = currentDeck(app);
  const own: ChatContext | null = mine.cards.length === DECK_SIZE ? { ...EMPTY_CONTEXT, deck: mine } : null;
  const idea = lastIdea(chat);
  const names = (deck: Deck | null | undefined) => deck?.cards.map(engine.cardName) ?? null;

  onStep("Thinking…");
  const chosen = await send("choose", {
    cards: [...engine.catalog.values()].map((c) => c.name),
    deck: names(chat.context.deck),
    ownDeck: names(own?.deck),
    ideaDeck: names(idea),
  });
  if ("error" in chosen) return simple(noteFor(chosen.error));
  const choice = field(chosen.data, "choice");
  const name = field(choice, "name");
  const found =
    typeof name === "string" && Object.hasOwn(ACTIONS, name)
      ? readChoice({ name: name as Action, arguments: (field(choice, "arguments") ?? {}) as Record<string, unknown> }, read)
      : null;
  if (!found) return simple(noteFor("unexpected"));

  const { parsed } = found;
  const { lang, intent } = parsed;
  const t = TEXT[lang];
  const start =
    intent !== "build" && own && (found.deck === "own" || (!isTool(intent) && !chat.context.deck))
      ? own
      : found.deck === "idea" && idea
        ? { ...chat.context, deck: idea, locked: chat.context.locked.filter((id) => idea.cards.includes(id)) }
        : chat.context;
  const keep = found.keep.filter((id) => start.deck?.cards.includes(id) && !parsed.excluded.includes(id));
  const before = { ...start, locked: [...new Set([...start.locked, ...keep])].filter((id) => !found.replace.includes(id)) };
  if (isTool(intent)) onStep("Calculating…");
  const reply = await work(app, { type: "answer", parsed, context: before, saved });
  // The tools answer with figures and decks of the app alone, so the smart model is not needed.
  if (isTool(intent)) return { reply, note: "" };

  // These need no figures, so they cost no answer of the smart model either.
  const fixed = intent === "question" && { greeting: t.greeting, off_topic: t.offTopic, battles: "", playing: "", other: "" }[found.about];
  if (fixed) return { reply: { ...reply, blocks: [{ type: "text", text: fixed }] }, note: "" };

  const cardsIn = (text: string) => read(text).flatMap((x) => ("card" in x ? [x.card] : []));
  /** What is known about the cards and the kinds of decks this is about. "How do I stop it?" is about the card named before. */
  const known = async (deck: Deck | null) => {
    const book = await loadKnowledge();
    if (!book) return [];
    const now = cardsIn(message);
    const before = chat.messages.slice(-4).toReversed().map((m) => (m.from === "me" ? cardsIn(m.text) : []));
    return knowledgeLines(app, book, deck, now.length || intent !== "question" ? now : before.find((cards) => cards.length), message);
  };

  if (intent === "question" || intent === "rate" || intent === "why") {
    if (intent !== "question" && !before.deck) return { reply, note: "" };
    const facts = [
      ...reply.blocks.flatMap((b) => (b.type === "text" && intent !== "question" ? [b.text] : [])),
      allData(app, before.deck, t.currentTitle.toLowerCase(), await known(before.deck)),
    ].join("\n");
    const { games, total, decks } = countBattles(app);
    const counted: Block[] = intent === "question" && found.about === "battles" && games ? [{ type: "text", text: t.counted(games, total, decks) }] : [];
    onStep("Looking at your figures…");
    let problem: string | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const explained = await send("explain", { language: lang, kind: intent === "rate" ? "deck" : intent === "why" ? "cards" : found.about, facts, problem });
      if ("error" in explained)
        return intent === "question" ? simple(noteFor(explained.error)) : { reply, note: noteFor(explained.error).replace(SIMPLE, CALCULATED) };
      const raw = field(explained.data, "text");
      const whole = plainText(typeof raw === "string" ? raw : "");
      const check = (part: string) =>
        problemWith(part, facts, message, read, engine.cardName) ??
        // How often a deck wins proves nothing about how to play one card.
        (intent === "question" && found.about === "playing" && /\d\s?(?:%|procent|percent)/i.test(part) ? "Leave out win rates and other percentages: the question is how to play." : null) ??
        // The app shows these counts itself, in the right language.
        (counted.length && /\d+ (?:won|lost)\b/i.test(part) ? "Leave out the counts of won and lost battles: the app shows them." : null);
      problem = check(whole);
      const text = soundPart(whole, check, "answer");
      if (text) return { reply: { ...reply, blocks: [{ type: "text", text }, ...(intent === "rate" ? reply.blocks.filter((b) => b.type === "deck") : []), ...counted] }, note: "" };
    }
    return intent === "question" ? simple(`Gemini's answer could not be checked, ${SIMPLE}`) : { reply, note: REFUSED };
  }

  const base = baseFor(app, reply, before);
  // A ready-made sentence, such as "you do not own this card", needs no ideas.
  if (!base) return { reply, note: "" };
  // A change the AI thinks of gives a deck that hardly anyone plays. Only a swap the player asks about is still worked out.
  if (app.settings.popular && !found.replace.length) return { reply, note: "" };

  onStep("Thinking of changes, this can take half a minute…");
  const { locked, excluded } = reply.context;
  const data = allData(app, base.deck, "Current deck", await known(base.deck));
  const invented = await send("invent", {
    language: lang,
    locked: locked.map(engine.cardName),
    excluded: [...new Set([...excluded, ...app.settings.excluded.filter((id) => !locked.includes(id))])].map(engine.cardName),
    data,
  });
  if ("error" in invented) return { reply, note: noteFor(invented.error).replace(SIMPLE, CALCULATED) };

  let refused = false;
  /** The AI's own words, or nothing when they do not match the data. */
  const words = (x: unknown, wrong: (part: string) => boolean = () => false): string[] => {
    const text = plainText(typeof x === "string" ? x.slice(0, 900) : "");
    if (!text) return [];
    const sound = soundPart(text, (part) => (wrong(part) ? "The deck does not get cheaper." : problemWith(part, data, message, read, engine.cardName)), "change");
    if (sound) return [sound];
    refused = true;
    return [];
  };
  const analysis = words(field(invented.data, "analysis")).map((text): Block => ({ type: "text", text }));
  const sameCards = (deck: Deck) => deck.cards.toSorted((a, b) => a - b).join();
  const shown = new Set(reply.blocks.flatMap((b) => (b.type === "deck" ? [sameCards(b.deck)] : [])));
  const tested = testIdeas(app, base, readIdeas(field(invented.data, "ideas"), read), { locked, excluded, cheaper: intent === "cheaper", replace: found.replace, named: cardsIn(message) });
  // The AI puts its favourite first. An idea the app also found is on screen already.
  const [best, ...others] = tested.filter((i) => !shown.has(sameCards(i.built.deck)));
  if (!best) return { reply: { ...reply, blocks: [...reply.blocks, ...analysis] }, note: tested.length ? "" : NO_IDEAS };

  const changing = intent === "improve" || intent === "cheaper";
  const baseTitle = changing ? (start.deck === idea ? t.previousTitle : t.currentTitle) : intent === "without" ? t.changedTitle : t.ideaTitle;
  const swaps = ({ remove, add }: { remove: CardId[]; add: CardId[] }) => remove.map((id, i) => `${engine.cardName(id)} → ${engine.cardName(add[i]!)}`);
  const list = (lines: string[]) => lines.map((l) => `• ${l}`).join("\n");
  const ideaText = [...words(best.explanation, (part) => wronglyCheaper(part, base.metrics, best.built.metrics)), list(swaps(best)), t.figures(baseTitle, base.metrics, best.built.metrics), ...(best.breaks.length ? [t.breaks(best.breaks)] : [])].join("\n\n");
  const otherLines = others.slice(0, MAX_OTHERS).map((i: TestedIdea) => t.tested(swaps(i).join(", "), i.built.metrics.winRate));
  const ideaBlocks: Block[] = [
    { type: "text", text: ideaText },
    { type: "deck", title: t.aiTitle, deck: best.built.deck },
    ...(otherLines.length ? [{ type: "text" as const, text: `${t.alsoTested}\n${list(otherLines)}` }] : []),
  ];

  const improving = intent === "improve";
  // Whoever asks about one swap does not ask for the best deck.
  const calculated: Block[] = !improving ? reply.blocks : found.replace.length ? [] : shown.size ? reply.blocks : [{ type: "text", text: t.byFigures }];
  // Follow-up questions go on with the best deck, not with one that scores lower.
  const score = reply.context.deck ? app.search.measure(reply.context.deck).metrics.score : -Infinity;
  const deck = improving && best.better && best.built.metrics.score > score ? best.built.deck : reply.context.deck;
  return {
    reply: {
      ...reply,
      // The analysis is about the deck the ideas start from, so it follows that deck.
      blocks: improving ? [...analysis, ...ideaBlocks, ...calculated] : changing ? [...analysis, ...calculated, ...ideaBlocks] : [...calculated, ...analysis, ...ideaBlocks],
      context: { ...reply.context, deck, locked: reply.context.locked.filter((id) => !deck || deck.cards.includes(id)) },
    },
    note: refused ? REFUSED : "",
  };
}
