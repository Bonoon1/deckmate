"use client";

import { useState } from "react";
import { DeckCard } from "@/components/DeckCard";
import { Page } from "@/components/Shell";
import { When } from "@/components/When";
import type { DeckStat, GameMode, ModeStats, PeriodStats } from "@/engine";
import { deckName } from "@/lib/app";
import { percent, whole } from "@/lib/format";
import { useApp } from "@/lib/store";

const MODES: [GameMode, string][] = [["ranked", "Ranked"], ["ladder", "Trophy Road"]];
const SORTS: ["use" | "win", string][] = [["use", "Most used"], ["win", "Win rate"]];
const periodName = (days: number) => (days === 1 ? "1 day" : `${days} days`);
/** Below this a win rate is mostly luck, so it is left out of that ranking. */
const MIN_USES = 50;

function Choice<T extends string | number>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="choice" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

function PopularDeck({ deck, battles }: { deck: DeckStat; battles: number }) {
  const { engine } = useApp();
  const [open, setOpen] = useState(false);
  const shape = { cards: deck.cards, forms: deck.forms };
  const name = deckName(engine, shape);
  return (
    <li className="saved-item">
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <span className="meta-deck">
            {name}
            <small>
              {percent(deck.wins, deck.games)} won, {whole(deck.games)} games, {percent(deck.games, 2 * battles)} of decks
            </small>
          </span>
        </summary>
        {open && <DeckCard deck={shape} title={name} />}
      </details>
    </li>
  );
}

function CardTable({ period }: { period: PeriodStats }) {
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
                <th scope="row">{engine.cardName(id)}</th>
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

function Mode({ stats }: { stats: ModeStats }) {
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
          {stats.to && <When date={new Date(stats.to)} />}.
        </p>
        {decks.length ? (
          <ul className="saved-list">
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
        <CardTable key={period.days} period={period} />
      </section>
    </>
  );
}

export default function MetaPage() {
  const { stats } = useApp();
  const [mode, setMode] = useState<GameMode>("ranked");
  return (
    <Page title="Meta">
      {stats ? (
        <>
          <p>
            {stats.sample
              ? "This is what the screen looks like with collected battles. Every number here is made up."
              : "These are counts of real battles, but only the ones this app collected: top players and their opponents in Ranked, and players around one starting point on Trophy Road."}
          </p>
          <Choice label="Game mode" value={mode} options={MODES} onChange={setMode} />
          <Mode key={mode} stats={stats.modes[mode]} />
          <p className="note">Updated <When date={new Date(stats.updatedAt)} />.</p>
        </>
      ) : (
        <p>No battles have been collected yet, so there is nothing real to show here.</p>
      )}
    </Page>
  );
}
