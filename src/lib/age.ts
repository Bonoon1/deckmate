import type { App } from "./app.ts";
import { dateTime } from "./format.ts";

const DAY = 24 * 3600_000;
/** From this age on, a warning. Collecting runs four times a day, with training after two of those. */
export const MAX_AGE = { player: DAY, battles: 3 * DAY, model: 14 * DAY };

/** What is so old that the figures may no longer fit the game. */
export function ageWarnings({ fetchedAt, stats, predictions, engine }: Pick<App, "fetchedAt" | "stats" | "predictions" | "engine">, now: number): string[] {
  const old = (date: string | null | undefined, limit: number) => !!date && !(now - Date.parse(date) < limit);
  const day = (date: string) => dateTime(new Date(date));
  const warnings: string[] = [];
  if (old(fetchedAt, MAX_AGE.player)) warnings.push(`Your cards and battles are from ${day(fetchedAt!)}. Tap Refresh on the Player screen for the newest.`);
  // Without collected battles there are other warnings already.
  if (predictions === "sample") return warnings;
  if (old(stats?.updatedAt, MAX_AGE.battles))
    warnings.push(`The newest collected battles are from ${day(stats!.updatedAt)}. Popular decks and win rates may be behind the game.`);
  const { trainedTo } = engine.model;
  if (predictions === "model" && old(trainedTo, MAX_AGE.model))
    warnings.push(`The predictions learned from battles up to ${day(trainedTo!)}. Changes to cards since then are not in them.`);
  return warnings;
}
