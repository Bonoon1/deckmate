"use client";

import { useState, useSyncExternalStore } from "react";
import { ageWarnings } from "@/lib/age";
import { useApp, useAppState, useSaveFailed } from "@/lib/store";
import { Optional } from "./Optional";

const watchConnection = (changed: () => void) => {
  addEventListener("online", changed);
  addEventListener("offline", changed);
  return () => {
    removeEventListener("online", changed);
    removeEventListener("offline", changed);
  };
};
/** True only when the device itself knows that it has no connection. */
const useOffline = () => useSyncExternalStore(watchConnection, () => !navigator.onLine, () => false);

function Age() {
  const app = useApp();
  const [now] = useState(() => Date.now());
  return ageWarnings(app, now).map((text) => <p key={text}>{text}</p>);
}

/** What someone has to know on every screen: nothing is stored, there is no connection, or the data is old. */
export function Notices({ brief = false }: {
  /** Where room is scarce: leaves out how old the data is, which every other screen tells. */
  brief?: boolean;
}) {
  const saveFailed = useSaveFailed();
  const offline = useOffline();
  const player = useAppState()?.player;
  return (
    <div className="banner notices">
      {saveFailed && (
        <p role="alert">
          Your browser could not store this. Free up space or turn off private browsing, then try again.
        </p>
      )}
      {offline && (
        <p role="status">
          You are offline.{" "}
          {player
            ? "Decks, tools and what you saved still work with the data on this device. Only a refresh and Gemini need a connection."
            : "Looking up a player needs a connection."}
        </p>
      )}
      <Optional>{player && !brief && <Age />}</Optional>
    </div>
  );
}
