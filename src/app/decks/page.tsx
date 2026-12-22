"use client";

import { useEffect, useState } from "react";
import { DeckCard } from "@/components/DeckCard";
import { NeedPlayer, Page } from "@/components/Shell";
import type { Search } from "@/engine";
import { deckName, search } from "@/lib/app";
import { useAppState } from "@/lib/store";

type Result = ReturnType<Search["recommend"]>;
/** The same cards always give the same decks, so one search per visit is enough. */
let cached: Result | null = null;

function useDecks(enabled: boolean): Result | null {
  const [result, setResult] = useState(cached);
  useEffect(() => {
    if (!enabled || result) return;
    const finish = (r: Result) => {
      cached = r;
      setResult(r);
    };
    const direct = () => finish(search.recommend());
    if (typeof Worker === "undefined") {
      const timer = setTimeout(direct);
      return () => clearTimeout(timer);
    }
    const worker = new Worker(new URL("../../lib/recommend.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<Result>) => finish(e.data);
    worker.onerror = direct;
    worker.postMessage(null);
    return () => worker.terminate();
  }, [enabled, result]);
  return result;
}

export default function DecksPage() {
  const state = useAppState();
  const ready = state?.player === "sample";
  const result = useDecks(ready);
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
              title={d.name ?? deckName(d.deck)}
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
