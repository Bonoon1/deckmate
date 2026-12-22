# Deckmate

Engelstalige web-app die decks maakt, beoordeelt en bespreekt. De volledige opdracht staat in `docs/PLAN.md`; lees daarvan alleen de algemene regels en de huidige fase.

## Stand
- Repo: https://github.com/Bonoon1/deckmate (openbaar). De GitHub CLI staat niet op de pc; pushen gaat met gewone git.
- **Fase 1 is af**: akkoord van de eigenaar op 22-12-2026, na een geslaagde controle op een echte iPhone. Gemerged via https://github.com/Bonoon1/deckmate/pull/1.
- App: https://deckmate-phi.vercel.app (openbaar, bouwt vanaf `main`; `deckmate-bonoon` vraagt een Vercel-login). Elke andere branch krijgt een eigen preview: `deckmate-git-<branch>-bonoon.vercel.app`.
- **Huidige fase: 2**, op branch `phase-2`. Gebouwd en getest met nagebootste antwoorden; ook getest met de echte key, de tag van de eigenaar en een echte iPhone ("alles ziet er erg goed uit", 22-12-2026):
  API-koppeling met PIN, `/api/health`, kaartplaatjes, battle log, Meta-scherm, verzamelworkflow.
- **Nog te doen in fase 2, in deze volgorde:**
  1. **Eigenaar kijkt op de iPhone** naar het Meta-scherm: elk populair deck toont nu meteen alle 8 kaarten (`DeckCard` met `folded`); cijfers en knoppen openen met een tik. Gemeten met de nagemaakte API: 16 plaatjes bij openen, 51 na helemaal scrollen. Een echt plaatje is ongeveer 160 KB.
  2. **Eigenaar probeert de Gemini-chat** op de iPhone (gratis Gemini, alleen achter de PIN). Op 22-12-2026 getest met de echte key en ongeveer 40 Nederlandse vragen; 12 tot 24 s per antwoord. Engels is niet met echte vragen getest. Helium zonder nadenken gaf één keer een heel goed antwoord in 2 s; daarna was de daglimiet op, dus deckideeën in die stand zijn nog niet gezien.
  3. PR openen zodat de CI draait. Bij het mergen het `push`-blok in `collect.yml` weghalen. Mergen pas na "akkoord" van de eigenaar.
  - Klaar: keys en PIN staan goed (`/api/health` meldt alles werkend; nooit om een key in de chat vragen), previews vragen een Vercel-login, "Collect battles" slaagde drie keer zonder dubbele potjes (10.607, waarvan 3.726 Trophy Road).
- PR openen: geef de eigenaar een vooraf ingevulde GitHub-link, of gebruik Chrome als de eigenaar dat goedvindt. Mergen met gewone git (`--no-ff`), zodat de auteur neutraal blijft.

## Stack
Next.js 16 (App Router), React 19, TypeScript 6 strict, gewone CSS, Vitest, Playwright. Geen database. Node 22.18+ (scripts draaien TypeScript direct).
TypeScript blijft onder 6.1 en ESLint op 9: `eslint-config-next` ondersteunt nieuwere versies nog niet volledig.

## Commando's
`npm run dev`, `build`, `typecheck`, `lint`, `test` (10 s), `test:e2e` (eerst `build`; screenshots in `screenshots/`), `sample-data`.
`python -m unittest discover -s tests/python` test de verzamelaar.
Op Windows staat `C:\Program Files\nodejs` soms nog niet in het PATH van een oude shell.

## Waar staat wat
- `src/engine/`: rekenkern, enige bron van cijfers. `engine.ts` cijfers, `search.ts` decks zoeken, `validate.ts` regels, `slots.ts`, `model.ts`, `baseline.ts` (voorlopige schatting en vorm van `stats.json`)
- `src/config/deck-rules.ts`: spelregels met bron en datum
- `src/chat/`: chat op vaste regels. `cards.ts` afkortingen, `parse.ts` bedoeling en taal, `respond.ts` antwoord, `text.ts` alle zinnen EN/NL. AI: `ai.ts` keuze lezen en antwoord controleren, `data.ts` alles wat Gemini te zien krijgt, `ideas.ts` wissels van Gemini narekenen; `src/lib/ask.ts` is het hele verloop
- `src/lib/`: `app.ts` (één App per gekozen speler), `store.ts` (localStorage, `useApp`), `live.ts` (API-antwoorden lezen, foutteksten), `sample.ts`, `recommend.worker.ts`
- `src/server/`: `clash.ts` (API), `pin.ts` (slot), `gemini.ts` (AI en opdrachten), `live.ts` (alles samen). Routes in `src/app/api/`
- `scripts/collect/collect.py` en `.github/workflows/collect.yml`: verzamelen naar release `data`. `tests/e2e/mock-api.ts`: nagemaakte API
- `src/app/`: schermen Player, Decks, Meta, Chat, Saved. `src/components/`: DeckCard, CardTile, Shell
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
- Voorlopige schatting tot fase 3 (vanaf 500 Ranked-potjes): gemiddelde win rate van de 8 kaarten, bijgestuurd door echte uitslagen van precies dat deck. Overal "early estimate" genoemd. Daaronder blijven voorspellingen voorbeelddata, met label.
- Verzamelen: alleen `pathOfLegend` en gewone `PvP`. `trail` is een evenement met kunstmatig hoge levels. Winnaar volgt uit de kronen; gelijkspel telt niet in win rates.
- Dubbele potjes herken je aan tijd, decks en kronen, dus zonder tags. Spelercodes wisselen per dag, zodat niemand te volgen is.
- Levels zitten nog niet in de win rate (`levelWeight: null`), want daar is geen data over. De uitleg zegt "at equal levels".
- Archer Queen Evolution: alleen in het wild slot (plek 3), met één andere speciale kaart op plek 2. Zo stond het in alle 3.753 verzamelde decks met twee speciale kaarten.
- Gemini: een Lite-model kiest wat er moet gebeuren; Helium zonder nadenken bedenkt wissels en schrijft, na 6 s start Gemini 3 Flash als reserve, daarna Lite (te zien in het Vercel-log). Eén slimme stap per vraag, want de beste modellen mogen maar 20 keer per dag. Alle cijfers over een gewijzigd deck en de telling van potjes schrijft de app zelf. Het idee van Gemini staat er ook als het lager scoort: de schatting weet niets van samenspel of counters. Klopt een zin niet met de gegevens, dan valt die zin weg; klopt het antwoord zelf niet, dan één nieuwe poging. De controle kijkt per woord en ziet niet of een bewering zonder cijfer klopt.
- Een wissel waar de speler zelf om vraagt, wordt altijd nagerekend, ook als er dan minder dan 2 kaarten lucht raken; dan met waarschuwing.
- Stijl: seinvlaggen. Vlag per functie: rood-wit win condition, blauw-wit troep, geel-zwart gebouw, geel-rood spell.

## Gecontroleerde feiten (22-12-2026)
- **Gemini-voorwaarden** (https://aistudio.google.com/docs/terms, geldig sinds 23-03-2026): 18+ (eigenaar bevestigd). Apps voor gebruikers in de EU mogen alleen de betaalde dienst gebruiken; of dat geldt als de eigenaar de enige gebruiker is, staat er niet. De eigenaar weet dit en koos gratis. Zet de AI dus nooit open voor anderen.
- **Gemini-API**: Interactions API (`/v1beta/interactions`), `store: false`, geen `temperature`. Gratis gemeten: `gemini-helium` en `gemini-3-flash-preview` elk 20 verzoeken per dag, opnieuw vanaf ongeveer 09:00. Helium met `low` denkt 18 tot 55 s, met `minimal` 2 s. `gemini-4-hydrogen`, `gemini-3.6-flash` en `gemini-3.8-flash` waren steeds overbelast.
- Proxy-IP 45.79.218.79: bevestigd door twee openbare projecten; docs.royaleapi.com blokkeert automatisch lezen, dus de eigenaar kijkt zelf.
- API-vorm: https://github.com/jthingelstad/cr-agent-api-docs. GitHub stopt geplande workflows na 60 dagen zonder activiteit. `currentDeck` geeft de vormen die iemand **bezit**; alleen potjes geven de gespeelde vorm. Het Evo-plaatje van Archer Queen staat in de API maar geeft 404; dan toont de app het gewone plaatje.
- GitHub Actions is gratis op standaard-runners voor openbare repo's.
- Vercel Hobby blokkeert in **privé**-repo's commits waarvan de auteur niet de eigenaar is; er zijn meldingen dat ook een co-auteur-regel van Claude dit veroorzaakt. Bij een **openbare** repo is samenwerken gratis. Dus: openbare repo. Getest: een commit met neutrale auteur en co-auteur-regel wordt gewoon gebouwd.
- `vercel.json` zet het framework op Next.js, omdat het project in Vercel op "Other" staat (`main` was leeg bij het importeren).
- Linux (CI) tekent tekst iets breder dan Windows. Een overlaptest kan dus hier slagen en in de CI falen; laat een paar pixels ruimte.
- Slots bij Arena 3, 5 en 10, en de Archer Queen-uitzondering: bevestigd door Supercell (links in `deck-rules.ts`).

## Open punten
- Voorbeeldlijst mist 11 nieuwe kaarten; live komen ze uit `/cards`. Hun rollen staan op naam in `card-roles.json`: Ronin is opgezocht, de andere tien komen uit het geheugen.
- Arenanummer: alleen namen als `Arena7` worden gelezen. Hoge arena's heten echt `Arena_L18`; dan staan alle slots open, en dat klopt. Lage arena's nog niet met echte data gezien.
- Alleen op een echte iPhone te testen, dus na elke fase opnieuw: toetsenbord, notch, installeren, decklink, delen van het exportbestand.

## Later (buiten de opdracht)
Seizoensranglijst, tier list maker, stemmen op kaarten, 2v2 en tijdelijke spelmodi.
