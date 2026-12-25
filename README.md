# Deckmate

A free, phone-first web app that builds, rates and discusses decks for a well-known card battle game. It shows real players and works with battles it collects itself, so it needs the keys below. The made-up data in `data/sample` is for the tests, and stands in for predictions until enough battles are collected.

> This material is unofficial and is not endorsed by Supercell. For more information see [Supercell's Fan Content Policy](https://supercell.com/en/fan-content-policy/).

## How it works

1. You enter a player tag. The app's own server asks the official game API for that player, through a public proxy, because a free host has no fixed IP address.
2. Four times a day a GitHub workflow collects battles. After two of those runs it also trains a prediction model on them and tests it. The results are files in one GitHub release.
3. Your phone gets the player, the collected figures and the model. From there on it works out every deck and every figure itself.
4. Gemini is optional. It understands questions and explains; the app checks what it says and works out all figures.

There is no database. What you save is on your device.

## Run it

You need Node.js 22.18 or newer.

```
npm install
npm run dev
```

Open http://localhost:3000. Without keys the app opens, but it cannot look up a player.

## Set it up

1. **Game API.** Make a key at https://developer.clashroyale.com and allow the IP address `45.79.218.79`, which is the [RoyaleAPI proxy](https://docs.royaleapi.com/proxy.html). Check that address there first.
2. **App.** Import the repository in Vercel and add the values from `.env.example` as environment variables. On your own computer, copy that file to `.env.local`. `APP_PIN` locks live data, because the address of the app is public. It needs at least 8 characters.
3. **Collecting.** Add the secrets `CR_API_KEY` and `SEED_TAG` (a player tag) to the repository, under Settings, Secrets and variables, Actions. Then start **Collect battles** once by hand from the Actions tab.
4. **Gemini, if you want it.** Make a key in Google AI Studio and add it as `GEMINI_API_KEY`. Read [Google's terms](https://aistudio.google.com/docs/terms) first: they set a minimum age of 18, and apps for users in the EU have to use the paid service. Do not open the AI to others on a free key.
5. **iPhone.** Open the app in Safari, tap Share, then Add to Home Screen.

`/api/health` shows for each service whether it is set up and works, and nothing else.

## What it costs

Nothing, within these limits:

| Service | Free because | Limit to know |
| --- | --- | --- |
| Vercel Hobby | personal use, not commercial | in a private repository only commits of the owner are built |
| GitHub Actions | the repository is public | a private one has a monthly number of free minutes |
| Game API and proxy | free for everyone | the collector stays at 5 requests per second |
| Gemini | free tier, without payment details | the best models answer about 20 times a day; after that the simple chat takes over |

No service here has payment details, so none of them can send a bill.

## The data and the model

**Collect battles** reads the logs of top players, of players around the seed, and of clan members at every trophy height and Ranked league. Ranked leagues 1 to 5 come first, because predictions were worst there. It keeps the battles of the last 30 days and the stats made from them. Battles from 2v2 go to a file of their own. They are what 2v2 teams are scored against, and the 1v1 figures never use them.

After two of the four runs the same workflow trains a model (`scripts/train/train.py`) and tests it on the newest days, which it never trains on. The model learns:

- which cards win, which work together and which beat each other
- what an Evolution or Hero does against each card, and what differs in the two highest Ranked leagues
- what kinds of cards do against each other, which helps for two cards that hardly ever met
- what cards do differently in Ranked than on Trophy Road
- that decks full of unusual card pairs do worse
- that people who copy a popular deck win less with it on Trophy Road than its cards promise. This counts for opponents and for battles that were played, and not for a deck the app suggests, because it is about the people and not the cards
- what a level is worth, per card, when newer battles confirm it

It gives a chance for deck A against deck B; both chances always add up to 100%. Where unseen battles show that the model is too sure of itself in a mode, its predictions there are toned down. The two highest Ranked leagues get their own figures for that, one for how strong a deck is in general and one for matchups, when unseen battles clearly show that they need them.

A win rate on a deck counts your own card levels. In Ranked they are compared with the average level in your league. On Trophy Road the game matches people by trophies, so there they are compared with the decks you usually play. A tap on the win rate shows what it would be at equal levels. A deck that is not one of the popular ones keeps only a part of its lead over 50% (75% on Trophy Road, 65% in Ranked leagues 1 to 5, 50% above that), because a search for the highest prediction finds decks that look better than they are.

The model learns from 1v1 only. For 2v2 the app averages its predictions over the four pairs of decks. After every run the trainer checks how often that is right in 2v2, and whether some cards do better or worse there. That correction only goes live once newer 2v2 battles confirm it.

A model only goes live (`model.json` in the release) from 20,000 battles, and only when it beats guessing, the simple average of card win rates, and the model already in use. `training.json` tells how the last run went. The app shows all of this under Meta, "How good are the predictions?". Until a model is live the app shows early estimates, labelled "Not enough data".

## What works now

- See a player's cards, levels, evolutions and recent battles with their real results
- See popular decks, and how often each card is played and wins over 1, 7 and 30 days
- See for each Ranked and Trophy Road battle what was predicted and what happened
- See how good the predictions are on battles the model never saw
- Get up to 5 decks, each with 8 figures that explain themselves when tapped, and a win rate that counts the card levels you have now
- Every deck is scored against what is played at your own height: your trophies, or your league and rating in Ranked. Where too little was collected, the app uses the nearest heights and says so
- Tools for one deck: load it from a link, let the app finish it from 1 to 7 cards, see the best swap for each card, and compare it with up to 6 other decks or find counters to them
- Leave out cards you never want, and set priorities for elixir, cycle, consistency, confidence, balance and F2P
- Get four Clan War decks without a shared card, or read exactly what your collection is missing for that
- Get three or four decks without a shared card for Crown Series, with the level cap of your league, or read exactly what your collection is missing
- Open any card to see its best partners, what beats it, what it beats and popular decks with it
- Build two decks for 2v2: one from your cards and one from those of your partner, chosen together. They share at most one card and never a win condition, and one of the two can be a deck you already have. The app says that these rules are not proven yet
- See which card to upgrade first for your current and saved decks. Only when the collected battles show clearly what a level is worth; otherwise the app says that it cannot tell
- Use every tool from the chat as well: best decks, finishing a deck, swaps, matchups, counters, upgrades, Clan War, excluding cards and priorities
- Talk about decks in English or Dutch, with fixed rules or with Gemini. Gemini sees all statistics and thinks of its own swaps; the app works out every figure and leaves out sentences with figures or cards it does not know
- Save decks, 2v2 teams, ideas and chats on your device, with export and import. After a new model, a saved idea is worked out again when you open it
- Open the app without a connection: decks, tools, the simple chat and everything you saved work with the data on the device
- Read a warning when your cards, the collected battles or the model are old

## What it will not do

The official API does not provide this, so the app does not pretend to have it:

- Heatmaps of card placement, replays or how a battle unfolded
- An opponent's deck during a live battle
- Your full history from before data collection started
- HP, damage and other combat values of cards
- Win rates across all players: figures only cover collected battles
- Setting the Evolution, Hero or Tower Troop through the deck link

## When something is down

| What fails | What still works |
| --- | --- |
| Your connection | Everything except looking up a player, refreshing and Gemini. Card pictures can be replaced by coloured flags |
| Game API or proxy | The player you looked up last, with a warning once that data is a day old |
| Gemini, or its free limit | The simple chat answers, with all the same tools |
| Collecting or training | The last good stats and model, with a warning after 3 and 14 days |

## Privacy

There are no accounts, no cookies for tracking and no analytics. Everything you save stays in your browser; Export on the Saved screen makes a copy. The only cookie remembers that this device knows the PIN.

A player tag is sent to this app's own server, which passes it to the game API through the proxy and does not store it. Card pictures come straight from Supercell's server.

The tag of a 2v2 partner is looked up the same way. The tag, the name and the cards stay on your device until you remove them, and are never part of an export.

Collected battles are public, as this repository is. They hold no names or tags: players are replaced by a one-way code that changes every day.

With a Gemini key, your chat messages, card levels, decks and the decks of your last battles go to Google, without names or tags. The app asks Google not to store them. Under [Google's terms](https://aistudio.google.com/docs/terms), what you send on a free key may be used to improve its products and read by reviewers, except in the EEA, Switzerland and the United Kingdom, where the rules for paid use apply. So leave personal things out. Gemini only works behind the PIN.

## Maintenance

| When | What to do |
| --- | --- |
| The app warns that collected battles are old | Look at **Collect battles** in the Actions tab. GitHub pauses scheduled workflows after 60 days without activity in the repository; press Enable workflow, or start it by hand |
| "The game's API refused our key" | Make a new key for the proxy address. Replace `CR_API_KEY` in Vercel (then redeploy) and in the repository secrets |
| A new card comes out | It shows up by itself, but is not suggested until its role is in `data/card-roles.json`. Add what it does to `data/card-knowledge.json`, with a source |
| The game changes the balance of cards | Update `data/card-knowledge.json`, with source and date |
| 2v2 leaves the game or changes | Without 2v2 battles in the last 7 days the 2v2 tab says so by itself. If cards no longer play at level 11, the tab says that too; then change `DUO_LEVEL` in `src/config/deck-rules.ts` |
| Deck rules or slots change | Change `src/config/deck-rules.ts`, which holds each rule with its source and date |
| A new model does badly | Download `model-previous.json` from the release `data`, and upload it as `model.json` |
| Gemini models disappear | Change the list in `src/server/gemini.ts`, or set `GEMINI_MODEL` |
| You want everyone locked out | Change `APP_PIN` in Vercel and redeploy. Every device then asks for the new one |

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the app for development |
| `npm run build` | Make a production build |
| `npm run typecheck` | Check types |
| `npm run lint` | Check code style |
| `npm test` | Run the unit and chat tests |
| `python -m unittest discover -s tests/python` | Test the collector and the trainer (first `pip install -r scripts/train/requirements.txt`) |
| `npm run test:e2e` | Test the whole route in a phone-sized browser |
| `npm run sample-data` | Regenerate the made-up data in `data/sample` |
