"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { copiedEdge, deckLink, DECK_SIZE, type CardId, type Deck, type DeckMetrics } from "@/engine";
import { deckName, levelsNote, testedHere, warApp, type App } from "@/lib/app";
import { recordWith } from "@/lib/results";
import { changeTools, sameDeck, saveDeck, update, useApp, useAppState, usePlayed } from "@/lib/store";
import { CardGrid, CardTile } from "./CardTile";

const count = (n: number) => n.toLocaleString("en-US");
const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

interface Figure {
  label: string;
  value: string;
  explain: string;
}

/** Says where a predicted figure comes from, so nobody takes it for a fact. */
export function predictionSource(app: App): string {
  const tested = app.engine.model.evaluation;
  if (app.predictions === "model" && tested)
    return `This comes from a model trained on ${count(tested.trainGames)} collected battles. In ${count(tested.testGames)} newer battles its favourite won ${(tested.accuracy * 100).toFixed(1)}% of the time, against 50% for guessing, so small differences say little.`;
  return app.predictions === "estimate"
    ? `This is an early estimate: the average win rate of the eight cards in ${count(app.estimateBattles)} collected Ranked battles, corrected by how this exact deck did. It is not a tested prediction.`
    : "This figure comes from a made-up sample model, so it says nothing about the real game.";
}

/** The same, for the player's own height. Models from before heights were tested say nothing about it. */
function sourceHere(app: App): string {
  if (app.predictions !== "model" || !app.engine.model.evaluation?.heights) return "";
  const here = testedHere(app);
  return here?.accuracy == null
    ? " At your own height it was hardly tested, so be extra careful there."
    : ` At your own height that was ${(here.accuracy * 100).toFixed(1)}% of ${count(here.games)}.`;
}

/** From this many points on, what the player's levels do to a deck is worth a line of its own. */
const CLEAR_LEVELS = 1;
function levelsLine({ winRate, evenWinRate, levelsIncluded }: DeckMetrics): string | null {
  const change = winRate - evenWinRate;
  if (!levelsIncluded || Math.abs(change) < CLEAR_LEVELS) return null;
  return `Your card levels ${change > 0 ? "add" : "take off"} ${Math.abs(change).toFixed(1)} points. At equal levels this deck is at ${evenWinRate.toFixed(1)}%.`;
}

/** Many people copy this deck and win less with it than its cards promise. Near 50% a tenth in log-odds is 2.5 points. */
const CLEARLY_COPIED = -0.1;
function copiedNote(deck: Deck, app: App): string {
  const edge = copiedEdge(app.engine.model, deck);
  return edge > CLEARLY_COPIED ? "" : ` This is about the cards. The people who play exactly this deck on Trophy Road now win about ${Math.round(-25 * edge)} points less than their cards promise, probably because many of them copied it.`;
}

function figures(deck: Deck, m: DeckMetrics, app: App): Figure[] {
  const source = predictionSource(app);
  const where = app.opponents && `${app.opponents.exact ? "your height" : "the nearest heights with enough battles"} (${app.opponents.range})`;
  const popular = `the ${app.engine.field.length} decks played most`;
  const field = !where ? "known decks" : app.opponents!.others.length ? `what people play at ${where}: ${popular} and a sample of all other decks` : `${popular} at ${where}`;
  const won = m.exactGames ? `, of which ${((m.exactWins / m.exactGames) * 100).toFixed(1)}% were won` : "";
  return [
    {
      label: "Win rate",
      value: `${m.winRate.toFixed(1)}%`,
      explain: `The predicted average against ${field}, weighted by how often they are played. ${levelsNote(app)}${m.levelsIncluded ? ` At equal levels it is ${m.evenWinRate.toFixed(1)}%.` : ""} ${source}${sourceHere(app)}${
        app.predictions === "model" && !m.exactGames ? ` This is not one of the popular decks, so only ${app.engine.ownTrust * 100}% of its lead over 50% counts.` : ""
      }${copiedNote(deck, app)} Ranking score: ${m.score.toFixed(1)}, which is the win rate minus a penalty for uncertainty.`,
    },
    {
      label: "Data",
      value: short(m.exactGames),
      explain: `${count(m.exactGames)} ${app.predictions === "sample" ? "made-up" : "collected"} games with exactly this deck${won}, and ${count(m.similarGames)} with similar decks that share at least 6 cards.`,
    },
    {
      label: "Elixir",
      value: m.averageElixir.toFixed(2),
      explain: "Average elixir: the mean cost of the cards. Cards without a fixed cost, such as Mirror, are left out.",
    },
    {
      label: "Cycle",
      value: String(m.cycle),
      explain: "The four cheapest cards added up. This is the elixir you need to get back to the same card.",
    },
    {
      label: "Consistency",
      value: m.consistency.toFixed(0),
      explain: `How evenly the deck does against different decks, from 0 to 100. A low number means great and terrible matchups. ${source}`,
    },
    {
      label: "Confidence",
      value: m.confidence.toFixed(0),
      explain: "How sure the prediction is, from 0 to 100. It looks at the number of games, known card pairs, and how much the models agree.",
    },
    {
      label: "Atk/def",
      value: m.attackDefence.toFixed(0),
      explain: "0 is all defence, 100 is all attack, and 50 is in balance.",
    },
    {
      label: "F2P",
      value: m.f2p.toFixed(0),
      explain: "How doable the deck is without paying, from 0 to 100. It looks at rarity and at your card levels.",
    },
  ];
}

function Figures({ deck, metrics, app }: { deck: Deck; metrics: DeckMetrics; app: App }) {
  const [open, setOpen] = useState<number | null>(null);
  const id = useId();
  const all = figures(deck, metrics, app);
  const levels = levelsLine(metrics);
  return (
    <div>
      <div className="figures">
        {all.map((f, i) => (
          <button
            key={f.label}
            type="button"
            className="figure"
            aria-expanded={open === i}
            aria-controls={id}
            onClick={() => setOpen(open === i ? null : i)}
          >
            <span className="figure-value">{f.value}</span>
            <span className="figure-label">{f.label}</span>
          </button>
        ))}
      </div>
      <p id={id} className="explain" aria-live="polite">
        {open === null ? "Tap a figure to see what it means." : all[open]!.explain}
      </p>
      {levels && <p className="note">{levels}</p>}
    </div>
  );
}

export function DeckCard({
  deck,
  title,
  experimental = false,
  own = false,
  inChat = false,
  facts,
  folded = false,
  war = false,
  heading: Heading = "h3",
  onCard,
}: {
  deck: Deck;
  title: string;
  experimental?: boolean;
  /** The player's own deck: explain what is missing instead of hiding it. */
  own?: boolean;
  inChat?: boolean;
  /** A line of counted results under the title. */
  facts?: string;
  /** For long lists: only the cards show, the rest opens with a tap. */
  folded?: boolean;
  /** For a Clan War, where the opponents do not depend on the chosen mode. */
  war?: boolean;
  /** One level below the heading it stands under, so a screen reader can jump through the page. */
  heading?: "h2" | "h3";
  /** On the Tools screen a tap on a card takes it out. */
  onCard?: (id: CardId) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const state = useAppState();
  const chosen = useApp();
  const played = usePlayed();
  const app = war ? warApp(chosen) : chosen;
  const { engine, collection, slots, search } = app;
  const low = deck.cards.filter(search.tooLow);
  const complete = deck.cards.length === DECK_SIZE;
  const issues = engine.check(deck, { collection, slots });
  const saved = state?.saved.decks.some((d) => sameDeck(d.deck, deck)) ?? false;

  const discuss = () => {
    update((s) => ({
      chat: {
        messages: [...s.chat.messages, { from: "app", blocks: [{ type: "deck", title, deck, ...(war ? { war } : {}) }] }],
        context: { lang: s.chat.context.lang, deck, locked: [], excluded: [] },
      },
    }));
    router.push("/chat");
  };

  const edit = () => {
    changeTools({ tab: "deck", deck });
    router.push("/tools");
    scrollTo({ top: 0 });
  };

  const record = recordWith(played, deck);

  const warning = experimental && app.predictions === "model" && (
    <p className="note">
      This is not one of the popular decks in the collected battles. The app looked for the highest prediction, and that
      finds decks that look better than they are. So the win rate is already lowered: only {engine.ownTrust * 100}% of the lead over 50% counts.
    </p>
  );
  const rest = () => (
    <>
      {folded && warning}
      {issues.length > 0 && (
        <div className="issues">
          <p>{own ? "This deck breaks a rule. It is shown as it is:" : engine.played(deck.cards) ? "Many people play this deck, but watch out:" : "Check this deck:"}</p>
          <ul>
            {issues.map((i) => (
              <li key={i.code}>{i.message}</li>
            ))}
          </ul>
        </div>
      )}
      {low.length > 0 && (
        <p className="issues">
          {low.map((id) => `${engine.cardName(id)} (level ${collection.get(id)!.level})`).join(", ")}{" "}
          {low.length === 1 ? "is" : "are"} far behind your best cards in level.{" "}
          {engine.normalLevel === null ? "The win rate does not count that, so upgrade first." : "Hardly anyone plays cards that low, so the win rate is a guess. Upgrade first."}
        </p>
      )}
      {complete && <Figures deck={deck} metrics={engine.metrics(deck, collection)} app={app} />}
      {complete && record.games > 0 && (
        <p className="note">
          You won {record.wins} of your {record.games} {record.games === 1 ? "battle" : "battles"} with this deck.
        </p>
      )}
      {complete && (
        <>
          <div className="deck-actions">
            <a className="button primary" href={deckLink(deck.cards)} target="_blank" rel="noreferrer">
              Open in Clash Royale
            </a>
            <button
              type="button"
              className="button"
              disabled={saved}
              onClick={() => saveDeck(inChat || own ? deckName(engine, deck) : title, deck, experimental)}
            >
              {saved ? "Saved" : "Save"}
            </button>
            {!inChat && (
              <button type="button" className="button" onClick={discuss}>
                Discuss
              </button>
            )}
            {!onCard && (
              <button type="button" className="button" onClick={edit}>
                Edit
              </button>
            )}
          </div>
          <p className="note">Check your Evolution, Hero and Tower Troop in the game.</p>
        </>
      )}
    </>
  );

  return (
    <article className="deck">
      <header className="deck-head">
        <Heading>{title}</Heading>
        {experimental && <span className="tag">Experimental</span>}
      </header>
      {!folded && warning}
      {facts && <p className="deck-facts">{facts}</p>}
      <CardGrid>
        {deck.cards.map((id) => (
          <CardTile key={id} id={id} form={deck.forms[id]} level={collection.get(id)?.level} verb="Take out" onTap={onCard && (() => onCard(id))} />
        ))}
      </CardGrid>
      {folded ? (
        <details className="deck-more" onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>Figures, save and discuss</summary>
          {/* Worked out only when asked for, so a long list stays fast. */}
          {open && <div>{rest()}</div>}
        </details>
      ) : (
        rest()
      )}
    </article>
  );
}
