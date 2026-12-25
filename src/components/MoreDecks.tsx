"use client";

import { useState } from "react";
import { MORE_NEW, type CardId, type Suggestion } from "@/engine";
import { deckName, type App } from "@/lib/app";
import { useApp } from "@/lib/store";
import { inBackground, useJob } from "@/lib/useJob";
import { DeckCard } from "./DeckCard";

/** How many known decks one tap adds. */
const MORE_KNOWN = 10;
const key = (cards: readonly CardId[]) => cards.toSorted((a, b) => a - b).join();

/** One tap: the next known decks, from this place in the list, or new ones. */
type Batch = { from: number } | { made: readonly Suggestion[] };
/** What the player asked for, so it is still there after a look at a card or another screen. */
const asked = new WeakMap<App, Batch[]>();

const facts = ({ metrics: m, experimental }: Suggestion) =>
  `Win rate ${m.winRate.toFixed(1)}%, ${m.averageElixir.toFixed(1)} elixir, ${experimental ? "made by the app" : `${m.exactGames.toLocaleString("en-US")} games`}`;

/** A list that goes on for as long as the player wants, for whoever would rather choose than be told. `first` is what the screen shows already. */
export function MoreDecks({ first }: { first: readonly Suggestion[] }) {
  const app = useApp();
  const { popular } = app.settings;
  const [, refresh] = useState(0);
  const [making, setMaking] = useState(false);
  const [none, setNone] = useState(false);
  const [failed, setFailed] = useState<{ error: unknown } | null>(null);
  if (failed) throw failed.error;
  const batches = asked.get(app) ?? [];
  const add = (batch: Batch) => {
    asked.set(app, [...(asked.get(app) ?? []), batch]);
    refresh((n) => n + 1);
  };

  const there = new Set(first.map((d) => key(d.deck.cards)));
  const known = useJob<"allKnown">(app, { type: "allKnown" })?.filter((d) => !there.has(key(d.deck.cards)));
  const used = MORE_KNOWN * batches.filter((b) => "from" in b).length;
  const shown = batches.flatMap((b) => ("made" in b ? b.made : (known ?? []).slice(b.from, b.from + MORE_KNOWN)));
  const left = Math.max(0, (known?.length ?? 0) - used);

  const make = () => {
    setMaking(true);
    const own = [...first, ...batches.flatMap((b) => ("made" in b ? b.made : []))].map((d) => d.deck.cards);
    inBackground(app, { type: "moreNew", shown: own }).then(
      (made) => {
        setMaking(false);
        if (made.length) add({ made });
        else setNone(true);
      },
      (error: unknown) => setFailed({ error }),
    );
  };

  if (!known) return null;
  return (
    <section>
      <h2>More decks to choose from</h2>
      <p>
        {left || shown.length
          ? "The best ones come first, so further down the win rate gets lower."
          : popular
            ? "There are no other popular decks that fit your cards."
            : "There are no other known decks that fit your cards, but the app can make new ones."}
      </p>
      {shown.length > 0 && (
        <ul className="deck-list">
          {shown.map((d) => (
            <li key={key(d.deck.cards)}>
              <DeckCard deck={d.deck} title={d.name ?? deckName(app.engine, d.deck)} experimental={d.experimental} facts={facts(d)} folded />
            </li>
          ))}
        </ul>
      )}
      {making && (
        <p className="loading" role="status">
          Putting new decks together from your cards…
        </p>
      )}
      {none && <p className="banner">Your cards do not allow another new deck that is different and good enough.</p>}
      <div className="more-decks">
        {left > 0 && (
          <button className="button" type="button" onClick={() => add({ from: used })}>
            Show {Math.min(left, MORE_KNOWN)} more {popular ? "popular" : "known"} {left === 1 ? "deck" : "decks"}
            <small>{left} left</small>
          </button>
        )}
        {!popular && !none && (
          <button className="button" type="button" disabled={making} onClick={make}>
            Make {MORE_NEW} new decks
            <small>From your own cards</small>
          </button>
        )}
      </div>
    </section>
  );
}
