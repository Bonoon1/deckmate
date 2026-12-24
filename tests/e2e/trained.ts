import { readFileSync } from "node:fs";

/** A file of the made-up data. */
export const read = (name: string) => JSON.parse(readFileSync(`data/sample/${name}.json`, "utf8"));
/** Four models that agree with each other, as the trained ones do, made from the sample. */
export function trained() {
  const sample = read("model");
  const { cards, forms, pairs, matchups } = sample.members[2];
  const shifted = (weights: Record<string, number>, by: number) => Object.fromEntries(Object.entries(weights).map(([key, w]) => [key, w * by]));
  const ids = read("cards").items.map((c: { id: number }) => String(c.id));
  return {
    ...sample,
    sample: false,
    trainedTo: "2026-12-21T12:00:00Z",
    members: [0.9, 0.97, 1.03, 1.1].map((by, i) => ({ name: `sample ${i + 1}`, share: 0.25, cards, forms, pairs: shifted(pairs, by), matchups: shifted(matchups, by) })),
    // The app takes no model that was not tested.
    evaluation: {
      ...{ accuracy: 0.561, baselineAccuracy: 0.545, logLoss: 0.683, baselineLogLoss: 0.688, trainGames: 20000, testGames: 3000 },
      ...{ testFrom: "2026-12-21T12:00:00Z", testTo: "2026-12-22T12:00:00Z", unseenDecks: { games: 1000, accuracy: 0.55 }, calibration: [] },
      modes: { ranked: { games: 1500, accuracy: 0.55 }, ladder: { games: 1500, accuracy: 0.57 } },
    },
    support: { cards: Object.fromEntries(ids.map((id: string) => [id, 5000])), pairs: Object.fromEntries(Object.keys(pairs).map((key) => [key, 900])) },
  };
}
