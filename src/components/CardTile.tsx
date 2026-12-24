"use client";

import Link from "next/link";
import { use, useState } from "react";
import type { Card, CardId, Form } from "@/engine";
import { useApp } from "@/lib/store";
import { CardMode, cardPath } from "./CardLink";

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
  verb,
  onTap,
  still = false,
}: {
  id: CardId;
  /** The form this card is played in. */
  form?: Form;
  level?: number;
  /** Forms the player has unlocked; shown in the collection. */
  unlocked?: readonly Form[];
  /** Makes the tile a button; the verb says what it does, such as "Add". */
  verb?: string;
  onTap?: () => void;
  /** Without `onTap` a tile opens the page of its card, except on that page itself. */
  still?: boolean;
}) {
  const { engine, mode } = useApp();
  const shown = use(CardMode) ?? mode;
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
  const look = picture ? "tile with-picture" : "tile";
  const content = (
    <>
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
    </>
  );
  return onTap ? (
    <li className="tile-cell">
      <button type="button" className={look} aria-label={`${verb} ${label}`} onClick={onTap}>
        {content}
      </button>
    </li>
  ) : still || !card ? (
    <li className={look} aria-label={label}>
      {content}
    </li>
  ) : (
    <li className="tile-cell">
      {/* A screen can hold a hundred tiles, so their pages are only fetched after a tap. */}
      <Link className={look} href={cardPath(id, shown)} prefetch={false} aria-label={label}>
        {content}
      </Link>
    </li>
  );
}

export function CardGrid({ children }: { children: React.ReactNode }) {
  return <ul className="tiles">{children}</ul>;
}
