import type { DeckMetrics, Style, Weakness } from "../engine/index.ts";
import type { Advice } from "./ideas.ts";
import type { Lang } from "./parse.ts";

const num = (x: number, digits = 1) => x.toFixed(digits);
const signed = (x: number, digits = 1) => `${x >= 0 ? "+" : "−"}${num(Math.abs(x), digits)}`;

const ROLE = {
  en: {
    "win-condition": "win condition", "small-spell": "small spell", "big-spell": "big spell",
    "support-spell": "support spell", "anti-air": "anti-air", splash: "splash damage", building: "building",
    tank: "tank", cycle: "cheap cycle card", swarm: "swarm", flying: "flying unit",
    "tank-killer": "tank killer", "building-targeter": "building targeter",
  },
  nl: {
    "win-condition": "win condition", "small-spell": "kleine spell", "big-spell": "grote spell",
    "support-spell": "ondersteunende spell", "anti-air": "luchtverdediging", splash: "gebiedsschade", building: "gebouw",
    tank: "tank", cycle: "goedkope cycle-kaart", swarm: "zwerm", flying: "vliegende eenheid",
    "tank-killer": "tankdoder", "building-targeter": "aanvaller van gebouwen",
  },
} as const;

const STYLE: Record<Lang, Record<Style, string>> = {
  en: { defensive: "defensive", aggressive: "aggressive", fast: "fast and cheap", heavy: "heavy", air: "air", bait: "bait", siege: "siege", control: "control", f2p: "free-to-play friendly" },
  nl: { defensive: "verdedigend", aggressive: "aanvallend", fast: "snel en goedkoop", heavy: "zwaar", air: "lucht", bait: "bait", siege: "siege", control: "control", f2p: "haalbaar zonder te betalen" },
};

/** The part of the deck figures that a comparison names. */
type Figures = Pick<DeckMetrics, "winRate" | "cardsWinRate" | "exactGames" | "averageElixir">;
/** "stays 3.13" when nothing changes that a reader can see. */
const elixir = (a: Figures, b: Figures, stays = "stays") =>
  num(a.averageElixir, 2) === num(b.averageElixir, 2) ? `${stays} ${num(b.averageElixir, 2)}` : null;
interface Score {
  won: number;
  lost: number;
  drawn: number;
}
interface Change {
  score: number;
  winFrom: number;
  winTo: number;
}

const en = {
  and: "and",
  ideaTitle: "Your idea",
  variantTitle: "Higher-scoring variant",
  cheaperTitle: "Cheaper version",
  changedTitle: "Updated deck",
  currentTitle: "Your deck",
  aiTitle: "Gemini's idea",
  previousTitle: "the previous idea",
  figures: (from: string, a: Figures, b: Figures) =>
    `Worked out by the app: predicted win rate ${num(b.winRate)}%, against ${num(a.winRate)}% for "${from}".${
      a.exactGames && !b.exactGames && a.cardsWinRate !== a.winRate
        ? ` That is not quite even, because ${a.exactGames} real games with "${from}" are already in the figures and none with this one. By the cards alone it is ${num(b.cardsWinRate)}% against ${num(a.cardsWinRate)}%.`
        : ""
    } Average elixir ${elixir(a, b) ?? `goes from ${num(a.averageElixir, 2)} to ${num(b.averageElixir, 2)}`}.`,
  breaks: (codes: readonly Advice[]) => `Watch out: ${codes.map((c) => ({ "anti-air": "fewer than 2 troops or buildings hit air", "no-spell": "there is no damage spell", "no-win-condition": "there is no win condition" })[c]).join(", and ")}.`,
  alsoTested: "Gemini's other ideas, with their predicted win rate:",
  tested: (swaps: string, win: number) => `${swaps}: ${num(win)}%`,
  counted: (games: number, total: Score, decks: readonly (Score & { name: string })[]) =>
    [`Counted by the app, your last ${games} battles without duels: ${total.won} won, ${total.lost} lost${total.drawn ? `, ${total.drawn} drawn` : ""}.`, ...decks.map((d) => `• ${d.name}: ${d.won} won, ${d.lost} lost`)].join("\n"),
  greeting: "Hi! Ask me anything about your decks. I can build one around a card, improve yours, tell you why you lose, or explain how to counter something.",
  offTopic: "I only know about Clash Royale. Ask me about your decks, your battles or a card.",
  byFigures: "By the figures alone, the app found no better variant within three swaps.",
  worked: (cards: string, based: string | null) =>
    `Here is your idea worked out.${cards ? ` I kept ${cards} in the deck.` : ""}${based ? ` It starts from the known deck ${based}.` : ""}`,
  style: (style: Style) => `I looked for a ${STYLE.en[style]} deck.`,
  skipped: (cards: string) => `Left out as you asked: ${cards}.`,
  weakTitle: "What is weak about it:",
  noWeak: "I found no clear weak spot in the checks I can do.",
  weak: (w: Weakness): string => {
    switch (w.code) {
      case "bad-matchup": return `Hard matchup: ${w.matchup}, predicted win rate ${num(w.value!)}%.`;
      case "few-anti-air": return w.value === 1 ? "Only 1 troop or building can hit air." : `Only ${w.value} troops or buildings can hit air.`;
      case "no-building": return "No building to pull building-targeters away from your towers.";
      case "no-small-spell": return "No small spell against swarms.";
      case "no-big-spell": return "No big spell to finish a tower or hit support troops.";
      case "no-splash": return "No troop or building with splash damage.";
      case "no-tank-killer": return "No card that takes down tanks quickly.";
      case "expensive": return `Expensive: ${num(w.value!)} average elixir.`;
      case "attack-heavy": return `Leans on attack (${num(w.value!, 0)} out of 100), so defence is thin.`;
      case "defence-heavy": return `Leans on defence (${num(w.value!, 0)} out of 100), so it attacks slowly.`;
      case "uncertain": return `The prediction is uncertain: confidence ${num(w.value!, 0)} out of 100.`;
    }
  },
  better: (c: Change) =>
    `This variant scores higher: ${signed(c.score)} points. Win rate goes from ${num(c.winFrom)}% to ${num(c.winTo)}%.`,
  gaveUp: (card: string) => `Keeping every card you named gave nothing better, so this one gives up ${card}.`,
  noBetter: "I found no better variant within three swaps.",
  swapped: "What I swapped:",
  formsOnly: "The cards stay the same; only the choice of Evolutions and Heroes is different.",
  swap: (out: string, into: string, why: string) => `${out} → ${into}${why ? `: ${why}` : ""}.`,
  adds: (role: keyof typeof ROLE.en) => `adds a missing role (${ROLE.en[role]})`,
  helps: (deck: string, gain: number) => `${signed(gain)} points against ${deck}`,
  overall: "best total score together with the other cards",
  change: (c: Change) => `Score ${signed(c.score)}. Win rate goes from ${num(c.winFrom)}% to ${num(c.winTo)}%.`,
  cheaper: (from: number, to: number) => `Average elixir goes from ${num(from, 2)} to ${num(to, 2)}.`,
  noCheaper: "I found no valid cheaper version within three swaps.",
  removed: (cards: string) => `I took out ${cards}.`,
  notInDeck: (cards: string) => `${cards} is not in this deck, so nothing changes. I will leave it out from now on.`,
  noWithout: "I cannot make a valid deck from your cards without that.",
  whyCard: (card: string, roles: string, alternative?: { card: string; change: number }) =>
    `${card} is here as: ${roles}.${
      alternative
        ? alternative.change < 0
          ? ` The best replacement is ${alternative.card}, and that lowers the score by ${num(-alternative.change)}.`
          : ` ${alternative.card} would score ${signed(alternative.change)} here, so this card can go.`
        : " There is no valid replacement in your collection."
    }`,
  whyAll: "What each card does:",
  whyNotIn: (card: string) => `${card} is not in this deck.`,
  rate: (win: number, confidence: number) =>
    `Predicted win rate at equal levels: ${num(win)}%, with confidence ${num(confidence, 0)} out of 100.`,
  best: (deck: string, win: number) => `Best matchup: ${deck}, ${num(win)}%.`,
  needDeck: "There is no deck in this chat yet. Name a card or a play style first, for example: build something around Hog and Tesla.",
  notOwned: (cards: string) => `You do not own ${cards} yet, so I cannot use it.`,
  tooMany: "That is more than 8 cards. Name at most 8.",
  conflict: (cards: string) => `You asked for ${cards} and also excluded it. Which one do you want?`,
  noDeck: (cards: string) =>
    `I cannot make a valid deck from your collection${cards ? ` with ${cards}` : ""}. A deck needs a win condition, a damage spell, 2 cards that hit air, and special cards that fit your slots.`,
  help: "Name cards or a play style and I will work out a deck. Then try: cheaper, without Fireball, better, why this card?",
  unknown:
    "I did not understand that. This simple chat knows card names, play styles, cheaper, better, without a card, and why a card is there. Try: build something around Hog and Tesla.",
  roles: (roles: readonly (keyof typeof ROLE.en)[]) => roles.map((r) => ROLE.en[r]).join(", "),
};

const nl: typeof en = {
  and: "en",
  ideaTitle: "Jouw idee",
  variantTitle: "Variant met hogere score",
  cheaperTitle: "Goedkopere versie",
  changedTitle: "Aangepast deck",
  currentTitle: "Jouw deck",
  aiTitle: "Idee van Gemini",
  previousTitle: "het vorige idee",
  figures: (from, a, b) =>
    `Nagerekend door de app: voorspelde win rate ${num(b.winRate)}%, tegen ${num(a.winRate)}% voor "${from}".${
      a.exactGames && !b.exactGames && a.cardsWinRate !== a.winRate
        ? ` Dat is niet helemaal eerlijk, want in "${from}" tellen ${a.exactGames} echte potjes mee en van dit deck zijn er nog geen. Alleen op de kaarten gerekend is het ${num(b.cardsWinRate)}% tegen ${num(a.cardsWinRate)}%.`
        : ""
    } Het gemiddelde elixir ${elixir(a, b, "blijft") ?? `gaat van ${num(a.averageElixir, 2)} naar ${num(b.averageElixir, 2)}`}.`,
  breaks: (codes) => `Let op: ${codes.map((c) => ({ "anti-air": "minder dan 2 troepen of gebouwen raken lucht", "no-spell": "er zit geen spell met schade in", "no-win-condition": "er zit geen win condition in" })[c]).join(", en ")}.`,
  alsoTested: "Andere ideeën van Gemini, met hun voorspelde win rate:",
  tested: (swaps, win) => `${swaps}: ${num(win)}%`,
  counted: (games, total, decks) =>
    [`Geteld door de app, je laatste ${games} potjes zonder duels: ${total.won} gewonnen, ${total.lost} verloren${total.drawn ? `, ${total.drawn} gelijk` : ""}.`, ...decks.map((d) => `• ${d.name}: ${d.won} gewonnen, ${d.lost} verloren`)].join("\n"),
  greeting: "Hoi! Vraag me alles over je decks. Ik kan er een bouwen rond een kaart, jouw deck verbeteren, kijken waarom je verliest, of uitleggen hoe je iets countert.",
  offTopic: "Ik weet alleen iets van Clash Royale. Vraag me iets over je decks, je potjes of een kaart.",
  byFigures: "Puur op de cijfers vond de app binnen drie wissels geen betere variant.",
  worked: (cards, based) =>
    `Hier is je idee uitgewerkt.${cards ? ` ${cards} ${cards.includes(" en ") ? "staan" : "staat"} vast in het deck.` : ""}${based ? ` Het begint bij het bekende deck ${based}.` : ""}`,
  style: (style) => `Ik zocht een deck met de stijl: ${STYLE.nl[style]}.`,
  skipped: (cards) => `Weggelaten, zoals je vroeg: ${cards}.`,
  weakTitle: "Wat er zwak aan is:",
  noWeak: "In de controles die ik kan doen, vond ik geen duidelijk zwak punt.",
  weak: (w) => {
    switch (w.code) {
      case "bad-matchup": return `Lastige matchup: ${w.matchup}, voorspelde win rate ${num(w.value!)}%.`;
      case "few-anti-air": return w.value === 1 ? "Maar 1 troep of gebouw raakt lucht." : `Maar ${w.value} troepen of gebouwen raken lucht.`;
      case "no-building": return "Geen gebouw om aanvallers van gebouwen weg te lokken.";
      case "no-small-spell": return "Geen kleine spell tegen zwermen.";
      case "no-big-spell": return "Geen grote spell om een toren af te maken of steuntroepen te raken.";
      case "no-splash": return "Geen troep of gebouw met gebiedsschade.";
      case "no-tank-killer": return "Geen kaart die tanks snel uitschakelt.";
      case "expensive": return `Duur: gemiddeld ${num(w.value!)} elixir.`;
      case "attack-heavy": return `Leunt op aanval (${num(w.value!, 0)} van de 100), dus de verdediging is dun.`;
      case "defence-heavy": return `Leunt op verdediging (${num(w.value!, 0)} van de 100), dus de aanval is traag.`;
      case "uncertain": return `De voorspelling is onzeker: confidence ${num(w.value!, 0)} van de 100.`;
    }
  },
  better: (c) =>
    `Deze variant scoort hoger: ${signed(c.score)} punten. De win rate gaat van ${num(c.winFrom)}% naar ${num(c.winTo)}%.`,
  gaveUp: (card) => `Met al je genoemde kaarten vond ik niets beters. Deze variant laat daarom ${card} vallen.`,
  noBetter: "Binnen drie wissels vond ik geen betere variant.",
  swapped: "Wat ik heb gewisseld:",
  formsOnly: "De kaarten blijven gelijk; alleen de keuze van Evolutions en Heroes is anders.",
  swap: en.swap,
  adds: (role) => `voegt een ontbrekende rol toe (${ROLE.nl[role]})`,
  helps: (deck, gain) => `${signed(gain)} punten tegen ${deck}`,
  overall: "beste totaalscore samen met de andere kaarten",
  change: (c) => `Score ${signed(c.score)}. De win rate gaat van ${num(c.winFrom)}% naar ${num(c.winTo)}%.`,
  cheaper: (from, to) => `Het gemiddelde elixir gaat van ${num(from, 2)} naar ${num(to, 2)}.`,
  noCheaper: "Binnen drie wissels vond ik geen geldige goedkopere versie.",
  removed: (cards) => `Ik heb ${cards} eruit gehaald.`,
  notInDeck: (cards) => `${cards} zit niet in dit deck, dus er verandert niets. Ik laat die kaart vanaf nu weg.`,
  noWithout: "Zonder die kaart kan ik van jouw kaarten geen geldig deck maken.",
  whyCard: (card, roles, alternative) =>
    `${card} zit erin als: ${roles}.${
      alternative
        ? alternative.change < 0
          ? ` De beste vervanger is ${alternative.card}, en dat verlaagt de score met ${num(-alternative.change)}.`
          : ` ${alternative.card} scoort hier ${signed(alternative.change)}, dus deze kaart kan weg.`
        : " Er is geen geldige vervanger in je verzameling."
    }`,
  whyAll: "Wat elke kaart doet:",
  whyNotIn: (card) => `${card} zit niet in dit deck.`,
  rate: (win, confidence) =>
    `Voorspelde win rate bij gelijke levels: ${num(win)}%, met confidence ${num(confidence, 0)} van de 100.`,
  best: (deck, win) => `Beste matchup: ${deck}, ${num(win)}%.`,
  needDeck: "Er staat nog geen deck in deze chat. Noem eerst een kaart of speelstijl, bijvoorbeeld: bouw iets rond Hog en Tesla.",
  notOwned: (cards) => `Je hebt ${cards} nog niet, dus die kan ik niet gebruiken.`,
  tooMany: "Dat zijn meer dan 8 kaarten. Noem er hooguit 8.",
  conflict: (cards) => `Je vraagt om ${cards}, maar sluit die ook uit. Wat wil je?`,
  noDeck: (cards) =>
    `Ik kan van jouw verzameling geen geldig deck maken${cards ? ` met ${cards}` : ""}. Een deck heeft een win condition nodig, een spell met schade, 2 kaarten die lucht raken, en speciale kaarten die in je slots passen.`,
  help: "Noem kaarten of een speelstijl, dan werk ik een deck uit. Probeer daarna: goedkoper, zonder Fireball, beter, waarom deze kaart?",
  unknown:
    "Dat begreep ik niet. Deze eenvoudige chat kent kaartnamen, speelstijlen, goedkoper, beter, zonder een kaart, en waarom een kaart erin zit. Probeer: bouw iets rond Hog en Tesla.",
  roles: (roles) => roles.map((r) => ROLE.nl[r]).join(", "),
};

export const TEXT: Record<Lang, typeof en> = { en, nl };
