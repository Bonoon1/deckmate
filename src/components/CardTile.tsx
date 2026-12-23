"use client";

import { useState } from "react";
import type { Card, CardId, Form } from "@/engine";
import { useApp } from "@/lib/store";

const FORM_LABEL = { evolution: "Evo", hero: "Hero", champion: "Champ" };

/** The flag shows what a card is for: win condition, spell, building or support. */
function flagFor(card: Card | undefined): string {
  if (!card) return "unknown";
  return card.roles.includes("win-condition") ? "win" : card.type;
}

export function CardTile({
  id,
  form,
  level,
  unlocked = [],
}: {
  id: CardId;
  /** The form this card is played in. */
  form?: Form;
  level?: number;
  /** Forms the player has unlocked; shown in the collection. */
  unlocked?: readonly Form[];
}) {
  const { engine } = useApp();
  const [broken, setBroken] = useState<readonly string[]>([]);
  const card = engine.catalog.get(id);
  const special = form ? [form] : unlocked;
  // A tile has no room for "Champ" next to an unlocked form.
  const forms = card?.rarity === "champion" && !special.length ? (["champion"] as const) : special;
  // The game can list a picture that does not exist yet, such as that of a new Evolution.
  const picture = [form && card?.icons[form], card?.icons.base].find((url) => url && !broken.includes(url));
  const label = [
    card?.name ?? "Unknown card",
    card?.elixir != null ? `${card.elixir} elixir` : "",
    ...forms,
    level ? `level ${level}` : "",
  ]
    .filter(Boolean)
    .join(", ");
  const elixir = <span className="tile-elixir">{card?.elixir ?? "?"}</span>;
  const formLabels = (
    <span className="tile-forms">
      {forms.map((f) => (
        <span key={f}>{FORM_LABEL[f]}</span>
      ))}
    </span>
  );
  const levelLabel = level && <span className="tile-level">Lv {level}</span>;
  return (
    <li className={picture ? "tile with-picture" : "tile"} aria-label={label}>
      {picture ? (
        <>
          {/* Shown exactly as Supercell made it, so no labels on top and no next/image, which would re-encode it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={picture}
            src={picture}
            alt=""
            width={300}
            height={360}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setBroken([...broken, picture])}
          />
          <span className="tile-facts" aria-hidden>
            {elixir}
            {levelLabel}
            {formLabels}
          </span>
        </>
      ) : (
        <span className={`flag flag-${flagFor(card)}`} aria-hidden>
          {elixir}
          {formLabels}
          {levelLabel}
        </span>
      )}
      <span className="tile-name" aria-hidden>
        {card?.name ?? `Card ${id}`}
      </span>
    </li>
  );
}

export function CardGrid({ children }: { children: React.ReactNode }) {
  return <ul className="tiles">{children}</ul>;
}
