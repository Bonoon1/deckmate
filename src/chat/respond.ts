import {
  autoName,
  DECK_SIZE,
  WAR_DECKS,
  readDeckLink,
  type BuiltDeck,
  type CardId,
  type Collection,
  type Deck,
  type Engine,
  type GameMode,
  type PriorityKey,
  type Search,
  type SlotRule,
  type Style,
  type Suggestion,
} from "../engine/index.ts";
import type { Settings } from "../lib/settings.ts";
import { createCardReader } from "./cards.ts";
import { detectLanguage, isTool, parseMessage, type Intent, type Lang, type ParsedMessage, type ToolIntent } from "./parse.ts";
import { TEXT } from "./text.ts";

/** Deck blocks hold cards only; the app always recalculates the numbers. */
export type Block =
  | { type: "text"; text: string }
  | { type: "deck"; title: string; deck: Deck; /** In a list only the cards show at first. */ folded?: boolean; /** One of the decks for a Clan War, which has opponents of its own. */ war?: boolean };

/** What follow-up questions build on. Plain JSON, so a chat can be saved. */
export interface ChatContext {
  lang: Lang;
  deck: Deck | null;
  locked: CardId[];
  excluded: CardId[];
  style?: Style;
}

export interface Reply {
  intent: Intent;
  blocks: Block[];
  context: ChatContext;
  /** Preferences the player changed with this message. */
  settings?: Partial<Settings>;
}

/** What the chat knows about the player, next to the search. */
export interface ChatPlayer {
  /** The deck that is ready in the game. */
  ready?: Deck;
  collection?: Collection;
  slots?: readonly SlotRule[];
  settings?: Settings;
  /** The search for Clan War decks, and which opponents it counts with. */
  war?: () => { search: Search; range: string | null };
}

/** A saved answer, and what the model said about its decks at that time. */
export interface Idea {
  prompt: string;
  blocks: Block[];
  /** `wins` holds the predicted win rate of each deck block, in order. */
  basis?: { model: string; mode: GameMode; wins: number[] };
}

/** At most this many popular decks count for a question about one card. */
const MAX_FACED = 6;
const LIST = 5;

export const EMPTY_CONTEXT: ChatContext = { lang: "en", deck: null, locked: [], excluded: [] };

/** The chat without AI: fixed rules for understanding, the engine for numbers. */
export function createRuleChat(engine: Engine, search: Search, player: ChatPlayer = {}) {
  const ready = player.ready?.cards.length === DECK_SIZE ? player.ready : null;
  const read = createCardReader(engine.catalog);

  const popular = !!player.settings?.popular;
  /** Whoever only gets popular decks should know that this is why there is no answer. */
  const orAll = (t: (typeof TEXT)[Lang], text: string) => (popular ? `${text} ${t.onlyPopular}` : text);

  const bullets = (lines: string[]) => lines.map((l) => `• ${l}`);
  const change = (from: BuiltDeck, to: BuiltDeck) => ({
    score: to.metrics.score - from.metrics.score,
    winFrom: from.metrics.winRate,
    winTo: to.metrics.winRate,
  });
  function swapLines(lang: Lang, from: BuiltDeck, to: BuiltDeck): string[] {
    const t = TEXT[lang];
    const changed = engine.explainSwaps(from.deck, to.deck);
    if (!changed.length) return [t.formsOnly];
    const lines = bullets(
      changed.map((s) => {
        const reasons = [
          ...(s.addsRole ? [t.adds(s.addsRole)] : []),
          ...(s.bestAgainst ? [t.helps(s.bestAgainst, s.bestAgainstGain!)] : []),
        ];
        return t.swap(engine.cardName(s.out), engine.cardName(s.in), reasons.join(", ") || t.overall);
      }),
    );
    return [t.swapped, ...lines];
  }
  const parse = (message: string, context: ChatContext) => parseMessage(message, read, { lang: context.lang, hasDeck: !!context.deck });
  /** `saved` holds the decks the player kept in the app. */
  const respond = (message: string, context: ChatContext = EMPTY_CONTEXT, saved: readonly Deck[] = []): Reply => {
    const linked = openLink(message, context);
    if (!linked) return answer(parse(message, context), context, saved);
    // A link on its own asks what the app thinks of that deck.
    const parsed = parse(linked.message, linked.context);
    const reply = answer(parsed.intent === "unknown" || parsed.intent === "build" ? { ...parsed, intent: "rate" } : parsed, linked.context, saved);
    return { ...reply, blocks: [{ type: "text", text: TEXT[reply.context.lang].linkRead }, ...reply.blocks] };
  };

  /** Takes a deck link out of a message and puts that deck on the table. */
  function openLink(message: string, context: ChatContext): { message: string; context: ChatContext } | null {
    const cards = readDeckLink(message);
    const deck = cards?.length === DECK_SIZE ? engine.arrangeLink(cards, player.collection, player.slots) : null;
    return deck && { message: message.replace(/\S*deck=\S*/, " ").trim(), context: { ...EMPTY_CONTEXT, lang: context.lang, deck } };
  }

  const forWar = () => player.war?.() ?? { search, range: null };
  const nameOf = (d: Suggestion) => d.name ?? autoName(d.deck.cards, engine.catalog);

  /** One tool of the app: the engine does the work, and this only puts it into words. */
  function runTool(intent: ToolIntent, parsed: ParsedMessage, before: ChatContext, saved: readonly Deck[]): Reply {
    const { lang, cards } = parsed;
    const t = TEXT[lang];
    const blocks: Block[] = [];
    // Without a deck in the chat, these are about the one in the game.
    const own = !before.deck && !!ready && (intent === "swaps" || intent === "matchup" || (intent === "counter" && !cards.length));
    let context: ChatContext = { ...before, lang, ...(own ? { deck: ready } : {}) };
    let settings: Partial<Settings> | undefined;
    const say = (...lines: string[]) => blocks.push({ type: "text", text: lines.join("\n") });
    const names = list(lang);
    /** Several decks: a list with one figure each, then the cards. The chat goes on with the first. */
    const show = (title: string, decks: readonly Suggestion[], win: (d: Suggestion, i: number) => number, ...after: string[]) => {
      say(title, ...bullets(decks.map((d, i) => t.deckLine(nameOf(d), win(d, i), d.experimental))), ...(decks.some((d) => d.experimental) ? [t.madeUp] : []), ...after);
      for (const d of decks) blocks.push({ type: "deck", title: nameOf(d), deck: d.deck, folded: true, ...(intent === "war" ? { war: true } : {}) });
      if (decks[0]) context = { ...EMPTY_CONTEXT, lang, deck: decks[0].deck, locked: intent === "finish" ? cards : [] };
    };
    const predicted = (d: Suggestion) => d.metrics.winRate;
    if (own) say(t.tookOwn);
    /** The popular decks with all these cards, most played first. */
    const faced = () => engine.field.filter(({ deck }) => cards.every((id) => deck.cards.includes(id))).slice(0, MAX_FACED);

    switch (intent) {
      case "recommend": {
        const { decks } = search.recommend();
        if (!decks.length) say(orAll(t, t.noDecks));
        else show(t.recommend, decks, predicted, ...(decks.length < LIST ? [orAll(t, t.fewDecks)] : []));
        break;
      }
      case "finish": {
        if (!cards.length) {
          say(t.finishWhat);
          break;
        }
        const found = search.finish(cards);
        if (!("failure" in found)) show(t.finish(names(cards)), found.decks, predicted);
        else if (found.failure === "too-many-cards") say(t.tooMany);
        else if (found.failure === "not-popular") say(orAll(t, t.noPopular(names(cards))));
        else say(found.failure === "not-owned" ? t.notOwned(names(found.cards)) : t.noDeck(names(cards)));
        break;
      }
      case "swaps": {
        if (!context.deck) {
          say(t.needDeck);
          break;
        }
        const { deck } = context;
        const out = cards.find((id) => deck.cards.includes(id));
        const into = cards.find((id) => !deck.cards.includes(id));
        if (cards.length && out === undefined) {
          say(t.whyNotIn(names(cards)));
          break;
        }
        if (into !== undefined && !search.owns(into)) {
          say(t.notOwned(names([into])));
          break;
        }
        const base = search.measure(deck);
        // A rule that the deck already broke does not count against the swap.
        const broken = new Set(engine.check(deck).map((i) => i.code));
        // One card for another is worked out as asked; otherwise the search picks what comes in.
        const asked = out !== undefined && into !== undefined ? search.build(deck.cards.map((id) => (id === out ? into : id)), deck.forms) : null;
        const found =
          into !== undefined
            ? asked && engine.check(asked.deck).every((i) => broken.has(i.code))
              ? [{ out: out!, in: into, built: asked, scoreChange: asked.metrics.score - base.metrics.score }]
              : []
            : search.swaps(deck).filter((s) => out === undefined || s.out === out);
        if (!found.length) say(t.noSwap);
        else {
          say(t.swaps, ...bullets(found.slice(0, LIST).map((s) => t.swapScore(engine.cardName(s.out), engine.cardName(s.in), s.scoreChange))), t.swapsNote);
          if (found.length === 1) blocks.push({ type: "deck", title: t.swappedTitle, deck: found[0]!.built.deck });
        }
        break;
      }
      case "matchup": {
        if (!context.deck) {
          say(t.needDeck);
          break;
        }
        const { deck } = context;
        const line = (m: { name: string; winRate: number }) => t.deckLine(m.name, m.winRate, false);
        if (!cards.length) {
          const all = engine.matchups(deck, player.collection);
          say(t.matchupAll, ...bullets([...all.slice(0, 3), ...all.slice(3).slice(-3)].map(line)));
          break;
        }
        const rivals = faced();
        // For one win condition there is a figure that covers all decks with it, not only the popular ones.
        const everyone = cards.length === 1 && engine.winConditions(deck, player.collection).find((w) => w.card === cards[0]);
        if (everyone) {
          const popular = everyone.decks.slice(0, MAX_FACED);
          say(t.matchupCard(names(cards), everyone.winRate, popular.length), ...bullets(popular.map(line)));
          break;
        }
        if (!rivals.length) {
          say(t.notMet(names(cards)));
          break;
        }
        const { each, mean } = engine.against(rivals.map((r) => r.deck))(deck, player.collection);
        say(t.matchupWith(names(cards), rivals.length, mean), ...(rivals.length > 1 ? bullets(rivals.map((r, i) => line({ name: r.meta.name, winRate: each[i]! }))) : []));
        break;
      }
      case "counter": {
        const rivals = cards.length ? faced().map((r) => r.deck) : context.deck ? [context.deck] : [];
        if (!rivals.length) {
          say(cards.length ? t.notMet(names(cards)) : t.counterWhat);
          break;
        }
        const found = search.counter(rivals);
        if (!found.length) say(orAll(t, t.noCounter));
        else show(cards.length ? t.counter(names(cards), rivals.length) : t.counterThis, found, (_, i) => found[i]!.mean, t.counterNote);
        break;
      }
      case "exclude":
      case "allow": {
        const now = player.settings?.excluded ?? [];
        const changed = cards.filter((id) => (intent === "exclude" ? !now.includes(id) : now.includes(id)));
        if (intent === "exclude") {
          settings = { excluded: [...now, ...changed] };
          say(t.excluded(names(cards)));
        } else if (changed.length) {
          settings = { excluded: now.filter((id) => !changed.includes(id)) };
          context = { ...context, excluded: context.excluded.filter((id) => !changed.includes(id)) };
          say(t.allowed(names(changed)));
        } else say(t.notExcluded(names(cards)));
        break;
      }
      case "priority": {
        const wishes = Object.entries(parsed.priorities ?? {}) as [PriorityKey, NonNullable<Settings["priorities"][PriorityKey]>][];
        if (!wishes.length) {
          say(t.priorityWhat);
          break;
        }
        settings = { priorities: { ...player.settings?.priorities, ...parsed.priorities } };
        say(...wishes.map(([key, level]) => t.priority(key, level)));
        break;
      }
      case "popular": {
        settings = { popular: !!parsed.popular };
        say(parsed.popular ? t.popularOn : t.popularOff);
        break;
      }
      case "upgrade": {
        const key = (d: Deck) => d.cards.toSorted((a, b) => a - b).join();
        const decks = [...new Map([...(before.deck ? [before.deck] : []), ...(ready ? [ready] : []), ...saved].filter((d) => d.cards.length === DECK_SIZE).map((d) => [key(d), d])).values()];
        const found = search.upgrades(decks);
        if (!found) say(t.noLevels);
        else if (!decks.length) say(t.noOwnDeck);
        else if (!found.length) say(t.allHighest);
        else {
          const asked = found.filter((u) => cards.includes(u.card));
          say(
            t.upgrades(decks.length),
            ...bullets((asked.length ? asked : found).slice(0, LIST).map((u) => t.upgrade(engine.cardName(u.card), u.level, u.used, decks.length, u.mean))),
            t.upgradesNote(!!engine.model.cardLevels),
          );
        }
        break;
      }
      case "war": {
        const found = forWar().search.war();
        if ("short" in found) say(t.warShort, ...bullets(found.short.map(t.shortage)), ...(found.withoutExcluded ? [t.warExcluded] : []));
        else if (!found.decks.length) say(orAll(t, t.noPopular("")));
        else show(t.war(forWar().range, found.decks.length), found.decks, predicted, ...(found.decks.length < WAR_DECKS ? [orAll(t, t.warFew)] : []));
        break;
      }
    }
    return { intent, blocks, context, ...(settings ? { settings } : {}) };
  }

  const list = (lang: Lang) => (ids: readonly CardId[]) => {
    const all = ids.map(engine.cardName);
    return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} ${TEXT[lang].and} ${all.at(-1)}`;
  };

  /** Also used by the AI chat, which only does the understanding itself. */
  function answer(parsed: ParsedMessage, given: ChatContext, saved: readonly Deck[] = []): Reply {
    if (isTool(parsed.intent)) return runTool(parsed.intent, parsed, given, saved);
    // Someone who asks about "it" before there is a deck means the one in the game.
    const own = !given.deck && !!ready && ["cheaper", "without", "improve", "rate", "why"].includes(parsed.intent);
    const reply = answerDeck(parsed, own ? { ...given, deck: ready } : given);
    return own ? { ...reply, blocks: [{ type: "text", text: TEXT[parsed.lang].tookOwn }, ...reply.blocks] } : reply;
  }

  function answerDeck(parsed: ParsedMessage, context: ChatContext): Reply {
    const { lang, intent } = parsed;
    const t = TEXT[lang];
    const blocks: Block[] = [];
    let next: ChatContext = { ...context, lang };

    const say = (...lines: string[]) => blocks.push({ type: "text", text: lines.join("\n") });
    const show = (title: string, deck: Deck) => blocks.push({ type: "deck", title, deck });
    const names = list(lang);
    const swaps = (from: BuiltDeck, to: BuiltDeck) => swapLines(lang, from, to);
    const weak = (deck: Deck) => {
      const found = engine.weaknesses(deck, player.collection);
      return found.length ? [t.weakTitle, ...bullets(found.map(t.weak))] : [t.noWeak];
    };
    const done = (): Reply => ({ intent, blocks, context: next });

    const offerVariant = (base: BuiltDeck) => {
      const options = { locked: next.locked, excluded: new Set(next.excluded), style: next.style };
      const variant = search.improve(base, options);
      if (!variant) {
        say(orAll(t, t.noBetter));
        return null;
      }
      say(
        ...(variant.gaveUp === null ? [] : [t.gaveUp(engine.cardName(variant.gaveUp))]),
        t.better(change(base, variant)),
        ...swaps(base, variant),
      );
      show(t.variantTitle, variant.deck);
      return variant;
    };

    const build = (cards: CardId[], excluded: CardId[], style: Style | undefined): Reply => {
      const conflict = cards.filter((id) => excluded.includes(id));
      if (conflict.length) {
        say(t.conflict(names(conflict)));
        return done();
      }
      const missing = cards.filter((id) => !search.owns(id));
      const locked = cards.filter((id) => search.owns(id));
      if (missing.length) {
        say(t.notOwned(names(missing)));
        if (!locked.length && !style) return done();
      }
      const built = search.buildAround({ locked, excluded: new Set(excluded), style });
      if ("failure" in built) {
        say(built.failure === "too-many-cards" ? t.tooMany : built.failure === "not-popular" ? orAll(t, t.noPopular(names(locked))) : t.noDeck(names(locked)));
        return done();
      }
      next = { lang, deck: built.deck, locked, excluded, ...(style ? { style } : {}) };
      say(
        popular ? t.workedPopular(built.basedOn!) : t.worked(names(locked), built.basedOn),
        ...(style ? [t.style(style)] : []),
        ...(excluded.length ? [t.skipped(names(excluded))] : []),
      );
      show(t.ideaTitle, built.deck);
      say(...weak(built.deck));
      // The best popular deck is what was just shown.
      if (!popular) offerVariant(built);
      return done();
    };

    if (intent === "help" || intent === "unknown") {
      say(t[intent]);
      return done();
    }
    if (intent === "build") return build(parsed.cards, parsed.excluded, parsed.style);

    const base = context.deck && search.measure(context.deck);
    if (!base && intent === "question") {
      say(t.unknown);
      return done();
    }
    if (!base) {
      say(t.needDeck);
      return done();
    }
    const excluded = [...new Set([...context.excluded, ...parsed.excluded])];
    const options = { locked: context.locked, excluded: new Set(excluded), style: context.style };

    switch (intent) {
      case "add":
        return build(
          [...new Set([...context.locked, ...parsed.cards])],
          excluded.filter((id) => !parsed.cards.includes(id)),
          parsed.style ?? context.style,
        );
      case "cheaper": {
        const found = search.cheaper(base, options);
        if (!found) say(orAll(t, t.noCheaper));
        else {
          say(
            t.cheaper(base.metrics.averageElixir, found.metrics.averageElixir),
            t.change(change(base, found)),
            ...swaps(base, found),
          );
          show(t.cheaperTitle, found.deck);
          next = { ...next, deck: found.deck };
        }
        return done();
      }
      case "without": {
        const present = parsed.excluded.filter((id) => base.deck.cards.includes(id));
        next = { ...next, excluded, locked: context.locked.filter((id) => !excluded.includes(id)) };
        if (!present.length) {
          say(t.notInDeck(names(parsed.excluded)));
          return done();
        }
        const found = search.without(base, present, { ...options, locked: next.locked });
        if (!found) {
          say(orAll(t, t.noWithout));
          return done();
        }
        say(t.removed(names(present)), t.change(change(base, found)), ...swaps(base, found));
        show(t.changedTitle, found.deck);
        say(...weak(found.deck));
        next = { ...next, deck: found.deck };
        return done();
      }
      case "improve": {
        const variant = offerVariant(base);
        if (variant)
          next = {
            ...next,
            deck: variant.deck,
            locked: next.locked.filter((id) => variant.deck.cards.includes(id)),
          };
        return done();
      }
      case "question":
      case "rate": {
        const best = engine.matchups(base.deck, player.collection).at(-1);
        say(
          t.rate(base.metrics.winRate, base.metrics.confidence, base.metrics.levelsIncluded ? base.metrics.evenWinRate : null),
          ...(best ? [t.best(best.name, best.winRate)] : []),
          ...weak(base.deck),
        );
        show(t.currentTitle, base.deck);
        return done();
      }
      case "why": {
        const asked = [...parsed.cards, ...parsed.excluded];
        const roles = (id: CardId) => t.roles(engine.catalog.get(id)?.roles ?? []);
        if (!asked.length) {
          say(t.whyAll, ...bullets(base.deck.cards.map((id) => `${engine.cardName(id)}: ${roles(id)}.`)));
          return done();
        }
        say(
          ...asked.map((id) => {
            if (!base.deck.cards.includes(id)) return t.whyNotIn(engine.cardName(id));
            const other = search.bestReplacement(base, id, options.excluded);
            return t.whyCard(
              engine.cardName(id),
              roles(id),
              other ? { card: engine.cardName(other.card), change: other.scoreChange } : undefined,
            );
          }),
        );
        return done();
      }
      default:
        // Every other kind of message was answered above.
        say(t.unknown);
        return done();
    }
  }

  /** Works out a saved idea again: the same decks and the same wishes, with what the engine knows now. */
  function renew({ prompt, blocks, basis }: Idea, mode: GameMode): Block[] {
    const lang = detectLanguage(blocks.map((b) => (b.type === "text" ? b.text : "")).join(" "));
    const t = TEXT[lang];
    const decks = blocks
      .flatMap((b) => (b.type === "deck" ? [b] : []))
      // Win rates against other opponents cannot be compared. For a Clan War those do not depend on the mode.
      .map(({ title, deck, war }, i) => ({ title, deck, war, before: (war || basis?.mode === mode ? basis?.wins[i] : null) ?? null }))
      .filter(({ deck }) => deck.cards.length === DECK_SIZE && deck.cards.every((id) => engine.catalog.has(id)))
      .map((d) => ({ ...d, built: (d.war ? forWar().search : search).measure(d.deck) }));
    if (!decks.length) return [{ type: "text", text: t.nothingToRenew }];
    const now: Block = { type: "text", text: [t.renewed, ...bullets(decks.map((d) => t.nowWas(d.title, d.built.metrics.winRate, d.before)))].join("\n") };
    // Four decks that share no card are chosen together, so one alone cannot be improved.
    if (decks.length === WAR_DECKS && decks.every((d) => d.war))
      return [now, ...runTool("war", { lang, intent: "war", cards: [], excluded: [] }, { ...EMPTY_CONTEXT, lang }, []).blocks];
    const best = decks.reduce((a, b) => (b.built.metrics.score > a.built.metrics.score ? b : a));
    const wish = parseMessage(prompt, read, { lang, hasDeck: true });
    const { deck } = best;
    const improved = answerDeck(
      { lang, intent: "improve", cards: [], excluded: [] },
      { lang, deck, locked: wish.cards.filter((id) => deck.cards.includes(id)), excluded: wish.excluded, ...(wish.style ? { style: wish.style } : {}) },
    );
    const weak = engine.weaknesses(deck, player.collection).map(t.weak);
    return [
      now,
      { type: "text", text: [...(decks.length > 1 ? [t.goesOn(best.title)] : []), ...(weak.length ? [t.weakTitle, ...bullets(weak)] : [t.noWeak])].join("\n") },
      ...improved.blocks,
    ];
  }

  return { respond, answer, read, openLink, renew };
}
