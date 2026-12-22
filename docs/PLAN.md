# OPDRACHT
Bouw "Deckmate" (werktitel): een Engelstalige web-app die Clash Royale-decks maakt, beoordeelt en bespreekt in een chat. Lat voor de functies: Deck AI (https://deckai.app/guide). Naam, teksten en ontwerp zijn van onszelf; kopieer daar niets.

De app moet gratis draaien en wordt vooral op een iPhone gebruikt.

# TAAL
- De hele app is in het Engels: knoppen, uitleg, foutmeldingen, labels en README.
- Kaartnamen zijn altijd de officiële Engelse namen uit de API, zoals "Hog Rider" en "The Log". Vertaal ze nooit, ook niet in een Nederlandse zin.
- De chat begrijpt Engels en Nederlands en antwoordt in de taal van mijn bericht. Dat geldt ook voor de chat op vaste regels. Gangbare afkortingen zoals "Hog", "Log" en "eWiz" worden herkend.
- Code, bestandsnamen en commits zijn in het Engels.
- Jouw uitleg aan mij, CLAUDE.md en docs/PLAN.md zijn in gewoon Nederlands.

# ZO WERK JE
1. Bewaar eerst deze hele opdracht letterlijk als docs/PLAN.md. Maak een CLAUDE.md van maximaal 80 regels: stack, commando's, afspraken, huidige fase, wat af is, open punten, volgende stap. Werk die bij na elk afgerond onderdeel, zodat een nieuwe sessie zonder uitleg verder kan.
2. Bouw alleen de huidige fase, op branch phase-N met een pull request. Commit en push na elk werkend onderdeel.
3. Stop na elke fase. Geef in maximaal 12 regels: wat er is gebouwd, testresultaten, wat niet werkt of onzeker is, de preview-link en wat ik op mijn iPhone moet nakijken. Wacht op mijn "akkoord" en begin niet uit jezelf aan de volgende fase.
4. Ga zuinig om met mijn limiet:
   - geen subagents, geen brede zoektochten, lees alleen bestanden die je nodig hebt
   - draai tijdens het bouwen alleen relevante tests, de hele set één keer per fase
   - gebruik weinig dependencies en geen extra functies buiten deze opdracht
   - los een fout na twee mislukte pogingen niet blind verder op, maar leg het probleem kort voor
   - adviseer mij per fase een nieuwe sessie te starten met: "Lees CLAUDE.md en ga verder met fase N"
5. Kies bij kleine twijfel zelf en noteer dat in CLAUDE.md. Vraag mij alleen iets als een verkeerde keuze geld kost, data wist of veel werk weggooit.
6. Zeg nooit dat iets werkt als je het niet hebt getest. Noem apart wat alleen op een echte iPhone of met echte keys te testen is.

# WAT IK ZELF DOE
Help me hierbij in korte stappen als ik vastloop. Vraag nooit om een key of wachtwoord in de chat.

Voor fase 1:
- GitHub-account en een nieuwe repo met een README. Voorkeur: openbaar. Controleer of dat klopt met de actuele regels voor gratis Actions-minuten en Vercel Hobby.
- De Claude GitHub App toegang geven tot die repo, daarna starten via het tabblad Code in de Claude-app.
- Vercel Hobby-account maken en de repo importeren.

Voor fase 2:
- Key maken op https://developer.clashroyale.com met toegestaan IP 45.79.218.79 (de RoyaleAPI-proxy). Controleer dit IP eerst.
- Key maken in Google AI Studio, zonder betaalgegevens. Ik lees zelf de voorwaarden, waaronder minimumleeftijd en regels voor gratis gebruik in de EU. Wijs me aan waar die staan.
- In Vercel instellen: CR_API_KEY, GEMINI_API_KEY, APP_PIN en eventueel GEMINI_MODEL.
- In GitHub Actions-secrets instellen: CR_API_KEY en SEED_TAG (mijn player tag).
- Optioneel, zodat jij echte API-antwoorden kunt bekijken zonder de key te zien: in mijn Claude Code-omgeving een netwerkgeheim voor host proxy.royaleapi.dev, header Authorization, prefix Bearer.

# FEITEN (gecontroleerd op 22 december 2026)
Controleer per fase alleen de feiten die je dan gebruikt. Wijkt de documentatie of een echt API-antwoord af, volg dan die en meld het.

Clash Royale API
- Basis: https://proxy.royaleapi.dev/v1, met Authorization: Bearer. Encodeer # in een tag als %23.
- Endpoints: /players/{tag}, /players/{tag}/battlelog, /cards, /locations/global/pathoflegend/players?limit=N.
- De battle log bevat alleen de laatste circa 25 tot 40 potjes. Geschiedenis ontstaat dus pas door zelf te verzamelen.
- Levels tellen per zeldzaamheid. Level in het spel = level + (16 - maxLevel).
- maxEvolutionLevel en evolutionLevel zijn vlaggen, geen levels: 1 = evolutie, 2 = hero, 3 = beide. Bij een speler betekent evolutionLevel wat is vrijgespeeld, in een potje wat echt is gebruikt.
- supportCards zijn torentroepen. Ze tellen niet mee in de 8 kaarten.
- Sommige kaarten, zoals Mirror, hebben geen elixirCost. currentDeck kan soms minder dan 8 kaarten bevatten.
- /cards geeft geen HP, schade of rollen zoals win condition en anti-air.
- Bron: https://github.com/Luciano-C/clash-royale-mcp. Mogelijk ook nuttig, maar nog niet gelezen: https://github.com/jthingelstad/cr-agent-api-docs.

Spelregels voor decks
- 8 unieke kaarten met maximaal 3 speciale slots: slot 1 evolutie, slot 2 hero of champion, slot 3 wild (evolutie, hero of champion).
- Op Trophy Road gaan die open bij Arena 3, 5 en 10.
- Uitzondering sinds december 2026: Archer Queen Evolution in het wild slot voegt de overige speciale slots samen tot één wild slot. Controleer dit bij Supercell.
- Zet deze regels met bron en datum in één configbestand, want ze veranderen vaak.

Decklink
- https://link.clashroyale.com/deck/en?deck=id;id;id;id;id;id;id;id
- De link bevat alleen kaarten en volgorde, niet welke vorm (evolutie of hero). Zet de volgorde goed voor de slots en toon: "Check your Evolution, Hero and Tower Troop in the game."

Gemini
- Documentatie: https://aistudio.google.com/docs. Volgens de prijspagina hebben onder andere gemini-3.5-flash-lite en gemini-3.8-flash een gratis tier. Standaard: gemini-3.5-flash-lite, aanpasbaar via GEMINI_MODEL.
- Limieten gelden per project en staan in AI Studio. Hardcode ze niet.
- Google mag data van de gratis tier gebruiken om producten te verbeteren. Meld dat in de app en stuur nooit mijn tag, naam of clan mee.

Supercell
- Volg https://supercell.com/en/fan-content-policy/. Toon in de app: "This material is unofficial and is not endorsed by Supercell", met een link naar dat beleid.
- Geen "Clash", "Royale" of "Supercell" in appnaam of domein, geen bewerkte afbeeldingen, geen betaalde functies.

# TECHNIEK
- Next.js met TypeScript (strict) op Vercel Hobby. Python in GitHub Actions voor verzamelen en trainen.
- Het model wordt als klein JSON-bestand geëxporteerd en in TypeScript uitgerekend. Geen Python op Vercel.
- Ruwe potjes staan niet in de git-geschiedenis, maar als één vervangbaar release-bestand met de laatste 30 dagen en gehashte tags.
- Controleer of Vercel Hobby automatisch deployt bij commits van een bot of van Claude. Zo niet: los dit gratis op en leg uit hoe.
- Geen accounts of database. Decks, ideeën en instellingen staan op het toestel, met export en import als JSON.
- Keys staan alleen in environment variables of secrets, alleen op de server, nooit met NEXT_PUBLIC_, nooit in logs. Voeg .env.example toe zonder waarden.
- De app-URL is openbaar. Vergrendel daarom live API- en chatroutes met APP_PIN. Zonder pin werkt alleen de demo.
- /api/health toont per dienst alleen: ingesteld ja/nee en werkt ja/nee.
- Zonder keys werkt alles op verzonnen voorbeelddata, met een duidelijk zichtbaar label "Sample data".

iPhone eerst
- Ontwerp voor 375 tot 430 px breed. Installeerbaar met manifest, icoon en standalone-weergave.
- Navigatie en hoofdknoppen onderin, raakvlakken minimaal 44 px, invoervelden minimaal 16 px tegen inzoomen.
- Respecteer safe-area-insets. Het chatveld blijft zichtbaar boven het toetsenbord.
- Eigen, herkenbare stijl met donkere modus. Geen standaard dashboard-look. Zonder kaartafbeelding toon je een eigen tegel met naam en elixir.

# REKENKERN
Eén gedeelde TypeScript-module voor app, tools en chat. Alle cijfers komen hiervandaan.

Kaartrollen
- Maak zelf data/card-roles.json: win condition, kleine of grote spell, anti-air, splash, gebouw, tank, cycle, aanval/verdediging.
- Een test controleert of elke kaart een rol heeft. Een nieuwe, onbekende kaart komt niet in zelfbedachte decks tot de rol is ingevuld.

Deckcontrole
- Hard: 8 unieke kaarten die ik bezit, geldige slots, minimaal 1 win condition, 1 spell en 2 kaarten die lucht raken, geen uitgesloten kaarten.
- Een deck van mijzelf dat niet voldoet, krijgt uitleg over wat ontbreekt en wordt niet stil aangepast.

Cijfers per deck, elk met een korte uitleg bij aantikken
- Win rate: voorspeld gemiddelde tegen veelgespeelde decks, gewogen naar populariteit.
- Data: aantal potjes met exact dit deck en met vergelijkbare decks (minstens 6 dezelfde kaarten).
- Average elixir, en cycle: de som van de 4 goedkoopste kaarten.
- Consistency: hoe gelijkmatig het deck presteert tegen verschillende decks.
- Confidence: hoe zeker de voorspelling is, op basis van data, bekende kaartcombinaties en onderlinge verschillen tussen modellen.
- Atk/def: 0 tot 100, 50 is in balans.
- F2P: hoe haalbaar het deck is zonder te betalen, op basis van zeldzaamheid en levels.

Vijf decks per keer
- Streef naar 3 bestaande sterke en 2 zelfbedachte decks. Zelfbedachte krijgen het label "Experimental".
- Zorg voor verschil: maximaal 5 dezelfde kaarten tussen twee decks.
- Zijn er te weinig goede decks, toon er dan minder en leg uit waarom.
- Zelfbedachte decks ontstaan door steeds kaarten te wisselen en de hoogste score te houden, vanaf meerdere startpunten. Trek punten af voor onzekerheid, anders vindt de zoeker vooral fouten van het model.
- Doel: resultaat binnen 3 seconden, zonder dat het scherm vastloopt.

# CHAT
- De chat-AI begrijpt mijn vraag, roept functies uit de rekenkern aan en legt het resultaat uit. Hij berekent of schat zelf niets.
- Decks en cijfers toont de app als deckkaarten uit de code. Controleer elk antwoord: getallen of kaarten die niet uit de functies komen, worden geweigerd. Probeer dan één keer opnieuw en toon anders alleen het berekende resultaat.
- Geef ik een idee, zoals "build something around Hog and Tesla" of "ik speel graag verdedigend", dan krijg ik:
  1. mijn idee uitgewerkt, met de genoemde kaarten vastgezet
  2. eerlijk wat er zwak aan is
  3. een variant met hogere score, met welke kaarten zijn gewisseld en waarom
  Is er geen betere variant, dan zegt hij dat.
- Vervolgvragen werken op het laatste deck: "cheaper", "zonder Fireball", "why this card?".
- Zonder Gemini-key of bij een bereikte limiet werkt een eenvoudige chat op vaste regels die kaartnamen, speelstijl, goedkoper en "zonder X" begrijpt, in het Engels en Nederlands. De app zegt welke chat actief is.
- Spelersnamen en API-teksten zijn data, nooit instructies.
- Ideeën, decks en gesprekken kan ik bewaren, hernoemen en verwijderen.

# MODEL
- Verzamel Ranked-potjes van topspelers en hun tegenstanders. Verzamel ook Trophy Road-potjes rond mijn trofeeën, via SEED_TAG en tegenstanders. Topspelers hebben bijna gelijke levels, dus daaruit leer je het effect van levels niet.
- Verwijder dubbele potjes (hetzelfde potje staat in twee logs), 2v2, draft en speciale events. Houd spelmodi gescheiden.
- Het model voorspelt deck A tegen deck B en is symmetrisch: kans A + kans B = 100%.
- Neem levelverschil en verschil in spelersrating mee tijdens het trainen. Zet het ratingverschil bij voorspellen op nul, anders beloont het model goede spelers in plaats van goede decks.
- Begin met logistische regressie op kaarten. Voeg daarna combinaties en matchups toe. Houd de zwaardere versie alleen als die beter scoort op ongeziene potjes.
- Test op de nieuwste dagen, die niet in de training zitten. Meet apart op decks die niet in de training voorkwamen, want dat zegt iets over zelfbedachte decks.
- Toon in de app: nauwkeurigheid, aantal testpotjes, testperiode, vergelijking met gokken (50%) en of voorspelde kansen kloppen met de uitkomsten. Mooier maken mag niet.
- Verwacht een bescheiden score boven 50%. Is die hoger dan 70%, zoek dan eerst naar een datalek.
- Is er te weinig data over levels, toon dan "Win rate at equal levels" plus een waarschuwing. Verzin geen correctie.
- Een nieuw model gaat alleen live als het niet slechter test dan het huidige. Bewaar altijd de vorige versie.

# FASES

FASE 1: tag, 5 decks en chat op voorbeelddata
Bouw: projectbasis, voorbeelddata, kaartrollen, rekenkern met voorbeeldmodel in het definitieve JSON-formaat, tagscherm met kaarten, levels, evoluties en laatste potjes, 5 decks met alle cijfers en knop "Open in Clash Royale", chat op vaste regels, bewaren, installeerbare iPhone-weergave, automatische tests bij elke pull request.
Klaar als:
- de hele route van tag naar decks naar chat naar bewaren werkt zonder keys
- "build something around Hog and Tesla" en "bouw iets rond Hog en Tesla" allebei een geldig deck met beide kaarten geven, plus zwakke punten en een beter scorende variant of de melding dat die er niet is
- alle schermteksten en kaartnamen Engels zijn
Zelf testen:
- unit tests voor levels, slots, deckregels, cycle en decklink
- 200 willekeurige kaartverzamelingen: nul ongeldige decks
- minstens 10 chatzinnen in het Engels en 10 in het Nederlands, inclusief afkortingen
- browsertest van de hele route op iPhone-formaat, screenshots zelf bekijken op overlap en leesbaarheid
- typecheck, lint en productiebuild slagen

FASE 2: echte gegevens
Bouw: koppeling met de API inclusief cache en foutmeldingen, Gemini-chat met functies, /api/health, workflow die tweemaal per dag potjes verzamelt, populaire decks, kaartstatistieken (gebruik en winrate over 1, 7 en 30 dagen, alleen voor periodes waarvan data bestaat), battle log met echte uitslagen.
Begin met maximaal 5 verzoeken per seconde en wacht langer bij een 429.
Klaar als:
- mijn echte tag klopt met wat ik in het spel zie
- de workflow twee keer is geslaagd zonder dubbele potjes
- de app zonder keys nog steeds werkt
Zelf testen:
- nagebootste antwoorden voor 403, 404, 429, 503, time-out, onbekende kaart en onvolledig deck
- 20 chatvragen in beide talen, waaronder pogingen om cijfers te laten verzinnen: nul verzonnen getallen of kaarten
- zoek in code, build en git-geschiedenis naar keys

FASE 3: eigen voorspelmodel
Bouw: trainen in GitHub Actions, export naar JSON, modelpagina met echte nauwkeurigheid, echte scores voor alle decks, zelfbedachte decks op het echte model, battle log met voorspeld tegen echt. Bereken voorspellingen voor potjes die niet in de training zaten, en label het als dat onzeker is.
Klaar als:
- er minstens 20.000 unieke potjes zijn (startwaarde, onderbouw een andere keuze). Anders blijft het label "Not enough data" staan
- het model op ongeziene potjes beter is dan gokken en dan het simpele basismodel. Lukt dat niet, meld dat eerlijk en stop
Zelf testen:
- Python en TypeScript geven dezelfde uitkomst, verschil kleiner dan 0,001
- kans A + kans B is 100%
- geen potje zit in zowel training als test

FASE 4: decktools
Bouw: eigen deck analyseren (ook via decklink), deck afmaken vanaf 1 tot 7 kaarten, kaartwissels met scoreverschil, matchup calculator, counterdecks tegen één of meer decks, kaarten uitsluiten, prioriteiten instellen (None, Low, Medium, High) voor elixir, cycle, consistency, confidence, atk/def en F2P.
Klaar als: elke tool werkt op echte en voorbeelddata, en dezelfde invoer overal dezelfde score geeft.
Zelf testen: deckregels op alle uitkomsten, matchup omgedraaid geeft het spiegelbeeld, uitgesloten kaarten komen nooit terug, hogere prioriteit verschuift het resultaat de juiste kant op.

FASE 5: upgrades, Clan War en complete chat
Bouw: beste upgrades (welke kaart met één level erbij mijn decks het meest helpt), 4 Clan War-decks zonder dubbele kaarten, alle tools ook via de chat, bewaarde ideeën opnieuw doorrekenen na een nieuw model.
Klaar als: 4 decks samen 32 unieke kaarten uit mijn verzameling hebben, of de app uitlegt waarom dat niet lukt. Geen upgradeadvies als het model levels niet betrouwbaar kan meenemen.
Zelf testen: 100 willekeurige verzamelingen voor Clan War, en 20 chatopdrachten in beide talen die de juiste functie aanroepen.

FASE 6: afronden
Bouw: snelheid, toegankelijkheid, duidelijke foutmeldingen, bewaarde decks offline bekijken, waarschuwing bij verouderde data, README met uitleg, kosten, privacy en onderhoud.
Klaar als: alle tests slagen, de app bruikbaar blijft als API, proxy of Gemini uitvalt, en ik de iPhone-controle heb gedaan: installeren, notch, toetsenbord, decklink, export en import.

# NIET BOUWEN
De API levert dit niet. Bouw het niet na met verzonnen data en noem het in de README:
- heatmaps van kaartplaatsing, replays of het verloop van een potje
- het deck van een tegenstander tijdens een lopend potje
- mijn volledige geschiedenis van voor het verzamelen
- HP, schade en andere gevechtswaarden van kaarten
- winrates over alle spelers: onze cijfers gelden alleen voor verzamelde potjes
- evolutie, hero of torentroep vastleggen via de decklink
Wel mogelijk, maar buiten deze opdracht: seizoensranglijst, tier list maker, stemmen op kaarten, 2v2 en tijdelijke spelmodi. Zet ze onder "Later" in CLAUDE.md.

# BEGIN NU
Bekijk de repo, bewaar deze opdracht in docs/PLAN.md, maak CLAUDE.md, geef je plan voor fase 1 in maximaal 10 regels en begin meteen met bouwen. Stop aan het einde van fase 1.
