"use client";

import { useMemo } from "react";
import { TEXT } from "@/chat/text";
import { deckLink, MAX_GAME_LEVEL, SERIES_DECKS, SERIES_LEAGUES, SERIES_TROPHIES, type Search, type SeriesDecks as Count, type Suggestion } from "@/engine";
import { deckName, seriesApp, seriesSearch } from "@/lib/app";
import { whole } from "@/lib/format";
import { sameDeck, saveDeck, update, useApp, useAppState, type Series } from "@/lib/store";
import { useJob } from "@/lib/useJob";
import { CardGrid, CardTile } from "./CardTile";
import { Choice } from "./Choice";
import { predictionSource } from "./DeckCard";
import { MODE_NAMES } from "./HeightPicker";
import { PreferencesLink } from "./PreferencesLink";

const t = TEXT.en;
const WORDS = ["No", "One", "Two", "Three", "Four"] as const;
/** The least the game takes. */
const ENOUGH = Math.min(...SERIES_DECKS);
const COUNTS = SERIES_DECKS.map((n) => [n, `${n} decks`] as const);

/** One deck with the levels as they count in the league, which the normal deck card does not know about. */
function SeriesDeck({ deck, metrics, title, experimental, cap, search }: Suggestion & { title: string; cap: number; search: Search }) {
  const { engine, collection } = useApp();
  const level = (id: number) => Math.min(collection.get(id)?.level ?? 0, cap);
  const low = deck.cards.filter(search.tooLow);
  const saved = useAppState()?.saved.decks.some((d) => sameDeck(d.deck, deck)) ?? false;
  return (
    <article className="deck">
      <header className="deck-head">
        <h2>{title}</h2>
        {experimental && <span className="tag">Experimental</span>}
      </header>
      <CardGrid>
        {deck.cards.map((id) => (
          <CardTile key={id} id={id} form={deck.forms[id]} level={level(id)} />
        ))}
      </CardGrid>
      {low.length > 0 && (
        <p className="issues">
          {low.map((id) => `${engine.cardName(id)} (level ${level(id)})`).join(", ")} {low.length === 1 ? "is" : "are"} far
          behind your best cards here. The win rate does not count that, so upgrade first.
        </p>
      )}
      <dl className="profile">
        <div>
          <dt>Win rate</dt>
          <dd>{metrics.winRate.toFixed(1)}%</dd>
        </div>
        <div>
          <dt>Elixir</dt>
          <dd>{metrics.averageElixir.toFixed(2)}</dd>
        </div>
        <div>
          <dt>Cycle</dt>
          <dd>{metrics.cycle}</dd>
        </div>
      </dl>
      <div className="deck-actions">
        <a className="button primary" href={deckLink(deck.cards)} target="_blank" rel="noreferrer">
          Open in Clash Royale
        </a>
        <button className="button" type="button" disabled={saved} onClick={() => saveDeck(title, deck, experimental)}>
          {saved ? "Saved" : "Save"}
        </button>
      </div>
    </article>
  );
}

/** Without a league nothing is capped, because the player's own levels are then the best guess. */
function Result({ count, league }: { count: Count; league: number | null }) {
  const cap = SERIES_LEAGUES.find((l) => l.league === league)?.cap ?? MAX_GAME_LEVEL;
  const app = useApp();
  const result = useJob<"series">(app, { type: "series", decks: count, cap });
  const search = useMemo(() => seriesSearch(app, cap), [app, cap]);
  const { popular } = app.settings;
  const kind = popular ? "popular " : "";
  if (!result)
    return (
      <p className="loading" role="status">
        {popular ? `Looking for ${WORDS[count].toLowerCase()} popular decks…` : `Building ${WORDS[count].toLowerCase()} decks from your cards…`}
      </p>
    );
  if ("short" in result)
    return (
      <>
        <div className="banner">
          <p>{WORDS[count]} decks without a shared card are not possible yet. This is what is missing:</p>
          <ul className="plain">
            {result.short.map((s) => (
              <li key={s.need}>{t.shortage(s)}</li>
            ))}
          </ul>
          {result.withoutExcluded && <p>{t.warExcluded}</p>}
        </div>
        {count > 3 && <Result count={3} league={league} />}
      </>
    );
  const found = result.decks.length;
  return (
    <>
      {found < count && (
        <p className="banner">
          {found === 1 ? `There is only 1 ${kind}deck without a shared card that fits` : `There are ${found ? `only ${found}` : "no"} ${kind}decks without a shared card that fit`}{" "}
          your cards and preferences.{" "}
          {found < ENOUGH ? `Crown Series needs at least ${ENOUGH}.` : "That is enough to enter."}
          {popular && " Choose All decks to let the app make all of them."}
        </p>
      )}
      {found > 0 && (
        <p>
          {WORDS[found]} {kind}{found === 1 ? "deck" : "decks"} without a shared card, chosen to be as strong as possible together.{" "}
          {cap < MAX_GAME_LEVEL
            ? `In your league a card above level ${cap} counts as level ${cap}, so the levels below are the ones that count there.`
            : league
              ? "In your league every card plays at your own level."
              : "Cards are chosen by your own levels until you choose a league."}{" "}
          “Open in Clash Royale” takes a deck to your normal decks in the game, so you put it in your Duel Deck yourself.
        </p>
      )}
      {result.decks.map((d) => (
        <SeriesDeck key={d.deck.cards.join()} {...d} title={d.name ?? deckName(app.engine, d.deck)} cap={cap} search={search} />
      ))}
    </>
  );
}

/** Three or four decks for the duels of Crown Series. */
export function SeriesDecks() {
  const app = seriesApp(useApp());
  const { league, decks } = useAppState()!.series;
  const change = (series: Partial<Series>) => update((s) => ({ series: { ...s.series, ...series } }));
  const { trophies, bestTrophies } = app.player;
  return (
    <>
      <p>
        A Crown Series duel is a best of three, with decks that share no card. Three decks are enough to enter, and a fourth
        gives you more to choose from.
      </p>
      {Math.max(trophies, bestTrophies) < SERIES_TROPHIES && (
        <p className="banner">
          Crown Series opens at {whole(SERIES_TROPHIES)} trophies. You have {whole(trophies)}, so these decks are for later.
        </p>
      )}
      <Choice label="Number of decks" value={decks} options={COUNTS} onChange={(decks) => change({ decks })} />
      <label className="field">
        Your Crown Series league
        <select value={league ?? ""} onChange={(e) => change({ league: Number(e.target.value) || null })}>
          <option value="">I do not know (no level cap)</option>
          {SERIES_LEAGUES.map((l) => (
            <option key={l.league} value={l.league}>
              {l.name} (up to level {l.cap})
            </option>
          ))}
        </select>
        <small>The app cannot see your league, so choose it here.</small>
      </label>
      <PreferencesLink />
      <Result count={decks} league={league} />
      <section>
        <h2>How sure is this?</h2>
        <ul className="plain">
          <li>
            No Crown Series battles are collected. You meet players of about your own skill there, so the figures are against
            the decks played around you in {MODE_NAMES[app.mode]}, the mode you play most{app.opponents && ` (${app.opponents.range})`}.
            In a duel everyone needs several different decks, so you will also meet less popular ones.
          </li>
          <li>The win rate is at equal levels. {predictionSource(app)}</li>
          <li>
            The app looks for the highest prediction, so expect less in real games.
            {!app.settings.popular && " That goes most of all for decks marked Experimental, which the app put together itself."}
          </li>
        </ul>
      </section>
    </>
  );
}
