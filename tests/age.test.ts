import { describe, expect, it } from "vitest";
import { ageWarnings, MAX_AGE } from "../src/lib/age.ts";
import type { App } from "../src/lib/app.ts";
import { withKept } from "../src/lib/store.ts";
import type { LiveData } from "../src/lib/live.ts";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MINUTE = 60_000;
const app = (player: number, battles: number, model: number, predictions: App["predictions"] = "model") =>
  ({ fetchedAt: ago(player), stats: { updatedAt: ago(battles) }, predictions, engine: { model: { trainedTo: ago(model) } } }) as unknown as App;
const kinds = (a: App) => ageWarnings(a, NOW).map((text) => /^(?:Your cards|The newest collected|The predictions)/.exec(text)?.[0]);

describe("warnings about old data", () => {
  it("says nothing about data that is new enough", () => {
    expect(kinds(app(MAX_AGE.player - MINUTE, MAX_AGE.battles - MINUTE, MAX_AGE.model - MINUTE))).toEqual([]);
  });
  it.each([
    ["Your cards", app(MAX_AGE.player, 0, 0)],
    ["The newest collected", app(0, MAX_AGE.battles, 0)],
    ["The predictions", app(0, 0, MAX_AGE.model)],
  ])("%s", (kind, old) => expect(kinds(old)).toEqual([kind]));
  it("mentions the model only when one is in use, and battles only when there are any", () => {
    expect(kinds(app(0, 0, MAX_AGE.model, "estimate"))).toEqual([]);
    expect(kinds(app(0, MAX_AGE.battles, MAX_AGE.model, "sample"))).toEqual([]);
    expect(kinds({ ...app(0, 0, 0), stats: null })).toEqual([]);
  });
  it("warns when a date cannot be read", () => {
    expect(kinds({ ...app(0, 0, 0), fetchedAt: "x" })).toEqual(["Your cards"]);
  });
});

describe("data that is on the device already", () => {
  const live = (stats: unknown, model: unknown, training: unknown) => ({ player: { name: "new" }, stats, model, training }) as unknown as LiveData;
  it("stays in use when the server has nothing new or cannot read it", () => {
    expect(withKept(live(null, null, null), live("s", "m", "t"))).toMatchObject({ stats: "s", model: "m", training: "t" });
    expect(withKept(live("S", null, "T"), live("s", "m", "t"))).toMatchObject({ stats: "S", model: "m", training: "T" });
    expect(withKept(live(null, null, null), null)).toMatchObject({ stats: null, model: null, training: null });
    // A server that is behind does not take newer stats away again.
    const [older, newer] = ["2026-12-23T21:59:17Z", "2026-12-23T22:17:31Z"].map((updatedAt) => ({ updatedAt }));
    expect(withKept(live(older, null, null), live(newer, null, null)).stats).toBe(newer);
    expect(withKept(live(newer, null, null), live(older, null, null)).stats).toBe(newer);
  });
});
