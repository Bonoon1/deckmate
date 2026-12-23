"use client";

import { useState } from "react";
import { TEXT } from "@/chat/text";
import { deckLink, onlyIn, type BuiltTeam, type CardId, type Deck, type DeckMetrics, type Side, type TeamRule } from "@/engine";
import { deckName } from "@/lib/app";
import { saveTeam, sameDeck, useApp, useAppState } from "@/lib/store";
import { CardGrid, CardTile } from "./CardTile";

const BROKEN: Record<TeamRule, string> = {
  "big-spell": "Neither deck has a big spell.",
  building: "Neither deck has a building.",
  "shared-cards": "The decks share more than one card.",
  "shared-win-condition": "Both decks have the same win condition.",
};

/** The link has to end up on another phone, so it goes through the share sheet, or is copied where there is none. */
async function send(cards: readonly CardId[]): Promise<string> {
  const url = deckLink(cards);
  try {
    if (matchMedia("(pointer: coarse)").matches && navigator.share) {
      await navigator.share({ url });
      return "";
    }
    await navigator.clipboard.writeText(url);
    return "Deck link copied.";
  } catch (e) {
    return e instanceof DOMException && e.name === "AbortError" ? "" : "The link could not be shared. Open the deck and share it from the game.";
  }
}

const figures = (m: DeckMetrics) => `Elixir ${m.averageElixir.toFixed(2)}, cycle ${m.cycle}, attack/defence ${m.attackDefence.toFixed(0)}`;

/** Two decks that play together, with what one brings that the other lacks. */
export function TeamCard({ team, partner = "Your partner", title, onKeep }: {
  team: BuiltTeam;
  partner?: string;
  /** Leave out where the name already stands above it. */
  title?: string;
  /** Lets the player hold on to one of the decks and look for another one next to it. */
  onKeep?: (side: Side) => void;
}) {
  const app = useApp();
  const { engine } = app;
  const [note, setNote] = useState("");
  const decks = [team.decks[0].deck, team.decks[1].deck] as const;
  const names = decks.map((d) => deckName(engine, d));
  const saved = useAppState()?.saved.teams.some(({ decks: [a, b] }) => sameDeck(a, decks[0]) && sameDeck(b, decks[1])) ?? false;
  const shared = decks[0].cards.filter((id) => decks[1].cards.includes(id));

  const brings = (one: Deck, other: Deck) =>
    onlyIn(one.cards, other.cards, engine.catalog)
      .map(({ role, cards }) => `${TEXT.en.roles([role])} (${cards.map(engine.cardName).join(", ")})`)
      .join("; ");
  const only = [brings(decks[0], decks[1]), brings(decks[1], decks[0])];

  const deck = (side: Side) => (
    <section className="team-deck">
      <h3>
        {side ? partner : "You"}: {names[side]}
      </h3>
      <CardGrid>
        {decks[side].cards.map((id) => (
          <CardTile key={id} id={id} form={decks[side].forms[id]} />
        ))}
      </CardGrid>
      <p className="note">{figures(team.decks[side].metrics)}</p>
      <div className="deck-actions">
        {side ? (
          <button className="button primary" type="button" onClick={async () => setNote(await send(decks[1].cards))}>
            Send deck link
          </button>
        ) : (
          <a className="button primary" href={deckLink(decks[0].cards)} target="_blank" rel="noreferrer">
            Open in Clash Royale
          </a>
        )}
        {onKeep && (
          <button className="button" type="button" onClick={() => onKeep(side)}>
            Keep this deck
          </button>
        )}
      </div>
      {side === 1 && (
        <p className="note" role="status">
          {note}
        </p>
      )}
    </section>
  );

  return (
    <article className="deck team">
      {title && (
        <header className="deck-head">
          <h2>{title}</h2>
        </header>
      )}
      {team.winRate === null ? (
        <p className="note">No win rate: there are no recent 2v2 battles to score this team against.</p>
      ) : (
        <p className="team-rate">
          <strong>{team.winRate.toFixed(1)}%</strong> predicted win rate together
        </p>
      )}
      {team.broken.length > 0 && (
        <div className="issues">
          <ul>
            {team.broken.map((rule) => (
              <li key={rule}>{BROKEN[rule]}</li>
            ))}
          </ul>
        </div>
      )}
      <ul className="plain">
        {only[0] && <li>Only you bring: {only[0]}.</li>}
        {only[1] && (
          <li>
            Only {partner === "Your partner" ? "your partner" : partner} brings: {only[1]}.
          </li>
        )}
        <li>{shared.length ? `Both decks have ${shared.map(engine.cardName).join(", ")}.` : "The decks share no card."}</li>
      </ul>
      {deck(0)}
      {deck(1)}
      <button className="button" type="button" disabled={saved} onClick={() => saveTeam(names.join(" and "), decks)}>
        {saved ? "Team saved" : "Save team"}
      </button>
      <p className="note">Check the Evolutions, Heroes and Tower Troops in the game.</p>
    </article>
  );
}
