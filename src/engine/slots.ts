import {
  DECK_SIZE,
  MERGE_EXCEPTION,
  SLOT_RULES,
  type SlotRule,
  type SpecialKind,
} from "../config/deck-rules.ts";
import type { Catalog } from "./levels.ts";
import type { CardId, Collection, Deck, Form } from "./types.ts";

export interface SpecialCard {
  id: CardId;
  kind: SpecialKind;
}

/** Ranked opens every slot; on Trophy Road it depends on the arena. */
export function openSlots(arena?: number): SlotRule[] {
  return SLOT_RULES.filter((slot) => arena === undefined || arena >= slot.unlockArena);
}

const isMergeCard = (s: SpecialCard) =>
  s.id === MERGE_EXCEPTION.cardId && s.kind === MERGE_EXCEPTION.form;

/**
 * Finds a slot for every special card. Returns position -> card, or null when
 * they do not all fit.
 */
export function fitSpecials(
  specials: readonly SpecialCard[],
  slots: readonly SlotRule[],
): Map<number, CardId> | null {
  const merging = specials.find(isMergeCard);
  if (merging) {
    const wild = slots.find((s) => s.name === MERGE_EXCEPTION.slot);
    const others = specials.filter((s) => s !== merging);
    if (!wild || others.length > MERGE_EXCEPTION.otherSpecialCards) return null;
    const placed = new Map([[wild.index, merging.id]]);
    if (others[0]) placed.set(MERGE_EXCEPTION.otherIndex, others[0].id);
    return placed;
  }
  if (specials.length > slots.length) return null;
  /** The slot of each special card so far. */
  const taken: SlotRule[] = [];
  const place = (): boolean => {
    const special = specials[taken.length];
    if (!special) return true;
    for (const slot of slots) {
      if (taken.includes(slot) || !slot.accepts.includes(special.kind)) continue;
      taken.push(slot);
      if (place()) return true;
      taken.pop();
    }
    return false;
  };
  return place() ? new Map(specials.map((s, i) => [taken[i]!.index, s.id])) : null;
}

/**
 * The forms in play for a deck in slot order, given the forms its owner has.
 * The game lists every form someone owns, but only a slot turns it on.
 */
export function formsInSlots(
  cards: readonly { id: CardId; forms: readonly Form[] }[],
  slots: readonly SlotRule[],
): Record<string, Form> {
  const wild = slots.find((s) => s.name === MERGE_EXCEPTION.slot);
  const third = wild && cards[wild.index];
  const merging = third?.id === MERGE_EXCEPTION.cardId && third.forms.includes(MERGE_EXCEPTION.form);
  const forms: Record<string, Form> = {};
  for (const slot of slots) {
    if (merging && slot !== wild && slot.index !== MERGE_EXCEPTION.otherIndex) continue;
    const card = cards[slot.index];
    // Someone with both forms chooses one in the game, which this list does not say.
    const form = card?.forms.find((f) => merging || slot.accepts.includes(f));
    if (card && form) forms[card.id] = form;
  }
  return forms;
}

export function specialsOf(deck: Deck, catalog: Catalog): SpecialCard[] {
  return deck.cards.flatMap((id): SpecialCard[] => {
    const form = deck.forms[id];
    if (form) return [{ id, kind: form }];
    return catalog.get(id)?.rarity === "champion" ? [{ id, kind: "champion" }] : [];
  });
}

/**
 * Chooses evolutions and heroes for the open slots and puts the cards in slot
 * order. Champions always need a slot. Returns null when they do not fit.
 * The forms in `keep` stay, then as many slots as possible are used: a card is
 * never worse with its Evolution or Hero, also when the model thinks little of it.
 */
export function arrangeDeck(
  cards: readonly CardId[],
  catalog: Catalog,
  slots: readonly SlotRule[],
  options: {
    collection?: Collection;
    formValue?: (id: CardId, form: Form) => number;
    keep?: Deck["forms"];
  } = {},
): Deck | null {
  const { collection, formValue = () => 0, keep = {} } = options;
  const fixed: SpecialCard[] = [];
  const optional: { special: SpecialCard; value: number }[] = [];
  for (const id of cards) {
    const card = catalog.get(id);
    if (!card) continue;
    const champion = card.rarity === "champion";
    if (champion) fixed.push({ id, kind: "champion" });
    // What someone owns exists, also when the card list does not know that form yet.
    for (const form of collection ? (collection.get(id)?.forms ?? []) : card.forms) {
      // Far apart, so what the model thinks only decides between equally full decks.
      optional.push({ special: { id, kind: form }, value: formValue(id, form) + (keep[id] === form ? 10_000 : 100) });
    }
  }
  if (fixed.length > slots.length) return null;

  let best: { placed: Map<number, CardId>; specials: SpecialCard[]; value: number } | null = null;
  const dearest = Math.max(0, ...optional.map((o) => o.value));
  const search = (from: number, specials: SpecialCard[], value: number) => {
    const placed = !best || value > best.value ? fitSpecials(specials, slots) : null;
    if (placed) best = { placed, specials, value };
    if (specials.length > slots.length) return;
    const free = slots.length - specials.filter((s) => s.kind !== "champion").length;
    for (let i = from; i < optional.length; i++) {
      // Even with the best forms in every slot that is left, this would not beat what was found.
      if (best && value + Math.min(free, optional.length - i) * dearest < best.value - 1e-6) return;
      const option = optional[i]!;
      const rest = specials.filter((s) => s.id !== option.special.id);
      // Each card is played in one form only.
      if (rest.length !== specials.length && specials.some((s) => s.id === option.special.id && s.kind !== "champion")) continue;
      search(i + 1, [...rest, option.special], value + option.value);
    }
  };
  search(0, fixed, 0);
  if (!best) return null;

  const { placed, specials } = best as { placed: Map<number, CardId>; specials: SpecialCard[] };
  const forms: Record<string, Form> = {};
  for (const s of specials) if (s.kind !== "champion") forms[s.id] = s.kind;
  const special = new Set(placed.values());
  const normal = cards.filter((id) => !special.has(id));
  const ordered: CardId[] = [];
  for (let i = 0; i < Math.max(DECK_SIZE, cards.length); i++) {
    const id = placed.get(i) ?? normal.shift();
    if (id !== undefined) ordered.push(id);
  }
  return { cards: ordered, forms };
}
