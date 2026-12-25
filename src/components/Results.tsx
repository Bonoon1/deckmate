"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { GameMode } from "@/engine";
import { deckName } from "@/lib/app";
import { day, whole } from "@/lib/format";
import { MOST_KEPT, review, type Tally } from "@/lib/results";
import { useApp, usePlayed } from "@/lib/store";
import { cardPath } from "./CardLink";
import { CardGrid, CardTile } from "./CardTile";
import { Choice } from "./Choice";
import { GAME_MODE_NAMES, MODE_NAMES } from "./HeightPicker";

const FIRST = 5;
const LOOK = { [-1]: "loss", 0: "", 1: "win" } as const;

function Row({ name, tally }: { name: string; tally: Tally }) {
  return (
    <>
      <span>
        {name}
        {tally.expected !== null && (
          <small>
            Expected {Math.round(tally.expected)}
            {tally.clear !== 0 && `, so clearly ${tally.clear > 0 ? "better" : "worse"} than your average`}
          </small>
        )}
      </span>
      <strong className={LOOK[tally.clear]}>
        {tally.wins} of {tally.games}
      </strong>
    </>
  );
}

const VERDICT = {
  [-1]: "You win less than your decks and card levels explain. That is more than bad luck.",
  0: "The difference between won and expected can still be luck.",
  1: "You win more than your decks and card levels explain. That is more than luck.",
} as const;

function InMode({ mode }: { mode: GameMode }) {
  const app = useApp();
  const { engine } = app;
  const played = usePlayed();
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const result = useMemo(() => review(app, played.filter((b) => b.mode === mode)), [app, played, mode]);
  if (!result) return null;
  const { games, wins, drawn, expected, clear, since, decks, against } = result;
  const shown = all ? against : against.slice(0, FIRST);
  return (
    <>
      <dl className="profile">
        <div>
          <dt>Battles</dt>
          <dd>{whole(games)}</dd>
        </div>
        <div>
          <dt>Won</dt>
          <dd className={LOOK[clear]}>{whole(wins)}</dd>
        </div>
        {expected !== null && (
          <div>
            <dt>Expected</dt>
            <dd>{whole(Math.round(expected))}</dd>
          </div>
        )}
      </dl>
      <p className="note">
        {MODE_NAMES[mode]} battles since {day(since)}
        {drawn > 0 && `, without ${drawn} ${drawn === 1 ? "draw" : "draws"}`}.{" "}
        {expected !== null && `Expected is what the decks and card levels on both sides say. ${VERDICT[clear]}`}
      </p>
      <h3>Won with your decks</h3>
      <ul className="against">
        {decks.slice(0, FIRST).map(({ deck, ...tally }) => {
          const key = deck.cards.join();
          return (
            <li key={key}>
              <button type="button" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                {/* The average of someone with one deck is that deck, so there is nothing to compare. */}
                <Row name={deckName(engine, deck)} tally={decks.length > 1 ? tally : { ...tally, expected: null }} />
              </button>
              {open === key && (
                <div>
                  <CardGrid>
                    {deck.cards.map((id) => (
                      <CardTile key={id} id={id} form={deck.forms[id]} />
                    ))}
                  </CardGrid>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <h3>Won against win conditions</h3>
      <ul className="against">
        {shown.map(({ card, ...tally }) => (
          <li key={card}>
            <Link prefetch={false} href={cardPath(card, mode)}>
              <Row name={engine.cardName(card)} tally={tally} />
            </Link>
          </li>
        ))}
      </ul>
      {against.length > FIRST && (
        <button className="button wide" type="button" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show only what you met most" : `Show all ${against.length} win conditions`}
        </button>
      )}
      <p className="note">
        {expected !== null &&
          `In these lists expected also counts how well you do on average. ${
            [...decks, ...against].some((t) => t.clear) ? "Only green and red are more than luck." : "None of these differences is more than luck could do."
          } `}
        The game only shows your last few dozen battles. This device keeps the newest {whole(MOST_KEPT)} it has seen, so open the app now and then.
      </p>
    </>
  );
}

/** How the player really did, over all battles this device has seen. */
export function Results() {
  const app = useApp();
  const played = usePlayed();
  const [chosen, setChosen] = useState<GameMode | null>(null);
  const modes = GAME_MODE_NAMES.filter(([m]) => played.some((b) => b.mode === m && b.mine.crowns !== b.theirs.crowns));
  const mode = [chosen, app.mode].find((m) => modes.some(([x]) => x === m)) ?? modes[0]?.[0];
  if (!mode) return null;
  return (
    <section>
      <h2>Your results</h2>
      {modes.length > 1 && <Choice label="Mode of your results" value={mode} options={modes} onChange={setChosen} />}
      <InMode key={mode} mode={mode} />
    </section>
  );
}
