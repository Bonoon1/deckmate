"use client";

import { useState } from "react";
import { TEXT } from "@/chat/text";
import { CardPicker } from "@/components/CardPicker";
import { CardGrid, CardTile } from "@/components/CardTile";
import { Choice } from "@/components/Choice";
import { DeckCard, predictionSource } from "@/components/DeckCard";
import { DeckKind } from "@/components/DeckKind";
import { LinkForm, Rows } from "@/components/DeckSource";
import { HeightPicker } from "@/components/HeightPicker";
import { NeedPlayer, Page } from "@/components/Shell";
import { WinConditions } from "@/components/WinConditions";
import {
  DECK_SIZE, PRIORITIES, type BuildFailure, type CardId, type Deck, type Priority, type PriorityKey, type TestedSwap,
} from "@/engine";
import { currentDeck, deckName, levelsNote, playedDeck, type App } from "@/lib/app";
import { dateTime, readTime } from "@/lib/format";
import {
  changeSettings, changeTools, MAX_RIVALS, NO_CARDS, sameDeck, useApp, useAppState, type ToolTab, type Tools,
} from "@/lib/store";
import { useJob } from "@/lib/useJob";

const TABS: [ToolTab, string][] = [["deck", "Your deck"], ["matchups", "Matchups"], ["preferences", "Preferences"]];
const names = (app: App, ids: readonly CardId[]) => ids.map(app.engine.cardName).join(", ");
const signed = (n: number) => `${n < 0 ? "−" : "+"}${Math.abs(n).toFixed(1)}`;

/** The cards in slot order, with the special forms the player can use. Forms that are there already stay. */
const arrangeMine = ({ engine, collection, slots }: App, cards: readonly CardId[], keep: Deck["forms"]): Deck =>
  engine.arrange(cards, collection, slots, keep) ?? { cards, forms: {} };

const FAILURES: Record<BuildFailure, (cards: string) => string> = {
  "not-owned": (cards) => `You do not own ${cards} yet, so this deck cannot be finished with your cards.`,
  "no-role": (cards) => `The app does not know yet what ${cards} does, so it cannot build around it.`,
  "too-many-cards": () => "This deck has more than 8 cards.",
  "locked-excluded": (cards) => `You excluded ${cards}.`,
  "no-valid-deck": () =>
    "No valid deck is possible with these cards. A deck needs a win condition, a damage spell, 2 cards that hit air, and special cards that fit your slots.",
  "not-popular": (cards) => `You can make no popular deck with ${cards}. Choose All decks to let the app finish it.`,
};

function Finish({ cards }: { cards: readonly CardId[] }) {
  const app = useApp();
  const key = cards.join();
  const [asked, setAsked] = useState("");
  const result = useJob<"finish">(app, asked === key ? { type: "finish", cards } : null);
  const left = DECK_SIZE - cards.length;
  return (
    <>
      <DeckKind />
      {asked !== key ? (
        <button className="button primary wide" type="button" onClick={() => setAsked(key)}>
          {left === 1 ? "Find the best last card" : `Find the best ${left} cards`}
        </button>
      ) : !result ? (
        <Working text="Trying cards from your collection…" />
      ) : "failure" in result ? (
        <p className="banner">{FAILURES[result.failure](names(app, result.cards))}</p>
      ) : (
        <section className="results">
          <h2>Ways to finish it</h2>
          {result.decks.map((d) => (
            <DeckCard
              key={d.deck.cards.join()}
              deck={d.deck}
              title={d.name ?? deckName(app.engine, d.deck)}
              experimental={d.experimental}
              facts={`Added: ${names(app, d.deck.cards.filter((id) => !cards.includes(id)))}`}
            />
          ))}
        </section>
      )}
    </>
  );
}

const Working = ({ text }: { text: string }) => (
  <p className="loading" role="status">
    {text}
  </p>
);

function Swaps({ deck, onSwap }: { deck: Deck; onSwap: (swap: TestedSwap) => void }) {
  const app = useApp();
  const swaps = useJob<"swaps">(app, { type: "swaps", deck });
  const [all, setAll] = useState(false);
  if (!swaps) return <Working text="Trying other cards…" />;
  if (!swaps.length) return <p className="note">No single swap with your cards gives a valid deck.</p>;
  const { winRate } = app.engine.metrics(deck, app.collection);
  const shown = all ? swaps : swaps.slice(0, 4);
  return (
    <>
      <p className="note">
        The best replacement for each card, and what it does to the score. With a minus, the card you have is better. Changes
        of a few tenths mean nothing.
      </p>
      <ul className="swaps">
        {shown.map((s) => (
          <li key={s.out}>
            <span>
              {app.engine.cardName(s.out)} → {app.engine.cardName(s.in)}
              <small>
                Win rate {winRate.toFixed(1)}% → {s.built.metrics.winRate.toFixed(1)}%
                {app.settings.excluded.includes(s.out) && ". You excluded the first card"}
              </small>
            </span>
            <strong className={s.scoreChange < 0 ? "loss" : "win"}>{signed(s.scoreChange)}</strong>
            <button className="button small" type="button" aria-label={`Swap ${app.engine.cardName(s.out)} for ${app.engine.cardName(s.in)}`} onClick={() => onSwap(s)}>
              Swap
            </button>
          </li>
        ))}
      </ul>
      {swaps.length > 4 && (
        <button className="button wide" type="button" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer swaps" : `Show all ${swaps.length} swaps`}
        </button>
      )}
    </>
  );
}

function Analysis({ deck }: { deck: Deck }) {
  const { engine, collection } = useApp();
  const weak = engine.weaknesses(deck).filter((w) => w.code !== "bad-matchup");
  const matchups = engine.matchups(deck, collection);
  const rows = [...matchups.slice(0, 4), ...matchups.slice(4).slice(-4)];
  return (
    <>
      <section>
        <h2>Weak spots</h2>
        {weak.length ? (
          <ul className="plain">
            {weak.map((w) => (
              <li key={w.code}>{TEXT.en.weak(w)}</li>
            ))}
          </ul>
        ) : (
          <p className="note">No clear gaps in this deck.</p>
        )}
      </section>
      <section>
        <h2>Hardest and easiest</h2>
        <p className="note">Predicted win rate against the popular decks you can meet.</p>
        <table className="card-table">
          <thead>
            <tr>
              <th scope="col">Deck</th>
              <th scope="col">You win</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.deck.cards.join()}>
                <th scope="row">{m.name}</th>
                <td>{m.winRate.toFixed(1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function DeckTab({ tools: { deck } }: { tools: Tools }) {
  const app = useApp();
  const state = useAppState();
  const { cards } = deck;
  const show = (next: Deck) => changeTools({ deck: next });
  const put = (next: readonly CardId[]) => show(arrangeMine(app, next, deck.forms));
  const load = (next: readonly CardId[]) => show(app.engine.arrangeLink(next, app.collection, app.slots) ?? { cards: next, forms: {} });
  const takeOut = (id: CardId) => put(cards.filter((c) => c !== id));
  const mine = currentDeck(app);
  const left = DECK_SIZE - cards.length;
  return (
    <>
      <details className="load" key={cards.length ? "some" : "none"} open={!cards.length}>
        <summary>{cards.length ? "Start from another deck" : "Start from a deck, or pick cards below"}</summary>
        <div>
          <Rows
            rows={[
              ...(mine.cards.length ? [{ key: "mine", title: "My current deck", detail: deckName(app.engine, mine), onTap: () => show(mine) }] : []),
              ...(state?.saved.decks ?? []).map((d) => ({ key: d.id, title: d.name, detail: "Saved", onTap: () => show(d.deck) })),
            ]}
          />
          <LinkForm onDeck={load} />
        </div>
      </details>
      {left === 0 ? (
        <>
          <p className="note">Tap a card to take it out. Then pick another one, or let the app find it.</p>
          <DeckCard key={cards.join()} deck={deck} title={deckName(app.engine, deck)} own heading="h2" onCard={takeOut} />
          <section>
            <h2>Swaps</h2>
            <Swaps key={cards.join()} deck={deck} onSwap={(s) => show(s.built.deck)} />
          </section>
          <Analysis deck={deck} />
        </>
      ) : (
        <>
          <article className="deck">
            <header className="deck-head">
              <h2 aria-live="polite">{cards.length ? `${cards.length} of ${DECK_SIZE} cards` : "New deck"}</h2>
              {cards.length > 0 && (
                <button className="button small" type="button" onClick={() => show(NO_CARDS)}>
                  Clear
                </button>
              )}
            </header>
            <CardGrid>
              {cards.map((id) => (
                <CardTile key={id} id={id} form={deck.forms[id]} level={app.collection.get(id)?.level} verb="Take out" onTap={() => takeOut(id)} />
              ))}
              {Array.from({ length: left }, (_, i) => (
                <li key={i} className="tile empty-slot" aria-hidden />
              ))}
            </CardGrid>
          </article>
          {cards.length > 0 && <Finish cards={cards} />}
          <section>
            <h2>Pick cards</h2>
            <CardPicker owned verb="Add" taken={cards} onPick={(id) => put([...cards, id])} />
          </section>
        </>
      )}
    </>
  );
}

function Versus({ chance }: { chance: number }) {
  return (
    <div className="versus" role="img" aria-label={`You win ${chance.toFixed(1)}%, they win ${(100 - chance).toFixed(1)}%`}>
      <p aria-hidden>
        <strong>You {chance.toFixed(1)}%</strong>
        <strong>{(100 - chance).toFixed(1)}% They</strong>
      </p>
      <span aria-hidden style={{ background: `linear-gradient(90deg, var(--blue) ${chance}%, var(--red) ${chance}%)` }} />
    </div>
  );
}

function AddRival({ rivals }: { rivals: readonly Deck[] }) {
  const app = useApp();
  const { engine, battles } = app;
  const [draft, setDraft] = useState<CardId[]>([]);
  const [open, setOpen] = useState(!rivals.length);
  const added = (deck: Deck) => rivals.some((d) => sameDeck(d, deck));
  const add = (deck: Deck) => {
    setDraft([]);
    if (!added(deck)) changeTools({ rivals: [...rivals, deck] });
    setOpen(false);
  };
  const free = (cards: readonly CardId[]): Deck => engine.arrange(cards) ?? { cards, forms: {} };
  if (rivals.length >= MAX_RIVALS) return <p className="note">You can compare at most {MAX_RIVALS} decks at once.</p>;
  if (!open)
    return (
      <button className="button wide" type="button" onClick={() => setOpen(true)}>
        Add another deck
      </button>
    );

  const met: { deck: Deck; detail: string }[] = [];
  for (const b of battles) {
    const [me, them] = [b.team[0]!, b.opponent[0]!];
    if (b.team.length !== 1 || them.cards.length !== DECK_SIZE || met.length >= 8) continue;
    const deck = playedDeck(them.cards);
    if (added(deck) || met.some((m) => sameDeck(m.deck, deck))) continue;
    const result = me.crowns > them.crowns ? "You won" : me.crowns < them.crowns ? "You lost" : "Draw";
    met.push({ deck, detail: `${result}, ${dateTime(readTime(b.battleTime))}` });
  }
  const pick = (id: CardId) => {
    const next = [...draft, id];
    if (next.length === DECK_SIZE) add(free(next));
    else setDraft(next);
  };
  const group = (title: string, rows: React.ReactNode, start = false) => (
    <details className="load" open={start}>
      <summary>{title}</summary>
      <div>{rows}</div>
    </details>
  );
  return (
    <section className="add-rival">
      <h2>Add a deck to play against</h2>
      {met.length > 0 && group("Decks you just met", <Rows rows={met.map((m) => ({ key: m.deck.cards.join(), title: deckName(engine, m.deck), detail: m.detail, onTap: () => add(m.deck) }))} />, true)}
      {group(
        "Popular decks around you",
        <Rows
          rows={engine.field
            .slice(0, 15)
            .map(({ meta, deck }, i) => ({ key: deck.cards.join(), title: meta.name, detail: `Number ${i + 1}`, deck, onTap: () => add(deck) }))
            .filter((r) => !added(r.deck))}
        />,
      )}
      {group(
        "Deck link",
        <LinkForm
          onDeck={(cards) => {
            if (cards.length === DECK_SIZE) add(engine.arrangeLink(cards) ?? { cards, forms: {} });
            else setDraft(cards);
          }}
        />,
      )}
      {group(
        draft.length ? `Pick cards: ${draft.length} of ${DECK_SIZE}` : "Pick cards",
        <>
          {draft.length > 0 && (
            <CardGrid>
              {draft.map((id) => (
                <CardTile key={id} id={id} verb="Take out" onTap={() => setDraft(draft.filter((c) => c !== id))} />
              ))}
            </CardGrid>
          )}
          <CardPicker verb="Add" taken={draft} onPick={pick} />
        </>,
      )}
    </section>
  );
}

function Counters({ rivals }: { rivals: readonly Deck[] }) {
  const app = useApp();
  const key = JSON.stringify(rivals);
  const [asked, setAsked] = useState("");
  const result = useJob<"counter">(app, asked === key ? { type: "counter", rivals } : null);
  const { popular } = app.settings;
  return (
    <>
      <DeckKind />
      {asked !== key ? (
        <button className="button primary wide" type="button" onClick={() => setAsked(key)}>
          {rivals.length === 1 ? "Find decks that beat this one" : "Find decks that beat these"}
        </button>
      ) : !result ? (
        <Working text="Looking for counters in your collection…" />
      ) : (
        <section className="results">
          <h2>Counter decks</h2>
          <p className="note">
            {popular ? "Popular decks you can make" : "Made from your cards"} for {rivals.length === 1 ? "this one deck" : `these ${rivals.length} decks together`}. The
            app looked for the highest prediction, so expect less in real games. The figures on each deck are its normal ones,
            against everything around you.
          </p>
          {result.length ? (
            result.map((d) => (
              <DeckCard
                key={d.deck.cards.join()}
                deck={d.deck}
                title={d.name ?? deckName(app.engine, d.deck)}
                experimental={d.experimental}
                facts={`Predicted ${d.mean.toFixed(1)}% against ${rivals.length === 1 ? "this deck" : `these decks (${d.each.map((p) => `${p.toFixed(1)}%`).join(", ")})`}`}
              />
            ))
          ) : (
            <p className="banner">
              {popular
                ? "You can make no popular deck that is good enough for this. Choose All decks to let the app make one."
                : "Your collection has no deck that is good enough for this. Cards that are too low in level or excluded were left out."}
            </p>
          )}
        </section>
      )}
    </>
  );
}

function MatchupsTab({ tools: { deck, rivals } }: { tools: Tools }) {
  const app = useApp();
  const { engine, collection } = app;
  const complete = deck.cards.length === DECK_SIZE;
  const mine = currentDeck(app);
  const chances = complete ? engine.versus(deck, rivals, collection) : [];
  const compared = (other: Deck) => rivals.some((r) => sameDeck(r, other));
  return (
    <>
      <section>
        <h2>Your deck</h2>
        {complete ? (
          <Rows rows={[{ key: "deck", title: deckName(engine, deck), detail: "Change", onTap: () => changeTools({ tab: "deck" }) }]} />
        ) : (
          <Rows
            rows={[
              ...(mine.cards.length === DECK_SIZE ? [{ key: "mine", title: "Use my current deck", detail: deckName(engine, mine), onTap: () => changeTools({ deck: mine }) }] : []),
              { key: "make", title: deck.cards.length ? "Finish the deck you started" : "Make or load a deck", onTap: () => changeTools({ tab: "deck" }) },
            ]}
          />
        )}
      </section>
      {complete && (
        <WinConditions
          key={deck.cards.join()}
          deck={deck}
          compared={compared}
          onCompare={rivals.length < MAX_RIVALS ? (other) => changeTools({ rivals: [...rivals, other] }) : undefined}
        />
      )}
      {rivals.map((r, i) => {
        const unknown = r.cards.filter((id) => !engine.catalog.has(id)).length;
        return (
          <article key={r.cards.join()} className="deck">
            <header className="deck-head">
              <h3>{deckName(engine, r)}</h3>
              <button className="button small" type="button" aria-label={`Remove ${deckName(engine, r)}`} onClick={() => changeTools({ rivals: rivals.filter((x) => x !== r) })}>
                Remove
              </button>
            </header>
            {complete ? <Versus chance={chances[i]!} /> : <p className="note">Choose your own deck to see who should win.</p>}
            <CardGrid>
              {r.cards.map((id) => (
                <CardTile key={id} id={id} form={r.forms[id]} />
              ))}
            </CardGrid>
            {unknown > 0 && <p className="issues">The app does not know every card in this deck yet, so the prediction leaves some out.</p>}
          </article>
        );
      })}
      {complete && rivals.length > 0 && (
        <p className="note">
          {rivals.length > 1 && `Average over these ${rivals.length} decks: ${(chances.reduce((a, b) => a + b, 0) / chances.length).toFixed(1)}%. `}
          {predictionSource(app)} {levelsNote(app)}
        </p>
      )}
      {rivals.length > 0 && <Counters rivals={rivals} />}
      <AddRival key={rivals.length} rivals={rivals} />
    </>
  );
}

const WISHES: [PriorityKey, string, string][] = [
  ["elixir", "Low elixir", "Cheaper decks on average."],
  ["cycle", "Fast cycle", "Back to the same card sooner."],
  ["consistency", "Consistency", "Fewer terrible matchups."],
  ["confidence", "Confidence", "Decks the app knows more about."],
  ["attackDefence", "Balance", "As much attack as defence."],
  ["f2p", "F2P", "Common cards and cards you have at a high level."],
];
const LEVELS: [Priority, string][] = PRIORITIES.map((p) => [p, p === "none" ? "None" : p === "low" ? "Low" : p === "medium" ? "Medium" : "High"]);

function PreferencesTab() {
  const { settings } = useApp();
  const { excluded, priorities } = settings;
  const [picking, setPicking] = useState(false);
  return (
    <>
      <section>
        <h2>What you play</h2>
        <HeightPicker />
      </section>
      <section>
        <h2>Which decks you get</h2>
        <p className="note">This counts for every deck the app gives you, also in the chat. Swaps you try yourself stay as they are.</p>
        <DeckKind />
      </section>
      <section>
        <h2>Cards you never want</h2>
        <p className="note">They are left out of every deck the app gives you, also in the chat. Tap a card to allow it again.</p>
        {excluded.length > 0 && (
          <CardGrid>
            {excluded.map((id) => (
              <CardTile key={id} id={id} verb="Allow" onTap={() => changeSettings({ excluded: excluded.filter((x) => x !== id) })} />
            ))}
          </CardGrid>
        )}
        <button className="button wide" type="button" aria-expanded={picking} onClick={() => setPicking(!picking)}>
          {picking ? "Done" : "Exclude a card"}
        </button>
        {picking && <CardPicker owned verb="Exclude" taken={excluded} onPick={(id) => changeSettings({ excluded: [...excluded, id] })} />}
      </section>
      <section>
        <h2>What matters to you</h2>
        <p className="note">
          A higher priority moves decks up that do well on it. The figures on a deck never change, and decks that are too weak
          are still left out.
        </p>
        <ul className="wishes">
          {WISHES.map(([key, name, text]) => (
            <li key={key}>
              <h3>{name}</h3>
              <p className="note">{text}</p>
              <Choice label={name} value={priorities[key] ?? "none"} options={LEVELS} onChange={(p) => changeSettings({ priorities: { ...priorities, [key]: p } })} />
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

export default function ToolsPage() {
  const state = useAppState();
  return (
    <Page title="Tools">
      {!state ? null : !state.player ? (
        <NeedPlayer reason="The tools work with the cards a player owns." />
      ) : (
        <>
          <Choice label="Tool" value={state.tools.tab} options={TABS} onChange={(tab) => changeTools({ tab })} />
          {state.tools.tab === "deck" ? (
            <DeckTab tools={state.tools} />
          ) : state.tools.tab === "matchups" ? (
            <MatchupsTab tools={state.tools} />
          ) : (
            <PreferencesTab />
          )}
        </>
      )}
    </Page>
  );
}
