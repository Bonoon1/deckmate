import { MAX_GAME_LEVEL } from "../config/deck-rules.ts";
import type { ApiCard, Card, CardType, Collection, Form, Rarity, Role, RoleTable } from "./types.ts";

/** The API counts levels per rarity; the game shows one shared scale. */
export function gameLevel(level: number, maxLevel: number): number {
  return level + (MAX_GAME_LEVEL - maxLevel);
}

/** evolutionLevel and maxEvolutionLevel are bit flags, not levels. */
export function formsFromFlag(flag: number | undefined): Form[] {
  const forms: Form[] = [];
  if (flag && flag & 1) forms.push("evolution");
  if (flag && flag & 2) forms.push("hero");
  return forms;
}

export function cardType(id: number): CardType {
  const group = Math.floor(id / 1_000_000);
  return group === 27 ? "building" : group === 28 ? "spell" : "troop";
}

export type Catalog = ReadonlyMap<number, Card>;

export function buildCatalog(cards: readonly ApiCard[], roles: RoleTable): Catalog {
  return new Map(
    cards.map((card) => {
      const role = roles[String(card.id)] ?? roles[card.name];
      return [
        card.id,
        {
          id: card.id,
          name: card.name,
          rarity: card.rarity.toLowerCase() as Rarity,
          type: cardType(card.id),
          elixir: card.elixirCost ?? null,
          forms: formsFromFlag(card.maxEvolutionLevel),
          roles: (role?.roles ?? []) as Role[],
          lean: role?.lean ?? 50,
          icons: {
            base: card.iconUrls?.medium,
            evolution: card.iconUrls?.evolutionMedium,
            hero: card.iconUrls?.heroMedium,
          },
        } satisfies Card,
      ];
    }),
  );
}

export interface ApiPlayerCard {
  id: number;
  name: string;
  level: number;
  maxLevel: number;
  evolutionLevel?: number;
}

export function buildCollection(cards: readonly ApiPlayerCard[]): Collection {
  return new Map(
    cards.map((c) => [
      c.id,
      { id: c.id, level: gameLevel(c.level, c.maxLevel), forms: formsFromFlag(c.evolutionLevel) },
    ]),
  );
}
