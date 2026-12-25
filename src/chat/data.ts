import { autoName, CLEAR_GAIN, MAX_GAME_LEVEL, OWN_TRUST, type CardId, type Deck, type GameMode, type Role } from "../engine/index.ts";
import type { App } from "../lib/app.ts";
import { MODES as BATTLE_MODES, percent, readTime, whole } from "../lib/format.ts";
import { kindsOf, spellsAgainst, worseAgainst, type CardKnowledge, type DeckKind, type Knowledge } from "../lib/knowledge.ts";
import { TEXT } from "./text.ts";

/** The parts of the app the AI gets to see. Names and tags of players are not among them. */
export type AppData = Pick<App, "engine" | "collection" | "search" | "slots" | "predictions" | "stats" | "battles" | "mode" | "opponents" | "settings">;

const COLLECTED: [GameMode, string][] = [["ranked", "Ranked"], ["ladder", "Trophy Road"]];
/** Below this a win rate is mostly luck. */
const MIN_USES = 50;
/** Below this many battles, how often a card is used says nothing. */
const MIN_BATTLES = 200;
const RECENT_BATTLES = 20;
const HARDEST = 6;
const EASIEST = 3;

/** Says how far the figures can be trusted. */
export const sourceNote = ({ predictions, engine }: Pick<App, "predictions" | "engine">) =>
  predictions === "model"
    ? `Predicted win rates and scores come from a model trained on collected battles, ${engine.normalLevel === null ? "at equal card levels" : "with the card levels the player has now"} and between equally good players. It learned which cards win, work together and beat each other. In newer battles its favourite won ${percent(engine.model.evaluation?.accuracy ?? 0.5, 1)} of the time, so small differences say little. A deck played 0 times is less sure, so only ${OWN_TRUST * 100}% of its lead over 50% counts.`
    : predictions === "estimate"
    ? "Predicted win rates and scores are early estimates at equal card levels: the average win rate of the cards, corrected by how that exact deck did. They do not know which cards work well together or counter each other."
    : "Predicted win rates and scores come from a made-up sample model and say nothing about the real game.";

export function deckLine({ engine, collection }: AppData, title: string, deck: Deck): string {
  const cards = deck.cards.map((id) => {
    const form = deck.forms[id];
    return engine.cardName(id) + (form ? ` (${form === "hero" ? "Hero" : "Evolution"})` : "");
  });
  const m = engine.metrics(deck, collection);
  return `Deck "${title}": ${cards.join(", ")}. Predicted win rate ${m.winRate.toFixed(1)}%${m.levelsIncluded ? ` with the player's card levels (${m.evenWinRate.toFixed(1)}% at equal levels)` : ""}${m.exactGames && engine.model.deckPriorGames ? ` (by its cards alone ${m.cardsWinRate.toFixed(1)}%)` : ""}, score ${m.score.toFixed(1)}, confidence ${m.confidence.toFixed(0)} out of 100, average elixir ${m.averageElixir.toFixed(2)}, cycle ${m.cycle}, attack against defence ${m.attackDefence.toFixed(0)} out of 100, played ${whole(m.exactGames)} times in the collected battles${m.exactGames ? ` and won ${percent(m.exactWins, m.exactGames)}` : ""}.`;
}

/** The hardest and easiest popular decks. Several decks can have the same name, so each name comes once. */
export function matchupLines({ engine, collection }: AppData, title: string, deck: Deck): string[] {
  const seen = new Set<string>();
  const once = engine.matchups(deck, collection).filter((m) => !seen.has(m.name) && seen.add(m.name));
  const easiest = once.slice(HARDEST).slice(-EASIEST).reverse();
  const line = (m: (typeof once)[number], kind: string) =>
    `${kind} for "${title}": ${m.name} (${m.deck.cards.map(engine.cardName).join(", ")}), predicted win rate ${m.winRate.toFixed(1)}%.`;
  return [...once.slice(0, HARDEST).map((m) => line(m, "Hard matchup")), ...easiest.map((m) => line(m, "Good matchup"))];
}

/** What each win condition of an opponent does to the chances of a deck, in one line. */
export const winConditionLine = ({ engine, collection }: AppData, title: string, deck: Deck): string =>
  `Predicted win rate of "${title}" against everyone who plays a certain win condition, hardest first: ${engine
    .winConditions(deck, collection)
    .map((w) => `${engine.cardName(w.card)} ${w.winRate.toFixed(1)}%`)
    .join(", ")}.`;

const ago = (time: string, now: number) => {
  const hours = Math.max(0, Math.round((now - readTime(time).getTime()) / 3_600_000));
  return Number.isNaN(hours) ? "some time ago" : hours < 1 ? "less than an hour ago" : hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
};

const MET: [Role, string][] = [["win-condition", "Win conditions"], ["flying", "Flying cards"], ["building", "Buildings"], ["swarm", "Swarms"], ["big-spell", "Big spells"]];
/** What the opponents that beat a deck had, and what that deck lacks. */
function lossLines(engine: AppData["engine"], { name, cards, beatenBy }: Played): string[] {
  if (!beatenBy.length) return [];
  const met = MET.flatMap(([role, title]) => {
    const has = (id: CardId) => engine.catalog.get(id)?.roles.includes(role);
    const times = beatenBy.filter((b) => b.some(has)).length;
    const seen = [...new Set(beatenBy.flat().filter(has))].map(engine.cardName);
    return seen.length ? [`${title} in ${times} of ${beatenBy.length} (${seen.join(", ")})`] : [];
  });
  const lacks = engine.weaknesses({ cards: [...cards], forms: {} }).filter((w) => w.code !== "bad-matchup" && w.code !== "uncertain");
  return [
    `What the opponents had in the ${beatenBy.length} lost with the ${name} deck: ${met.join("; ")}.`,
    ...lacks.map((w) => `Weak spot of the ${name} deck: ${TEXT.en.weak(w)}`),
  ];
}

interface Score {
  won: number;
  lost: number;
  drawn: number;
}
interface Played extends Score {
  name: string;
  cards: readonly CardId[];
  /** The cards of the opponents that beat it. */
  beatenBy: CardId[][];
}

/** The last battles, counted per deck of the player. Duels have several decks at once and are left out. */
export function countBattles({ engine, battles }: AppData) {
  const recent = battles.filter((b) => b.team.length === 1 && b.team[0]!.cards.length === 8 && b.opponent[0]?.cards.length === 8).slice(0, RECENT_BATTLES);
  const decks = new Map<string, Played>();
  const nameFor = (cards: readonly CardId[]) => {
    const name = autoName(cards, engine.catalog);
    const same = [...decks.values()].filter((d) => d.name.startsWith(name)).length;
    return same ? `${name} (version ${same + 1})` : name;
  };
  const met = new Map<CardId, { won: number; lost: number }>();
  const total: Score = { won: 0, lost: 0, drawn: 0 };
  const rows = recent.map(({ type, battleTime, team, opponent }) => {
    const [mine, theirs] = [team[0]!, opponent[0]!];
    const result = mine.crowns > theirs.crowns ? "won" : mine.crowns < theirs.crowns ? "lost" : "drawn";
    const key = mine.cards.map((c) => c.id).toSorted((a, b) => a - b).join();
    const deck = decks.get(key) ?? { name: nameFor(mine.cards.map((c) => c.id)), cards: mine.cards.map((c) => c.id), won: 0, lost: 0, drawn: 0, beatenBy: [] };
    decks.set(key, deck);
    deck[result]++;
    total[result]++;
    if (result === "lost") deck.beatenBy.push(theirs.cards.map((c) => c.id));
    if (result !== "drawn")
      for (const { id } of theirs.cards) {
        const count = met.get(id) ?? { won: 0, lost: 0 };
        count[result]++;
        met.set(id, count);
      }
    return { type, battleTime, result, mine, theirs, deck };
  });
  return { games: recent.length, total, decks: [...decks.values()], met, rows };
}

/** The counted battles as text, so the AI does not have to count. */
export function battleLines(app: AppData, now = Date.now()): string[] {
  const { engine } = app;
  const { games, total, decks, met, rows } = countBattles(app);
  if (!games) return [];
  const names = (cards: readonly { id: CardId }[]) => cards.map((c) => engine.cardName(c.id)).join(", ");
  const lines = rows.map(({ type, battleTime, result, mine, theirs, deck }) => {
    return `${result === "won" ? "Won" : result === "lost" ? "Lost" : "Draw"} ${mine.crowns}-${theirs.crowns}, ${BATTLE_MODES[type] ?? "Other mode"}, ${ago(battleTime, now)}, with the ${deck.name} deck against ${names(theirs.cards)}.`;
  });
  const score = (x: Score) => `${x.won} won, ${x.lost} lost${x.drawn ? `, ${x.drawn} drawn` : ""}`;
  const often = [...met].filter(([, n]) => n.lost >= 2 && n.lost > n.won).sort(([, a], [, b]) => b.lost - a.lost || a.won - b.won).slice(0, 8);
  return [
    `All ${games} together: ${score(total)}${total.won > total.lost ? ", so more won than lost" : total.won < total.lost ? ", so more lost than won" : ""}. In events and tournaments the card levels can differ from the player's own.`,
    ...decks.flatMap((d) => [
      `Used the ${d.name} deck: ${d.cards.map(engine.cardName).join(", ")}. In these battles: ${score(d)}.`,
      ...lossLines(engine, d),
    ]),
    ...often.map(([id, n]) => `The opponent had ${engine.cardName(id)} in ${n.lost} lost and ${n.won} won battles.`),
    ...lines,
  ];
}

/** What each card does, whether the player has it, and how it does in the collected battles. */
export function cardLines({ engine, collection, search, stats }: AppData, ids: Iterable<CardId>): string[] {
  const seen = COLLECTED.flatMap(([mode, name]) => {
    const longest = stats?.modes[mode].periods.reduce((a, b) => (b.days > a.days ? b : a));
    return longest && longest.battles >= MIN_BATTLES ? [{ name, longest, cards: new Map(longest.cards.map(([id, uses, wins]) => [id, { uses, wins }])) }] : [];
  });
  return [...ids].flatMap((id) => {
    const card = engine.catalog.get(id);
    if (!card) return [];
    const level = collection.get(id)?.level;
    const results = seen.flatMap(({ name, longest, cards }) => {
      const found = cards.get(id);
      if (!found?.uses) return [];
      const won = found.uses >= MIN_USES ? `, ${name} win rate ${percent(found.wins, found.uses)}` : "";
      return [`${name}: used in ${percent(found.uses, 2 * longest.battles)} of decks${won}`];
    });
    return [
      [
        `${card.name}: ${card.elixir ?? "variable"} elixir`,
        TEXT.en.roles(card.roles) || "role unknown",
        level ? `player has it at level ${level}${search.tooLow(id) ? ", TOO LOW to use now" : ""}` : "player does not own it",
        ...results,
      ].join("; ") + ".",
    ];
  });
}

/** Which cards of a deck the player still has to unlock or upgrade. */
function readiness({ engine, collection, search }: AppData, cards: readonly CardId[]): string {
  const missing = cards.filter((id) => !collection.has(id)).map(engine.cardName);
  const low = cards.flatMap((id) => {
    const level = collection.get(id)?.level;
    return level && level < MAX_GAME_LEVEL ? [`${engine.cardName(id)} at level ${level}${search.tooLow(id) ? " (TOO LOW to use now)" : ""}`] : [];
  });
  if (!missing.length && !low.length) return `The player has all 8 cards at level ${MAX_GAME_LEVEL}.`;
  return [...(missing.length ? [`The player does not own ${missing.join(", ")}.`] : []), ...(low.length ? [`Not at level ${MAX_GAME_LEVEL} yet: ${low.join(", ")}.`] : [])].join(" ");
}

const TO_UPGRADE = 5;
/** What one level more would add to the deck, or that the app cannot tell. */
function upgradeLine({ engine, search }: AppData, deck: Deck | null): string {
  const found = search.upgrades(deck ? [deck] : []);
  if (!found) return "The app cannot tell yet how much a card level is worth, so it gives no advice on which card to upgrade.";
  if (!deck) return "Without a deck there is nothing to advise.";
  if (!found.length) return `Every card in this deck is at level ${MAX_GAME_LEVEL}, the highest.`;
  const gain = (points: number) => (points < CLEAR_GAIN ? "no clear gain" : `+${points.toFixed(1)}`);
  return `What one level more adds to the win rate of this deck, in points and as a rough figure, most useful first: ${found.slice(0, TO_UPGRADE).map((u) => `${engine.cardName(u.card)} (level ${u.level}, ${gain(u.mean)})`).join(", ")}.`;
}

/** More cards than this make the facts long and the answer vague. */
const MOST_ASKED = 5;
const said = (parts: readonly (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");
/** Counters as a list, and apart from them those that the collected battles contradict. */
const against = (title: string, names: readonly string[], disputed: readonly string[] = []) => {
  const agreed = names.filter((n) => !disputed.includes(n));
  const doubted = names.filter((n) => disputed.includes(n));
  return said([agreed.length > 0 && `${title}: ${agreed.join(", ")}.`, doubted.length > 0 && `${title}, on paper only: ${doubted.join(", ")}. The collected battles do not show it.`]);
};
const isSpell = (id: CardId) => Math.floor(id / 1_000_000) === 28;
/** A spell does not lose to a card: it just does little to it. */
const weakTo = (id: CardId, { play, disputed }: CardKnowledge) => against(isSpell(id) ? "Does little to" : "Weak to", play.weakTo, disputed);
const TARGETS = { ground: "attacks ground only", "air and ground": "attacks air and ground", buildings: "attacks buildings only" };

function askedCard(book: Knowledge, id: CardId, card: CardKnowledge): string[] {
  const { facts, judged = [], play, evolution, hero, ability, disputed } = card;
  const sure = (key: keyof typeof facts) => (judged.includes(key) ? " (not confirmed)" : "");
  const spells = spellsAgainst(book, id);
  return [
    // Figures stay on a line without other cards, so that they are never taken for figures of those.
    said([
      `${card.name}, how it works: ${[facts.flying ? "flies" : "", facts.targets && TARGETS[facts.targets] + sure("targets"), facts.hits && (facts.hits === "area" ? "area damage" : "one target at a time") + sure("hits"), facts.speed && `${facts.speed} speed`, facts.range && `range ${facts.range} tiles`].filter(Boolean).join(", ")}.`,
      facts.special,
      evolution && `Evolution, after ${evolution.cycles} ${evolution.cycles === 1 ? "cycle" : "cycles"}: ${evolution.does}`,
      hero && `Hero ability, ${hero.elixir} elixir: ${hero.does}`,
      ability && `Champion ability: ${ability.does}`,
    ]),
    said([
      `${card.name}, how to play it: ${play.job}`,
      against("Strong against", play.strongAgainst, disputed),
      weakTo(id, card),
      spells && (spells.kill.length ? `At equal levels one spell is enough to kill it: ${spells.kill.join(", ")}.` : "At equal levels it survives every single damage spell."),
      `Works well with: ${play.worksWith.join(", ")}.`,
      play.why,
      `Common mistake: ${play.mistake}`,
    ]),
  ];
}

const kindLine = (book: Knowledge, kind: DeckKind) => {
  const better = kind.betterAgainst.flatMap(({ kind: id }) => book.kinds.find((k) => k.id === id)?.name ?? []);
  const worse = worseAgainst(book, kind).map((k) => k.name);
  return said([
    `${kind.name}: ${kind.plan} It needs ${kind.needs.join("; ")}. Struggles against: ${kind.strugglesAgainst} Tip: ${kind.tip}`,
    better.length > 0 && `In the collected battles it did better against ${better.join(" and ")} decks.`,
    worse.length > 0 && `It did worse against ${worse.join(" and ")} decks.`,
  ]);
};

/** What is known about how these cards and kinds of decks are played: only those in the deck or the question. */
export function knowledgeLines({ engine }: Pick<AppData, "engine">, book: Knowledge, deck: Deck | null, asked: readonly CardId[] = [], question = ""): string[] {
  const about = [...new Set(asked)].slice(0, MOST_ASKED);
  const kinds = deck ? kindsOf(book, deck.cards, (id) => engine.catalog.get(id)?.elixir) : [];
  const named = book.kinds.filter((k) => !kinds.includes(k) && k.words.some((w) => new RegExp(`\\b${w}\\b`, "i").test(question)));
  const inDeck = new Set(deck?.cards.map(engine.cardName));
  const lines = [
    ...(kinds.length ? [`The deck being discussed is this kind of deck: ${kinds.map((k) => k.name).join(" and ")}.`] : []),
    ...[...kinds, ...named].map((k) => kindLine(book, k)),
    ...about.flatMap((id) => {
      const card = book.cards.get(id);
      return card ? askedCard(book, id, card) : [];
    }),
    ...(deck?.cards ?? []).flatMap((id) => {
      const card = about.includes(id) ? undefined : book.cards.get(id);
      if (!card) return [];
      const form = deck?.forms[id];
      const extra = form === "hero" ? card.hero?.does : form === "evolution" ? card.evolution?.does : card.ability?.does;
      const partners = card.play.worksWith.filter((n) => inDeck.has(n));
      return [said([`${card.name}: ${card.play.job}`, extra && `In this deck: ${extra}`, weakTo(id, card), partners.length > 0 && `Works well here with ${partners.join(", ")}.`])];
    }),
  ];
  return lines.length ? ["HOW THESE CARDS AND DECKS ARE PLAYED: how cards work is checked with sources, who beats whom is general advice and not counted from battles", ...lines] : [];
}

/** Everything the app knows, as text. Every figure is counted or predicted by the app. */
export function allData(app: AppData, deck: Deck | null, title: string, knowledge: readonly string[] = []): string {
  const { engine, stats, collection } = app;
  const lines = [sourceNote(app), ...(app.opponents ? [`The player plays ${COLLECTED.find(([m]) => m === app.mode)![1]}, at ${app.opponents.own}. Scores are against ${app.opponents.others.length ? "a fair sample of what people play" : "the most played decks"} at ${app.opponents.range}, matchups against the most played decks there.`] : [])];
  if (deck) {
    lines.push("", "THE DECK BEING DISCUSSED", deckLine(app, title, deck));
    lines.push(...engine.weaknesses(deck, collection).map((w) => `Weak spot: ${TEXT.en.weak(w)}`), ...matchupLines(app, title, deck), winConditionLine(app, title, deck));
  }
  if (knowledge.length) lines.push("", ...knowledge);
  for (const [mode, name] of COLLECTED) {
    const all = stats?.modes[mode];
    if (!all?.decks.length || all.battles < MIN_BATTLES) continue;
    // In the mode someone plays, what is popular at the top matters less than what they meet.
    const near = mode === app.mode ? app.opponents : null;
    const { decks, games } = near ?? { decks: all.decks, games: 2 * all.battles };
    lines.push("", `POPULAR DECKS IN ${name.toUpperCase()}${near ? `, at ${near.range}` : ""}, from ${whole(Math.round(games / 2))} battles`);
    lines.push(
      ...decks.slice(0, 12).map(
        (d) => `${d.cards.map(engine.cardName).join(", ")}: win rate ${percent(d.wins, d.games)} over ${whole(d.games)} games, used in ${percent(d.games, games)} of decks. ${readiness(app, d.cards)}`,
      ),
    );
  }
  const played = battleLines(app);
  if (played.length) lines.push("", "THE PLAYER'S LAST BATTLES, newest first", ...played);
  lines.push("", "UPGRADES", upgradeLine(app, deck));
  lines.push("", "ALL CARDS", ...cardLines(app, engine.catalog.keys()));
  return lines.join("\n");
}
