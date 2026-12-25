import { CLEAR_GAIN, type DeckMetrics, type Priority, type PriorityKey, type Shortage, type Style, type Weakness } from "../engine/index.ts";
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

const NEED: Record<Lang, Record<Shortage["need"], string>> = {
  en: { cards: "cards the app can use", "win-condition": "win conditions", spell: "damage spells", "anti-air": "troops or buildings that hit air" },
  nl: { cards: "kaarten die de app kan gebruiken", "win-condition": "win conditions", spell: "spells met schade", "anti-air": "troepen of gebouwen die lucht raken" },
};
const WISH: Record<Lang, Record<PriorityKey, string>> = {
  en: { elixir: "low elixir", cycle: "a fast cycle", consistency: "consistency", confidence: "confidence", attackDefence: "balance between attack and defence", f2p: "F2P" },
  nl: { elixir: "weinig elixir", cycle: "een snelle cycle", consistency: "consistency", confidence: "confidence", attackDefence: "balans tussen aanval en verdediging", f2p: "F2P" },
};
const LEVEL: Record<Lang, Record<Priority, string>> = {
  en: { none: "None", low: "Low", medium: "Medium", high: "High" },
  nl: { none: "geen", low: "laag", medium: "gemiddeld", high: "hoog" },
};

/** "8,000 to 9,000 trophies" */
const inDutch = (range: string) =>
  range.replaceAll(",", ".").replace("below", "minder dan").replace(" to ", " tot ").replace("trophies and up", "trofeeën en hoger").replace("trophies", "trofeeën").replace("every height", "elke hoogte");

/** What the tools of the app listen to. */
const TOOLS: Record<Lang, string> = {
  en: "I also have the tools of the app: best decks for me, finish a deck with Hog and Tesla, swap Cannon, matchups, what beats this deck, which card should I upgrade, clan war decks, never use Wizard, cycle priority high, and only popular decks.",
  nl: "Ik heb ook de tools van de app: beste decks voor mij, maak een deck af met Hog en Tesla, wissel Cannon, matchups, wat verslaat dit deck, welke kaart moet ik upgraden, clan war decks, gebruik nooit Wizard, prioriteit van cycle hoog, en alleen populaire decks.",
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
  /** `even` is the win rate at equal levels, when `win` counts the player's own. */
  rate: (win: number, confidence: number, even: number | null) =>
    `Predicted win rate ${even === null ? "at equal levels" : "with your card levels"}: ${num(win)}%${even === null ? "" : ` (${num(even)}% at equal levels)`}, with confidence ${num(confidence, 0)} out of 100.`,
  best: (deck: string, win: number) => `Best matchup: ${deck}, ${num(win)}%.`,
  needDeck: "There is no deck in this chat yet. Name a card or a play style first, for example: build something around Hog and Tesla.",
  notOwned: (cards: string) => `You do not own ${cards} yet, so I cannot use it.`,
  tooMany: "That is more than 8 cards. Name at most 8.",
  conflict: (cards: string) => `You asked for ${cards} and also excluded it. Which one do you want?`,
  noDeck: (cards: string) =>
    `I cannot make a valid deck from your collection${cards ? ` with ${cards}` : ""}. A deck needs a win condition, a damage spell, 2 cards that hit air, and special cards that fit your slots.`,
  help: `Name cards or a play style and I will work out a deck. Then try: cheaper, without Fireball, better, why this card?\n${TOOLS.en}`,
  unknown: `I did not understand that. This simple chat knows card names, play styles, cheaper, better, without a card, and why a card is there.\n${TOOLS.en}`,
  roles: (roles: readonly (keyof typeof ROLE.en)[]) => roles.map((r) => ROLE.en[r]).join(", "),

  tookOwn: "There is no deck in this chat yet, so I took the one you use in the game.",
  linkRead: "This is the deck from your link.",
  rateThis: "What do you think of this deck?",
  renewed: "The predicted win rate now:",
  nowWas: (title: string, now: number, before: number | null) => `${title}: ${num(now)}%${before === null ? "" : num(before) === num(now) ? ", the same as when you saved it" : `, was ${num(before)}% when you saved it`}`,
  goesOn: (title: string) => `"${title}" has the highest score of these now, so the rest is about that one.`,
  nothingToRenew: "This idea has no deck to work out again.",
  deckLine: (name: string, win: number, madeUp: boolean) => `${name}: ${num(win)}%${madeUp ? " (new)" : ""}`,
  madeUp: "(new) means that the app put the deck together itself and few people play it, so that figure is less sure.",
  recommend: "The decks that fit your cards best, with their predicted win rate:",
  fewDecks: "Your cards give no more good decks that really differ from each other.",
  noDecks: "I found no good deck in your collection.",
  finish: (cards: string) => `The best ways to finish a deck with ${cards}, with their predicted win rate:`,
  finishWhat: "Name the cards you have so far, for example: finish a deck with Hog, Tesla and The Log.",
  swaps: "The best swap for each card, and what it does to the score:",
  swapsNote: "With a minus, the card you have is better. A few tenths mean nothing.",
  swapScore: (out: string, into: string, score: number) => `${out} → ${into}: ${signed(score)}`,
  noSwap: "No such swap gives a valid deck with your cards.",
  swappedTitle: "After the swap",
  matchupWith: (cards: string, decks: number, mean: number) =>
    decks === 1 ? `Against the popular deck with ${cards} the prediction is ${num(mean)}%.` : `Against the ${decks} popular decks with ${cards} the prediction is ${num(mean)}% on average:`,
  matchupCard: (card: string, win: number, decks: number) =>
    `Against everyone who plays ${card} the prediction is ${num(win)}%.${decks ? ` The popular ${decks === 1 ? "deck" : "decks"} with it:` : " No popular deck around you has it, so that comes from other decks people played with it."}`,
  matchupAll: "The hardest popular decks for this deck, then the easiest:",
  notMet: (cards: string) => `None of the popular decks around you has ${cards}, so I cannot work that out.`,
  counter: (cards: string, decks: number) => `Decks from your cards that should do best against ${decks === 1 ? "the popular deck" : `the ${decks} popular decks`} with ${cards}, with their predicted win rate there:`,
  counterThis: "Decks from your cards that should do best against this deck, with their predicted win rate there:",
  counterNote: "I looked for the highest prediction, so expect less in real games.",
  counterWhat: "Name a card of the deck you want to beat, for example: what beats Golem?",
  noCounter: "Your collection has no deck that is good enough for this.",
  excluded: (cards: string) => `I will leave ${cards} out of every deck from now on. You can change that under Tools, Preferences.`,
  allowed: (cards: string) => `I can use ${cards} again from now on.`,
  notExcluded: (cards: string) => `You had not excluded ${cards}, so nothing changes.`,
  priority: (key: PriorityKey, level: Priority) =>
    level === "none" ? `I no longer give extra weight to ${WISH.en[key]}.` : `The priority of ${WISH.en[key]} is now ${LEVEL.en[level]}. Decks that do well on it move up; their figures stay the same.`,
  popularOn: "From now on I only give popular decks: decks that were played a lot in the collected battles, and none that I put together myself. Ask again for the deck you want. Say \"use all decks\" to change it back.",
  popularOff: "From now on I use all decks again, also the ones I put together myself.",
  onlyPopular: "I only look at popular decks now. Say \"use all decks\" to change that.",
  noPopular: (cards: string) => `You can make no popular deck${cards ? ` with ${cards}` : ""}.`,
  workedPopular: (deck: string) => `This popular deck fits best: ${deck}. You see it with the special forms you have.`,
  warFew: "There are no more popular decks without a shared card that you can make, and a Clan War needs 4.",
  priorityWhat: "Tell me what and how much, for example: set the cycle priority to high. You can choose elixir, cycle, consistency, confidence, balance and F2P.",
  upgrades: (decks: number) => `One level more helps most on these cards, counted over ${decks === 1 ? "1 deck" : `${decks} decks`}, in points of win rate:`,
  upgrade: (card: string, level: number, used: number, decks: number, points: number) =>
    `${card}, level ${level} to ${level + 1}: ${points < CLEAR_GAIN ? "no clear gain" : signed(points)}${decks > 1 ? `, in ${used} of ${decks} decks` : ""}`,
  upgradesNote: (perCard: boolean) =>
    `${perCard ? "How much a level is worth differs per card, going by the collected battles." : "A level counts the same on every card."} Cards that more of your decks use move up, and between equals the lowest level comes first. See the points as a rough guide.`,
  allHighest: "Every card in your decks is at the highest level already.",
  noLevels: "I cannot give upgrade advice yet. The model does not reliably know what a card level is worth, so it would be a guess.",
  noOwnDeck: "Use a full deck in the game, or save one here. Then I can see which upgrade helps most.",
  war: (range: string | null, decks: number) =>
    `${["", "One", "Two", "Three"][decks] ?? "Four"} Clan War ${decks === 1 ? "deck" : "decks"} without a shared card, with their predicted win rate${range ? ` against what is played on Trophy Road at ${range}. In a Clan War you mostly meet players with about as many trophies as you` : ""}:`,
  warShort: "Four decks without a shared card are not possible yet. This is what is missing:",
  shortage: (s: Shortage) => `${s.want} ${NEED.en[s.need]}: you have ${s.have}`,
  warExcluded: "With the cards you excluded it would be possible.",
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
  rate: (win, confidence, even) =>
    `Voorspelde win rate ${even === null ? "bij gelijke levels" : "met jouw kaartlevels"}: ${num(win)}%${even === null ? "" : ` (${num(even)}% bij gelijke levels)`}, met confidence ${num(confidence, 0)} van de 100.`,
  best: (deck, win) => `Beste matchup: ${deck}, ${num(win)}%.`,
  needDeck: "Er staat nog geen deck in deze chat. Noem eerst een kaart of speelstijl, bijvoorbeeld: bouw iets rond Hog en Tesla.",
  notOwned: (cards) => `Je hebt ${cards} nog niet, dus die kan ik niet gebruiken.`,
  tooMany: "Dat zijn meer dan 8 kaarten. Noem er hooguit 8.",
  conflict: (cards) => `Je vraagt om ${cards}, maar sluit die ook uit. Wat wil je?`,
  noDeck: (cards) =>
    `Ik kan van jouw verzameling geen geldig deck maken${cards ? ` met ${cards}` : ""}. Een deck heeft een win condition nodig, een spell met schade, 2 kaarten die lucht raken, en speciale kaarten die in je slots passen.`,
  help: `Noem kaarten of een speelstijl, dan werk ik een deck uit. Probeer daarna: goedkoper, zonder Fireball, beter, waarom deze kaart?\n${TOOLS.nl}`,
  unknown: `Dat begreep ik niet. Deze eenvoudige chat kent kaartnamen, speelstijlen, goedkoper, beter, zonder een kaart, en waarom een kaart erin zit.\n${TOOLS.nl}`,
  roles: (roles) => roles.map((r) => ROLE.nl[r]).join(", "),

  tookOwn: "Er staat nog geen deck in deze chat, dus ik nam het deck dat je in het spel gebruikt.",
  linkRead: "Dit is het deck uit je link.",
  rateThis: "Wat vind je van dit deck?",
  renewed: "De voorspelde win rate nu:",
  nowWas: (title, now, before) => `${title}: ${num(now)}%${before === null ? "" : num(before) === num(now) ? ", net als toen je het bewaarde" : `, was ${num(before)}% toen je het bewaarde`}`,
  goesOn: (title) => `"${title}" heeft nu de hoogste score van deze decks, dus de rest gaat daarover.`,
  nothingToRenew: "In dit idee zit geen deck om opnieuw door te rekenen.",
  deckLine: (name, win, madeUp) => `${name}: ${num(win)}%${madeUp ? " (nieuw)" : ""}`,
  madeUp: "(nieuw) betekent dat de app het deck zelf heeft samengesteld en dat weinig mensen het spelen, dus dat cijfer is minder zeker.",
  recommend: "De decks die het best bij jouw kaarten passen, met hun voorspelde win rate:",
  fewDecks: "Meer goede decks die echt van elkaar verschillen, zitten er met jouw kaarten niet in.",
  noDecks: "Ik vond geen goed deck in je verzameling.",
  finish: (cards) => `De beste manieren om een deck met ${cards} af te maken, met hun voorspelde win rate:`,
  finishWhat: "Noem de kaarten die je al hebt, bijvoorbeeld: maak een deck af met Hog, Tesla en The Log.",
  swaps: "De beste wissel per kaart, en wat die met de score doet:",
  swapsNote: "Bij een min is de kaart die je hebt beter. Een paar tienden zeggen niets.",
  swapScore: en.swapScore,
  noSwap: "Zo'n wissel geeft met jouw kaarten geen geldig deck.",
  swappedTitle: "Na de wissel",
  matchupWith: (cards, decks, mean) =>
    decks === 1 ? `Tegen het populaire deck met ${cards} is de voorspelling ${num(mean)}%.` : `Tegen de ${decks} populaire decks met ${cards} is de voorspelling gemiddeld ${num(mean)}%:`,
  matchupCard: (card, win, decks) =>
    `Tegen iedereen die ${card} speelt is de voorspelling ${num(win)}%.${decks ? ` ${decks === 1 ? "Het populaire deck" : "De populaire decks"} daarmee:` : " Geen populair deck om je heen heeft die kaart, dus dat komt van andere decks die ermee gespeeld zijn."}`,
  matchupAll: "De lastigste populaire decks voor dit deck, en daarna de makkelijkste:",
  notMet: (cards) => `Geen van de populaire decks om je heen heeft ${cards}, dus dat kan ik niet uitrekenen.`,
  counter: (cards, decks) => `Decks van jouw kaarten die het best zouden moeten werken tegen ${decks === 1 ? "het populaire deck" : `de ${decks} populaire decks`} met ${cards}, met hun voorspelde win rate daartegen:`,
  counterThis: "Decks van jouw kaarten die het best zouden moeten werken tegen dit deck, met hun voorspelde win rate daartegen:",
  counterNote: "Ik zocht de hoogste voorspelling, dus verwacht in echte potjes minder.",
  counterWhat: "Noem een kaart van het deck dat je wilt verslaan, bijvoorbeeld: wat verslaat Golem?",
  noCounter: "In je verzameling zit geen deck dat hier goed genoeg voor is.",
  excluded: (cards) => `Ik laat ${cards} vanaf nu uit elk deck. Je kunt dat aanpassen bij Tools, Preferences.`,
  allowed: (cards) => `Ik kan ${cards} vanaf nu weer gebruiken.`,
  notExcluded: (cards) => `Je had ${cards} niet uitgesloten, dus er verandert niets.`,
  priority: (key, level) =>
    level === "none" ? `Ik geef geen extra gewicht meer aan ${WISH.nl[key]}.` : `De prioriteit van ${WISH.nl[key]} staat nu op ${LEVEL.nl[level]}. Decks die daar goed op scoren, schuiven omhoog; hun cijfers blijven gelijk.`,
  popularOn: "Vanaf nu geef ik alleen populaire decks: decks die veel gespeeld zijn in de verzamelde potjes, en geen decks die ik zelf samenstel. Vraag het deck dat je wilt nog een keer. Zeg \"gebruik alle decks\" om het terug te zetten.",
  popularOff: "Vanaf nu gebruik ik weer alle decks, ook decks die ik zelf samenstel.",
  onlyPopular: "Ik kijk nu alleen naar populaire decks. Zeg \"gebruik alle decks\" om dat te veranderen.",
  noPopular: (cards) => `Je kunt geen populair deck${cards ? ` met ${cards}` : ""} maken.`,
  workedPopular: (deck) => `Dit populaire deck past het best: ${deck}. Je ziet het met de speciale vormen die jij hebt.`,
  warFew: "Meer populaire decks zonder dubbele kaarten kun je niet maken, en voor een Clan War zijn er 4 nodig.",
  priorityWhat: "Zeg wat en hoeveel, bijvoorbeeld: zet de prioriteit van cycle op hoog. Je kunt kiezen uit elixir, cycle, consistency, confidence, balans en F2P.",
  upgrades: (decks) => `Eén level erbij helpt het meest bij deze kaarten, geteld over ${decks === 1 ? "1 deck" : `${decks} decks`}, in punten win rate:`,
  upgrade: (card, level, used, decks, points) => `${card}, level ${level} naar ${level + 1}: ${points < CLEAR_GAIN ? "geen duidelijke winst" : signed(points)}${decks > 1 ? `, in ${used} van de ${decks} decks` : ""}`,
  upgradesNote: (perCard) =>
    `${perCard ? "Hoeveel een level waard is, verschilt per kaart en volgt uit de verzamelde potjes." : "Een level telt voor elke kaart even zwaar."} Kaarten die in meer van je decks zitten, schuiven omhoog, en bij gelijke stand komt het laagste level eerst. Zie de punten als grove richtlijn.`,
  allHighest: "Elke kaart in je decks staat al op het hoogste level.",
  noLevels: "Ik kan nog geen upgradeadvies geven. Het model weet niet betrouwbaar wat een level waard is, dus het zou gokken zijn.",
  noOwnDeck: "Zet een volledig deck klaar in het spel, of bewaar er hier een. Dan kan ik zien welke upgrade het meest helpt.",
  war: (range, decks) =>
    `${["", "Eén", "Twee", "Drie"][decks] ?? "Vier"} ${decks === 1 ? "deck" : "decks"} voor Clan War zonder dubbele kaarten, met hun voorspelde win rate${range ? ` tegen wat er op Trophy Road gespeeld wordt bij ${inDutch(range)}. In een Clan War tref je vooral spelers met ongeveer evenveel trofeeën als jij` : ""}:`,
  warShort: "Vier decks zonder dubbele kaarten lukt nog niet. Dit ontbreekt:",
  shortage: (s) => `${s.want} ${NEED.nl[s.need]}: je hebt er ${s.have}`,
  warExcluded: "Met de kaarten die je hebt uitgesloten zou het wel kunnen.",
};

export const TEXT: Record<Lang, typeof en> = { en, nl };
