"use client";

import { LEAGUES } from "@/engine";
import { leagueDoubt, placeOf } from "@/lib/app";
import { whole } from "@/lib/format";
import { useApp } from "@/lib/store";

/** Where the player stands in Ranked this season, by number and by name. */
export function League() {
  const { player, battles } = useApp();
  const place = placeOf(player, "ranked");
  const doubt = leagueDoubt({ player, battles, place });
  const league = place.league ?? 1;
  const top = league === LEAGUES.length;
  return (
    <section className="league">
      <h2>Ranked</h2>
      <p className="league-name">
        <strong>
          League {league} of {LEAGUES.length}
        </strong>
        <span>{LEAGUES[league - 1]}</span>
      </p>
      <ol aria-hidden>
        {LEAGUES.map((name, i) => (
          <li key={name} className={i < league ? "reached" : undefined}>
            {i + 1}
          </li>
        ))}
      </ol>
      <p className="note">
        {doubt ??
          (top
            ? place.rating
              ? `Your rating is ${whole(place.rating)}.`
              : "The game gives no rating for you yet."
            : "Your league this season. The game does not tell how many steps you are from the next one.")}
      </p>
    </section>
  );
}
