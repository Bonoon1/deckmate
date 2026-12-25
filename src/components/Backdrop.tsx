/**
 * Waves with a golden light behind them, on every screen. The glass of the app needs something to shine
 * through. Only shades of blue lie next to each other: blocks of different colours soon look like the flag
 * of a country. Colours come from globals.css, so light and dark each have their own.
 */
export function Backdrop() {
  return (
    <svg className="backdrop" viewBox="0 0 520 900" preserveAspectRatio="xMidYMid slice" aria-hidden focusable="false">
      <defs>
        <radialGradient id="glow">
          <stop offset="0" className="glow-heart" />
          <stop offset="0.45" className="glow-ring" />
          <stop offset="1" className="glow-edge" />
        </radialGradient>
      </defs>
      <circle cx="420" cy="84" r="270" fill="url(#glow)" />
      <path className="wave wave-1" d="M-40 262C70 176 168 330 292 236C392 160 470 214 570 158V940H-40Z" />
      <path className="wave wave-2" d="M-40 372C60 440 150 330 262 388C382 450 452 330 570 366V940H-40Z" />
      <path className="wave wave-3" d="M-40 590C80 500 180 640 306 552C410 480 480 560 570 506V940H-40Z" />
      <path className="wave wave-4" d="M-40 716C70 786 170 672 288 734C400 792 470 690 570 724V940H-40Z" />
    </svg>
  );
}
