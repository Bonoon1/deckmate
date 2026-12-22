import type { CardId, Form } from "@/engine";
import { engine } from "@/lib/app";

const FORM_LABEL = { evolution: "Evo", hero: "Hero", champion: "Champ" };

/** The flag shows what a card is for: win condition, spell, building or support. */
function flagFor(id: CardId): string {
  const card = engine.catalog.get(id);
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
  const card = engine.catalog.get(id);
  const special = form ? [form] : unlocked;
  // A tile has no room for "Champ" next to an unlocked form.
  const forms = card?.rarity === "champion" && !special.length ? (["champion"] as const) : special;
  const label = [
    card?.name ?? "Unknown card",
    card?.elixir != null ? `${card.elixir} elixir` : "",
    ...forms,
    level ? `level ${level}` : "",
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <li className="tile" aria-label={label}>
      <span className={`flag flag-${flagFor(id)}`} aria-hidden>
        <span className="tile-elixir">{card?.elixir ?? "?"}</span>
        <span className="tile-forms">
          {forms.map((f) => (
            <span key={f}>{FORM_LABEL[f]}</span>
          ))}
        </span>
        {level && <span className="tile-level">Lv {level}</span>}
      </span>
      <span className="tile-name" aria-hidden>
        {card?.name ?? `Card ${id}`}
      </span>
    </li>
  );
}

export function CardGrid({ children }: { children: React.ReactNode }) {
  return <ul className="tiles">{children}</ul>;
}
