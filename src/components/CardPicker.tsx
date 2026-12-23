"use client";

import { useState } from "react";
import { normalise } from "@/chat/cards";
import type { Card, CardId } from "@/engine";
import { useApp } from "@/lib/store";
import { CardGrid, CardTile } from "./CardTile";
import { Choice } from "./Choice";

const KINDS = [["all", "All"], ["win", "Win"], ["troop", "Troop"], ["building", "Build"], ["spell", "Spell"]] as const;
type Kind = (typeof KINDS)[number][0];
const isKind = (card: Card, kind: Kind) => kind === "all" || (kind === "win" ? card.roles.includes("win-condition") : card.type === kind);

/** All cards to tap on, with a search that also knows short names such as "ewiz". */
export function CardPicker({ taken, onPick, verb, owned = false }: {
  /** Cards that are chosen already. */
  taken: readonly CardId[];
  onPick: (id: CardId) => void;
  /** What a tap does, for screen readers: "Add". */
  verb: string;
  /** Show only cards the player has, highest level first. */
  owned?: boolean;
}) {
  const { engine, collection, chat } = useApp();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const wanted = normalise(query);
  const meant = new Set(wanted ? chat.read(query).flatMap((t) => ("card" in t ? [t.card] : [])) : []);
  const level = (id: CardId) => collection.get(id)?.level ?? 0;
  const fits = (c: Card) => (wanted ? meant.has(c.id) || normalise(c.name).includes(wanted) : isKind(c, kind));
  const cards = [...engine.catalog.values()]
    .filter((c) => (!owned || collection.has(c.id)) && !taken.includes(c.id) && fits(c))
    .sort((a, b) => (owned ? level(b.id) - level(a.id) : 0) || a.name.localeCompare(b.name));
  const none = () => {
    const chosen = taken.map((id) => engine.catalog.get(id)).find((c) => c && fits(c));
    if (!wanted) return "No cards of this kind left.";
    if (chosen) return `You already picked ${chosen.name}.`;
    return owned ? "You have no card with this name." : "No card with this name.";
  };
  return (
    <div className="picker">
      <input
        type="search"
        aria-label="Search cards"
        placeholder="Search, such as hog or ewiz"
        value={query}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!wanted && <Choice label="Kind of card" value={kind} options={KINDS} onChange={setKind} />}
      {cards.length ? (
        <CardGrid>
          {cards.map((c) => (
            <CardTile
              key={c.id}
              id={c.id}
              level={owned ? collection.get(c.id)?.level : undefined}
              verb={verb}
              onTap={() => {
                onPick(c.id);
                setQuery("");
              }}
            />
          ))}
        </CardGrid>
      ) : (
        <p className="note">{none()}</p>
      )}
    </div>
  );
}
