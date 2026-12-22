import type { CardId, Style } from "../engine/index.ts";
import { normalise, type Token } from "./cards.ts";

export type Lang = "en" | "nl";
export type Intent = "build" | "add" | "cheaper" | "without" | "why" | "improve" | "rate" | "question" | "help" | "unknown";

export interface ParsedMessage {
  lang: Lang;
  intent: Intent;
  cards: CardId[];
  excluded: CardId[];
  style?: Style;
}

const words = (list: string) => new Set(list.split(" "));
const ENGLISH = words(
  "a add and around avoid better build but can card cards change cheap cheaper create deck defensive do explain fast for give good hate help how i improve is it like make me my no of on play playing please rate remove something strong stronger that the there this to use want weak what why with without you your aggressive",
);
const DUTCH = words(
  "aan aanvallend beoordeel beter bouw dat de deze dit doe een en erbij eruit geef geen goed goedkoop goedkoper graag haal help het hoe iets ik in is je jij kaart kaarten kan kun kunnen leg maak maar me met mij mijn minder niet om ook rond rondom snel speel spelen sterker toe uit van verbeter verdedigend vind voeg voor waarom want wat weg wil zijn zonder zwak zwakke",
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
  style ??= STYLES.find(([pattern]) => pattern.test(rest))?.[1];

  const says = (pattern: RegExp) => pattern.test(rest);
  const wantsDeck = says(/\b(?:build|make|create|give|suggest|want|need|bouw|maak|geef|wil|zoek|deck|decks)\b/);
  const intent = ((): Intent => {
    if (says(/\b(?:why|waarom|explain|leg uit)\b/)) return "why";
    if (!cards.length && says(/\b(?:cheaper|goedkoper|less elixir|lower elixir|minder elixir|lighter|lichter)\b/)) return "cheaper";
    if (excluded.length && !cards.length && !style && context.hasDeck && !says(/\b(?:build|create|new|bouw|nieuw|nieuwe)\b/)) return "without";
    if (!cards.length && says(/\b(?:better|improve|stronger|upgrade it|beter|betere|verbeter|sterker|sterkere)\b/)) return "improve";
    if (cards.length && context.hasDeck && says(/\b(?:add|include|also|voeg|erbij|toe|ook)\b/)) return "add";
    if (!cards.length && says(/\b(?:rate|review|weak\w*|how good|is it good|beoordeel|zwak\w*|hoe goed|is (?:dit|het) (?:deck )?goed)\b/)) return "rate";
    if (cards.length || style) return "build";
    if (says(/\b(?:help|hi|hello|hey|hoi|hallo|what can you|wat kan je|wat kun je)\b/)) return "help";
    return wantsDeck ? "build" : "unknown";
  })();
  return { lang, intent, cards, excluded, style };
}
