import type { NextRequest } from "next/server.js";
import { choose, explain, geminiKey, invent } from "../../../server/gemini.ts";
import { fail, failFrom, reply } from "../../../server/live.ts";
import { COOKIE, configuredPin, isUnlocked } from "../../../server/pin.ts";

/** Two tries of the smart model and then the quick one. */
export const maxDuration = 150;

const isReady = () => !!geminiKey() && !!configuredPin();
const unlocked = (request: NextRequest) => isUnlocked(request.cookies.get(COOKIE)?.value);

/** Tells the chat screen which chat is active on this device. */
export const GET = (request: NextRequest) => reply({ ai: isReady() && unlocked(request) });

const MAX_DATA = 60_000;
const text = (x: unknown, max: number) => (typeof x === "string" ? x.slice(0, max) : "");
const texts = (x: unknown, count: number, max: number) =>
  Array.isArray(x) ? x.slice(0, count).flatMap((t) => (typeof t === "string" ? [t.slice(0, max)] : [])) : [];

/** Only behind the PIN: the free quota is small, and the AI is for the owner alone. */
export async function POST(request: NextRequest) {
  if (!isReady()) return fail("not-configured");
  if (!unlocked(request)) return fail("locked");
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const message = text(body?.message, 300);
  if (!body || !message) return fail("unexpected");
  try {
    if (body.step === "choose")
      return reply({
        choice: await choose({
          message,
          cards: texts(body.cards, 300, 40),
          deck: Array.isArray(body.deck) ? texts(body.deck, 8, 40) : null,
          ownDeck: Array.isArray(body.ownDeck) ? texts(body.ownDeck, 8, 40) : null,
          recent: texts(body.recent, 6, 400),
        }),
      });
    if (body.step === "invent")
      return reply({
        ideas: await invent({
          message,
          locked: texts(body.locked, 8, 40),
          excluded: texts(body.excluded, 50, 40),
          data: text(body.data, MAX_DATA),
        }),
      });
    if (body.step === "explain")
      return reply({
        text: await explain({
          message,
          language: body.language === "nl" ? "nl" : "en",
          facts: text(body.facts, MAX_DATA),
          reason: text(body.reason, 300) || undefined,
          question: body.question === true,
          problem: text(body.problem, 200) || undefined,
        }),
      });
    return fail("unexpected");
  } catch (e) {
    return failFrom(e);
  }
}
