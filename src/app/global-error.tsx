"use client";

import { forgetPlayer } from "@/lib/store";

/** The last resort, for when even the frame of the app fails. It cannot count on any style of the app. */
export default function AppError() {
  const button = { display: "block", minHeight: 48, margin: "12px 0", padding: "0 20px", font: "inherit" };
  return (
    <html lang="en">
      <body style={{ maxWidth: 440, margin: "0 auto", padding: "15vh 20px", font: "17px/1.5 system-ui, sans-serif" }}>
        <title>Deckmate</title>
        <h1>Deckmate could not start</h1>
        <p>Something went wrong. What you saved is still on this device.</p>
        <button type="button" style={button} onClick={() => location.reload()}>
          Start again
        </button>
        <p>Does this keep coming back? Then remove the player data and look up the player again. Your saved decks, ideas and chats stay.</p>
        <button type="button" style={button} onClick={() => void forgetPlayer().finally(() => location.reload())}>
          Remove the player data
        </button>
      </body>
    </html>
  );
}
