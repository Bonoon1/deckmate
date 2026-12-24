"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { DeckCard } from "@/components/DeckCard";
import { Page } from "@/components/Shell";
import { TeamCard } from "@/components/TeamCard";
import type { Block } from "@/chat/respond";
import { basisOf } from "@/lib/app";
import { useJob } from "@/lib/useJob";
import {
  deleteItem,
  exportSaved,
  importSaved,
  renameItem,
  update,
  useApp,
  useAppState,
  type SavedIdea,
  type SavedKind,
  type SavedTeam,
} from "@/lib/store";

function Item({ kind, id, name, children }: { kind: SavedKind; id: string; name: string; children: React.ReactNode }) {
  const [mode, setMode] = useState<"view" | "rename" | "delete">("view");
  const [draft, setDraft] = useState(name);
  const [open, setOpen] = useState(false);
  /** After renaming, or keeping an item, the keyboard and the screen reader go on where they were. */
  const [came, setCame] = useState<"rename" | "delete" | null>(null);
  const back = () => {
    setCame(mode === "view" ? null : mode);
    setMode("view");
  };
  return (
    <li className="saved-item">
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>{name}</summary>
        {/* Worked out only when it is opened, so a long list stays fast. */}
        {open && children}
      </details>
      {mode === "rename" ? (
        <form
          className="rename"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) renameItem(kind, id, draft.trim());
            back();
          }}
        >
          <label className="visually-hidden" htmlFor={`name-${id}`}>
            New name
          </label>
          <input id={`name-${id}`} value={draft} maxLength={80} autoFocus onChange={(e) => setDraft(e.target.value)} />
          <button className="button primary small" type="submit" disabled={!draft.trim()}>
            Save name
          </button>
        </form>
      ) : mode === "delete" ? (
        <div className="saved-actions">
          <p>Delete this for good?</p>
          <button className="button danger small" type="button" onClick={() => deleteItem(kind, id)}>
            Delete
          </button>
          <button className="button small" type="button" autoFocus onClick={back}>
            Keep
          </button>
        </div>
      ) : (
        <div className="saved-actions">
          <button
            className="button small"
            type="button"
            autoFocus={came === "rename"}
            onClick={() => {
              setDraft(name);
              setMode("rename");
            }}
          >
            Rename
          </button>
          <button className="button small" type="button" autoFocus={came === "delete"} onClick={() => setMode("delete")}>
            Delete
          </button>
        </div>
      )}
    </li>
  );
}

const Blocks = ({ blocks }: { blocks: readonly Block[] }) =>
  blocks.map((b, i) =>
    b.type === "text" ? (
      <p key={i} className="pre">
        {b.text}
      </p>
    ) : (
      <DeckCard key={i} deck={b.deck} title={b.title} folded={b.folded} war={b.war} />
    ),
  );

/** A saved answer, worked out again when a newer model is live. What was saved stays as it was. */
function Idea({ idea: { prompt, blocks, basis } }: { idea: SavedIdea }) {
  const app = useApp();
  const older = app.predictions !== "sample" && basis?.model !== app.engine.model.version;
  const renewed = useJob(app, older ? { type: "renew", idea: { prompt, blocks, ...(basis ? { basis } : {}) } } : null);
  // The model is the same, but the player's levels or the decks around them are not.
  const moved = !older && basis?.mode === app.mode && basisOf(app, blocks).wins.some((win, i) => Math.abs(win - (basis.wins[i] ?? win)) >= 0.05);
  return (
    <>
      <p className="note">You asked: {prompt}</p>
      {moved && <p className="note">Figures in this text are from when you saved it. Figures under a deck count the levels you have now.</p>}
      {older && (
        <>
          <h3>With the newest model</h3>
          <p className="note" role="status">
            {renewed ? "The predictions are newer than this idea, so the app worked it out again." : "The predictions are newer than this idea. Working it out again…"}
          </p>
          {renewed && <Blocks blocks={renewed} />}
          <h3>The answer you saved</h3>
          <p className="note">Figures in this text are from that moment. Figures under a deck are always the newest.</p>
        </>
      )}
      <Blocks blocks={blocks} />
    </>
  );
}

function Team({ team: { decks } }: { team: SavedTeam }) {
  const team = useJob<"team">(useApp(), { type: "team", decks });
  return team ? <TeamCard team={team} /> : <p className="loading" role="status">Working out this team…</p>;
}

function Section({ title, empty, children }: { title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section>
      <h2>{title}</h2>
      {children.length ? <ul className="saved-list">{children}</ul> : <p className="note">{empty}</p>}
    </section>
  );
}

/** The share sheet works best in an installed iPhone app; others get a download. */
async function exportFile(): Promise<string> {
  const name = `deckmate-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([exportSaved()], name, { type: "application/json" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return "Export shared.";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "Export cancelled.";
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return `Exported as ${name}.`;
}

export default function SavedPage() {
  const state = useAppState();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  if (!state) return <Page title="Saved">{null}</Page>;
  const { decks, teams, ideas, chats } = state.saved;
  return (
    <Page title="Saved">
      <Section title="Decks" empty="No decks yet. Tap Save under a deck to keep it here.">
        {decks.map((d) => (
          <Item key={d.id} kind="decks" id={d.id} name={d.name}>
            <DeckCard deck={d.deck} title={d.name} experimental={d.experimental} />
          </Item>
        ))}
      </Section>
      <Section title="2v2 teams" empty="No teams yet. Tap Save team under 2v2 on the Decks screen.">
        {teams.map((d) => (
          <Item key={d.id} kind="teams" id={d.id} name={d.name}>
            <Team team={d} />
          </Item>
        ))}
      </Section>
      <Section title="Ideas" empty="No ideas yet. Tap Save idea under a chat answer.">
        {ideas.map((d) => (
          <Item key={d.id} kind="ideas" id={d.id} name={d.name}>
            <Idea idea={d} />
          </Item>
        ))}
      </Section>
      <Section title="Chats" empty="No chats yet. Tap Save chat in a conversation.">
        {chats.map((d) => (
          <Item key={d.id} kind="chats" id={d.id} name={d.name}>
            <p className="note">
              {d.chat.messages.length} messages. Opening it replaces the chat you have open now.
            </p>
            <button
              className="button"
              type="button"
              onClick={() => {
                update(() => ({ chat: d.chat }));
                router.push("/chat");
              }}
            >
              Open chat
            </button>
          </Item>
        ))}
      </Section>
      <section>
        <h2>Move to another device</h2>
        <p>Everything here is stored on this device only. Export makes a file you can import somewhere else.</p>
        <p className="note browser-only">
          Safari can delete the data of a website you have not opened for 7 days. Put Deckmate on your home screen to prevent
          that: tap Share, then Add to Home Screen. The app there starts empty, so export first and import the file in the app.
        </p>
        <div className="pair">
          <button className="button" type="button" onClick={async () => setNote(await exportFile())}>
            Export
          </button>
          <button className="button" type="button" onClick={() => input.current?.click()}>
            Import
          </button>
        </div>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          hidden
          aria-label="Import file"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const text = await file.text();
            if (input.current) input.current.value = "";
            const result = importSaved(text);
            setNote(
              "error" in result
                ? result.error
                : result.added || result.settings
                  ? `Items imported: ${result.added}.${result.settings ? " Your preferences came along too." : ""}`
                  : "Nothing new in this file.",
            );
          }}
        />
        <p className="note" role="status">
          {note}
        </p>
      </section>
    </Page>
  );
}
