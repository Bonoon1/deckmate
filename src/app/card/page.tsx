"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo } from "react";
import { TEXT } from "@/chat/text";
import { cardPath, CardLink, CardMode } from "@/components/CardLink";
import { CardGrid, CardTile } from "@/components/CardTile";
import { Choice } from "@/components/Choice";
import { DeckCard } from "@/components/DeckCard";
import { GAME_MODE_NAMES, MODE_NAMES } from "@/components/HeightPicker";
import { NeedPlayer, Page } from "@/components/Shell";
import {
  cardReport, GAME_MODES, MIN_CARD_GAMES, placeName, type Card, type CardEffect, type CardId, type CardReport, type DeckEffect, type GameMode,
} from "@/engine";
import { deckName, inMode, type App } from "@/lib/app";
import { percent, whole } from "@/lib/format";
import { useApp, useAppState } from "@/lib/store";

const share = (part: number) => percent(part, 1);
const signed = (points: number) => `${points < 0 ? "−" : "+"}${Math.abs(points).toFixed(1)}`;
/** With less than this behind a list, new battles can still change it a lot. */
const FEW_GAMES = 500;
const FEW_DECKS = 1000;

function Table({ label, head, rows }: { label: string; head: readonly string[]; rows: { key: string | number; name: React.ReactNode; cells: React.ReactNode[] }[] }) {
  return (
    <table className="card-table" aria-label={label}>
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <th scope="row">{r.name}</th>
            {r.cells.map((cell, i) => (
              <td key={i}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const Points = ({ value }: { value: number }) => <span className={value < 0 ? "loss" : "win"}>{signed(value)}</span>;

function Facts({ card, app }: { card: Card; app: App }) {
  const level = app.collection.get(card.id)?.level;
  const roles = card.roles.length ? TEXT.en.roles(card.roles) : "";
  return (
    <div className="card-head">
      <CardGrid>
        <CardTile id={card.id} still />
      </CardGrid>
      <div>
        <p>
          {card.elixir !== null && `${card.elixir} elixir, `}
          {card.rarity} {card.type}
        </p>
        <p className="note">{roles && `${roles[0]!.toUpperCase()}${roles.slice(1)}.`}</p>
        <p className="note">{level ? `You have it at level ${level}.` : "You do not have this card yet."}</p>
      </div>
    </div>
  );
}

function Use({ report: { use, around }, app }: { report: CardReport; app: App }) {
  if (!use) return <p className="banner">No battles in this mode have been collected yet, so nothing can be counted.</p>;
  return (
    <section>
      <h2>How it does</h2>
      <dl className="profile">
        <div>
          <dt>In decks</dt>
          <dd>{share(use.share)}</dd>
        </div>
        <div>
          <dt>Won</dt>
          <dd>{use.won ? `${use.won.rate.toFixed(1)}%` : "too few"}</dd>
        </div>
        <div>
          <dt>Games</dt>
          <dd>{whole(use.games)}</dd>
        </div>
      </dl>
      <p className="note">
        Counted in {whole(use.battles)} collected {MODE_NAMES[app.mode]} battles of the last {use.days === 1 ? "day" : `${use.days} days`}, at
        every height together.{" "}
        {use.won
          ? `The share that was won can be off by ${use.won.margin.toFixed(1)} points, and it also depends on who plays the card.`
          : `A win rate needs at least ${MIN_CARD_GAMES} games.`}
      </p>
      {around && app.opponents && (
        <p className="note">
          Around you it is in {share(around.share)} of {around.all ? "all decks" : "the popular decks"} ({app.opponents.range}, {whole(around.games)}{" "}
          {around.all ? "played decks" : "games with those decks"}).
        </p>
      )}
    </section>
  );
}

function Partners({ report: { partners, partnerGames, extras }, app, name }: { report: CardReport; app: App; name: string }) {
  const { mode, engine } = app;
  return (
    <section>
      <h2>Best partners</h2>
      {partners.length ? (
        <>
          <p className="note">
            Counted in {whole(partnerGames)} games with popular {MODE_NAMES[mode]} decks that hold {name}: the cards players put next to it often,
            and far more often than next to other cards.{partnerGames < FEW_GAMES && " That is little, so this can still change."}
          </p>
          <Table
            label="Best partners"
            head={["Card", "Together", "Than usual"]}
            rows={partners.map((p) => ({
              key: p.card,
              name: <CardLink id={p.card} mode={mode}>{engine.cardName(p.card)}</CardLink>,
              cells: [share(p.together), `${p.lift.toFixed(1)}×`],
            }))}
          />
        </>
      ) : (
        <p className="note">Too few popular decks hold {name} to say what belongs with it.</p>
      )}
      {!extras ? (
        app.predictions === "model" && (
          <p className="note">
            What two cards add to each other is small, and newer Ranked battles did not confirm it. So there is no figure for it here.
          </p>
        )
      ) : extras.length ? (
        <>
          <h3>Wins a little more with</h3>
          <p className="note">Predicted by the model: what the pair adds in points of win rate, on top of how strong both cards are.</p>
          <Table
            label="Wins a little more with"
            head={["Card", "In decks", "Points"]}
            rows={extras.map((e) => effectRow(e, app))}
          />
        </>
      ) : null}
    </section>
  );
}

const effectRow = ({ card, met, points }: CardEffect, { engine, mode }: App) => ({
  key: card,
  name: <CardLink id={card} mode={mode}>{engine.cardName(card)}</CardLink>,
  cells: [met === null ? "unknown" : share(met), <Points key="points" value={points} />],
});

function Against({ title, list, none, app }: { title: string; list: readonly CardEffect[]; none: string; app: App }) {
  return (
    <>
      <h3>{title}</h3>
      {list.length ? <Table label={title} head={["Card", "In decks", "Points"]} rows={list.map((e) => effectRow(e, app))} /> : <p className="note">{none}</p>}
    </>
  );
}

function Matchups({ report, app, name }: { report: CardReport; app: App; name: string }) {
  const { learned, counters, goodAgainst, hardDecks, easyDecks } = report;
  if (learned === null)
    return (
      <section>
        <h2>Against other cards</h2>
        <p className="note">There is no trained model in use yet, so the app cannot tell what one card does against another.</p>
      </section>
    );
  const decks = (list: readonly DeckEffect[]) => list.map((d) => ({ key: d.deck.cards.join(), name: d.name, cells: [<Points key="points" value={d.points} />] }));
  return (
    <section className="results">
      <h2>Against other cards</h2>
      <p className="note">
        {app.predictions === "sample" ? "From a made-up sample model" : "Predicted by the model"}, which learned from {whole(learned)} decks with {name}:
        the points of win rate it gains or loses when the other card is in the opponent&apos;s deck, on top of how strong both cards are. One card
        never decides a battle. &ldquo;In decks&rdquo; is counted and tells how often you meet the card.
        {learned < FEW_DECKS && " That is little for a card, so what is not clear yet is left out."}
      </p>
      <Against title="Best counters" list={counters} none={`The model is not sure about any card that beats ${name}.`} app={app} />
      <Against title="Good against" list={goodAgainst} none={`The model is not sure about any card that ${name} beats.`} app={app} />
      {hardDecks.length + easyDecks.length > 0 && app.opponents && (
        <>
          <h3>Popular decks around you</h3>
          <p className="note">What {name} alone adds against all the cards of a deck. These decks come from {app.opponents.range}.</p>
          <Table label="Popular decks around you" head={["Deck", "Points"]} rows={[...decks(hardDecks), ...decks(easyDecks.toReversed())]} />
        </>
      )}
    </section>
  );
}

function DecksWith({ report: { decks }, app, name }: { report: CardReport; app: App; name: string }) {
  return (
    <section>
      <h2>Popular decks with it</h2>
      {decks.length ? (
        <ul className="deck-list">
          {decks.map(({ deck, around }) => {
            const shape = { cards: deck.cards, forms: deck.forms };
            const won = deck.games >= MIN_CARD_GAMES ? `${percent(deck.wins, deck.games)} won, ` : "";
            const where = around && app.opponents ? app.opponents.range : "every height together";
            return (
              <li key={deck.cards.join()}>
                <DeckCard deck={shape} title={deckName(app.engine, shape)} facts={`${won}${whole(deck.games)} games${won ? "" : ", too few for a win rate"}. ${where[0]!.toUpperCase()}${where.slice(1)}`} folded />
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="note">None of the popular {MODE_NAMES[app.mode]} decks holds {name}.</p>
      )}
    </section>
  );
}

function Report({ card, wanted }: { card: Card; wanted: GameMode | undefined }) {
  const router = useRouter();
  const chosen = useApp();
  const mode = wanted ?? chosen.mode;
  const app = inMode(chosen, mode);
  const report = useMemo(() => cardReport(card.id, app), [card.id, app]);
  const back = () => (history.length > 1 ? router.back() : router.push("/meta"));
  return (
    <Page title={card.name}>
      <button className="button small back" type="button" onClick={back}>
        Back
      </button>
      <Facts card={card} app={app} />
      <div className="height">
        {/* Only the address changes, so this also works without a connection. */}
        <Choice label="Game mode" value={mode} options={GAME_MODE_NAMES} onChange={(next) => history.replaceState(null, "", cardPath(card.id, next))} />
        <p className="place">
          You are at <strong>{placeName(app.place)}</strong>
        </p>
      </div>
      <Use report={report} app={app} />
      <Partners report={report} app={app} name={card.name} />
      <Matchups report={report} app={app} name={card.name} />
      <CardMode value={mode}>
        <DecksWith report={report} app={app} name={card.name} />
      </CardMode>
    </Page>
  );
}

function Known({ id, mode }: { id: CardId; mode: GameMode | undefined }) {
  const card = useApp().engine.catalog.get(id);
  return card ? (
    <Report key={id} card={card} wanted={mode} />
  ) : (
    <Page title="Card">
      <div className="empty">
        <p>The app does not know this card.</p>
        <Link className="button primary" href="/meta">
          See all cards
        </Link>
      </div>
    </Page>
  );
}

function FromAddress() {
  const state = useAppState();
  const asked = useSearchParams();
  if (state?.player) return <Known id={Number(asked.get("id"))} mode={GAME_MODES.find((m) => m === asked.get("mode"))} />;
  return <Page title="Card">{state && <NeedPlayer reason="The figures of a card open together with your player." />}</Page>;
}

export default function CardPage() {
  // The address is only known on the device, because this page is made once for all cards.
  return (
    <Suspense fallback={<Page title="Card">{null}</Page>}>
      <FromAddress />
    </Suspense>
  );
}
