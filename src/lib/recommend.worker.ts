import { appFor } from "./app.ts";
import type { LiveData } from "./live.ts";

/** Runs the deck search off the main thread, so the screen never freezes. */
self.onmessage = (e: MessageEvent<LiveData | null>) => self.postMessage(appFor(e.data).search.recommend());
