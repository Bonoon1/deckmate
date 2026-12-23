# Deckmate

A free, phone-first web app that builds, rates and discusses decks for a well-known card battle game. It shows real players and works with battles it collects itself, so it needs the keys below. The made-up data in `data/sample` is for the tests, and stands in for predictions until enough battles are collected.

> This material is unofficial and is not endorsed by Supercell. For more information see [Supercell's Fan Content Policy](https://supercell.com/en/fan-content-policy/).

## Run it

You need Node.js 22.18 or newer.

```
npm install
npm run dev
```

Open http://localhost:3000. No keys are needed.

## Live data

Copy `.env.example` to `.env.local` and fill in the first two values. A key for Gemini is optional. Live data stays locked behind the PIN, because the address of a deployed app is public. `/api/health` shows for each service whether it is set up and works, and nothing else.

The workflow **Collect battles** runs twice a day in GitHub Actions. It needs the secret `CR_API_KEY`, and `SEED_TAG` (a player tag) for Trophy Road battles. It reads the logs of top players, of players around the seed, and of clan members at every trophy height and Ranked league, at no more than 5 requests per second. The result is one release called `data` with the battles of the last 30 days and the stats made from them. Battles from 2v2 go to a file of their own and are not used yet. GitHub pauses scheduled workflows after 60 days without activity in the repository.

### The prediction model

After collecting, the same workflow trains a model (`scripts/train/train.py`) and tests it on the newest days, which it never trains on. The model learns which cards win, which work together, which beat each other, and that decks full of unusual card pairs do worse. It gives a chance for deck A against deck B; both chances always add up to 100%.

A model only goes live (`model.json` in the release) from 20,000 battles, and only when it beats guessing, the simple average of card win rates, and the model already in use. The one before it is kept as `model-previous.json`. `training.json` tells how the last run went. The app shows all of this under Meta, "How good are the predictions?". Until a model is live the app shows early estimates, labelled "Not enough data".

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

## What works now

- See a player's cards, levels, evolutions and recent battles with their real results
- See popular decks, and how often each card is played and wins over 1, 7 and 30 days
- See for each Ranked and Trophy Road battle what was predicted and what happened
- See how good the predictions are on battles the model never saw
- Get up to 5 decks, each with 8 figures that explain themselves when tapped
- Every deck is scored against what is played at your own height: your trophies, or your league and rating in Ranked. Where too little was collected, the app uses the nearest heights and says so
- Tools for one deck: load it from a link, let the app finish it from 1 to 7 cards, see the best swap for each card, and compare it with up to 6 other decks or find counters to them
- Leave out cards you never want, and set priorities for elixir, cycle, consistency, confidence, balance and F2P
- Get four Clan War decks without a shared card, or read exactly what your collection is missing for that
- See which card to upgrade first for your current and saved decks. Only when the collected battles show clearly what a level is worth; otherwise the app says that it cannot tell
- Use every tool from the chat as well: best decks, finishing a deck, swaps, matchups, counters, upgrades, Clan War, excluding cards and priorities
- Talk about decks in English or Dutch, with fixed rules or with Gemini. Gemini sees all statistics and thinks of its own swaps; the app works out every figure and leaves out sentences with figures or cards it does not know
- Save decks, ideas and chats on your device, with export and import. After a new model, a saved idea is worked out again when you open it

## What it will not do

The official API does not provide this, so the app does not pretend to have it:

- Heatmaps of card placement, replays or how a battle unfolded
- An opponent's deck during a live battle
- Your full history from before data collection started
- HP, damage and other combat values of cards
- Win rates across all players: figures only cover collected battles
- Setting the Evolution, Hero or Tower Troop through the deck link

## Privacy

There are no accounts and there is no database. Everything you save stays in your browser.

A player tag is sent to this app's own server, which passes it to the game API and does not store it. Collected battles hold no names or tags: players are replaced by a one-way code that changes every day.

With a Gemini key, your chat messages, card levels, decks and the decks of your last battles go to Google, without names or tags. The app asks Google not to store them. Gemini is optional and only works behind the PIN.
