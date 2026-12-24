"use client";

import Link from "next/link";
import type { Settings } from "@/lib/settings";
import { changeTools, useApp } from "@/lib/store";
import { DeckKind } from "./DeckKind";

function chosen({ excluded, priorities }: Settings): string {
  const wishes = Object.values(priorities).filter((p) => p !== "none").length;
  const parts = [
    ...(excluded.length ? [`${excluded.length} ${excluded.length === 1 ? "card" : "cards"} excluded`] : []),
    ...(wishes ? [`${wishes} ${wishes === 1 ? "priority" : "priorities"} set`] : []),
  ];
  return parts.length ? `Preferences: ${parts.join(", ")}` : "Exclude cards or set priorities";
}

/** Everything that decides which decks come out: what kind, and the preferences with a way to change them. */
export function PreferencesLink() {
  const { settings } = useApp();
  return (
    <>
      <DeckKind />
      <Link className="button" href="/tools" onClick={() => changeTools({ tab: "preferences" })}>
        {chosen(settings)}
      </Link>
    </>
  );
}
