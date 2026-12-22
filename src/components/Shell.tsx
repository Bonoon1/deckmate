"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSaveFailed } from "@/lib/store";

const TABS = [
  { href: "/", label: "Player", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 9c0-4 3.6-6 8-6s8 2 8 6" },
  { href: "/decks", label: "Decks", icon: "M4 7h10v14H4zM8 7V3h12v14h-6" },
  { href: "/chat", label: "Chat", icon: "M4 4h16v12h-9l-5 4v-4H4z" },
  { href: "/saved", label: "Saved", icon: "M6 21V3h13l-3 5 3 5H6" },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const saveFailed = useSaveFailed();
  return (
    <div className="shell">
      <header className="top">
        <span className="brand">
          <span className="brand-flag" aria-hidden />
          Deckmate
        </span>
        <span className="sample">Sample data</span>
      </header>
      {saveFailed && (
        <p className="banner" role="alert">
          Your browser could not store this. Free up space or turn off private browsing, then try again.
        </p>
      )}
      {children}
      <nav className="nav" aria-label="Main">
        {TABS.map((t) => (
          <Link key={t.href} href={t.href} aria-current={path === t.href ? "page" : undefined}>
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
  return (
    <main className={action ? "page with-action" : "page"}>
      <h1>{title}</h1>
      {children}
      <footer className="legal">
        <p>Every player, battle and figure here is made up. No live data is connected yet.</p>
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
        Choose a player
      </Link>
    </div>
  );
}
