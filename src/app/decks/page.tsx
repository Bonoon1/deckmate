"use client";

import Link from "next/link";
import { useState } from "react";
import { TEXT } from "@/chat/text";
import { Choice } from "@/components/Choice";
import { DeckCard } from "@/components/DeckCard";
import { DuoTeams } from "@/components/DuoTeams";
import { HeightPicker } from "@/components/HeightPicker";
import { MoreDecks } from "@/components/MoreDecks";
import { PreferencesLink } from "@/components/PreferencesLink";
import { SeriesDecks } from "@/components/SeriesDecks";
import { NeedPlayer, Page } from "@/components/Shell";
import { CLEAR_GAIN, MAX_GAME_LEVEL, placeName, WAR_DECKS, type Suggestion } from "@/engine";
import { deckName, myDecks, opponentsNote, warApp } from "@/lib/app";
import { whole } from "@/lib/format";
import { update, useApp, useAppState, type DeckTab } from "@/lib/store";
import { useJob } from "@/lib/useJob";

const TABS: [DeckTab, string][] = [["you", "For you"], ["war", "Clan War"], ["series", "Crown Series"], ["duo", "2v2"], ["upgrades", "Upgrades"]];
const TITLES: Record<DeckTab, string> = { you: "Decks for you", war: "Clan War decks", series: "Crown Series decks", duo: "2v2 decks", upgrades: "Best upgrades" };
const t = TEXT.en;

const Working = ({ text }: { text: string }) => (
  <p className="loading" role="status">
    {text}
  </p>
);

function Decks({ decks, war }: { decks: readonly Suggestion[]; war?: boolean }) {
  const { engine } = useApp();
  return decks.map((d) => <DeckCard key={d.deck.cards.join()} deck={d.deck} title={d.name ?? deckName(engine, d.deck)} experimental={d.experimental} war={war} heading="h2" />);
}

function ForYou() {
  const app = useApp();
  const { popular } = app.settings;
  // Known decks are there at once, while putting new ones together takes a moment. With only popular decks there is nothing to wait for.
  const known = useJob<"known">(app, popular ? null : { type: "known" });
  const result = useJob<"recommend">(app, { type: "recommend" });
  const decks = result?.decks ?? known ?? [];
  return (
    <>
      <HeightPicker />
      <PreferencesLink />
      {!result && !decks.length ? (
        <Working text="Comparing decks from your cards…" />
      ) : (
        <>
          <p>
            {popular
              ? "The popular decks that fit your cards best, and that really differ from each other."
              : "Known decks come first. Decks marked Experimental were put together by the app, so their figures are less sure."}
          </p>
          <Decks decks={decks} />
          {!result && <Working text="Putting two new decks together from your cards…" />}
          {result?.notes.map((n) => (
            <p key={n} className="banner">
              {n}
            </p>
          ))}
          {result && <MoreDecks first={result.decks} />}
        </>
      )}
    </>
  );
}

const fewPopular = (found: number) =>
  `You can make ${found ? `only ${found} popular ${found === 1 ? "deck" : "decks"} without a shared card` : "no popular deck"}, and a Clan War needs ${WAR_DECKS}. Choose All decks to let the app make all of them.`;

function War() {
  const app = useApp();
  const result = useJob<"war">(app, { type: "war" });
  const war = warApp(app);
  const { popular } = app.settings;
  return (
    <>
      <div className="height">
        <p className="place">
          You have <strong>{placeName(war.place)}</strong>
        </p>
        <p className="note">
          In a Clan War you mostly meet players with about as many trophies as you, whatever league their clan is in. That is
          why your own trophies count here, and not the medals of your clan. {opponentsNote(war)}
        </p>
      </div>
      <PreferencesLink />
      {!result ? (
        <Working text={popular ? "Looking for four popular decks…" : "Building four decks from your cards…"} />
      ) : "short" in result ? (
        <div className="banner">
          <p>{t.warShort}</p>
          <ul className="plain">
            {result.short.map((s) => (
              <li key={s.need}>{t.shortage(s)}</li>
            ))}
          </ul>
          {result.withoutExcluded && <p>{t.warExcluded}</p>}
        </div>
      ) : (
        <>
          {result.decks.length < WAR_DECKS && <p className="banner">{fewPopular(result.decks.length)}</p>}
          <p>
            {popular ? "Popular decks" : "Four decks"} without a shared card, chosen to be as strong as possible together. A Clan
            War uses your own card levels, so cards that are far behind are only used when there is nothing better.
          </p>
          <p className="note">
            No Clan War battles are collected, so the figures are against Trophy Road decks. In a Clan War everyone needs four
            different decks, so you will also meet less popular ones. The game also looks at how well you do in Clan Wars, but
            Supercell does not say how much.
          </p>
          <Decks decks={result.decks} war />
        </>
      )}
    </>
  );
}

/** Why the app does not say what to upgrade. */
function noAdvice({ predictions, training, engine }: ReturnType<typeof useApp>): string {
  if (predictions !== "model") return "There is no tested model in use yet, so the app cannot tell what a level is worth.";
  const levels = training?.evaluation?.levels ?? engine.model.evaluation?.levels;
  if (!levels) return "The model in use was made before the app started to check what a level is worth. The next training run looks at that.";
  if (levels.reliable) return "The newest check of card levels went well, but the model it belongs to is not in use yet.";
  return levels.games < levels.needed
    ? `Only ${whole(levels.games)} of the newest battles had a real level difference, and at least ${whole(levels.needed)} are needed to check it.`
    : "The newest battles did not confirm what the model learned about card levels.";
}

const FIRST = 6;
function Upgrades() {
  const app = useApp();
  const state = useAppState();
  const [all, setAll] = useState(false);
  const decks = myDecks(app, state?.saved.decks ?? []);
  const found = app.search.upgrades(decks.map((d) => d.deck));
  if (!found)
    return (
      <>
        <p className="banner">
          No upgrade advice yet. {noAdvice(app)} Until then any advice would be a guess.
        </p>
        <Link className="button" href="/model">
          How good are the predictions?
        </Link>
      </>
    );
  if (!decks.length) return <p className="banner">{t.noOwnDeck}</p>;
  const shown = all ? found : found.slice(0, FIRST);
  return (
    <>
      <p>
        What one level more on one card adds to the win rate, on average over {decks.length === 1 ? "this deck" : `these ${decks.length} decks`}:{" "}
        {decks.map((d) => d.name).join(", ")}.{decks.length === 1 && " Save more decks to count them as well."}
      </p>
      {found.length ? (
        <section>
          <ul className="swaps upgrades">
            {shown.map((u) => (
              <li key={u.card}>
                <span>
                  {app.engine.cardName(u.card)}
                  <small>
                    Level {u.level} → {u.level + 1}
                    {decks.length > 1 && `, in ${u.used} of ${decks.length} decks`}
                  </small>
                </span>
                {u.mean < CLEAR_GAIN ? <small>No clear gain</small> : <strong className="win">+{u.mean.toFixed(1)}</strong>}
              </li>
            ))}
          </ul>
          {found.length > FIRST && (
            <button className="button wide" type="button" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show fewer cards" : `Show all ${found.length} cards`}
            </button>
          )}
        </section>
      ) : (
        <p className="banner">Every card in these decks is at level {MAX_GAME_LEVEL}, the highest there is.</p>
      )}
      <section>
        <h2>How sure is this?</h2>
        <ul className="plain">
          <li>
            {app.engine.model.cardLevels
              ? "A level is worth more on some cards than on others. That comes from the collected battles too."
              : "The model gives a level the same worth on every card."}{" "}
            A card that more of your decks use helps more, and between equals the lowest level comes first, because that upgrade usually costs least.
          </li>
          <li>The points come from battles between players with different levels. Those players can differ in skill as well, so see them as a rough guide.</li>
          <li>The win rate on a deck counts the levels you have now. Tap it to see what it would be at equal levels.</li>
        </ul>
      </section>
    </>
  );
}

export default function DecksPage() {
  const state = useAppState();
  const tab = state?.decks ?? "you";
  return (
    <Page title={TITLES[tab]}>
      {!state ? null : !state.player ? (
        <NeedPlayer reason="Decks are built from the cards a player owns." />
      ) : (
        <>
          <Choice label="Decks" value={tab} options={TABS} onChange={(decks) => update(() => ({ decks }))} />
          {tab === "you" ? <ForYou /> : tab === "war" ? <War /> : tab === "series" ? <SeriesDecks /> : tab === "duo" ? <DuoTeams /> : <Upgrades />}
        </>
      )}
    </Page>
  );
}
