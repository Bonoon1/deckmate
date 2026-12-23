import { it } from "vitest";
import { movesTheRightWay } from "./tools.ts";

it.each(["attackDefence", "f2p"] as const)("%s: a higher priority moves the decks the right way", { timeout: 60_000 }, movesTheRightWay);
