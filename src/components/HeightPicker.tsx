"use client";

import { placeName, type GameMode } from "@/engine";
import { leagueDoubt, opponentsNote } from "@/lib/app";
import { changeSettings, useApp } from "@/lib/store";
import { Choice } from "./Choice";

export const GAME_MODE_NAMES: [GameMode, string][] = [["ladder", "Trophy Road"], ["ranked", "Ranked"]];
export const MODE_NAMES = Object.fromEntries(GAME_MODE_NAMES) as Record<GameMode, string>;

/** Which mode decks are for, and against which decks they are therefore scored. */
export function HeightPicker() {
  const app = useApp();
  const doubt = leagueDoubt(app);
  return (
    <div className="height">
      <Choice label="Make decks for" value={app.mode} options={GAME_MODE_NAMES} onChange={(mode) => changeSettings({ mode })} />
      <p className="place">
        You are at <strong>{placeName(app.place)}</strong>
      </p>
      <p className="note">{opponentsNote(app)}</p>
      {doubt && <p className="note">{doubt}</p>}
    </div>
  );
}
