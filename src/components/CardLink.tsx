import Link from "next/link";
import type { CardId, GameMode } from "@/engine";

/** Every card has a page of its own. The mode goes along, so the figures there are the ones someone was looking at. */
export const cardPath = (id: CardId, mode: GameMode) => `/card?id=${id}&mode=${mode}`;

export function CardLink({ id, mode, children }: { id: CardId; mode: GameMode; children: React.ReactNode }) {
  return (
    <Link className="card-link" href={cardPath(id, mode)}>
      {children}
    </Link>
  );
}
