"use client";

import { useState } from "react";
import { readDeckLink, type CardId } from "@/engine";

/** The ways to bring in a deck: from a link, or from a list. */
export function LinkForm({ onDeck }: { onDeck: (cards: CardId[]) => void }) {
  const [text, setText] = useState("");
  const [wrong, setWrong] = useState(false);
  return (
    <form
      className="link-form"
      onSubmit={(e) => {
        e.preventDefault();
        const cards = readDeckLink(text);
        setWrong(!cards);
        if (!cards) return;
        setText("");
        onDeck(cards);
      }}
    >
      <input
        aria-label="Deck link"
        placeholder="Paste a deck link"
        value={text}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          setWrong(false);
        }}
      />
      <button className="button" type="submit" disabled={!text.trim()}>
        Load
      </button>
      {wrong && (
        <p className="error" role="alert">
          There is no deck in this text. In the game, tap Share under a deck and copy the link.
        </p>
      )}
    </form>
  );
}

export function Rows({ rows }: { rows: { key: string; title: string; detail?: string; onTap: () => void }[] }) {
  return (
    <ul className="rows">
      {rows.map((r) => (
        <li key={r.key}>
          <button type="button" onClick={r.onTap}>
            <span>{r.title}</span>
            {r.detail && <small>{r.detail}</small>}
          </button>
        </li>
      ))}
    </ul>
  );
}
