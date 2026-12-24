import { beforeEach, describe, expect, it } from "vitest";
import { samplePlayer } from "../src/lib/sample.ts";
import { parseTag } from "../src/lib/tag.ts";

const memory = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v) },
});
const store = await import("../src/lib/store.ts");
const deck = { cards: [1, 2, 3, 4, 5, 6, 7, 8], forms: { 1: "evolution" as const } };

describe("player tag", () => {
  it.each([["#2PYLQ", "#2PYLQ"], [" 2pylq ", "#2PYLQ"], ["#2OP", "#20P"], ["hello", null], ["", null], ["#P", null]])(
    "%s",
    (input, tag) => expect(parseTag(input)).toBe(tag),
  );
});

describe("saving", () => {
  beforeEach(() => store.update(() => ({ saved: { decks: [], teams: [], ideas: [], chats: [] } })));

  it("saves, renames, exports, deletes and imports", () => {
    store.saveDeck("First", deck, false);
    const { id } = store.getState().saved.decks[0]!;
    store.renameItem("decks", id, "Renamed");
    const file = store.exportSaved();
    store.deleteItem("decks", id);
    expect(store.getState().saved.decks).toEqual([]);
    expect(store.importSaved(file)).toEqual({ added: 1, settings: false });
    expect(store.importSaved(file)).toEqual({ added: 0, settings: false });
    expect(store.getState().saved.decks[0]).toMatchObject({ name: "Renamed", deck });
    expect(JSON.parse(memory.get("deckmate")!).saved.decks).toHaveLength(1);
  });

  it("keeps what a saved idea was based on, and drops a damaged basis", () => {
    const blocks = [{ type: "deck" as const, title: "Your idea", deck, folded: true }];
    store.saveIdea({ prompt: "hog", blocks, basis: { model: "trained-1", mode: "ranked", wins: [55.5] } });
    store.saveIdea({ prompt: "old", blocks });
    const file = store.exportSaved();
    store.update(() => ({ saved: { decks: [], teams: [], ideas: [], chats: [] } }));
    expect(store.importSaved(file)).toEqual({ added: 2, settings: false });
    expect(store.getState().saved.ideas.map((i) => i.basis)).toEqual([undefined, { model: "trained-1", mode: "ranked", wins: [55.5] }]);
    const broken = store.readSaved(JSON.parse(file.replace("[\n            55.5\n          ]", '["high"]')).saved)!;
    expect(broken.ideas.map((i) => i.basis)).toEqual([undefined, undefined]);
  });

  it("keeps 2v2 teams, and leaves the partner out of an export", () => {
    const other = { cards: [11, 12, 13, 14, 15, 16, 17, 18], forms: {} };
    store.update(() => ({ partner: { fetchedAt: "2026-12-23T21:00:00Z", player: { ...samplePlayer, tag: "#2PYLL", name: "Someone Else" } } }));
    store.saveTeam("Us", [deck, other]);
    expect(JSON.parse(memory.get("deckmate")!).partner.player.tag).toBe("#2PYLL");
    const file = store.exportSaved();
    expect(file).not.toMatch(/2PYLL|Someone Else/);
    store.deleteItem("teams", store.getState().saved.teams[0]!.id);
    expect(store.importSaved(file)).toEqual({ added: 1, settings: false });
    expect(store.getState().saved.teams[0]).toMatchObject({ name: "Us", decks: [deck, other] });
    // An import does not touch who is set as partner.
    expect(store.getState().partner?.player.tag).toBe("#2PYLL");
    store.forgetPartner();
    expect(memory.get("deckmate")).not.toMatch(/2PYLL|Someone Else/);
  });

  it("reads exports from before there was 2v2, and drops half teams", () => {
    store.saveDeck("First", deck, false);
    store.saveTeam("Us", [deck, deck]);
    const file = JSON.parse(store.exportSaved());
    store.update(() => ({ saved: { decks: [], teams: [], ideas: [], chats: [] } }));
    const [team] = file.saved.teams;
    const older = { ...file.saved };
    delete older.teams;
    expect(store.importSaved(JSON.stringify({ ...file, saved: older }))).toEqual({ added: 1, settings: false });
    for (const decks of [null, [deck], [deck, deck, deck], [deck, { cards: [1], forms: {} }]])
      expect(store.importSaved(JSON.stringify({ ...file, saved: { ...file.saved, decks: [], teams: [{ ...team, id: "x", decks }] } }))).toEqual({ added: 0, settings: false });
    expect(store.getState().saved.teams).toEqual([]);
  });

  it("takes preferences along, but never over those already set here", () => {
    store.changeSettings({ mode: "ladder", excluded: [26000000], priorities: { f2p: "high" } });
    const file = store.exportSaved();
    store.changeSettings({ excluded: [26000001] });
    expect(store.importSaved(file)).toEqual({ added: 0, settings: false });
    expect(store.getState().settings.excluded).toEqual([26000001]);
    store.changeSettings({ mode: null, excluded: [], priorities: { f2p: "none" } });
    expect(store.importSaved(file)).toEqual({ added: 0, settings: true });
    expect(store.getState().settings).toEqual({ mode: "ladder", excluded: [26000000], priorities: { f2p: "high" }, popular: false });
  });

  it("refuses damaged files and leaves saved items alone", () => {
    store.saveDeck("Keep", deck, false);
    for (const bad of ["nope", "{}", "null", '{"app":"deckmate","version":1,"saved":{"decks":1}}'])
      expect(store.importSaved(bad)).toHaveProperty("error");
    const half = { app: "deckmate", version: 1, saved: { decks: [{ id: "x", name: "Bad", savedAt: "", deck: { cards: ["<b>"] } }], ideas: [], chats: [] } };
    expect(store.importSaved(JSON.stringify(half))).toEqual({ added: 0, settings: false });
    expect(store.getState().saved.decks.map((d) => d.name)).toEqual(["Keep"]);
  });
});
