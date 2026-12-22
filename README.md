# Deckmate

A free, phone-first web app that builds, rates and discusses decks for a well-known card battle game. It runs on made-up sample data until live data is connected.

> This material is unofficial and is not endorsed by Supercell. For more information see [Supercell's Fan Content Policy](https://supercell.com/en/fan-content-policy/).

## Run it

You need Node.js 22.18 or newer.

```
npm install
npm run dev
```

Open http://localhost:3000. No keys are needed.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the app for development |
| `npm run build` | Make a production build |
| `npm run typecheck` | Check types |
| `npm run lint` | Check code style |
| `npm test` | Run the unit and chat tests |
| `npm run test:e2e` | Test the whole route in a phone-sized browser |
| `npm run sample-data` | Regenerate the made-up data in `data/sample` |

## What works now

- See a player's cards, levels, evolutions and recent battles (sample player)
- Get up to 5 decks, each with 8 figures that explain themselves when tapped
- Talk about decks in English or Dutch, using fixed rules instead of AI
- Save decks, ideas and chats on your device, with export and import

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
