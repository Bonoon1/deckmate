import { search } from "./app.ts";

/** Runs the deck search off the main thread, so the screen never freezes. */
self.onmessage = () => self.postMessage(search.recommend());
