import type { NextRequest } from "next/server.js";
import { fail, failFrom, isReady, loadPlayer, reply } from "../../../server/live.ts";
import { COOKIE, isUnlocked } from "../../../server/pin.ts";
import type { Known } from "../../../lib/live.ts";
import { parseTag } from "../../../lib/tag.ts";

/** POST, so the tag stays out of the address and out of server logs. */
export async function POST(request: NextRequest) {
  if (!isReady()) return fail("not-configured");
  if (!isUnlocked(request.cookies.get(COOKIE)?.value)) return fail("locked");
  const body = (await request.json().catch(() => null)) as { tag?: unknown; known?: Record<string, unknown> } | null;
  const tag = typeof body?.tag === "string" ? parseTag(body.tag) : null;
  const version = (key: keyof Known) => (typeof body?.known?.[key] === "string" ? body.known[key] : undefined);
  if (!tag) return fail("bad-tag");
  try {
    return reply(await loadPlayer(tag, { stats: version("stats"), model: version("model") }));
  } catch (e) {
    return failFrom(e);
  }
}
