"use client";

import { useState } from "react";
import { exportSaved, forgetPlayer } from "@/lib/store";

/** A screen that fails. The rest of the app stays, and nothing that was saved is lost. */
export default function ScreenError({ retry }: { error: unknown; retry: () => void }) {
  const [copy, setCopy] = useState("");
  return (
    <main className="page">
      <h1>This screen failed</h1>
      <p role="alert">Something went wrong here. What you saved is still on this device. The other screens may still work.</p>
      <button className="button primary" type="button" onClick={retry}>
        Try again
      </button>
      <section>
        <h2>Does it keep failing?</h2>
        <p>
          Then the player data on this device may be damaged. You can remove it and look up the player again. Your saved decks,
          ideas and chats stay. Battles that the game itself does not show any more are lost.
        </p>
        <button
          className="button wide"
          type="button"
          onClick={async () => {
            await forgetPlayer();
            location.reload();
          }}
        >
          Remove the player data
        </button>
        <button
          className="button wide"
          type="button"
          onClick={async () => {
            const done = await navigator.clipboard.writeText(exportSaved()).then(() => true, () => false);
            setCopy(done ? "Copied. Paste it in a file that ends in .json; you can import that file later." : "Your browser did not allow copying.");
          }}
        >
          Copy what I saved
        </button>
        <p className="note" role="status">
          {copy}
        </p>
      </section>
    </main>
  );
}
