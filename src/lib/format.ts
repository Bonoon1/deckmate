export const whole = (n: number) => n.toLocaleString("en-US");
export const percent = (part: number, all: number) => `${all ? ((part / all) * 100).toFixed(1) : "0.0"}%`;

/** What the game's API calls a kind of battle, and what players call it. */
export const MODES: Record<string, string> = {
  pathOfLegend: "Ranked",
  PvP: "Trophy Road",
  trail: "Event",
  competitiveDuel: "Duel",
  riverRacePvP: "Clan War",
  riverRaceDuel: "Clan War duel",
  riverRaceDuelColosseum: "Clan War duel",
  clanMate: "Clanmate",
  clanMate2v2: "Clanmate 2v2",
  friendly: "Friendly",
  tournament: "Tournament",
};

/** API times look like 20261221T204000.000Z. */
export function readTime(time: string): Date {
  return new Date(time.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)/, "$1-$2-$3T$4:$5:$6"));
}
export const dateTime = (date: Date, timeZone?: string) =>
  Number.isNaN(date.getTime())
    ? "Unknown time"
    : date.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone });
/** A day in the visitor's own time zone. */
export const day = (date: Date) => date.toLocaleString("en-GB", { day: "numeric", month: "short" });
