import cards from "../../data/sample/cards.json";
import metaDecks from "../../data/sample/meta-decks.json";
import model from "../../data/sample/model.json";
import player from "../../data/sample/player.json";
import battles from "../../data/sample/battlelog.json";
import stats from "../../data/sample/stats.json";
import roles from "../../data/card-roles.json";
import type { ApiPlayerCard, EngineData, ModelFile, StatsFile } from "../engine/index.ts";

/** Made-up data in the same shape as the official API and the real model. */
export const sampleEngineData: EngineData = {
  cards: cards.items,
  roles,
  model: model as unknown as ModelFile,
  metaDecks,
};

export interface ApiBattleSide {
  name: string;
  crowns: number;
  trophyChange?: number;
  cards: ApiPlayerCard[];
}
export interface ApiBattle {
  type: string;
  battleTime: string;
  /** Only means something in Ranked: 1 = Master I, 7 = Ultimate Champion. */
  leagueNumber?: number;
  team: ApiBattleSide[];
  opponent: ApiBattleSide[];
}
export interface ApiPlayer {
  tag: string;
  name: string;
  trophies: number;
  bestTrophies: number;
  arena: { name: string; rawName?: string };
  /** This Ranked season. Every season starts in league 1, and only league 7 has a rating (`trophies`). */
  currentPathOfLegendSeasonResult?: { leagueNumber: number; trophies: number } | null;
  cards: ApiPlayerCard[];
  supportCards: ApiPlayerCard[];
  currentDeck: ApiPlayerCard[];
}

export const samplePlayer: ApiPlayer = player;
export const sampleBattles: ApiBattle[] = battles;
export const sampleStats = stats as unknown as StatsFile;
