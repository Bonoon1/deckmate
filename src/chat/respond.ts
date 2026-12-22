import type {
  BuiltDeck,
  CardId,
  Deck,
  Engine,
  Search,
  Style,
} from "../engine/index.ts";
import { createCardReader } from "./cards.ts";
import { parseMessage, type Intent, type Lang, type ParsedMessage } from "./parse.ts";
import { TEXT } from "./text.ts";

/** Deck blocks hold cards only; the app always recalculates the numbers. */
export type Block =
  | { type: "text"; text: string }
  | { type: "deck"; title: string; deck: Deck };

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
}

export const EMPTY_CONTEXT: ChatContext = { lang: "en", deck: null, locked: [], excluded: [] };

/** The chat without AI: fixed rules for understanding, the engine for numbers. */
export function createRuleChat(engine: Engine, search: Search) {
  const read = createCardReader(engine.catalog);

  const bullets = (lines: string[]) => lines.map((l) => `• ${l}`);
  const change = (from: BuiltDeck, to: BuiltDeck) => ({
    score: to.metrics.score - from.metrics.score,
    winFrom: from.metrics.winRate,
    winTo: to.metrics.winRate,
  });
  function swapLines(lang: Lang, from: BuiltDeck, to: BuiltDeck, otherwise = TEXT[lang].overall): string[] {
    const t = TEXT[lang];
    const changed = engine.explainSwaps(from.deck, to.deck);
    if (!changed.length) return [t.formsOnly];
    const lines = bullets(
      changed.map((s) => {
        const reasons = [
          ...(s.addsRole ? [t.adds(s.addsRole)] : []),
          ...(s.bestAgainst ? [t.helps(s.bestAgainst, s.bestAgainstGain!)] : []),
        ];
        return t.swap(engine.cardName(s.out), engine.cardName(s.in), reasons.join(", ") || otherwise);
      }),
    );
    return [t.swapped, ...lines];
  }
  /** What changes between two decks, in figures and in cards. Makes no claim that it is an improvement. */
  const compare = (lang: Lang, from: BuiltDeck, to: BuiltDeck) => [TEXT[lang].change(change(from, to)), ...swapLines(lang, from, to, "")];

  const respond = (message: string, context: ChatContext = EMPTY_CONTEXT): Reply =>
    answer(parseMessage(message, read, { lang: context.lang, hasDeck: !!context.deck }), context);

  /** Also used by the AI chat, which only does the understanding itself. */
  function answer(parsed: ParsedMessage, context: ChatContext): Reply {
    const { lang, intent } = parsed;
    const t = TEXT[lang];
    const blocks: Block[] = [];
    let next: ChatContext = { ...context, lang };

    const say = (...lines: string[]) => blocks.push({ type: "text", text: lines.join("\n") });
    const show = (title: string, deck: Deck) => blocks.push({ type: "deck", title, deck });
    const names = (ids: readonly CardId[]) => {
      const all = ids.map(engine.cardName);
      return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} ${t.and} ${all.at(-1)}`;
    };
    const swaps = (from: BuiltDeck, to: BuiltDeck) => swapLines(lang, from, to);
    const weak = (deck: Deck) => {
      const found = engine.weaknesses(deck);
      return found.length ? [t.weakTitle, ...bullets(found.map(t.weak))] : [t.noWeak];
    };
    const done = (): Reply => ({ intent, blocks, context: next });

    const offerVariant = (base: BuiltDeck) => {
      const options = { locked: next.locked, excluded: new Set(next.excluded), style: next.style };
      const variant = search.improve(base, options);
      if (!variant) {
        say(t.noBetter);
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
        say(built.failure === "too-many-cards" ? t.tooMany : t.noDeck(names(locked)));
        return done();
      }
      next = { lang, deck: built.deck, locked, excluded, ...(style ? { style } : {}) };
      say(
        t.worked(names(locked), built.basedOn),
        ...(style ? [t.style(style)] : []),
        ...(excluded.length ? [t.skipped(names(excluded))] : []),
      );
      show(t.ideaTitle, built.deck);
      say(...weak(built.deck));
      offerVariant(built);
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
        if (!found) say(t.noCheaper);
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
          say(t.noWithout);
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
        const best = engine.matchups(base.deck).at(-1);
        say(
          t.rate(base.metrics.winRate, base.metrics.confidence),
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
    }
  }

  return { respond, answer, compare, read };
}
