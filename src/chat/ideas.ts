import type { BuiltDeck, CardId, DeckIssue } from "../engine/index.ts";
import { MIN_GAIN } from "../engine/index.ts";
import { cardsIn } from "./ai.ts";
import type { Token } from "./cards.ts";
import type { AppData } from "./data.ts";

/** A change the AI thought of itself. */
export interface Idea {
  remove: CardId[];
  add: CardId[];
  /** What the AI says about it to the player. */
  explanation: string;
}
export interface TestedIdea extends Idea {
  built: BuiltDeck;
  better: boolean;
  /** Rules for a good deck that it does not meet. The game itself allows such a deck. */
  breaks: Advice[];
}
/** The app's own rules for a good deck. All other rules come from the game or the player. */
const ADVICE = ["no-win-condition", "no-spell", "anti-air"] as const satisfies readonly DeckIssue["code"][];
export type Advice = (typeof ADVICE)[number];
const isAdvice = (code: DeckIssue["code"]): code is Advice => (ADVICE as readonly string[]).includes(code);

const MAX_IDEAS = 5;

export function readIdeas(x: unknown, read: (text: string) => Token[]): Idea[] {
  if (!Array.isArray(x)) return [];
  return x.slice(0, MAX_IDEAS).flatMap((idea: unknown) => {
    if (typeof idea !== "object" || idea === null) return [];
    const { remove, add, explanation } = idea as Record<string, unknown>;
    const [out, into] = [cardsIn(remove, read), cardsIn(add, read)];
    // An idea with a card we do not know is another idea than the AI meant.
    if (out.unknown || into.unknown || !out.cards.length || out.cards.length !== into.cards.length) return [];
    return [{ remove: out.cards, add: into.cards, explanation: typeof explanation === "string" ? explanation.slice(0, 900) : "" }];
  });
}

/**
 * The engine builds and measures every idea; one that breaks a rule is dropped.
 * A rule the deck already broke does not count, and a swap the player asks for may break the app's own rules.
 * A card that the player excluded or that is far too low in level is only tested when the player named it.
 */
export function testIdeas(
  { engine, search, collection, slots, settings }: AppData,
  base: BuiltDeck,
  ideas: readonly Idea[],
  { locked, excluded, cheaper, replace = [], named = [] }: { locked: readonly CardId[]; excluded: readonly CardId[]; cheaper: boolean; replace?: readonly CardId[]; named?: readonly CardId[] },
): TestedIdea[] {
  const banned = new Set(excluded);
  const broken = new Set(engine.check(base.deck).map((i) => i.code));
  const seen = new Set<string>();
  return ideas.flatMap((idea) => {
    const { remove, add } = idea;
    if (remove.some((id) => !base.deck.cards.includes(id) || locked.includes(id)) || add.some((id) => base.deck.cards.includes(id))) return [];
    if (add.some((id) => (search.tooLow(id) || settings.excluded.includes(id)) && !named.includes(id))) return [];
    const cards = base.deck.cards.map((id) => (remove.includes(id) ? add[remove.indexOf(id)]! : id));
    const key = cards.toSorted((a, b) => a - b).join();
    const built = seen.has(key) ? null : search.build(cards);
    seen.add(key);
    if (!built) return [];
    const issues = engine.check(built.deck, { collection, slots, excluded: banned }).map((i) => i.code);
    const breaks = issues.filter(isAdvice);
    const asked = remove.every((id) => replace.includes(id));
    if (breaks.length < issues.length || (!asked && breaks.some((code) => !broken.has(code)))) return [];
    if (cheaper && built.metrics.averageElixir > base.metrics.averageElixir - 0.25 + 1e-9) return [];
    const better =
      built.metrics.score >= base.metrics.score + MIN_GAIN && built.metrics.winRate >= base.metrics.winRate;
    return [{ ...idea, built, better, breaks }];
  });
}
