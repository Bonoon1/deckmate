"use client";

import { useState } from "react";
import { DECK_SIZE, DUO_LEVEL, type Deck, type KeptDeck, type Side } from "@/engine";
import { deckName, myDecks } from "@/lib/app";
import { linkedDeck, partnerDeck, type Partner } from "@/lib/duo";
import { percent, whole } from "@/lib/format";
import { forgetPartner, isStale, lookUpPartner, useApp, useAppState } from "@/lib/store";
import { useJob } from "@/lib/useJob";
import { Choice } from "./Choice";
import { LinkForm, Rows } from "./DeckSource";
import { PreferencesLink } from "./PreferencesLink";
import { Refresh } from "./Refresh";
import { TagForm } from "./TagForm";
import { TeamCard } from "./TeamCard";

const DAY = 24 * 3600_000;
/** New cards come slowly, so a partner is only fetched again without asking after a day. */
const isOld = (fetchedAt: string) => !(Date.now() - Date.parse(fetchedAt) < DAY);

const LABEL = "Partner's player tag";

function PartnerBox({ partner }: { partner: Partner }) {
  const [changing, setChanging] = useState<"partner" | "pin" | null>(null);
  const { name, tag } = partner.player;
  // The 2v2 battles come along with a partner, so without them it is worth asking sooner.
  const complete = !!useApp().stats?.duo?.teams.length;
  return (
    <section className="partner">
      <h2>You play with {name}</h2>
      <Refresh key={tag} tag={tag} fetchedAt={partner.fetchedAt} find={lookUpPartner} old={complete ? isOld : isStale} onLocked={() => setChanging("pin")} />
      {changing ? (
        <div className="own-tag">
          <TagForm
            key={changing}
            intro={changing === "pin" ? "Live data is locked again on this device." : "Enter the tag of someone else. It replaces your partner here."}
            label={LABEL}
            find={lookUpPartner}
            locked={changing === "pin" ? tag : undefined}
            onDone={() => setChanging(null)}
          />
        </div>
      ) : (
        <div className="deck-actions">
          <button className="button small" type="button" onClick={() => setChanging("partner")}>
            Change partner
          </button>
          <button className="button small" type="button" onClick={forgetPartner}>
            Remove
          </button>
        </div>
      )}
    </section>
  );
}

/** Which deck stays, for whoever already has a favourite. */
function KeepDeck({ side, partner, onDeck }: { side: Side; partner: Partner; onDeck: (deck: Deck) => void }) {
  const app = useApp();
  const state = useAppState();
  const theirs = partnerDeck(partner);
  const options = side
    ? theirs.cards.length === DECK_SIZE
      ? [{ name: "Their current deck", deck: theirs }]
      : []
    : myDecks(app, state?.saved.decks ?? []);
  const [short, setShort] = useState(false);
  return (
    <section className="results">
      <h2>{side ? `Which deck does ${partner.player.name} keep?` : "Which deck do you keep?"}</h2>
      <Rows rows={options.map(({ name, deck }) => ({ key: deck.cards.join(), title: name, detail: deckName(app.engine, deck), onTap: () => onDeck(deck) }))} />
      <LinkForm
        onDeck={(cards) => {
          setShort(cards.length < DECK_SIZE);
          if (cards.length === DECK_SIZE) onDeck(linkedDeck(app, side ? partner.player : app.player, cards));
        }}
      />
      {short && (
        <p className="error" role="alert">
          This link has fewer than {DECK_SIZE} cards.
        </p>
      )}
    </section>
  );
}

function Sureness() {
  const { training, predictions } = useApp();
  // The check is about the model, so it says nothing while there are only estimates.
  const check = predictions === "model" ? training?.duo : null;
  const proven = check?.rules.filter((r) => r.confirmed).length ?? 0;
  return (
    <section>
      <h2>How sure is this?</h2>
      <ul className="plain">
        <li>
          The predictions were learned from 1v1 battles.
          {check && ` In ${whole(check.battles)} collected 2v2 battles the favourite team won ${percent(check.accuracy, 1)} of the time, against 50% for guessing.`}{" "}
          The app looks for the highest prediction, so expect less in real games.
        </li>
        <li>
          The app gives every team a building and a big spell, at most one shared card, and never the same win condition twice.{" "}
          {check && proven === check.rules.length
            ? "Collected battles confirm that such teams win more."
            : proven
              ? `Collected battles confirm ${proven} of the ${check!.rules.length} rules it was tested on.`
              : "These are rules of thumb: the collected battles do not prove yet that they win more."}
        </li>
        <li>How well two people play together is not in these figures, and it probably matters more than the decks.</li>
      </ul>
    </section>
  );
}

function Teams({ partner }: { partner: Partner }) {
  const app = useApp();
  const [side, setSide] = useState<Side | -1>(-1);
  const [deck, setDeck] = useState<Deck | null>(null);
  const kept: KeptDeck | null = side === -1 || !deck ? null : { side, deck };
  const { cards, arena } = partner.player;
  const waiting = side !== -1 && !deck;
  const result = useJob<"duo">(app, waiting ? null : { type: "duo", partner: { cards, arena }, kept });
  const { name } = partner.player;
  const duo = app.stats?.duo;
  const choose = (next: Side | -1, chosen: Deck | null = null) => {
    setSide(next);
    setDeck(chosen);
  };
  const results = () => {
    if (!result)
      return (
        <p className="loading" role="status">
          Building two decks that belong together…
        </p>
      );
    if (result === "no-battles")
      return (
        <p className="banner">
          This device has no recent 2v2 battles to score a team against. Tap Refresh for the newest ones; they are collected twice
          a day. If this stays, the game may not have 2v2 right now.
        </p>
      );
    if ("short" in result && app.settings.popular)
      return <p className="banner">{result.short ? `The cards of ${name}` : "Your cards"} make no popular deck yet. Choose All decks to let the app make one.</p>;
    if ("short" in result)
      return (
        <p className="banner">
          {result.short ? `The cards of ${name}` : "Your cards"} cannot make a valid deck yet. A deck needs a win condition, a damage
          spell, 2 cards that hit air, and special cards that fit the slots.
        </p>
      );
    return (
      <>
        <p className="note">
          Scored against {whole(duo!.teams.length)} teams from {whole(duo!.recent)} battles of the last {duo!.days} days.{" "}
          {duo!.level === null
            ? "In those battles card levels differed, and these figures do not count that."
            : `In 2v2 every card plays at level ${duo!.level}, so only the cards and forms you both own count.`}
        </p>
        {result.teams.map((team, i) => (
          <TeamCard
            key={team.decks.map((d) => d.deck.cards.join()).join("|")}
            team={team}
            partner={name}
            title={i ? "Another team" : "Best team"}
            onKeep={(at) => {
              choose(at, team.decks[at].deck);
              scrollTo({ top: 0 });
            }}
          />
        ))}
      </>
    );
  };
  return (
    <>
      <PartnerBox partner={partner} />
      <PreferencesLink />
      <p className="note">Your preferences count for both decks.</p>
      <div>
        <Choice label="What to look for" value={side} options={[[-1, "Both new"], [0, "Keep mine"], [1, "Keep theirs"]]} onChange={(next) => choose(next)} />
        {side !== -1 && deck && (
          <p>
            {side ? `${name} keeps` : "You keep"} <strong>{deckName(app.engine, deck)}</strong>.{" "}
            <button className="button small" type="button" onClick={() => setDeck(null)}>
              Another deck
            </button>
          </p>
        )}
      </div>
      {side !== -1 && !deck ? <KeepDeck key={side} side={side} partner={partner} onDeck={setDeck} /> : results()}
      <Sureness />
    </>
  );
}

export function DuoTeams() {
  const partner = useAppState()?.partner;
  if (partner) return <Teams key={partner.player.tag} partner={partner} />;
  return (
    <>
      <TagForm
        intro="Who do you play 2v2 with? The app builds two decks that belong together: one from your cards and one from theirs. The tag and the cards stay on this device."
        label={LABEL}
        find={lookUpPartner}
      />
      <p className="note">Your partner finds the tag under their name in the game. In 2v2 every card plays at level {DUO_LEVEL}, so low cards are no problem.</p>
    </>
  );
}
