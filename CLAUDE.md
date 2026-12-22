# Deckmate

Engelstalige web-app die decks maakt, beoordeelt en bespreekt. De volledige opdracht staat in `docs/PLAN.md`; lees daarvan alleen de algemene regels en de huidige fase.

## Stand
- Repo: https://github.com/Bonoon1/deckmate (openbaar). De GitHub CLI staat niet op de pc; pushen gaat met gewone git.
- **Fase 1 is af**: akkoord van de eigenaar op 22-12-2026, na een geslaagde controle op een echte iPhone. Gemerged via https://github.com/Bonoon1/deckmate/pull/1.
- App: https://deckmate-bonoon.vercel.app (bouwt vanaf `main`). Elke andere branch krijgt een eigen preview: `deckmate-git-<branch>-bonoon.vercel.app`.
- **Huidige fase: 2**, nog niet begonnen. Werk op een nieuwe branch `phase-2` vanaf `main`.
- **Volgende stap, samen met de eigenaar (weinig ervaring met GitHub, dus korte stappen):**
  1. Zet eerst de Vercel-login voor previews weer aan (Settings, Deployment Protection). Die staat uit voor de iPhone-controle en moet aan voordat er keys in Vercel komen.
  2. Help de eigenaar met de keys: `docs/PLAN.md`, "WAT IK ZELF DOE", "Voor fase 2". Nooit om een key in de chat vragen.
  3. Bouw fase 2 volgens `docs/PLAN.md`, met de kaartplaatjes erbij (zie Open punten).
- PR openen: geef de eigenaar een vooraf ingevulde GitHub-link, of gebruik Chrome als de eigenaar dat goedvindt. Mergen met gewone git (`--no-ff`), zodat de auteur neutraal blijft.

## Stack
Next.js 16 (App Router), React 19, TypeScript 6 strict, gewone CSS, Vitest, Playwright. Geen database. Node 22.18+ (scripts draaien TypeScript direct).
TypeScript blijft onder 6.1 en ESLint op 9: `eslint-config-next` ondersteunt nieuwere versies nog niet volledig.

## Commando's
`npm run dev`, `build`, `typecheck`, `lint`, `test` (45 s), `test:e2e` (eerst `build`; screenshots in `screenshots/`), `sample-data`.
Op Windows staat `C:\Program Files\nodejs` soms nog niet in het PATH van een oude shell.

## Waar staat wat
- `src/engine/`: rekenkern, enige bron van cijfers. `engine.ts` cijfers, `search.ts` decks zoeken, `validate.ts` regels, `slots.ts`, `model.ts`
- `src/config/deck-rules.ts`: spelregels met bron en datum
- `src/chat/`: chat op vaste regels. `cards.ts` afkortingen, `parse.ts` bedoeling en taal, `respond.ts` antwoord, `text.ts` alle zinnen EN/NL
- `src/lib/`: `app.ts` (één engine voor alles), `store.ts` (localStorage), `sample.ts`, `recommend.worker.ts`
- `src/app/`: schermen Player, Decks, Chat, Saved. `src/components/`: DeckCard, CardTile, Shell
- `data/card-roles.json`: kaartrollen, met de hand bijhouden. `data/sample/`: verzonnen data

## Afspraken
- App, code en commits Engels; uitleg aan de eigenaar, dit bestand en PLAN.md Nederlands. Kaartnamen nooit vertalen.
- Schermen en chat rekenen nooit zelf. Deckblokken in de chat bewaren alleen kaarten; de app rekent de cijfers opnieuw uit.
- **De repo wordt openbaar: nooit persoonlijke gegevens** in bestanden, commits, PR's of screenshots. Dus geen naam, school, e-mailadres, lokale map of player tag. Commits krijgen een neutrale auteur via `git config --local`, niet de globale instelling.
- `docs/PLAN.md` is letterlijk de opdracht, op één zin met persoonlijke gegevens na.
- Geen keys in code, logs of chat. Geen `NEXT_PUBLIC_`.
- Tests: alleen relevante tijdens het bouwen, de hele set één keer per fase.

## Keuzes die ik zelf maakte
- "Raakt lucht" telt alleen troepen en gebouwen, geen spells. Strenger, maar een deck met alleen Arrows tegen lucht is niet veilig.
- De regel "1 spell" vraagt een kleine of grote schadespell. Rage, Clone, Mirror, Freeze en Tornado tellen niet.
- Score = win rate min maximaal 12 punten voor onzekerheid. Een variant heet pas beter vanaf +0,3 score en een win rate die niet daalt.
- Een variant houdt genoemde kaarten eerst vast. Lukt dat niet, dan mag er één weg, en dat zegt de chat erbij.
- Voorgestelde decks vermijden kaarten die meer dan 3 levels achterlopen op je beste 8 (tenzij er dan minder dan 45 kaarten overblijven).
- Bekende decks onder 47% voorspelde win rate worden niet voorgesteld.
- "Goedkoper" betekent minder elixir (minstens 2 in totaal), niet makkelijker te upgraden.
- Levels zitten nog niet in de win rate (`levelWeight: null`), want daar is geen data over. De uitleg zegt "at equal levels".
- Archer Queen Evolution: alleen in het wild slot, met één andere speciale kaart.
- Stijl: seinvlaggen. Vlag per functie: rood-wit win condition, blauw-wit troep, geel-zwart gebouw, geel-rood spell.

## Gecontroleerde feiten (22-12-2026)
- GitHub Actions is gratis op standaard-runners voor openbare repo's.
- Vercel Hobby blokkeert in **privé**-repo's commits waarvan de auteur niet de eigenaar is; er zijn meldingen dat ook een co-auteur-regel van Claude dit veroorzaakt. Bij een **openbare** repo is samenwerken gratis. Dus: openbare repo. Getest: een commit met neutrale auteur en co-auteur-regel wordt gewoon gebouwd.
- `vercel.json` zet het framework op Next.js, omdat het project in Vercel op "Other" staat (`main` was leeg bij het importeren).
- Linux (CI) tekent tekst iets breder dan Windows. Een overlaptest kan dus hier slagen en in de CI falen; laat een paar pixels ruimte.
- Slots bij Arena 3, 5 en 10, en de Archer Queen-uitzondering: bevestigd door Supercell (links in `deck-rules.ts`).

## Open punten
- Voorbeeldlijst mist 10 nieuwe of onzekere kaarten, omdat hun id of kosten niet bevestigd zijn: Little Prince, Suspicious Bush, Berserker, Spirit Empress, Furnace, Void, Goblin Curse, Vines, Ronin, Minion Giant. Ook Barbarian King (nieuw in december 2026). In fase 2 komt de lijst uit `/cards`; vul dan de rollen aan.
- Evolutie- en hero-vlaggen en elixirkosten in `data/sample/cards.json` komen deels uit het geheugen. Fase 2 vervangt ze.
- Arenanummer uit de API halen (`rawName`) is nog niet uitgezocht; nu staan alle slots open.
- Wens van de eigenaar: echte kaartplaatjes, want de vlaggen zijn niet duidelijk genoeg. De adressen komen uit `/cards` (`iconUrls`, wordt al gelezen in `engine/levels.ts`). Onbewerkt tonen (fan content policy); de vlagtegel blijft als reserve.
- Fase 2: Player, Decks en Chat gebruiken nu de vaste voorbeeldspeler uit `lib/app.ts`. Maak die afhankelijk van de gekozen speler.
- Alleen op een echte iPhone te testen, dus na elke fase opnieuw: toetsenbord, notch, installeren, decklink, delen van het exportbestand.

## Later (buiten de opdracht)
Seizoensranglijst, tier list maker, stemmen op kaarten, 2v2 en tijdelijke spelmodi.
