"use client";

import { useState } from "react";
import { LIVE_ERRORS, type LiveErrorCode } from "@/lib/live";
import { lookUp, unlock } from "@/lib/store";
import { parseTag } from "@/lib/tag";

export function TagForm({
  intro = "Enter your player tag to see your cards and get decks you can play. You find it under your name in the game.",
  label = "Player tag",
  find = lookUp,
  locked,
  onDone,
}: {
  intro?: string;
  label?: string;
  /** Fetches whoever has this tag, and says what went wrong. */
  find?: (tag: string) => Promise<LiveErrorCode | null>;
  /** The tag of a player whose refresh needs the PIN again. */
  locked?: string;
  /** Closes the form; without it there is no player to go back to. */
  onDone?: () => void;
}) {
  const [tag, setTag] = useState(locked ?? "");
  const [pin, setPin] = useState("");
  const [askPin, setAskPin] = useState(!!locked);
  const [error, setError] = useState<LiveErrorCode | null>(null);
  const [busy, setBusy] = useState(false);

  const go = async (parsed: string) => {
    if (askPin) {
      const problem = await unlock(pin);
      if (problem) return setError(problem);
    }
    const problem = await find(parsed);
    if (problem === "locked" && !askPin) return setAskPin(true);
    setError(problem);
    if (!problem) onDone?.();
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const parsed = parseTag(tag);
    if (!parsed) return setError("bad-tag");
    setBusy(true);
    await go(parsed);
    setBusy(false);
  };

  return (
    <form className="tag-form" onSubmit={submit}>
      <p>{intro}</p>
      <label htmlFor="tag">{label}</label>
      <input
        id="tag"
        value={tag}
        onChange={(e) => {
          setTag(e.target.value);
          setError(null);
        }}
        placeholder="#2PYLQ0GR"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        aria-invalid={error === "bad-tag"}
        aria-describedby="tag-error"
      />
      {askPin && (
        <>
          <label htmlFor="pin">App PIN</label>
          <input
            id="pin"
            type="password"
            value={pin}
            autoFocus
            autoComplete="current-password"
            onChange={(e) => {
              setPin(e.target.value);
              setError(null);
            }}
            aria-invalid={error === "wrong-pin"}
            aria-describedby="pin-note tag-error"
          />
          <p id="pin-note" className="note">
            Live data is locked, because this address is public. This device stays unlocked after one time.
          </p>
        </>
      )}
      <p id="tag-error" className="error" role="alert">
        {error && LIVE_ERRORS[error]}
      </p>
      <button className="button primary" type="submit" disabled={busy || (askPin && !pin)}>
        {busy ? "Looking up…" : "Look up player"}
      </button>
      {onDone && (
        <button className="button" type="button" onClick={onDone}>
          Cancel
        </button>
      )}
    </form>
  );
}
