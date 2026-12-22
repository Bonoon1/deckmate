import { NextResponse, type NextRequest } from "next/server.js";
import { fail, isReady } from "../../../server/live.ts";
import { COOKIE, configuredPin, cookieValue, tryPin } from "../../../server/pin.ts";

export async function POST(request: NextRequest) {
  const pin = configuredPin();
  if (!isReady() || !pin) return fail("not-configured");
  const body: unknown = await request.json().catch(() => null);
  const input = body && typeof body === "object" && "pin" in body && typeof body.pin === "string" ? body.pin : "";
  const from = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? "unknown";
  const result = tryPin(input.slice(0, 200), from);
  if (result !== "ok") return fail(result);
  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  response.cookies.set(COOKIE, cookieValue(pin), {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/api",
    maxAge: 180 * 24 * 3600,
  });
  return response;
}
