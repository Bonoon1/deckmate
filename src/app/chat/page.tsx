"use client";

import { useEffect, useRef, useState } from "react";
import type { Block } from "@/chat/respond";
import { DeckCard } from "@/components/DeckCard";
import { Notices } from "@/components/Notices";
import { NeedPlayer } from "@/components/Shell";
import { basisOf } from "@/lib/app";
import { askAi } from "@/lib/ask";
import { inBackground } from "@/lib/useJob";
import { changeSettings, EMPTY_CHAT, freshApp, getState, post, saveChat, saveIdea, update, useApp, useAppState, type AppState, type Message } from "@/lib/store";

const STARTERS = ["Best decks for me", "Build something around Hog and Tesla", "I like to play defensive", "Clan War decks", "Which card should I upgrade first?"];
const FOLLOW_UPS = ["Cheaper", "Better", "What is weak about it?", "Which swaps are there?", "Show the matchups", "What beats this deck?", "Why these cards?"];

/** Keeps the chat inside the part of the screen the keyboard leaves free. */
function useVisibleHeight() {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const root = document.documentElement;
    const fit = () => {
      root.style.setProperty("--visible-height", `${view.height}px`);
      root.style.setProperty("--visible-top", `${view.offsetTop}px`);
      root.toggleAttribute("data-keyboard", root.clientHeight - view.height > 120);
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
      root.removeAttribute("data-keyboard");
    };
  }, []);
}

/** Whether the AI answers on this device. null until the server has said so; `ask` waits for that. */
function useAi() {
  const [ai, setAi] = useState<boolean | null>(null);
  const answer = useRef<Promise<boolean> | null>(null);
  const ask = () =>
    (answer.current ??= fetch("/api/chat", { signal: AbortSignal.timeout(8000) })
      .then((r) => r.json())
      .then((x: { ai?: unknown }) => x.ai === true)
      .catch(() => false));
  useEffect(() => {
    let here = true;
    void ask().then((x) => here && setAi(x));
    return () => {
      here = false;
    };
  }, []);
  return { ai, ask };
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return blocks.map((b, i) =>
    b.type === "text" ? (
      <p key={i} className="bubble">
        {b.text}
      </p>
    ) : (
      <DeckCard key={i} deck={b.deck} title={b.title} folded={b.folded} war={b.war} heading="h2" inChat />
    ),
  );
}

function SaveIdea({ prompt, blocks }: { prompt: string; blocks: Block[] }) {
  const state = useAppState();
  const app = useApp();
  const key = JSON.stringify(blocks);
  const saved = state?.saved.ideas.some((x) => JSON.stringify(x.blocks) === key);
  return (
    <button type="button" className="button small" disabled={saved} onClick={() => saveIdea({ prompt, blocks, basis: basisOf(app, blocks) })}>
      {saved ? "Idea saved" : "Save idea"}
    </button>
  );
}

function promptBefore(messages: Message[], index: number): string | null {
  const before = messages[index - 1];
  return before?.from === "me" ? before.text : null;
}

function Conversation({ state }: { state: AppState }) {
  const app = useApp();
  const { ai, ask } = useAi();
  /** What the AI is doing now, or "" when it is not. */
  const [step, setStep] = useState("");
  const busy = !!step;
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const start = useRef<HTMLLIElement>(null);
  useVisibleHeight();
  const { messages } = state.chat;
  const total = messages.length;
  // Start reading at the newest question, or at the deck that was just added.
  const anchor = messages[total - 2]?.from === "me" ? total - 2 : total - 1;
  useEffect(() => {
    if (total) start.current?.scrollIntoView({ block: "start" });
  }, [total]);

  const send = async (message: string) => {
    const clean = message.trim();
    if (!clean || busy) return;
    setNote("");
    setText("");
    const before = getState().chat;
    update(() => ({ chat: { ...before, messages: [...before.messages, { from: "me", text: clean }] } }));
    const asked = getState().chat;
    const saved = getState().saved.decks.map((d) => d.deck);
    setStep(ai === null ? "Connecting…" : "Calculating…");
    const answer = async () =>
      (ai ?? (await ask()))
        ? askAi(await freshApp(() => setStep("Getting your latest battles…")), clean, before, post, { onStep: setStep, work: inBackground, saved })
        : { reply: await inBackground(app, { type: "respond", message: clean, context: before.context, saved }), note: "" };
    const result = await answer().catch(() => null);
    setStep("");
    if (!result) {
      // The question comes back, so nobody has to type it again.
      if (getState().chat === asked) update(() => ({ chat: before }));
      setText(clean);
      return setNote("Something went wrong with this question. Try again, or ask it in another way.");
    }
    const { reply, note } = result;
    // Someone started a new chat, or opened another one, in the meantime.
    if (getState().chat !== asked) return;
    update(() => ({
      chat: { messages: [...asked.messages, { from: "app", blocks: reply.blocks }], context: reply.context },
    }));
    if (reply.settings) changeSettings(reply.settings);
    setNote(note);
  };

  const first = messages.find((m) => m.from === "me");
  return (
    <main className="chat">
      <div className="chat-bar">
        <h1>Chat</h1>
        <p>{ai === null ? "Connecting…" : ai ? "With Gemini AI" : "Simple chat: fixed rules, no AI"}</p>
        {total > 0 && (
          <div className="chat-tools">
            <button
              type="button"
              className="button small"
              onClick={() => {
                saveChat(first?.from === "me" ? first.text : "Deck chat", state.chat);
                setNote("Chat saved. You find it under Saved.");
              }}
            >
              Save chat
            </button>
            <button
              type="button"
              className="button small"
              onClick={() => {
                update(() => ({ chat: EMPTY_CHAT }));
                setNote("");
              }}
            >
              New chat
            </button>
          </div>
        )}
      </div>
      <Notices brief={total > 0} />
      <ol className="messages">
        {total === 0 && (
          <li className="from-app">
            <p className="bubble">
              Name cards or a play style, in English or Dutch. I will work out a deck, tell you what is weak about it, and look
              for a better version. You can also ask for your best decks, swaps, matchups, counter decks, upgrades and Clan War
              decks, or send a deck link.
              {ai && " Your messages and the calculated decks go to Google Gemini, so leave out anything personal."}
            </p>
          </li>
        )}
        {messages.map((m, i) => {
          const prompt = m.from === "app" ? promptBefore(messages, i) : null;
          return (
            <li key={i} className={`from-${m.from}`} ref={i === anchor ? start : undefined}>
              {m.from === "me" ? <p className="bubble">{m.text}</p> : <Blocks blocks={m.blocks} />}
              {m.from === "app" && prompt && m.blocks.some((b) => b.type === "deck") && (
                <SaveIdea prompt={prompt} blocks={m.blocks} />
              )}
            </li>
          );
        })}
        {busy && (
          <li className="from-app">
            <p className="bubble" role="status">
              {step}
            </p>
          </li>
        )}
      </ol>
      <div className="composer">
        <p className="note" role="status">
          {note}
        </p>
        <div className="chips">
          {(state.chat.context.deck ? FOLLOW_UPS : STARTERS).map((s) => (
            <button key={s} type="button" className="chip" disabled={busy} onClick={() => void send(s)}>
              {s}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
        >
          <label className="visually-hidden" htmlFor="message">
            Message
          </label>
          <input
            id="message"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={ai ? "Ask anything about decks" : "Cards or a play style"}
            autoComplete="off"
            enterKeyHint="send"
            maxLength={300}
          />
          <button className="button primary" type="submit" disabled={busy || !text.trim()}>
            Send
          </button>
        </form>
      </div>
    </main>
  );
}

export default function ChatPage() {
  const state = useAppState();
  if (state?.player) return <Conversation state={state} />;
  return (
    <main className="page">
      <h1>Chat</h1>
      {state && (
        <>
          <Notices />
          <NeedPlayer reason="The chat builds decks from the cards a player owns." />
        </>
      )}
    </main>
  );
}
