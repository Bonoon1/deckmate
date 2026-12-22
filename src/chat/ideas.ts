import type { BuiltDeck, CardId } from "../engine/index.ts";
import { MIN_GAIN } from "../engine/index.ts";
import { cardsIn } from "./ai.ts";
import type { Token } from "./cards.ts";
import type { AppData } from "./data.ts";

/** A change the AI thought of itself. */
export interface Idea {
  remove: CardId[];
  add: CardId[];
  reason: string;
}
export interface TestedIdea extends Idea {
  built: BuiltDeck;
  better: boolean;
}

const MAX_IDEAS = 5;

export function readIdeas(x: unknown, read: (text: string) => Token[]): Idea[] {
  if (!Array.isArray(x)) return [];
  return x.slice(0, MAX_IDEAS).flatMap((idea: unknown) => {
    if (typeof idea !== "object" || idea === null) return [];
    const { remove, add, reason } = idea as Record<string, unknown>;
    const [out, into] = [cardsIn(remove, read), cardsIn(add, read)];
    // An idea with a card we do not know is another idea than the AI meant.
    if (out.unknown || into.unknown || !out.cards.length || out.cards.length !== into.cards.length) return [];
    return [{ remove: out.cards, add: into.cards, reason: typeof reason === "string" ? reason.slice(0, 300) : "" }];
  });
}

/** The engine builds and measures every idea; one that breaks a rule is dropped. */
export function testIdeas(
  { engine, search, collection, slots }: AppData,
  base: BuiltDeck,
  ideas: readonly Idea[],
  { locked, excluded, cheaper }: { locked: readonly CardId[]; excluded: readonly CardId[]; cheaper: boolean },
): TestedIdea[] {
  const banned = new Set(excluded);
  const seen = new Set<string>();
  return ideas.flatMap((idea) => {
    const { remove, add } = idea;
    if (remove.some((id) => !base.deck.cards.includes(id) || locked.includes(id)) || add.some((id) => base.deck.cards.includes(id))) return [];
    const cards = base.deck.cards.map((id) => (remove.includes(id) ? add[remove.indexOf(id)]! : id));
    const key = cards.toSorted((a, b) => a - b).join();
    const built = seen.has(key) ? null : search.build(cards);
    seen.add(key);
    if (!built || engine.check(built.deck, { collection, slots, excluded: banned }).length) return [];
    if (cheaper && built.metrics.averageElixir > base.metrics.averageElixir - 0.25 + 1e-9) return [];
    const better =
      built.metrics.score >= base.metrics.score + MIN_GAIN && built.metrics.winRate >= base.metrics.winRate;
    return [{ ...idea, built, better }];
  });
}

/** The AI puts its favourite first; one that also scores better goes before that. */
export const pickIdea = (tested: readonly TestedIdea[]) => tested.find((t) => t.better) ?? tested[0] ?? null;
