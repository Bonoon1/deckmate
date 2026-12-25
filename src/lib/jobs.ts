import type { ParsedMessage } from "../chat/parse.ts";
import type { Block, ChatContext, Idea, Reply } from "../chat/respond.ts";
import type { BuiltTeam, CardId, Deck, KeptDeck, Search, SeriesDecks, Team, TeamResult } from "../engine/index.ts";
import { seriesSearch, warApp, type App } from "./app.ts";
import { findTeams, measureTeam, type TeamPlayer } from "./duo.ts";

/** Everything that takes a search. It runs off the main thread, so the screen never freezes. */
export type Job =
  | { type: "known" }
  | { type: "recommend" }
  | { type: "allKnown" }
  /** New decks that differ from the ones that are there already. */
  | { type: "moreNew"; shown: readonly (readonly CardId[])[] }
  | { type: "finish"; cards: readonly CardId[] }
  | { type: "swaps"; deck: Deck }
  | { type: "counter"; rivals: readonly Deck[] }
  | { type: "war" }
  | { type: "series"; decks: SeriesDecks; cap: number }
  | { type: "duo"; partner: TeamPlayer; kept: KeptDeck | null }
  | { type: "team"; decks: Team }
  /** The chat: with its own understanding of a message, or with that of the AI. `saved` are the decks the player kept. */
  | { type: "respond"; message: string; context: ChatContext; saved: readonly Deck[] }
  | { type: "answer"; parsed: ParsedMessage; context: ChatContext; saved: readonly Deck[] }
  | { type: "renew"; idea: Idea };
export type JobType = Job["type"];
/** The searches that need more than one player, or none; the other names are functions of the search itself. */
interface Results {
  series: ReturnType<Search["war"]>;
  duo: TeamResult | "no-battles";
  team: BuiltTeam;
  renew: Block[];
}
export type JobResult<T extends JobType> = T extends keyof Search ? ReturnType<Search[T]> : T extends keyof Results ? Results[T] : Reply;
export type JobFor<T extends JobType> = Extract<Job, { type: T }>;
/** Works out a job somewhere. */
export type Work = <T extends JobType>(app: App, job: JobFor<T>) => Promise<JobResult<T>>;

export function runJob(app: App, job: Job): JobResult<JobType> {
  switch (job.type) {
    case "known":
      return app.search.known();
    case "recommend":
      return app.search.recommend();
    case "allKnown":
      return app.search.allKnown();
    case "moreNew":
      return app.search.moreNew(job.shown);
    case "finish":
      return app.search.finish(job.cards);
    case "swaps":
      return app.search.swaps(job.deck);
    case "counter":
      return app.search.counter(job.rivals);
    case "war":
      return warApp(app).search.war();
    case "series":
      return seriesSearch(app, job.cap).war(job.decks);
    case "duo":
      return findTeams(app, job.partner, job.kept) ?? "no-battles";
    case "team":
      return measureTeam(app, job.decks);
    case "respond":
      return app.chat.respond(job.message, job.context, job.saved);
    case "answer":
      return app.chat.answer(job.parsed, job.context, job.saved);
    case "renew":
      return app.chat.renew(job.idea, app.mode);
  }
}
/** Works it out right here. */
export const here: Work = async (app, job) => runJob(app, job) as never;
