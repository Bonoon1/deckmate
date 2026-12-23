"use client";

import { NeedPlayer, Page } from "@/components/Shell";
import { When } from "@/components/When";
import { rangeName, type Evaluation, type LevelCheck, type TrainingReport } from "@/engine";
import { percent, whole } from "@/lib/format";
import { useApp, useAppState } from "@/lib/store";

const share = (x: number | null) => (x === null ? "no battles" : percent(x, 1));

/** Why the newest model is not in use, in one sentence. */
const REASONS: Record<NonNullable<TrainingReport["reason"]>, string> = {
  "not-enough-data": "There are not enough battles yet.",
  "not-better-than-guessing": "It was not clearly better than guessing on battles it had never seen.",
  "not-better-than-simple": "It did not beat the simple average of card win rates on battles it had never seen.",
  "worse-than-live": "It did not do better than the model already in use.",
  "too-good": "It scored better than this game can be predicted, which points to a mistake in the test.",
};

function Results({ evaluation: e }: { evaluation: Evaluation }) {
  const luck = 196 * Math.sqrt(0.25 / e.testGames);
  const rows: [string, string, string][] = [
    ["Trained model", share(e.accuracy), whole(e.testGames)],
    ["Average of card win rates", share(e.baselineAccuracy), whole(e.testGames)],
    ["Guessing", "50.0%", whole(e.testGames)],
  ];
  const parts: [string, string, string][] = [
    ["Ranked", share(e.modes.ranked.accuracy), whole(e.modes.ranked.games)],
    ["Trophy Road", share(e.modes.ladder.accuracy), whole(e.modes.ladder.games)],
    ["With a deck it had never seen", share(e.unseenDecks.accuracy), whole(e.unseenDecks.games)],
  ];
  const table = (first: string, list: [string, string, string][]) => (
    <table className="card-table">
      <thead>
        <tr>
          <th scope="col">{first}</th>
          <th scope="col">Right</th>
          <th scope="col">Battles</th>
        </tr>
      </thead>
      <tbody>
        {list.map(([name, right, games]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td>{right}</td>
            <td>{games}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <>
      <section>
        <h2>Picking the winner</h2>
        <p className="note">
          Trained on {whole(e.trainGames)} battles, then tested on {whole(e.testGames)} newer ones, from{" "}
          <When date={new Date(e.testFrom)} /> to <When date={new Date(e.testTo)} />. None of those were in the training.
        </p>
        {table("Method", rows)}
        <p className="note">
          With this many test battles, luck alone can move these figures by about {luck.toFixed(1)} points.
        </p>
      </section>
      <section>
        <h2>Where it does well</h2>
        {table("Test battles", parts)}
        <p className="note">Experimental decks are new by definition, so the last row says most about those.</p>
      </section>
      {!!e.heights?.length && (
        <section>
          <h2>At which height</h2>
          {table("Height", e.heights.map((h) => [rangeName(h), share(h.accuracy), whole(h.games)]))}
          <p className="note">A height that is missing here had too few test battles to say anything.</p>
        </section>
      )}
      {e.levels && <Levels check={e.levels} />}
      <section>
        <h2>Do the chances come true?</h2>
        <p className="note">When the model gives the favourite this chance, how often does that deck really win?</p>
        <table className="card-table">
          <thead>
            <tr>
              <th scope="col">Predicted</th>
              <th scope="col">Really won</th>
              <th scope="col">Battles</th>
            </tr>
          </thead>
          <tbody>
            {e.calibration.map((c) => (
              <tr key={c.predicted}>
                <th scope="row">{share(c.predicted)}</th>
                <td>{share(c.actual)}</td>
                <td>{whole(c.games)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

/** How often the deck wins that is this much ahead, for two decks that are otherwise equal. */
const ahead = (weight: number) => 1 / (1 + Math.exp(-weight));

function Levels({ check }: { check: LevelCheck }) {
  const { reliable, games, needed, trained, trainedError, tested, testedError } = check;
  const row = (name: string, weight: number | null, error: number | null) =>
    weight === null || error === null ? null : (
      <tr key={name}>
        <th scope="row">{name}</th>
        <td>{share(ahead(weight))}</td>
        <td>
          {share(ahead(weight - 2 * error))} to {share(ahead(weight + 2 * error))}
        </td>
      </tr>
    );
  return (
    <section>
      <h2>What a card level is worth</h2>
      <p>
        {reliable
          ? "The battles show clearly that higher levels win more, and newer battles agree. That is why the app gives upgrade advice."
          : games < needed
            ? `Only ${whole(games)} test battles had a clear level difference, and ${whole(needed)} are needed. Until then the app gives no upgrade advice.`
            : "The battles do not show clearly enough what a level is worth, so the app gives no upgrade advice."}
      </p>
      <table className="card-table">
        <thead>
          <tr>
            <th scope="col">One level ahead on all 8 cards</th>
            <th scope="col">Wins</th>
            <th scope="col">Likely between</th>
          </tr>
        </thead>
        <tbody>
          {row("Learned from training battles", trained, trainedError)}
          {row("In newer battles", tested, testedError)}
        </tbody>
      </table>
      <p className="note">
        A rough guide: the game looks for opponents with equal trophies, so a player with lower cards is often the better one.
        Every card counts the same, because there are too few battles to tell cards apart.
      </p>
    </section>
  );
}

function State() {
  const { predictions, training, engine, estimateBattles } = useApp();
  const { model } = engine;
  const short = !training || training.reason === "not-enough-data";
  if (predictions === "model")
    return (
      <>
        <section>
          <h2>A trained model is in use</h2>
          <p>
            Win rates come from a model that learned from collected battles which cards win, which work together and which
            beat each other. It was trained <When date={new Date(model.trainedAt)} />.
          </p>
          {training?.reason && (
            <p className="note">
              A newer model was tried <When date={new Date(training.checkedAt)} />, but this one stays. {REASONS[training.reason]}
            </p>
          )}
        </section>
        {model.evaluation && <Results evaluation={model.evaluation} />}
      </>
    );
  return (
    <>
      <section>
        <h2>{short ? "Not enough data" : "No model passed the test yet"}</h2>
        {training && short && (
          <>
            <p>
              A model may only be used from {whole(training.needed)} battles. There are {whole(training.battles)} now, and
              more come in twice a day.
            </p>
            <progress className="progress" max={training.needed} value={training.battles} aria-label="Battles collected" />
          </>
        )}
        {training?.reason && !short && <p>{REASONS[training.reason]}</p>}
        <p>
          {predictions === "estimate"
            ? `Until then, win rates are early estimates: the average win rate of the cards in ${whole(estimateBattles)} Ranked battles, corrected by how that exact deck did.`
            : "Until then, predictions come from a made-up sample model and say nothing about the real game."}
        </p>
      </section>
      {training?.evaluation && (
        <>
          <p className="trial">
            <strong>Trial run.</strong> The figures below are from a model that is not used in the app.
          </p>
          <Results evaluation={training.evaluation} />
        </>
      )}
    </>
  );
}

export default function ModelPage() {
  const state = useAppState();
  const app = useApp();
  return (
    <Page title="Predictions">
      {!state ? null : !state.player ? (
        <NeedPlayer reason="How well the predictions do opens together with your player." />
      ) : (
        <>
          <State />
          <section>
            <h2>What it cannot know</h2>
            <ul className="plain">
              <li>How well you or your opponent plays. Every prediction assumes two equal players.</li>
              <li>
                Your card levels. Win rates assume equal levels on both sides.
                {app.engine.model.levelWeight ? " Only the upgrade advice looks at them." : ""}
              </li>
              <li>Players at heights with few collected battles. The top is covered best.</li>
            </ul>
          </section>
        </>
      )}
    </Page>
  );
}
