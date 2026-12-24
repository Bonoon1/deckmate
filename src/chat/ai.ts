import { PRIORITIES, PRIORITY_KEYS, type CardId, type DeckMetrics, type Priorities, type Style } from "../engine/index.ts";
import type { Token } from "./cards.ts";
import { isTool, type Intent, type ParsedMessage } from "./parse.ts";

export const STYLES = [
  "defensive", "aggressive", "fast", "heavy", "air", "bait", "siege", "control", "f2p",
] as const satisfies readonly Style[];

/** What the AI may ask the engine to do, and the rule of the simple chat behind it. */
export const ACTIONS = {
  build_deck: "build",
  add_cards: "add",
  make_cheaper: "cheaper",
  remove_cards: "without",
  improve_deck: "improve",
  rate_deck: "rate",
  explain_cards: "why",
  recommend_decks: "recommend",
  finish_deck: "finish",
  find_swaps: "swaps",
  predict_matchup: "matchup",
  find_counter_decks: "counter",
  upgrade_cards: "upgrade",
  clan_war_decks: "war",
  exclude_cards: "exclude",
  allow_cards: "allow",
  set_priority: "priority",
  popular_decks_only: "popular",
  answer_question: "question",
} as const satisfies Record<string, Intent>;
export type Action = keyof typeof ACTIONS;
export const DECKS = ["chat", "own", "idea"] as const;
export const TOPICS = ["battles", "playing", "other", "greeting", "off_topic"] as const;
/** Kinds of answers that the AI writes itself. */
export const KINDS = ["battles", "playing", "deck", "cards", "other"] as const;

export interface Choice {
  name: Action;
  arguments: Record<string, unknown>;
}

type Read = (text: string) => Token[];

/** Reads a list of card names. `unknown` says that one of them is no card. */
export function cardsIn(x: unknown, read: Read): { cards: CardId[]; unknown: boolean } {
  const names = Array.isArray(x) ? x.filter((n) => typeof n === "string") : [];
  const cards = names.flatMap((name) => {
    const [first, ...rest] = read(name);
    return first && "card" in first && !rest.length ? [first.card] : [];
  });
  return { cards: [...new Set(cards)], unknown: cards.length < names.length };
}

export interface ReadChoice {
  parsed: ParsedMessage;
  /** The deck of this chat, the one the player has ready in the game, or the AI's last idea. */
  deck: (typeof DECKS)[number];
  /** Cards that must stay. */
  keep: CardId[];
  /** Cards the player wants to swap out. */
  replace: CardId[];
  /** What a question is about. */
  about: (typeof TOPICS)[number];
}

/** Turns the AI's choice into the same shape the simple chat works with. null means it makes no sense. */
export function readChoice({ name, arguments: args }: Choice, read: Read): ReadChoice | null {
  const intent = ACTIONS[name];
  const cards = cardsIn(args.cards, read);
  const without = cardsIn(args.without, read);
  const style = STYLES.find((s) => s === args.style);
  const removing = intent === "without";
  if ((cards.unknown && !cards.cards.length) || (without.unknown && !without.cards.length)) return null;
  if ((["add", "finish", "exclude", "allow"].includes(intent) || removing) && !cards.cards.length) return null;
  const priorities: Priorities = Object.fromEntries(
    PRIORITY_KEYS.flatMap((key) => {
      const level = PRIORITIES.find((p) => p === args[key]);
      return level ? [[key, level]] : [];
    }),
  );
  if (intent === "priority" && !Object.keys(priorities).length) return null;
  if (intent === "popular" && typeof args.on !== "boolean") return null;
  return {
    deck: DECKS.find((d) => d === args.deck) ?? "chat",
    keep: cardsIn(args.keep, read).cards,
    replace: cardsIn(args.replace, read).cards,
    about: TOPICS.find((t) => t === args.about) ?? "other",
    parsed: {
      lang: args.language === "nl" ? "nl" : "en",
      intent,
      cards: removing ? [] : cards.cards,
      excluded: removing ? cards.cards : without.cards,
      ...(isTool(intent) ? {} : { style }),
      ...(intent === "priority" ? { priorities } : {}),
      ...(intent === "popular" ? { popular: args.on === true } : {}),
    },
  };
}

const NUMBER = /\d+(?:[.,]\d+)*(?:\s?(?:%|percent\b|procent\b))?/gi;
function numbersIn(text: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [raw] of text.matchAll(NUMBER)) {
    const digits = raw.replace(/[^\d.,]/g, "");
    const value = Number(/^\d{1,3}(?:,\d{3})+$/.test(digits) ? digits.replaceAll(",", "") : digits.replace(",", "."));
    found.set(`${value}${/[%a-z]/i.test(raw) ? "%" : ""}`, raw);
  }
  return found;
}

const wordsIn = (text: string) => text.match(/\p{L}[\p{L}\p{N}.'’-]*/gu)?.map((w) => w.replace(/(?:['’]s)?[.'’-]*$/, "")) ?? [];
/** Words that are written with a capital without being a card or a deck. */
const CAPITALS = new Set(
  "i i'm i'd i've i'll evolution evolutions evo hero heroes champion champions clash royale elixir gemini deckmate ranked trophy road".split(" "),
);
const SPELLED_OUT = /(?<![\d.,]\s?)\b(?:percent|procent)\b/i;

const WINNING = /\b(?:win|wins|won|winning|wint|winnen|gewonnen|winst)/i;
const USING = /\b(?:us(?:e|ed|age)|play(?:ed|s)?|popular|decks|gebruik|gebruikt|gespeeld|speelt|populair)/i;

/**
 * Checks an explanation against the facts. Returns what is wrong with it, or null.
 * A figure must come from a line about a card in the same sentence, or from a
 * line about no card at all. It cannot judge what the sentence claims with it.
 */
export function problemWith(text: string, facts: string, question: string, read: Read, cardName: (id: CardId) => string): string | null {
  if (!text) return "The answer was empty.";
  if (SPELLED_OUT.test(text)) return "Write figures in digits, exactly as in the facts.";
  const source = `${facts}\n${question}`;
  const cards = (from: string) => new Set(read(from).flatMap((t) => ("card" in t ? [t.card] : [])));
  const known = cards(source);
  for (const id of cards(text)) if (!known.has(id)) return `The card ${cardName(id)} is not in the facts.`;

  const lines = source.split("\n").map((line) => ({
    numbers: numbersIn(line),
    cards: cards(line),
    // A popular deck in the collected battles: a figure about it says nothing about another deck.
    whole: /: win rate [\d.]+% over /.test(line),
    used: new Set([...line.matchAll(/used in (\d+(?:\.\d+)?)%/g)].map((m) => `${Number(m[1])}%`)),
  }));
  for (const sentence of text.split(/[.!?]+(?:\s+|$)|\n/)) {
    const named = cards(sentence);
    for (const [key, raw] of numbersIn(sentence)) {
      // A deck always has 8 cards.
      if (key === "8") continue;
      // Leaving out the percent sign of a right figure is fine; adding one is not.
      const found = lines.filter((l) => l.numbers.has(key) || l.numbers.has(`${key}%`));
      if (!found.length) return `The figure ${raw} is not in the facts.`;
      const fits = (l: (typeof lines)[number]) => !l.cards.size || (l.whole ? [...named].every((id) => l.cards.has(id)) : [...named].some((id) => l.cards.has(id)));
      if (named.size && !found.some(fits))
        return `The figure ${raw} belongs to something else than ${[...named].map(cardName).join(" and ")}.`;
      const about = named.size ? found.filter((l) => [...named].some((id) => l.cards.has(id))) : found;
      if (about.length && about.every((l) => l.used.has(key)) && WINNING.test(sentence) && !USING.test(sentence))
        return `The figure ${raw} says how often a card is used, not how often it wins.`;
    }
  }

  // A made-up card or deck is no card we know, but its name still has capitals.
  const words = new Set(wordsIn(source).flatMap((w) => [w, ...w.split("-")]).map((w) => w.toLowerCase()));
  for (const sentence of text.split(/[.!?]+(?:\s+|$)|[:;\n•"“”(]+\s*/))
    for (const word of wordsIn(sentence).slice(1))
      // Dutch joins words with a dash: "Hog Rider-deck".
      if (!words.has(word.toLowerCase()) && !words.has(word.toLowerCase().replace(/s$/, "")) && word.split("-").some((part) => /^\p{Lu}/u.test(part) && !CAPITALS.has(part.toLowerCase().replace("’", "'")) && !words.has(part.toLowerCase())))
        return `The name ${word} is not in the facts.`;
  return null;
}

/** Says that a deck is better, which only the figures can tell. */
const PRAISE = /\b(?:(?:best|strongest|beste|sterkste)\b.*\b(?:decks?|meta)|(?:better|vaker|beter)\s+(?:presteert|performs)|(?:presteert|performs)\s+(?:better|beter)|win(?:s|t)? (?:more|vaker|meer))/i;
const CHEAPER =
  /\b(?:cheaper|goedkoper)\b|\b(?:lower|reduc|less|fewer|minder|lager|verlaag)\w*\b.{0,30}\b(?:cost|elixir|kosten)|\b(?:faster|quicker|sneller)\b.*\bcycl|\bcycl.*\b(?:faster|quicker|sneller)\b/i;
/** Whether a text calls a change cheaper or faster while the deck costs just as much. */
export const wronglyCheaper = (text: string, from: DeckMetrics, to: DeckMetrics) =>
  CHEAPER.test(text) && to.averageElixir >= from.averageElixir && to.cycle >= from.cycle;

/** With less than this part of the sentences left, a text no longer makes sense. */
const ENOUGH = 0.6;

/**
 * Leaves out the sentences that do not match the facts. Returns "" when too little is left.
 * In an answer to a question the first sentence is the answer, so that one has to be right.
 * An explanation of a change may not claim that it wins more.
 */
export function soundPart(text: string, check: (part: string) => string | null, kind: "answer" | "change"): string {
  const lines = text.split("\n").map((line) => line.split(/(?<=[.!?])\s+/).filter(Boolean));
  const isFine = (part: string) => !check(part) && !(kind === "change" && PRAISE.test(part));
  const fine = lines.map((parts) => parts.filter(isFine));
  const [all, left] = [lines.flat(), fine.flat()];
  if (left.length < ENOUGH * all.length || (kind === "answer" && left[0] !== all[0])) return "";
  return plainText(fine.map((parts) => parts.join(" ")).join("\n"));
}

/** The chat shows plain text. */
export const plainText = (text: string) =>
  text.replace(/\*\*|__|`/g, "").replace(/^#+\s*/gm, "").replace(/^\s*[*-]\s+/gm, "• ").replace(/\n{3,}/g, "\n\n").trim();
