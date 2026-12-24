"use client";

import { changeSettings, useApp } from "@/lib/store";
import { Choice } from "./Choice";

const KINDS = [["all", "All decks"], ["popular", "Popular only"]] as const;

/** Whether the app may put decks together itself. One choice for every place that makes decks. */
export function DeckKind() {
  const { popular } = useApp().settings;
  return (
    <div>
      <Choice label="Which decks" value={popular ? "popular" : "all"} options={KINDS} onChange={(kind) => changeSettings({ popular: kind === "popular" })} />
      {popular && <p className="note">Only decks that were played a lot in the collected battles, and none that the app puts together itself.</p>}
    </div>
  );
}
