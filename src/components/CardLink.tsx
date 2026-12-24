import { createContext } from "react";
import Link from "next/link";
import type { CardId, GameMode } from "@/engine";

/** Every card has a page of its own. The mode goes along, so the figures there are the ones someone was looking at. */
export const cardPath = (id: CardId, mode: GameMode) => `/card?id=${id}&mode=${mode}`;

/** For a part of the screen that shows another mode than the one the player chose. */
export const CardMode = createContext<GameMode | null>(null);

export function CardLink({ id, mode, children }: { id: CardId; mode: GameMode; children: React.ReactNode }) {
  return (
    <Link className="card-link" prefetch={false} href={cardPath(id, mode)}>
      {children}
    </Link>
  );
}
