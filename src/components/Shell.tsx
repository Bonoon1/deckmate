"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { useApp, useAppState } from "@/lib/store";
import { Backdrop } from "./Backdrop";
import { Notices } from "./Notices";
import { Optional } from "./Optional";

const TABS = [
  { href: "/", label: "Player", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 9c0-4 3.6-6 8-6s8 2 8 6" },
  { href: "/decks", label: "Decks", icon: "M4 7h10v14H4zM8 7V3h12v14h-6" },
  { href: "/tools", label: "Tools", icon: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6" },
  { href: "/meta", label: "Meta", icon: "M4 20V11h4v9M10 20V4h4v16M16 20v-6h4v6" },
  { href: "/chat", label: "Chat", icon: "M4 4h16v12h-9l-5 4v-4H4z" },
  { href: "/saved", label: "Saved", icon: "M6 21V3h13l-3 5 3 5H6" },
];

/** Which tab a screen belongs to, or -1 for a page that does not exist. */
const tabOf = (path: string) => TABS.findIndex((t) => path === t.href || (t.href === "/meta" && (path === "/model" || path === "/card")));

/** One label for the whole app: what is real here and what is not? */
function DataLabel() {
  const app = useApp();
  const enough = app.training && app.training.reason !== "not-enough-data";
  const [text, kind] =
    app.predictions === "model"
      ? ["Live, tested model", "sample live"]
      : app.predictions === "estimate"
        ? enough
          ? ["Live, early estimates", "sample live"]
          : ["Not enough data: estimates", "sample"]
        : ["Live player, sample predictions", "sample"];
  return (
    <Link className="label-link" href="/model" aria-label={`${text}. How good are the predictions?`}>
      <span className={kind}>{text}</span>
    </Link>
  );
}

/** Keeps the app on the device, so it also opens without a connection. A new build brings a new version. */
function useOfflineCopy() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    navigator.serviceWorker?.register(`/sw.js?v=${process.env.BUILD_VERSION}`).catch(() => {
      // Everything works without it, as long as there is a connection.
    });
  }, []);
}

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const hasPlayer = !!useAppState()?.player;
  const at = tabOf(path);
  useOfflineCopy();
  return (
    // The highlight in the navigation and the waves behind it move along with the open tab.
    <div className="shell" data-tab={at < 0 ? undefined : at} style={{ "--at": Math.max(at, 0) } as React.CSSProperties}>
      <Backdrop />
      <header className="top">
        <span className="brand">
          <span className="brand-flag" aria-hidden />
          Deckmate
        </span>
        <Optional key={path}>{hasPlayer && <DataLabel />}</Optional>
      </header>
      {children}
      <nav className="nav" aria-label="Main">
        {TABS.map((t, i) => (
          <Link key={t.href} href={t.href} aria-current={i === at ? "page" : undefined}>
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d={t.icon} />
            </svg>
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function DataNote() {
  const app = useApp();
  if (app.predictions !== "sample")
    return <p>Players and battles come from the official game API. Figures cover only the battles this app collected.</p>;
  return (
    <p>
      This player is real, but the predictions, known decks and win rates still come from made-up sample data. That changes
      when enough battles have been collected.
    </p>
  );
}

export function Page({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  /** The main button, fixed above the navigation. */
  action?: React.ReactNode;
}) {
  const hasPlayer = !!useAppState()?.player;
  return (
    <main className={action ? "page with-action" : "page"}>
      <h1>{title}</h1>
      <Notices />
      {children}
      <footer className="legal">
        <Optional>{hasPlayer && <DataNote />}</Optional>
        <p>
          This material is unofficial and is not endorsed by Supercell. For more information see{" "}
          <a href="https://supercell.com/en/fan-content-policy/" target="_blank" rel="noreferrer">
            Supercell&apos;s Fan Content Policy
          </a>
          .
        </p>
      </footer>
      {action && <div className="action-bar">{action}</div>}
    </main>
  );
}

export function NeedPlayer({ reason }: { reason: string }) {
  return (
    <div className="empty">
      <p>{reason}</p>
      <Link className="button primary" href="/">
        Enter your player tag
      </Link>
    </div>
  );
}
