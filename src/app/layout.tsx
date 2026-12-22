import type { Metadata, Viewport } from "next";
import { Barlow, Barlow_Condensed } from "next/font/google";
import { Shell } from "@/components/Shell";
import "./globals.css";

const body = Barlow({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-body" });
const label = Barlow_Condensed({ subsets: ["latin"], weight: ["600", "700"], variable: "--font-label" });

export const metadata: Metadata = {
  title: "Deckmate",
  description: "Build, rate and discuss decks from your own cards.",
  appleWebApp: { capable: true, title: "Deckmate", statusBarStyle: "default" },
  icons: { apple: "/apple-icon.png", icon: "/icon-192.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#e6ecf1" },
    { media: "(prefers-color-scheme: dark)", color: "#0a1626" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${label.variable}`}>
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
