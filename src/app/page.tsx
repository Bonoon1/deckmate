"use client";

import Link from "next/link";
import { useState } from "react";
import { CardGrid, CardTile } from "@/components/CardTile";
import { DeckCard } from "@/components/DeckCard";
import { League } from "@/components/League";
import { Refresh } from "@/components/Refresh";
import { Results } from "@/components/Results";
import { Page } from "@/components/Shell";
import { TagForm } from "@/components/TagForm";
import { When } from "@/components/When";
import { DECK_SIZE } from "@/engine";
import { currentDeck, foresee, playedDeck, type Foresight } from "@/lib/app";
import { MODES, percent, readTime, whole } from "@/lib/format";
import type { ApiBattle, ApiBattleSide } from "@/lib/sample";
import { useApp, useAppState } from "@/lib/store";

const crowns = (side: ApiBattleSide[]) => side[0]!.crowns;
const names = (side: ApiBattleSide[]) => side.map((s) => s.name).join(" and ");

function Battle({ battle, foresight }: { battle: ApiBattle; foresight: Foresight | null }) {
  const { team, opponent } = battle;
  const [mine, theirs] = [crowns(team), crowns(opponent)];
  const result = mine > theirs ? "Win" : mine < theirs ? "Loss" : "Draw";
  const change = team[0]!.trophyChange;
  return (
    <li>
      <details>
        <summary>
          <span className={`result ${result.toLowerCase()}`}>{result}</span>
          <span className="battle-main">
            {names(opponent)}
            <small>
              {MODES[battle.type] ?? "Other mode"}, <When date={readTime(battle.battleTime)} />
              {change ? `, ${change > 0 ? "+" : "−"}${Math.abs(change)}` : ""}
            </small>
            {foresight && <small>Predicted {percent(foresight.chance, 100)} to win</small>}
          </span>
          <span className="crowns">
            {mine}–{theirs}
          </span>
        </summary>
        {foresight && !foresight.fair && (
          <p className="note">This battle may have been used to make the predictions, so it proves nothing about them.</p>
        )}
        {[...team, ...opponent].map((side, i) => {
          const deck = playedDeck(side.cards);
          return (
            <div key={i}>
              <h3>{side.name}</h3>
              {/* A duel lists the cards of all its rounds, and some modes show none. */}
              {deck.cards.length === DECK_SIZE ? (
                <CardGrid>
                  {deck.cards.map((id) => (
                    <CardTile key={id} id={id} form={deck.forms[id]} />
                  ))}
                </CardGrid>
              ) : (
                <p className="note">The game does not give one single deck for this battle.</p>
              )}
            </div>
          );
        })}
      </details>
    </li>
  );
}

/** Predicted against real, counted only over battles the predictions could not have learned from. */
function Tally({ foresights, levels }: { foresights: (Foresight | null)[]; levels: boolean }) {
  const shown = foresights.filter((f) => f !== null);
  if (!shown.length) return null;
  const fair = shown.filter((f) => f.fair && f.right !== null);
  return (
    <p className="note">
      {fair.length
        ? `The favourite won ${fair.filter((f) => f.right).length} of the ${fair.length} battles here that are newer than the predictions. That is too few to judge them by. `
        : "All battles here may have been used to make the predictions, so they do not test them. "}
      {levels ? "Predictions count the card levels of both players, but not how well they play." : "Predictions count both players and all card levels as equal."} <Link href="/model">How good are they?</Link>
    </p>
  );
}

/** The rest opens with a tap, so the cards below stay within reach. */
const FIRST_BATTLES = 6;
function Profile() {
  const app = useApp();
  const { player, collection, engine, battles } = app;
  const [all, setAll] = useState(false);
  const [allBattles, setAllBattles] = useState(false);
  const [changing, setChanging] = useState<"player" | "pin" | null>(null);
  const cards = [...collection.values()].sort(
    (a, b) => b.level - a.level || engine.cardName(a.id).localeCompare(engine.cardName(b.id)),
  );
  const shown = all ? cards : cards.slice(0, 12);
  const foresights = battles.map((b) => foresee(app, b));
  const tower = player.supportCards[0]?.name;
  return (
    <>
      {app.fetchedAt && <Refresh key={player.tag} tag={player.tag} fetchedAt={app.fetchedAt} onLocked={() => setChanging("pin")} />}
      {changing ? (
        <section className="own-tag">
          <TagForm
            key={changing}
            intro={changing === "pin" ? "Live data is locked again on this device." : "Enter another player tag. It replaces the player you see now."}
            locked={changing === "pin" ? player.tag : undefined}
            onDone={() => setChanging(null)}
          />
        </section>
      ) : (
        <button className="button small change" type="button" onClick={() => setChanging("player")}>
          Change player
        </button>
      )}
      <dl className="profile">
        <div>
          <dt>Trophies</dt>
          <dd>{whole(player.trophies)}</dd>
        </div>
        <div>
          <dt>Best</dt>
          <dd>{whole(player.bestTrophies)}</dd>
        </div>
        <div>
          <dt>Cards</dt>
          <dd>
            {collection.size} of {engine.catalog.size}
          </dd>
        </div>
      </dl>
      <p className="note">
        {player.arena.name}.{tower && ` Tower Troop: ${tower}.`}
      </p>
      <League />
      <section>
        <h2>Current deck</h2>
        {player.currentDeck.length ? (
          <DeckCard deck={currentDeck(app)} title="In use now" own />
        ) : (
          <p className="note">The game gives no current deck for this player.</p>
        )}
      </section>
      <Results />
      <section>
        <h2>Recent battles</h2>
        {battles.length ? (
          <>
            <Tally foresights={foresights} levels={engine.model.levelWeight !== null} />
            <ul className="battles">
              {(allBattles ? battles : battles.slice(0, FIRST_BATTLES)).map((b, i) => (
                <Battle key={`${b.battleTime}-${i}`} battle={b} foresight={foresights[i]!} />
              ))}
            </ul>
            {battles.length > FIRST_BATTLES && (
              <button className="button wide" type="button" aria-expanded={allBattles} onClick={() => setAllBattles(!allBattles)}>
                {allBattles ? "Show fewer battles" : `Show all ${battles.length} battles`}
              </button>
            )}
          </>
        ) : (
          <p className="note">No recent battles. The game only keeps the last few dozen.</p>
        )}
      </section>
      <section>
        <h2>Cards</h2>
        <CardGrid>
          {shown.map((c) => (
            <CardTile key={c.id} id={c.id} level={c.level} unlocked={c.forms} />
          ))}
        </CardGrid>
        {cards.length > 12 && (
          <button className="button wide" type="button" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer cards" : `Show all ${cards.length} cards`}
          </button>
        )}
      </section>
    </>
  );
}

function KnownPlayer() {
  const { player } = useApp();
  return (
    <Page
      title={player.name}
      action={
        <Link className="button primary" href="/decks">
          Get decks for these cards
        </Link>
      }
    >
      <Profile />
    </Page>
  );
}

export default function PlayerPage() {
  const state = useAppState();
  return state?.player ? <KnownPlayer /> : <Page title="Your player">{state && <TagForm />}</Page>;
}
