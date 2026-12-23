"use client";

import { useEffect, useState } from "react";
import { LIVE_ERRORS, type LiveErrorCode } from "@/lib/live";
import { isStale, lookUp } from "@/lib/store";
import { When } from "./When";

/** Fetches someone again when asked, or when what is shown is old. */
export function Refresh({ tag, fetchedAt, find = lookUp, old = isStale, onLocked }: {
  tag: string;
  fetchedAt: string;
  find?: (tag: string) => Promise<LiveErrorCode | null>;
  /** When to refresh without being asked. */
  old?: (fetchedAt: string) => boolean;
  onLocked: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LiveErrorCode | null>(null);
  const run = async () => {
    setBusy(true);
    const problem = await find(tag);
    setError(problem);
    setBusy(false);
    if (problem === "locked") onLocked();
  };
  useEffect(() => {
    if (!old(fetchedAt)) return;
    const timer = setTimeout(run);
    return () => clearTimeout(timer);
    // Only when the screen opens: a failed refresh must not repeat itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="refresh">
      <p className="note" role="status">
        {error ? `${LIVE_ERRORS[error]} You still see the data from ` : "Updated "}
        <When date={new Date(fetchedAt)} />
        {error && "."}
      </p>
      <button className="button small" type="button" disabled={busy} onClick={run}>
        {busy ? "Refreshing…" : "Refresh"}
      </button>
    </div>
  );
}
