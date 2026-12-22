"use client";

import { useEffect, useState } from "react";
import { DeckCard } from "@/components/DeckCard";
import { NeedPlayer, Page } from "@/components/Shell";
import type { Search } from "@/engine";
import { deckName, type App } from "@/lib/app";
import { getLive, useApp, useAppState } from "@/lib/store";

type Result = ReturnType<Search["recommend"]>;
/** The same data always gives the same decks, so one search per player is enough. */
const found = new WeakMap<App, Result>();

function useDecks(app: App, enabled: boolean): Result | null {
  const [, refresh] = useState(0);
  const result = found.get(app) ?? null;
  useEffect(() => {
    if (!enabled || found.has(app)) return;
    const finish = (r: Result) => {
      found.set(app, r);
      refresh((n) => n + 1);
    };
    const direct = () => finish(app.search.recommend());
    if (typeof Worker === "undefined") {
      const timer = setTimeout(direct);
      return () => clearTimeout(timer);
    }
    const worker = new Worker(new URL("../../lib/recommend.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<Result>) => finish(e.data);
    worker.onerror = direct;
    worker.postMessage(getLive());
    return () => worker.terminate();
  }, [app, enabled]);
  return result;
}

export default function DecksPage() {
  const state = useAppState();
  const app = useApp();
  const ready = !!state?.player;
  const result = useDecks(app, ready);
  return (
    <Page title="Decks for you">
      {state && !ready && <NeedPlayer reason="Decks are built from the cards a player owns." />}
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
