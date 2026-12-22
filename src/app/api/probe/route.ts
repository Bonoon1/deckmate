import type { NextRequest } from "next/server.js";
import { geminiKey } from "../../../server/gemini.ts";
import { fail, reply } from "../../../server/live.ts";
import { COOKIE, isUnlocked } from "../../../server/pin.ts";

/** Temporary: measures how fast each free model answers. Preview only, behind the PIN. */
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const key = geminiKey();
  if (process.env.VERCEL_ENV !== "preview" || !key) return fail("not-configured");
  if (!isUnlocked(request.cookies.get(COOKIE)?.value)) return fail("locked");
  const body = (await request.json()) as Record<string, unknown>;
  const started = Date.now();
  try {
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, store: false }),
      signal: AbortSignal.timeout(200_000),
      cache: "no-store",
    });
    const headers = Date.now() - started;
    const answer = (await response.text()).slice(0, 20_000);
    return reply({ status: response.status, headers, ms: Date.now() - started, answer });
  } catch (e) {
    return reply({ status: 0, ms: Date.now() - started, answer: e instanceof Error ? e.name : "error" });
  }
}
