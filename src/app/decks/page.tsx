"use client";

import Link from "next/link";
import { DeckCard } from "@/components/DeckCard";
import { HeightPicker } from "@/components/HeightPicker";
import { NeedPlayer, Page } from "@/components/Shell";
import { deckName } from "@/lib/app";
import type { Settings } from "@/lib/settings";
import { changeTools, useApp, useAppState } from "@/lib/store";
import { useJob } from "@/lib/useJob";

function chosen({ excluded, priorities }: Settings): string {
  const wishes = Object.values(priorities).filter((p) => p !== "none").length;
  const parts = [
    ...(excluded.length ? [`${excluded.length} ${excluded.length === 1 ? "card" : "cards"} excluded`] : []),
    ...(wishes ? [`${wishes} ${wishes === 1 ? "priority" : "priorities"} set`] : []),
  ];
  return parts.length ? `Preferences: ${parts.join(", ")}` : "Exclude cards or set priorities";
}

export default function DecksPage() {
  const state = useAppState();
  const app = useApp();
  const ready = !!state?.player;
  const result = useJob<"recommend">(app, ready ? { type: "recommend" } : null);
  return (
    <Page title="Decks for you">
      {state && !ready && <NeedPlayer reason="Decks are built from the cards a player owns." />}
      {ready && (
        <>
          <HeightPicker />
          <Link className="button" href="/tools" onClick={() => changeTools({ tab: "preferences" })}>
            {chosen(app.settings)}
          </Link>
        </>
      )}
      {ready && !result && (
        <p className="loading" role="status">
          Comparing decks from your cards…
        </p>
      )}
      {ready && result && (
        <>
          <p>
            Known decks come first. Decks marked Experimental were put together by the app, so their figures are less sure.
          </p>
          {result.decks.map((d) => (
            <DeckCard
              key={d.deck.cards.join()}
              deck={d.deck}
              title={d.name ?? deckName(app.engine, d.deck)}
              experimental={d.experimental}
            />
          ))}
          {result.notes.map((n) => (
            <p key={n} className="banner">
              {n}
            </p>
          ))}
        </>
      )}
    </Page>
  );
}
