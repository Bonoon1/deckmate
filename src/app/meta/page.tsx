"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { cardPath, CardLink, CardMode } from "@/components/CardLink";
import { CardPicker } from "@/components/CardPicker";
import { Choice } from "@/components/Choice";
import { DeckCard } from "@/components/DeckCard";
import { NeedPlayer, Page } from "@/components/Shell";
import { When } from "@/components/When";
import type { DeckStat, GameMode, ModeStats, PeriodStats } from "@/engine";
import { deckName } from "@/lib/app";
import { percent, whole } from "@/lib/format";
import { useApp, useAppState } from "@/lib/store";

const MODES: [GameMode, string][] = [["ranked", "Ranked"], ["ladder", "Trophy Road"]];
const SORTS: ["use" | "win", string][] = [["use", "Most used"], ["win", "Win rate"]];
const periodName = (days: number) => (days === 1 ? "1 day" : `${days} days`);
/** Below this a win rate is mostly luck, so it is left out of that ranking. */
const MIN_USES = 50;

function PopularDeck({ deck, battles }: { deck: DeckStat; battles: number }) {
  const { engine } = useApp();
  const shape = { cards: deck.cards, forms: deck.forms };
  const facts = `${percent(deck.wins, deck.games)} won, ${whole(deck.games)} games${deck.players ? ` by ${whole(deck.players)} players` : ""}, ${percent(deck.games, 2 * battles)} of decks`;
  return (
    <li>
      <DeckCard deck={shape} title={deckName(engine, shape)} facts={facts} folded />
    </li>
  );
}

function CardTable({ period, mode }: { period: PeriodStats; mode: GameMode }) {
  const { engine } = useApp();
  const [sort, setSort] = useState<"use" | "win">("use");
  const [all, setAll] = useState(false);
  const rows = period.cards
    .filter(([, uses]) => sort === "use" || uses >= MIN_USES)
    .sort((a, b) => (sort === "use" ? b[1] - a[1] : b[2] / b[1] - a[2] / a[1]) || a[0] - b[0]);
  const shown = all ? rows : rows.slice(0, 15);
  return (
    <>
      <Choice label="Order" value={sort} options={SORTS} onChange={setSort} />
      {rows.length ? (
        <table className="card-table">
          <thead>
            <tr>
              <th scope="col">Card</th>
              <th scope="col">In decks</th>
              <th scope="col">Won</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(([id, uses, wins]) => (
              <tr key={id}>
                <th scope="row">
                  <CardLink id={id} mode={mode}>{engine.cardName(id)}</CardLink>
                </th>
                <td>{percent(uses, 2 * period.battles)}</td>
                <td>{uses >= MIN_USES ? percent(wins, uses) : "too few"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="note">No card has been played at least {MIN_USES} times in this period.</p>
      )}
      {rows.length > 15 && (
        <button className="button wide" type="button" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer cards" : `Show all ${rows.length} cards`}
        </button>
      )}
    </>
  );
}

function Mode({ stats, mode }: { stats: ModeStats; mode: GameMode }) {
  const router = useRouter();
  const [days, setDays] = useState(7);
  const { periods, decks } = stats;
  // The chosen period can be missing as long as collecting has not run that long.
  const period = periods.find((p) => p.days === days) ?? periods.at(-1);
  if (!period) return <p className="note">No battles in this mode yet.</p>;
  return (
    <>
      <section>
        <h2>Popular decks</h2>
        <p className="note">
          From {whole(stats.battles)} battles, {stats.from && <When date={new Date(stats.from)} />} to{" "}
          {stats.to && <When date={new Date(stats.to)} />}. Tap a card to see what goes with it and what beats it.
          {decks[0]?.players !== undefined && " The deck most people play comes first; someone who plays it on two days counts twice."}
        </p>
        {decks.length ? (
          <ul className="deck-list">
            {decks.slice(0, 12).map((d) => (
              <PopularDeck key={d.cards.join()} deck={d} battles={stats.battles} />
            ))}
          </ul>
        ) : (
          <p className="note">No deck has been played often enough yet.</p>
        )}
      </section>
      <section>
        <h2>Cards</h2>
        <p className="note">Tap a card for its best partners, its counters and decks with it.</p>
        <details className="load">
          <summary>Find a card</summary>
          <div>
            <CardPicker verb="Open" taken={[]} onPick={(id) => router.push(cardPath(id, mode))} />
          </div>
        </details>
        {periods.length > 1 && (
          <Choice
            label="Period"
            value={period.days}
            options={periods.map((p) => [p.days, periodName(p.days)] as const)}
            onChange={setDays}
          />
        )}
        <p className="note">
          Last {periodName(period.days)}: {whole(period.battles)} battles.
          {periods.length < 3 && " Longer periods appear once collecting has run that long."}
        </p>
        <CardTable key={period.days} period={period} mode={mode} />
      </section>
    </>
  );
}

function Collected() {
  const { stats, mode: own } = useApp();
  const [mode, setMode] = useState<GameMode>(own);
  if (!stats)
    return <p>The collected battles could not be read, or there are none yet. Tap Refresh on the Player screen to try again.</p>;
  return (
    <>
      <p>
        These are counts of real battles, but only the ones this app collected: top players and their opponents, and clan
        members at every height. They cover all heights together.
      </p>
      <Choice label="Game mode" value={mode} options={MODES} onChange={setMode} />
      <CardMode value={mode}>
        <Mode key={mode} stats={stats.modes[mode]} mode={mode} />
      </CardMode>
      <p className="note">
        Updated <When date={new Date(stats.updatedAt)} />.
      </p>
      <Link className="button wide" href="/model">
        How good are the predictions?
      </Link>
    </>
  );
}

export default function MetaPage() {
  const state = useAppState();
  return (
    <Page title="Meta">
      {!state ? null : !state.player ? <NeedPlayer reason="The collected battles open together with your player." /> : <Collected />}
    </Page>
  );
}
