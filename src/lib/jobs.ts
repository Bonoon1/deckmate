import type { CardId, Deck, Search } from "../engine/index.ts";
import type { App } from "./app.ts";

/** Everything that takes a search. It runs off the main thread, so the screen never freezes. */
export type Job =
  | { type: "recommend" }
  | { type: "finish"; cards: readonly CardId[] }
  | { type: "swaps"; deck: Deck }
  | { type: "counter"; rivals: readonly Deck[] };
export type JobType = Job["type"];
export type JobResult<T extends JobType> = ReturnType<Search[T]>;

export function runJob(app: App, job: Job): JobResult<JobType> {
  switch (job.type) {
    case "recommend":
      return app.search.recommend();
    case "finish":
      return app.search.finish(job.cards);
    case "swaps":
      return app.search.swaps(job.deck);
    case "counter":
      return app.search.counter(job.rivals);
  }
}
