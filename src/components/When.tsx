"use client";

import { useSyncExternalStore } from "react";
import { dateTime } from "@/lib/format";

const never = () => () => {};

/** A date in the visitor's own time zone. The server does not know that zone, so it sends UTC first. */
export function When({ date }: { date: Date }) {
  return useSyncExternalStore(never, () => dateTime(date), () => dateTime(date, "UTC"));
}
