"use client";

import Link from "next/link";
import { useState } from "react";
import { CardGrid, CardTile } from "@/components/CardTile";
import { DeckCard } from "@/components/DeckCard";
import { Page } from "@/components/Shell";
import { collection, engine, playedDeck } from "@/lib/app";
import { sampleBattles, samplePlayer } from "@/lib/sample";
import { update, useAppState } from "@/lib/store";
import { parseTag } from "@/lib/tag";

const MODES: Record<string, string> = { pathOfLegend: "Ranked", PvP: "Trophy Road" };
const cards = [...collection.values()].sort(
  (a, b) => b.level - a.level || engine.cardName(a.id).localeCompare(engine.cardName(b.id)),
);

/** API times look like 20261221T204000.000Z. */
function battleDate(time: string) {
  const iso = time.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)/, "$1-$2-$3T$4:$5:$6");
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function TagForm() {
  const [tag, setTag] = useState("");
  const [error, setError] = useState("");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseTag(tag);
    if (!parsed) {
      setError("That is not a player tag. A tag uses only 0, 2, 8, 9 and the letters P Y L Q G R J C U V.");
      return;
    }
    update(() => ({ player: "sample", typedTag: parsed }));
  };
  return (
    <form className="tag-form" onSubmit={submit}>
      <p>Enter your player tag to see your cards and get decks you can play. You find it under your name in the game.</p>
      <label htmlFor="tag">Player tag</label>
      <input
        id="tag"
        value={tag}
        onChange={(e) => {
          setTag(e.target.value);
          setError("");
        }}
        placeholder="#2PYLQ0GR"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        aria-invalid={!!error}
        aria-describedby="tag-error"
      />
      <p id="tag-error" className="error" role="alert">
        {error}
      </p>
      <button className="button primary" type="submit">
        Look up player
      </button>
      <button className="button" type="button" onClick={() => update(() => ({ player: "sample", typedTag: null }))}>
        Use the sample player
      </button>
    </form>
  );
}

function Battles() {
  return (
    <section>
      <h2>Recent battles</h2>
      <ul className="battles">
        {sampleBattles.map((b) => {
          const [me, other] = [b.team[0]!, b.opponent[0]!];
          const result = me.crowns > other.crowns ? "Win" : me.crowns < other.crowns ? "Loss" : "Draw";
          return (
            <li key={b.battleTime}>
              <details>
                <summary>
                  <span className={`result ${result.toLowerCase()}`}>{result}</span>
                  <span className="battle-main">
                    {other.name}
                    <small>
                      {MODES[b.type] ?? b.type}, {battleDate(b.battleTime)}
                    </small>
                  </span>
                  <span className="crowns">
                    {me.crowns}–{other.crowns}
                  </span>
                </summary>
                {[me, other].map((side) => {
                  const deck = playedDeck(side.cards);
                  return (
                    <div key={side.name}>
                      <h3>{side.name}</h3>
                      <CardGrid>
                        {deck.cards.map((id) => (
                          <CardTile key={id} id={id} form={deck.forms[id]} />
                        ))}
                      </CardGrid>
                    </div>
                  );
                })}
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Profile({ typedTag }: { typedTag: string | null }) {
  const [all, setAll] = useState(false);
  const shown = all ? cards : cards.slice(0, 12);
  return (
    <>
      {typedTag && (
        <p className="banner">
          {typedTag} looks like a real tag, but live data is not connected yet. You are looking at a made-up sample player,
          not your own account.
        </p>
      )}
      <dl className="profile">
        <div>
          <dt>Trophies</dt>
          <dd>{samplePlayer.trophies.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>Best</dt>
          <dd>{samplePlayer.bestTrophies.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>Cards</dt>
          <dd>
            {collection.size} of {engine.catalog.size}
          </dd>
        </div>
      </dl>
      <p className="note">
        {samplePlayer.arena.name}. Tower Troop: {samplePlayer.supportCards.map((c) => c.name).join(", ")}.
      </p>
      <section>
        <h2>Current deck</h2>
        <DeckCard deck={playedDeck(samplePlayer.currentDeck)} title="In use now" own />
      </section>
      <section>
        <h2>Cards</h2>
        <CardGrid>
          {shown.map((c) => (
            <CardTile key={c.id} id={c.id} level={c.level} unlocked={c.forms} />
          ))}
        </CardGrid>
        <button className="button wide" type="button" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer cards" : `Show all ${cards.length} cards`}
        </button>
      </section>
      <Battles />
      <button className="button wide" type="button" onClick={() => update(() => ({ player: null, typedTag: null }))}>
        Change player
      </button>
    </>
  );
}

export default function PlayerPage() {
  const state = useAppState();
  const ready = state?.player === "sample";
  return (
    <Page
      title={ready ? samplePlayer.name : "Your player"}
      action={
        ready && (
          <Link className="button primary" href="/decks">
            Get decks for these cards
          </Link>
        )
      }
    >
      {state && (ready ? <Profile typedTag={state.typedTag} /> : <TagForm />)}
    </Page>
  );
}
