# Deckmate

Engelstalige web-app die decks maakt, beoordeelt en bespreekt. De volledige opdracht staat in `docs/PLAN.md`; lees daarvan alleen de algemene regels en de huidige fase.

## Stand
- Repo: https://github.com/Bonoon1/deckmate (openbaar). De GitHub CLI staat niet op de pc; pushen gaat met gewone git.
- App: https://deckmate-phi.vercel.app (openbaar, bouwt vanaf `main`; `deckmate-bonoon` vraagt een Vercel-login). Elke andere branch krijgt een eigen preview: `deckmate-git-<branch>-bonoon.vercel.app`.
- **Fase 1 en 2 zijn af**: akkoord op 22 en 23-12-2026, na controle op een echte iPhone. Gemerged via https://github.com/Bonoon1/deckmate/pull/1 en https://github.com/Bonoon1/deckmate/pull/2. Fase 2: API-koppeling met PIN, `/api/health` (nooit om een key in de chat vragen), kaartplaatjes, battle log, Meta-scherm, verzamelworkflow en Gemini-chat. Gemini is getest met ongeveer 40 echte Nederlandse vragen; meestal 10 tot 25 s per antwoord. Niet getest: echte Engelse vragen, en deckideeën van Helium met `minimal`.
- **Fase 3 is af**: de eigenaar bekeek modelpagina, battle log en chat op een echte iPhone en wilde op 23-12-2026 door naar fase 4. Gemerged naar `main` (`819fbe3`, 2v2 verzamelen `887b817`). Het eerste echte model is live: 57,8% goed op 5.095 nieuwe potjes, simpel model 52,2%, uit 20.149 potjes. Na elke verzameling traint het opnieuw. Stand: `training.json` in release `data`. Nakijken: de geplande verzameling (05:17 en 17:17 UTC) was op 23-12-2026 nog nooit vanzelf gestart; met de hand kan via Actions > Collect battles > Run workflow.
- **Fase 4 is af**: akkoord van de eigenaar op 23-12-2026, gemerged naar `main`. Scherm Tools: deck analyseren (ook via decklink), afmaken vanaf 1 kaart, wissels, matchups, counterdecks, uitsluiten, prioriteiten. **Eis van de eigenaar: decks houden rekening met trofeeën en, bij Ranked, met de rank, en vooral league 1 tot 5 is nodig.** De app kan dat, maar er zijn nog alleen potjes van Ultimate Champion en 11.000+ trofeeën; tot er meer zijn, zegt de app dat zelf. De verzamelaar op `main` zoekt nu ook lager, maar heeft zo nog nooit echt gedraaid. Kijk na de eerste keer in het log bij "Played decks per height" (verzamelen) en "By height" (trainen).
- **Huidige fase: 5** (nog niets gebouwd): upgrades, Clan War en complete chat, zie PLAN.md. Maak branch `phase-5` vanaf `main`. Upgradeadvies mag alleen als het model levels betrouwbaar meeneemt; dat is nu niet zo (zie `levelWeight` hieronder).
- PR openen: geef de eigenaar een vooraf ingevulde GitHub-link, of gebruik Chrome als de eigenaar dat goedvindt. Mergen met gewone git (`--no-ff`), zodat de auteur neutraal blijft.

## Stack
Next.js 16 (App Router), React 19, TypeScript 6 strict, gewone CSS, Vitest, Playwright. Geen database. Node 22.18+ (scripts draaien TypeScript direct).
TypeScript blijft onder 6.1 en ESLint op 9: `eslint-config-next` ondersteunt nieuwere versies nog niet volledig.

## Commando's
`npm run dev`, `build`, `typecheck`, `lint`, `test` (10 s), `test:e2e` (eerst `build`; screenshots in `screenshots/`), `sample-data`.
`python -m unittest discover -s tests/python` test verzamelaar en trainer (eerst `pip install -r scripts/train/requirements.txt`).
Op Windows staat `C:\Program Files\nodejs` soms nog niet in het PATH van een oude shell.

## Waar staat wat
- `src/engine/`: rekenkern, enige bron van cijfers. `engine.ts` cijfers, `search.ts` decks zoeken en alle tools, `heights.ts` tegenstanders per hoogte, `preferences.ts` prioriteiten, `validate.ts` regels, `slots.ts`, `model.ts`, `baseline.ts` (voorlopige schatting en vorm van `stats.json`)
- `src/config/deck-rules.ts`: spelregels met bron en datum
- `src/chat/`: chat op vaste regels. `cards.ts` afkortingen, `parse.ts` bedoeling en taal, `respond.ts` antwoord, `text.ts` alle zinnen EN/NL. AI: `ai.ts` keuze lezen en antwoord controleren, `data.ts` alles wat Gemini te zien krijgt, `ideas.ts` wissels van Gemini narekenen; `src/lib/ask.ts` is het hele verloop
- `src/lib/`: `app.ts` (één App per speler, modus en voorkeuren), `settings.ts`, `jobs.ts` met `jobs.worker.ts` en `useJob.ts` (zwaar rekenwerk buiten het scherm), `store.ts` (localStorage, `useApp`), `live.ts` (API-antwoorden lezen, foutteksten), `sample.ts`
- `src/server/`: `clash.ts` (API), `pin.ts` (slot), `gemini.ts` (AI en opdrachten), `live.ts` (alles samen). Routes in `src/app/api/`
- `scripts/collect/collect.py` en `.github/workflows/collect.yml`: verzamelen naar release `data`. `tests/e2e/mock-api.ts`: nagemaakte API
- `scripts/train/train.py`: trainen, testen en beslissen of een model live mag. `score()` daar en `predict()` in `model.ts` moeten gelijk blijven; `tests/fixtures/parity.json` wordt door beide kanten getest
- `src/app/`: schermen Player, Decks, Tools, Meta (met `/model`), Chat, Saved. `src/components/`: DeckCard, CardTile, CardPicker, HeightPicker, League, Choice, Shell
- `data/card-roles.json`: kaartrollen, met de hand bijhouden. `data/sample/`: verzonnen data

## Afspraken
- App, code en commits Engels; uitleg aan de eigenaar, dit bestand en PLAN.md Nederlands. Kaartnamen nooit vertalen.
- Schermen en chat rekenen nooit zelf. Deckblokken in de chat bewaren alleen kaarten; de app rekent de cijfers opnieuw uit.
- **De repo wordt openbaar: nooit persoonlijke gegevens** in bestanden, commits, PR's of screenshots. Dus geen naam, school, e-mailadres, lokale map of player tag. Commits krijgen een neutrale auteur via `git config --local`, niet de globale instelling. `docs/PLAN.md` is letterlijk de opdracht, op één zin met persoonlijke gegevens na.
- Geen keys in code, logs of chat. Geen `NEXT_PUBLIC_`.
- Tests: alleen relevante tijdens het bouwen, de hele set één keer per fase.

## Keuzes die ik zelf maakte
- Geen voorbeeldspeler meer in de app, op verzoek van de eigenaar (23-12-2026): zonder tag vragen alle schermen om de tag. `data/sample/` blijft voor de tests en als reserve voor voorspellingen.
- "Raakt lucht" telt alleen troepen en gebouwen, geen spells. Strenger, maar een deck met alleen Arrows tegen lucht is niet veilig.
- De regel "1 spell" vraagt een kleine of grote schadespell. Rage, Clone, Mirror, Freeze en Tornado tellen niet.
- Score = win rate min maximaal 12 punten voor onzekerheid. Een variant heet pas beter vanaf +0,3 score en een win rate die niet daalt.
- Een variant houdt genoemde kaarten eerst vast. Lukt dat niet, dan mag er één weg, en dat zegt de chat erbij.
- Kaarten die meer dan 3 levels achterlopen op je beste 8 zijn te laag (`search.tooLow`): geen wissel van app of Gemini voegt ze toe, tenzij de speler de kaart zelf noemt. Voor hele decks zakt de grens tot er 45 kaarten zijn. Zijn er minder dan 3 decks, dan vullen decks met te lage kaarten aan, met de melding wat eerst omhoog moet. De win rate telt levels niet mee; dat staat erbij. Bekende decks onder 47% voorspelde win rate worden niet voorgesteld. "Goedkoper" betekent minder elixir (minstens 2 in totaal), niet makkelijker te upgraden.
- Voorlopige schatting tot fase 3 (vanaf 500 Ranked-potjes): gemiddelde win rate van de 8 kaarten, bijgestuurd door echte uitslagen van precies dat deck. Overal "early estimate" genoemd. Daaronder blijven voorspellingen voorbeelddata, met label.
- Verzamelen voor het model: alleen `pathOfLegend` en gewone `PvP`. 2v2 (`TeamVsTeam`, eigen decks) gaat naar `battles-2v2.ndjson.gz` en telt nergens mee. `trail` is een evenement met kunstmatig hoge levels. Winnaar volgt uit de kronen; gelijkspel telt niet in win rates.
- Dubbele potjes herken je aan tijd, decks en kronen, dus zonder tags. Spelercodes wisselen per dag, zodat niemand te volgen is.
- Levels zitten nog niet in de win rate (`levelWeight: null`). De trainer schat ze wel (ongeveer 0,4 log-odds per gemiddeld level, uit 1.112 potjes), maar tegenstanders worden op trofeeën gekoppeld, dus dat is geen zuiver effect. De uitleg zegt "at equal levels".
- Archer Queen Evolution: alleen in het wild slot (plek 3), met één andere speciale kaart op plek 2. Zo stond het in alle 3.753 verzamelde decks met twee speciale kaarten.
- Gemini: een Lite-model kiest wat er moet gebeuren; Helium zonder nadenken bedenkt wissels en schrijft, na 6 s start Gemini 3 Flash als reserve, daarna Lite (te zien in het Vercel-log). Eén slimme stap per vraag, want de beste modellen mogen maar 20 keer per dag. Alle cijfers over een gewijzigd deck en de telling van potjes schrijft de app zelf. Het idee van Gemini staat er ook als het lager scoort: de schatting weet niets van samenspel of counters. Klopt een zin niet met de gegevens, dan valt die zin weg; klopt het antwoord zelf niet, dan één nieuwe poging. De controle kijkt per woord en ziet niet of een bewering zonder cijfer klopt.
- Een wissel waar de speler zelf om vraagt, wordt altijd nagerekend, ook als er dan minder dan 2 kaarten lucht raken; dan met waarschuwing.
- Model: één model op Ranked en Trophy Road samen, getest per modus. Trophy Road erbij kost Ranked bijna niets en helpt Trophy Road veel (50% naar 56%). Het simpele model is het gemiddelde van de kaarten.
- Test = nieuwste hele dagen (minstens 15%). Het geteste model gaat zelf live, zonder die dagen alsnog te leren. Daardoor is elk potje na `trainedTo` een eerlijke test in de battle log. Instellingen worden gekozen op de dagen vóór de test.
- Kenmerk "ongewone paren": decks met veel paren die bijna nooit samen gespeeld worden, wonnen 6 tot 21 punten minder dan voorspeld. Zonder dit zocht de app juist zulke decks. De vorm is gekozen op 20, 21 en 22 december, dus de cijfers over die dagen zijn iets te gunstig.
- Zelfbedachte decks komen op 62 tot 70%, hoger dan enig getoetst deckgemiddelde (tot ongeveer 56% klopt het). Dat staat erbij op de deckkaart; het cijfer wordt niet verlaagd. Counterdecks zijn gezocht op de hoogste voorspelling, vaak 75 tot 82%. Tot ongeveer 75% klopt het model op nieuwe potjes; daarboven zijn er maar 36. Daarom staat er "expect less in real games".
- Vier modellen in het bestand: gemiddeld precies de volledige training, onderling zo verschillend als losse steekproeven. Alleen voor Confidence.
- Evo's en heroes: vormen die er al staan blijven, daarna wordt elke open plek gevuld als de speler er een vorm voor heeft, ook als het model die vorm laag schat. Het model kiest alleen tussen even volle decks. Eerder verloor 66% van de geïmporteerde decks een vorm (gemeld door de eigenaar, 23-12-2026). Wat iemand bezit of wat gespeeld is, gaat boven de kaartenlijst.
- Hoogtes: Trophy Road met grenzen bij 3.000, 5.000 en dan elke 1.000; Ranked per league, en bij Ultimate Champion met grenzen bij 2.000 en 2.400 rating (`collect.py`). Decks worden doorgerekend tegen de 60 meest gespeelde decks op jouw hoogte. Zijn daar minder dan 1.000 gespeelde decks van, dan komen de dichtstbijzijnde hoogtes erbij, en dat staat erbij. De modus volgt uit je laatste potjes en is zelf te kiezen. League 1 zonder rating: de app zegt dat ze niet zeker weet of je Ranked speelt.
- Gemeten op 20.146 potjes: Ranked en Trophy Road verschillen 41% in gekozen kaarten (toeval 3%), hoog en laag binnen één modus 10 tot 13%. Een deck scoort op Trophy Road gemiddeld 4,7 punt anders dan in Ranked. De winkans van een kaart zelf verschilt niet per hoogte, dus er blijft één model; alleen de tegenstanders wisselen.
- Prioriteiten veranderen alleen welke decks bovenaan komen, nooit een cijfer. Een te zwak deck komt er ook met High niet door. Uitgesloten kaarten komen in geen enkel deck van app, chat of Gemini. Alleen een kaart die de speler zelf in het deck zet, blijft staan.
- Stijl: seinvlaggen. Vlag per functie: rood-wit win condition, blauw-wit troep, geel-zwart gebouw, geel-rood spell.

## Gecontroleerde feiten (22-12-2026)
- **Gemini-voorwaarden** (https://aistudio.google.com/docs/terms, geldig sinds 23-03-2026): 18+ (eigenaar bevestigd). Apps voor gebruikers in de EU mogen alleen de betaalde dienst gebruiken; of dat geldt als de eigenaar de enige gebruiker is, staat er niet. De eigenaar weet dit en koos gratis. Zet de AI dus nooit open voor anderen.
- **Gemini-API**: Interactions API (`/v1beta/interactions`), `store: false`, geen `temperature`. Gratis gemeten: `gemini-helium` en `gemini-3-flash-preview` elk 20 verzoeken per dag, opnieuw vanaf ongeveer 09:00. Helium met `low` denkt 18 tot 55 s, met `minimal` 2 s. `gemini-4-hydrogen`, `gemini-3.6-flash` en `gemini-3.8-flash` waren steeds overbelast.
- Proxy-IP 45.79.218.79: bevestigd door twee openbare projecten; docs.royaleapi.com blokkeert automatisch lezen, dus de eigenaar kijkt zelf.
- API-vorm: https://github.com/jthingelstad/cr-agent-api-docs. GitHub stopt geplande workflows na 60 dagen zonder activiteit. `currentDeck` geeft de vormen die iemand **bezit**; alleen potjes geven de gespeelde vorm. Een decklink noemt geen vormen, maar de volgorde zegt genoeg: plek 1 evo, plek 2 hero of champion, plek 3 allebei (klopte bij alle 4.742 nagekeken decks). Het Evo-plaatje van Archer Queen staat in de API maar geeft 404; dan toont de app het gewone plaatje. GitHub Actions is gratis op standaard-runners voor openbare repo's.
- Vercel Hobby blokkeert in **privé**-repo's commits waarvan de auteur niet de eigenaar is; er zijn meldingen dat ook een co-auteur-regel van Claude dit veroorzaakt. Bij een **openbare** repo is samenwerken gratis. Dus: openbare repo. Getest: een commit met neutrale auteur en co-auteur-regel wordt gewoon gebouwd.
- `vercel.json` zet het framework op Next.js, omdat het project in Vercel op "Other" staat (`main` was leeg bij het importeren).
- Linux (CI) tekent tekst iets breder dan Windows. Een overlaptest kan dus hier slagen en in de CI falen; laat een paar pixels ruimte.
- Slots bij Arena 3, 5 en 10, en de Archer Queen-uitzondering: bevestigd door Supercell (links in `deck-rules.ts`).

## Open punten
- Voorbeeldlijst mist 11 nieuwe kaarten; live komen ze uit `/cards`. Hun rollen staan op naam in `card-roles.json`: Ronin is opgezocht, de andere tien komen uit het geheugen.
- Arenanummer: alleen namen als `Arena7` worden gelezen. Hoge arena's heten echt `Arena_L18`; dan staan alle slots open, en dat klopt. Lage arena's nog niet met echte data gezien.
- Alleen op een echte iPhone te testen, dus na elke fase opnieuw: toetsenbord, notch, installeren, decklink, delen van het exportbestand.

## Later (buiten de opdracht)
Seizoensranglijst, tier list maker, stemmen op kaarten en tijdelijke spelmodi. 2v2 met twee tags (idee van de eigenaar, 23-12-2026): twee decks die bij elkaar passen. De eigenaar koos om vast potjes te verzamelen; het scherm is nog geen opdracht, voorstel is na fase 4. In alle eerste 2.881 potjes (26-11 tot 23-12-2026) stond elke kaart op level 11: levels tellen in 2v2 dus niet, bezit en vormen wel. Eis van de eigenaar: geen twee losse standaarddecks, maar twee decks die de app samen opbouwt en die elkaar echt aanvullen. Gemeten: 9% van de 2v2-decks is een bekend 1v1-deck (in 1v1 79%); teams met meer van zulke decks (hooguit 1 kaart anders) wonnen wel 54,6% (± 2,8, kan ook aan betere spelers liggen). 74% van de teams deelt 0 of 1 kaart.
