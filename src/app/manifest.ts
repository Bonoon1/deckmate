import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Deckmate",
    short_name: "Deckmate",
    description: "Build, rate and discuss decks from your own cards.",
    start_url: "/",
    display: "standalone",
    background_color: "#081527",
    theme_color: "#081527",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
