import type { CardId, Priorities, Priority, PriorityKey, Style } from "../engine/index.ts";
import { normalise, type Token } from "./cards.ts";

export type Lang = "en" | "nl";
/** The tools of the app. The engine answers these on its own, also when the AI did the understanding. */
export const TOOL_INTENTS = ["recommend", "finish", "swaps", "matchup", "counter", "exclude", "allow", "priority", "popular", "upgrade", "war"] as const;
export type ToolIntent = (typeof TOOL_INTENTS)[number];
export type Intent = "build" | "add" | "cheaper" | "without" | "why" | "improve" | "rate" | "question" | "help" | "unknown" | ToolIntent;
export const isTool = (intent: Intent): intent is ToolIntent => (TOOL_INTENTS as readonly Intent[]).includes(intent);

export interface ParsedMessage {
  lang: Lang;
  intent: Intent;
  cards: CardId[];
  excluded: CardId[];
  style?: Style;
  /** Only for "priority". */
  priorities?: Priorities;
  /** Only for "popular": whether nothing but popular decks may come out from now on. */
  popular?: boolean;
}

const words = (list: string) => new Set(list.split(" "));
const ENGLISH = words(
  "a add and around avoid better build but can card cards change cheap cheaper create deck defensive do explain fast for give good hate help how i improve is it like make me my no of on play playing please rate remove something strong stronger that the there this to use want weak what why with without you your aggressive again against allow beats best does exclude finish first four high low medium never priority set should show upgrade war which all only popular",
);
const DUTCH = words(
  "aan aanvallend beoordeel beter bouw dat de deze dit doe een en erbij eruit geef geen goed goedkoop goedkoper graag haal help het hoe iets ik in is je jij kaart kaarten kan kun kunnen leg maak maar me met mij mijn minder niet om ook rond rondom snel speel spelen sterker toe uit van verbeter verdedigend vind voeg voor waarom want wat weg wil zijn zonder zwak zwakke aan afmaken belangrijk beste beter dan niet plaats verlies eerst hoog laag gemiddeld mag moet nooit oorlog prioriteit sluit sta tegen toon upgraden verslaat vervang vier weer welk welke wissel wissels zet alle alleen gebruik populair populaire",
);
const NEGATIVE = words(
  "without no not exclude remove minus dont avoid hate except drop zonder geen niet verwijder haal behalve schrap minus",
);
const POSITIVE = words("with but around use using add keep met maar rond rondom gebruik voeg houd behoud wel");

/** "log bait" is a play style, not the card The Log. */
const ARCHETYPES: [RegExp, Style][] = [
  [/\b(?:log ?|fireball |zap )?bait(?:en)?\b/g, "bait"],
  [/\b(?:beat ?down|bridge ?spam)\b/g, "aggressive"],
];
const STYLES: [RegExp, Style][] = [
  [/\b(?:f2p|free to play|gratis|zonder (?:te )?betalen)\b/, "f2p"],
  [/\b(?:defen[sc]\w*|verdedig\w*|safe|veilig)\b/, "defensive"],
  [/\b(?:aggress\w*|agress\w*|attack\w*|offen[sc]\w*|aanval\w*|aanvallend\w*)\b/, "aggressive"],
  [/\b(?:fast|quick|cycle|snel\w*|cheap|goedkope?|low elixir|weinig elixir)\b/, "fast"],
  [/\b(?:heavy|tanky?|zwa(?:ar|re))\b/, "heavy"],
  [/\b(?:air|flying|lucht|vliegend\w*)\b/, "air"],
  [/\b(?:siege|beleg\w*)\b/, "siege"],
  [/\b(?:control|controle)\b/, "control"],
];

/** What a player calls the figures that can get a priority. */
const WISHES: [RegExp, PriorityKey][] = [
  [/\b(?:average |gemiddeld )?elixir\b/, "elixir"],
  [/\bcycl\w*\b/, "cycle"],
  [/\b(?:consisten\w*|stabiel\w*)\b/, "consistency"],
  [/\b(?:confiden\w*|zeker\w*|certain\w*)\b/, "confidence"],
  [/\b(?:balan\w*|atk def|attack defen[cs]e)\b/, "attackDefence"],
  [/\b(?:f2p|free to play|(?:cheap|easy|goedkoop|makkelijk)\w* (?:\w+ )?(?:to upgrade|te upgraden))\b/, "f2p"],
];
const HOW_MUCH: [RegExp, Priority][] = [
  [/\b(?:none|no|off|not|geen|uit|niet|nul)\b/, "none"],
  [/\b(?:low|laag|lage|little|weinig|beetje)\b/, "low"],
  [/\b(?:medium|middle|normal|gemiddeld|gemiddelde|middel|normaal)\b/, "medium"],
  [/\b(?:high|hoog|hoge|very|most|heel|erg|important|belangrijk\w*|matters?)\b/, "high"],
];

/** "set cycle priority to high": what gets which weight, or nothing when that is not clear. */
function readPriorities(rest: string): Priorities {
  const keys = WISHES.filter(([pattern]) => pattern.test(rest)).map(([, key]) => key);
  // The word next to a figure can be the figure itself: "low elixir high priority".
  const about = rest.replace(/\b(?:low|weinig|laag|average|gemiddeld) elixir\b/g, " ");
  const level = HOW_MUCH.find(([pattern]) => pattern.test(about))?.[1];
  return level ? Object.fromEntries(keys.map((key) => [key, level])) : {};
}

/** Whether someone wants nothing but popular decks from now on, or all decks again; null when the message is about something else. */
function readPopular(rest: string): boolean | null {
  const popular = "(?:popular|populaire?|known|bekende|meta)";
  if (new RegExp(`\\b(?:not|niet) (?:only|just|alleen|enkel)\\b.*\\b${popular}\\b`).test(rest)) return false;
  if (/\b(?:use|allow|search|try|gebruik|zoek|probeer)\b.*\b(?:all|alle) (?:kinds of |soorten )?decks\b|\b(?:all|alle) decks (?:again|weer)\b/.test(rest)) return false;
  if (new RegExp(`\\b(?:only|just|nothing but|alleen|enkel|uitsluitend) (?:\\w+ ){0,3}${popular}\\b|\\b${popular} decks? (?:only|alleen)\\b`).test(rest)) return true;
  return null;
}

export function detectLanguage(text: string, previous: Lang = "en"): Lang {
  let en = 0;
  let nl = 0;
  for (const word of normalise(text).split(" ")) {
    if (ENGLISH.has(word)) en++;
    if (DUTCH.has(word)) nl++;
  }
  return en === nl ? previous : nl > en ? "nl" : "en";
}

export function parseMessage(
  text: string,
  read: (text: string) => Token[],
  context: { lang?: Lang; hasDeck: boolean },
): ParsedMessage {
  const lang = detectLanguage(text, context.lang);
  let plain = normalise(text);
  let style: Style | undefined;
  for (const [pattern, found] of ARCHETYPES)
    plain = plain.replace(pattern, () => {
      style ??= found;
      return " ";
    });

  const cards: CardId[] = [];
  const excluded: CardId[] = [];
  let negative = false;
  let rest = "";
  const tokens = read(plain);
  tokens.forEach((token, i) => {
    if ("word" in token) {
      rest += ` ${token.word}`;
      if (NEGATIVE.has(token.word)) negative = true;
      else if (POSITIVE.has(token.word)) negative = false;
      return;
    }
    // Dutch puts the verb last: "Fireball eruit", "Fireball weg".
    const next = tokens[i + 1];
    const after = next && "word" in next && /^(?:eruit|weg|out)$/.test(next.word);
    const list = negative || after ? excluded : cards;
    if (!list.includes(token.card)) list.push(token.card);
  });
  const says = (pattern: RegExp) => pattern.test(rest);
  const all = [...cards, ...excluded];
  // "Build a Hog deck, exclude The Log" is about that deck, not about every deck from now on.
  const forOneDeck = (cards.length > 0 && excluded.length > 0) || says(/\b(?:build|make|create|bouw|maak)\b/);
  /** Tools have their own words, so they come before the general rules. */
  const tool = ((): ToolIntent | null => {
    if (says(/\b(?:why|waarom)\b/)) return null;
    if (readPopular(rest) !== null) return "popular";
    if (says(/\b(?:clan ?(?:wars?|oorlog\w*)|war ?(?:decks?|day)|oorlogs?decks?|river race|(?:4|four|vier) (?:\w+ )?decks)\b/)) return "war";
    if (says(/\b(?:priorit\w*|important|belangrijk\w*|matters?)\b/) && WISHES.some(([pattern]) => pattern.test(rest))) return "priority";
    if (all.length) {
      if (says(/\b(?:allow|mag weer|mogen weer|sta .*toe|toestaan|weer gebruiken|use .*again)\b/)) return "allow";
      if (says(/\b(?:never|nooit|exclude|ban|sluit .*uit|uitsluiten|in any deck|geen enkel|dont (?:want|use)|do not (?:want|use)|niet meer|(?:wil|gebruik) (?:\w+ )?niet)\b/) && !forOneDeck) return "exclude";
      if (says(/\b(?:finish|complete|fill|afmaken|maak .*\baf|vul .*aan|aanvullen)\b/)) return "finish";
      if (says(/\b(?:swap|replace|vervang\w*|wissel\w*|ruil\w*|instead of|in plaats van|better than|beter dan)\b/)) return "swaps";
      if (says(/\b(?:los(?:e|ing|t) (?:\w+ )?(?:to|against)|verlies\w*|struggl\w*|trouble|moeite|last van)\b/)) return "counter";
    } else {
      if (says(/\b(?:finish|complete|afmaken|maak .*\baf)\b/)) return "finish";
      if (says(/\b(?:swaps?|wissels?|replacements?|vervangers?)\b/)) return "swaps";
    }
    if (says(/\b(?:upgrad(?:e|es|en|ing)|level up|levelen|levels? omhoog|level (?:first|eerst))\b/) && !says(/\bupgrade it\b|\b(?:cheap|easy|goedkoop|makkelijk)/)) return "upgrade";
    if (says(/\b(?:match ?ups?|versus|vs|chances?|kans(?:en)?)\b/) || (says(/\b(?:against|tegen)\b/) && says(/\b(?:how|hoe|my|mijn|this|dit)\b/) && all.length > 0 && !says(/\b(?:build|make|bouw|maak)\b/))) return "matchup";
    const better = !all.length && says(/\b(?:better|improve|stronger|beter|verbeter|sterker)\b/);
    if (says(/\b(?:counter\w*|beats?|defeat|verslaa\w*|against|tegen)\b/) && !better && (all.length || context.hasDeck || says(/\b(?:my|mijn)\b/))) return "counter";
    if (!all.length && !STYLES.some(([pattern]) => pattern.test(rest)) && !style && says(/\b(?:best|top|recommend\w*|suggest\w*|beste|aanrad\w*|raad|some|good|goede|andere|which|welke?|5|five|vijf|for me|voor mij)\b.*\bdecks?\b|\bdecks?\b.*\b(?:recommend|aan|for me|voor mij)\b/)) return "recommend";
    return null;
  })();
  if (tool) {
    // Here "never" and "without" are about the tool, not about one deck.
    const priorities = tool === "priority" ? readPriorities(rest) : null;
    return { lang, intent: tool, cards: all, excluded: [], ...(priorities ? { priorities } : {}), ...(tool === "popular" ? { popular: readPopular(rest)! } : {}) };
  }
  style ??= STYLES.find(([pattern]) => pattern.test(rest))?.[1];

  const wantsDeck = says(/\b(?:build|make|create|give|suggest|want|need|bouw|maak|geef|wil|zoek|deck|decks)\b/);
  const intent = ((): Intent => {
    if (says(/\b(?:why|waarom|explain|leg uit)\b/)) return "why";
    if (!cards.length && says(/\b(?:cheaper|goedkoper|less elixir|lower elixir|minder elixir|lighter|lichter)\b/)) return "cheaper";
    if (excluded.length && !cards.length && !style && context.hasDeck && !says(/\b(?:build|create|new|bouw|nieuw|nieuwe)\b/)) return "without";
    if (!cards.length && says(/\b(?:better|improve|stronger|upgrade it|beter|betere|verbeter|sterker|sterkere)\b/)) return "improve";
    if (cards.length && context.hasDeck && says(/\b(?:add|include|also|voeg|erbij|toe|ook)\b/)) return "add";
    if (!cards.length && says(/\b(?:rate|review|weak\w*|how good|is it good|what do you think|wat vind je|beoordeel|zwak\w*|hoe goed|is (?:dit|het) (?:deck )?goed)\b/)) return "rate";
    if (cards.length || style) return "build";
    if (says(/\b(?:help|hi|hello|hey|hoi|hallo|what can you|wat kan je|wat kun je)\b/)) return "help";
    return wantsDeck ? "build" : "unknown";
  })();
  return { lang, intent, cards, excluded, style };
}
