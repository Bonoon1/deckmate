"use client";

import { useMemo, useState } from "react";
import { sharedCards, SIMILAR_DECK_CARDS, type Deck, type Matchup } from "@/engine";
import { levelsNote } from "@/lib/app";
import { useApp } from "@/lib/store";
import { CardGrid, CardTile } from "./CardTile";

/** In points at equal levels. A figure against one card was about this far off when it was tested, so less than this says nothing. */
const CLEAR = 2;
/** Below this share a card is hardly ever met, so it is not among the first. */
const RARE = 0.01;
const FIRST = 6;
const DECKS = 3;

/** The most popular decks, without variants of one that is there already. */
const different = (decks: readonly Matchup[]) =>
  decks.reduce<Matchup[]>(
    (list, d) => (list.length < DECKS && list.every((x) => sharedCards(x.deck.cards, d.deck.cards) < SIMILAR_DECK_CARDS) ? [...list, d] : list),
    [],
  );
const share = (part: number) => (part < 0.005 ? "Hardly met" : `In ${Math.round(100 * part)}% of decks`);

/** How a deck does against everyone with a certain win condition, and the popular decks behind each figure. */
export function WinConditions({ deck, compared, onCompare }: {
  deck: Deck;
  /** Whether a deck is in the comparison already. */
  compared: (deck: Deck) => boolean;
  /** Missing when no more decks fit in the comparison. */
  onCompare?: (deck: Deck) => void;
}) {
  const app = useApp();
  const { engine, collection, opponents } = app;
  const [open, setOpen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const { rows, average } = useMemo(
    () => ({ rows: engine.winConditions(deck, collection), average: engine.metrics(deck, collection).winRate }),
    [engine, collection, deck],
  );
  const met = (card: number) => (opponents?.met ? (opponents.met.get(card) ?? 0) : null);
  const shown = all ? rows : rows.filter(({ card }) => (met(card) ?? 1) >= RARE).slice(0, FIRST);
  const unknown = [...engine.catalog.values()].filter((c) => c.roles.includes("win-condition") && !rows.some((r) => r.card === c.id));
  if (!rows.length) return null;
  return (
    <section>
      <h2>Against each win condition</h2>
      <p className="note">
        Predicted win rate against everyone who plays the card, hardest first. Red is clearly worse than the {average.toFixed(1)}% this deck
        wins on average, and green clearly better. Tap a card for popular decks with it.
      </p>
      <ul className="against">
        {shown.map(({ card, winRate, edge, decks }) => {
          const name = engine.cardName(card);
          const often = met(card);
          const look = edge < -CLEAR ? "loss" : edge > CLEAR ? "win" : "";
          const picked = open === card ? different(decks) : [];
          return (
            <li key={card}>
              <button type="button" aria-expanded={open === card} onClick={() => setOpen(open === card ? null : card)}>
                <span>
                  {name}
                  {often !== null && <small>{share(often)}</small>}
                </span>
                <strong className={look}>{winRate.toFixed(0)}%</strong>
              </button>
              {open === card && (
                <div>
                  {decks.length ? (
                    picked.map((d) => (
                      <article key={d.deck.cards.join()}>
                        <header className="deck-head">
                          <h3>
                            {d.name}: {d.winRate.toFixed(1)}%
                          </h3>
                          {compared(d.deck) ? (
                            <span className="note">Compared below</span>
                          ) : (
                            onCompare && (
                              <button className="button small" type="button" aria-label={`Compare with ${d.name}`} onClick={() => onCompare(d.deck)}>
                                Compare
                              </button>
                            )
                          )}
                        </header>
                        <CardGrid>
                          {d.deck.cards.map((id) => (
                            <CardTile key={id} id={id} form={d.deck.forms[id]} />
                          ))}
                        </CardGrid>
                      </article>
                    ))
                  ) : (
                    <p className="note">No popular deck around you has {name}. The figure comes from other decks people played with it.</p>
                  )}
                  {decks.length > picked.length && (
                    <p className="note">
                      {decks.length} popular decks around you have {name}. {picked.length > 1 ? "These are the most popular ones that really differ" : "The others are variants of this one"}.
                    </p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="note">
        {app.predictions === "model" ? "A figure can easily be 2 points off." : "This was not tested in real battles."} {levelsNote(app)}
        {engine.normalLevel !== null && " The colours look at the cards alone, as if all levels were equal."}
      </p>
      {all && unknown.length > 0 && <p className="note">Played too little to say anything about: {unknown.map((c) => c.name).join(", ")}.</p>}
      {rows.length > FIRST && (
        <button className="button wide" type="button" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show only the hardest" : `Show all ${rows.length} win conditions`}
        </button>
      )}
    </section>
  );
}
