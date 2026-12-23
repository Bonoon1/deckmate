import type { NextRequest } from "next/server.js";
import { fail, failFrom, isReady, loadPlayer, reply } from "../../../server/live.ts";
import { COOKIE, isUnlocked } from "../../../server/pin.ts";
import { parseTag } from "../../../lib/tag.ts";

/** POST, so the tag stays out of the address and out of server logs. */
export async function POST(request: NextRequest) {
  if (!isReady()) return fail("not-configured");
  if (!isUnlocked(request.cookies.get(COOKIE)?.value)) return fail("locked");
  const body: unknown = await request.json().catch(() => null);
  const tag = body && typeof body === "object" && "tag" in body && typeof body.tag === "string" ? parseTag(body.tag) : null;
  if (!tag) return fail("bad-tag");
  try {
    return reply(await loadPlayer(tag));
  } catch (e) {
    return failFrom(e);
  }
}
