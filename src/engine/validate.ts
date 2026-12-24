import { DECK_SIZE, MIN_ANTI_AIR, type SlotRule } from "../config/deck-rules.ts";
import type { Catalog } from "./levels.ts";
import { fitSpecials, specialsOf } from "./slots.ts";
import type { CardId, Collection, Deck, DeckIssue, Role } from "./types.ts";

export interface RuleContext {
  catalog: Catalog;
  slots: readonly SlotRule[];
  /** Leave out to skip the ownership check. */
  collection?: Collection;
  excluded?: ReadonlySet<CardId>;
  /**
   * Says whether many people play these cards. Such a deck may break the rules about
   * roles: in the collected Ranked battles those did as well as predicted, while
   * decks that hardly anyone plays did worse when they broke one.
   */
  played?: (cards: readonly CardId[]) => boolean;
}

export function countRole(cards: readonly CardId[], role: Role, catalog: Catalog): number {
  let n = 0;
  for (const id of cards) if (catalog.get(id)?.roles.includes(role)) n++;
  return n;
}

const isAttackSpell = (roles: readonly Role[]) =>
  roles.includes("small-spell") || roles.includes("big-spell");

/** Checks every hard rule and explains each one that fails. Never edits the deck. */
export function checkDeck(deck: Deck, ctx: RuleContext): DeckIssue[] {
  const { catalog, collection, excluded, slots } = ctx;
  const issues: DeckIssue[] = [];
  const add = (code: DeckIssue["code"], message: string, cards: CardId[] = []) =>
    issues.push({ code, message, cards });
  const name = (id: CardId) => catalog.get(id)?.name ?? `Card ${id}`;
  const list = (ids: CardId[]) => ids.map(name).join(", ");
  const { cards } = deck;

  const unique = new Set(cards);
  if (unique.size !== cards.length)
    add("duplicate", "A card appears more than once. Each card can be used only once.");
  if (cards.length !== DECK_SIZE)
    add("card-count", `This deck has ${cards.length} cards. A deck needs exactly ${DECK_SIZE}.`);

  const unknown = cards.filter((id) => !catalog.has(id));
  if (unknown.length) add("unknown-card", "This deck has a card the app does not know yet.", unknown);
  const noRole = cards.filter((id) => catalog.get(id)?.roles.length === 0);
  if (noRole.length) add("no-role", `No role is set yet for ${list(noRole)}.`, noRole);
  if (collection) {
    const missing = cards.filter((id) => catalog.has(id) && !collection.has(id));
    if (missing.length) add("not-owned", `You do not own ${list(missing)} yet.`, missing);
  }
  if (excluded?.size) {
    const banned = cards.filter((id) => excluded.has(id));
    if (banned.length) add("excluded", `You excluded ${list(banned)}.`, banned);
  }

  const specials = specialsOf(deck, catalog);
  // What someone owns exists, also when the card list does not know that form yet.
  const badForm = specials.filter(
    ({ id, kind }) => kind !== "champion" && !(collection?.get(id) ?? catalog.get(id))?.forms.includes(kind),
  );
  if (badForm.length || !fitSpecials(specials, slots))
    add(
      "slots",
      "The Evolutions, Heroes and Champions in this deck do not fit your special slots.",
      specials.map((s) => s.id),
    );

  if (!countRole(cards, "win-condition", catalog))
    add("no-win-condition", "There is no win condition: no card that reliably damages towers.");
  if (!cards.some((id) => isAttackSpell(catalog.get(id)?.roles ?? [])))
    add("no-spell", "There is no damage spell, such as The Log or Fireball.");
  const antiAir = countRole(cards, "anti-air", catalog);
  if (antiAir < MIN_ANTI_AIR)
    add(
      "anti-air",
      `${antiAir === 0 ? "No troop or building" : `Only ${antiAir} troop or building`} can hit air. A deck needs at least ${MIN_ANTI_AIR}.`,
    );
  return issues;
}

/** Fast yes/no version for the deck search; `cards` must be 8 known card ids. */
export function isValidSet(cards: readonly CardId[], ctx: RuleContext): boolean {
  let win = 0;
  let spell = 0;
  let air = 0;
  for (let i = 0; i < cards.length; i++) {
    const id = cards[i]!;
    const card = ctx.catalog.get(id);
    if (!card || card.roles.length === 0) return false;
    if (cards.indexOf(id) !== i || ctx.excluded?.has(id)) return false;
    if (ctx.collection && !ctx.collection.has(id)) return false;
    if (card.roles.includes("win-condition")) win++;
    if (isAttackSpell(card.roles)) spell++;
    if (card.roles.includes("anti-air")) air++;
  }
  if (cards.length !== DECK_SIZE) return false;
  return (win > 0 && spell > 0 && air >= MIN_ANTI_AIR) || !!ctx.played?.(cards);
}
