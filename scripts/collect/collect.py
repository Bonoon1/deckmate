"""Collects 1v1 battles and turns them into one battle file and one stats file.

2v2 battles go to a file of their own and to a part of the stats of their own,
so they never touch the 1v1 figures.

Standard library only. The log of the workflow is public, so nothing here may
print a tag, a name, a key or an address that contains one.

Usage: python scripts/collect/collect.py <folder>
Reads and writes battles.ndjson.gz, battles-2v2.ndjson.gz and stats.json in that folder,
and writes cards.json: the name of every card, which the battles leave out.
"""

import gzip
import hashlib
import hmac
import json
import os
import random
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE = "https://proxy.royaleapi.dev/v1"
TOP_PLAYERS = 300
LADDER_PLAYERS = 200
DUO_PLAYERS = 200
# The rankings only lead to the top, so clans lead to players at every other height.
CLAN_SEARCHES = 12
CLANS = 36
WIDE_PLAYERS = 1200
FIRST_LEAGUES = range(1, 6)
"""The Ranked leagues that matter most here, and that had the fewest battles and the worst predictions."""
FIRST_AIM = (3000, 130)
AIM = (1500, 60)
"""Played decks per height after which one run looks elsewhere, and the most players it reads there.
Without that second limit, heights where little is played would use up the rest."""
ACTIVE_DAYS = 2
REQUESTS_PER_SECOND = 5
KEEP_DAYS = 30
PERIODS = (1, 7, 30)
MAX_DECKS = 200
HEIGHT_DECKS = 60
OTHER_DECKS = 60
"""How many of the other decks at a height stand for all of them. Most people play a deck that hardly anyone
else does, and against the popular decks alone an average Trophy Road deck seemed to win 55% (2026-12-24)."""
MIN_PLAYERS = 3
"""A battle log holds many games of one player, so games alone would make one player's deck look popular.
Codes change daily, so three can still be one person on three days: two on the same day prove there are more."""
DUO_DAYS = 7
"""2v2 runs as an event with rules that can change, so only recent teams count as opponents."""
DUO_TEAMS = 150
DUO_DECKS = 60
# Where one height ends and the next begins: trophies, and the rating of the
# highest Ranked league. The six leagues below it have no rating.
TROPHY_STEPS = (0, 3000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000, 13000)
RATING_STEPS = (0, 2000, 2400)
TOP_LEAGUE = 7
GAME_LEVELS = 16
TIME_FORMAT = "%Y%m%dT%H%M%S"
# A battle counts as Trophy Road only in the normal ladder mode.
MODES = {"pathOfLegend": "ranked", "PvP": "ladder"}
LADDER_MODE = 72000006
DUO_MODE = "TeamVsTeam"


class Stop(Exception):
    """The run cannot go on. The message is safe to print."""


class Skip(Exception):
    """This one request gave nothing; the run can go on."""


def fetch(url, headers):
    """Returns (status, headers, body) and never raises for an HTTP status."""
    request = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.status, response.headers, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.headers, b""
    except (OSError, urllib.error.URLError):
        return 0, {}, b""


class Api:
    def __init__(self, key, get=fetch, sleep=time.sleep, clock=time.monotonic):
        self.key, self.fetch, self.sleep, self.clock = key, get, sleep, clock
        self.gap = 1 / REQUESTS_PER_SECOND
        self.next_at = 0.0
        self.requests = 0

    def get(self, path):
        headers = {"Authorization": f"Bearer {self.key}", "Accept": "application/json", "User-Agent": "battle-collector/1.0"}
        for attempt in range(6):
            now = self.clock()
            if now < self.next_at:
                self.sleep(self.next_at - now)
            self.next_at = max(now, self.next_at) + self.gap
            self.requests += 1
            status, answer_headers, body = self.fetch(BASE + path, headers)
            if status == 200:
                try:
                    return json.loads(body)
                except ValueError:
                    raise Skip("unreadable answer") from None
            if status in (401, 403):
                raise Stop(f"The API refused the key (HTTP {status}). Check the key and its allowed IP address.")
            if status == 429:
                # Slow down for the rest of the run, not only for this request.
                self.gap = min(self.gap * 2, 5)
                self.sleep(retry_after(answer_headers, 5 * 2**attempt))
            elif status == 503:
                raise Stop("The game is down for maintenance (HTTP 503).")
            elif status == 0 or status >= 500:
                if attempt >= 2:
                    raise Skip(f"HTTP {status}")
                self.sleep(2 * 2**attempt)
            else:
                raise Skip(f"HTTP {status}")
        raise Stop("The API kept answering that it is too busy (HTTP 429).")

    def battle_log(self, tag):
        return self.get(f"/players/{urllib.parse.quote(tag, safe='')}/battlelog")


def retry_after(headers, fallback):
    try:
        return min(max(float(headers.get("Retry-After")), 1), 120)
    except (TypeError, ValueError):
        return fallback


def hash_player(tag, day, secret):
    """One-way, and different every day, so nobody can be followed over time."""
    return hmac.new(secret.encode(), f"{day}:{tag}".encode(), hashlib.sha256).hexdigest()[:12]


def read_side(side, day, secret):
    cards = side.get("cards") or []
    if len(cards) != 8 or len({c["id"] for c in cards}) != 8:
        return None
    tower = (side.get("supportCards") or [{}])[0]
    return {
        "p": hash_player(side["tag"], day, secret),
        "c": side["crowns"],
        "r": side.get("startingTrophies"),
        # [card, level in the game, form played: 0 normal, 1 evolution, 2 hero]
        "k": [[c["id"], c["level"] + GAME_LEVELS - c["maxLevel"], c.get("evolutionLevel", 0)] for c in cards],
        "s": [tower["id"], tower["level"] + GAME_LEVELS - tower["maxLevel"]] if tower else None,
    }


def read_battle(battle, secret):
    """One stored battle, or None for anything that is not a normal 1v1."""
    try:
        mode = MODES.get(battle.get("type"))
        team, opponent = battle["team"], battle["opponent"]
        if (
            mode is None
            or battle.get("eventTag")
            or battle.get("tournamentTag")
            or battle.get("deckSelection") != "collection"
            or (mode == "ladder" and battle["gameMode"]["id"] != LADDER_MODE)
            or len(team) != 1
            or len(opponent) != 1
        ):
            return None
        when = battle["battleTime"][:15]
        datetime.strptime(when, TIME_FORMAT)
        sides = [read_side(side, when[:8], secret) for side in (team[0], opponent[0])]
    except (KeyError, TypeError, ValueError, AttributeError):
        return None
    if None in sides:
        return None
    # The order may not show whose log this came from, or a model could learn that.
    a, b = sorted(sides, key=lambda s: (deck_key(s), s["p"]))
    # Outside Ranked the game always sends league 1, which means nothing.
    league = battle.get("leagueNumber") if mode == "ranked" else None
    return {"t": when, "m": mode, **({"l": league} if league else {}), "a": a, "b": b}


def height(battle, side):
    """Where a deck was played, as (mode, league, lowest trophies or rating), or None when unknown."""
    rating = side["r"]
    if battle["m"] == "ladder":
        return None if rating is None else ("ladder", None, max(step for step in TROPHY_STEPS if step <= rating))
    # Battles from before 2026-12-23 have no league, but only the highest one has a rating.
    league = battle.get("l") or (TOP_LEAGUE if rating else None)
    if league is None or (league == TOP_LEAGUE and not rating):
        return None
    return "ranked", league, max(step for step in RATING_STEPS if step <= rating) if league == TOP_LEAGUE else 0


def aim(where):
    """How many played decks one run wants from a height, and how many players it may read for them."""
    return FIRST_AIM if where[0] == "ranked" and where[1] in FIRST_LEAGUES else AIM


def is_duo(battle):
    """Four players who brought their own decks. Drafts and tournaments have other rules."""
    try:
        return (
            battle["gameMode"]["name"] == DUO_MODE
            and battle["deckSelection"] == "collection"
            and not battle.get("tournamentTag")
            and len(battle["team"]) == len(battle["opponent"]) == 2
        )
    except (KeyError, TypeError):
        return False


def read_duo(battle, secret):
    """One stored 2v2 battle: a and b are teams of two sides. None for anything else."""
    if not is_duo(battle):
        return None
    try:
        when = battle["battleTime"][:15]
        datetime.strptime(when, TIME_FORMAT)
        teams = [[read_side(side, when[:8], secret) for side in battle[t]] for t in ("team", "opponent")]
    except (KeyError, TypeError, ValueError, AttributeError):
        return None
    if any(None in team for team in teams):
        return None
    order = lambda side: (deck_key(side), side["p"])  # noqa: E731
    a, b = sorted((sorted(team, key=order) for team in teams), key=lambda team: [order(side) for side in team])
    # The event decides the rules, such as a minimum card level, so it is kept.
    return {"t": when, "m": "2v2", "k": battle.get("type"), "e": battle.get("eventTag"), "a": a, "b": b}


# Every height there is, from low to high.
HEIGHTS = [
    *(("ladder", None, step) for step in TROPHY_STEPS),
    *(("ranked", league, 0) for league in range(1, TOP_LEAGUE)),
    *(("ranked", TOP_LEAGUE, step) for step in RATING_STEPS),
]


def place(where):
    """One height as the app reads it: from `from` up to but not including `to`."""
    mode, league, low = where
    steps = TROPHY_STEPS if mode == "ladder" else RATING_STEPS if league == TOP_LEAGUE else (0,)
    return {"league": league, "from": low, "to": next((step for step in steps if step > low), None)}


def deck_key(side):
    return tuple(sorted(card[0] for card in side["k"]))


def battle_key(battle):
    """The same battle is in the logs of both players. No tags needed to see that."""
    sides = sorted((deck_key(s), s["c"]) for s in (battle["a"], battle["b"]))
    return battle["t"], battle["m"], *sides


def duo_key(battle):
    """The same 2v2 battle can be in four logs."""
    return battle["t"], *sorted((*map(deck_key, team), team[0]["c"]) for team in (battle["a"], battle["b"]))


def load(path):
    if not path.exists():
        return []
    with gzip.open(path, "rt", encoding="utf-8") as file:
        return [json.loads(line) for line in file if line.strip()]


def save(path, battles):
    """Writes next to the old file first, so a crash never leaves half a file."""
    part = path.with_suffix(".part")
    with gzip.open(part, "wt", encoding="utf-8") as file:
        for battle in battles:
            file.write(json.dumps(battle, separators=(",", ":")) + "\n")
    part.replace(path)


def merge(old, new, now, key=battle_key):
    first = (now - timedelta(days=KEEP_DAYS)).strftime(TIME_FORMAT)
    last = (now + timedelta(hours=1)).strftime(TIME_FORMAT)
    unique = {}
    # The newest copy first: it can hold more than one stored by an earlier version.
    for battle in [*new, *old]:
        if first <= battle["t"] <= last:
            unique.setdefault(key(battle), battle)
    return sorted(unique.values(), key=lambda b: (b["t"], key(b)))


def find_players(api, now, pick):
    """Recently active clan members as (tag, trophies). Clans hold players of very different heights."""
    clans = {}
    for size in pick.sample(range(15, 51), CLAN_SEARCHES):
        try:
            answer = api.get(f"/clans?minMembers={size}&maxMembers={size}&limit=30")
        except Skip:
            continue
        clans.update({c["tag"]: c.get("requiredTrophies") or 0 for c in answer.get("items", []) if c.get("tag")})
    # Evenly from clans that let everyone in to clans that ask for the most trophies.
    ordered = sorted(clans, key=lambda tag: (clans[tag], tag))
    step = max(1, len(ordered) / CLANS)
    since = (now - timedelta(days=ACTIVE_DAYS)).strftime(TIME_FORMAT)
    players = []
    for clan in [ordered[int(i * step)] for i in range(min(CLANS, len(ordered)))]:
        try:
            answer = api.get(f"/clans/{urllib.parse.quote(clan, safe='')}/members")
        except Skip:
            continue
        for member in answer.get("items", []):
            if member.get("tag") and member.get("trophies") and member.get("lastSeen", "")[:15] >= since:
                players.append((member["tag"], member["trophies"]))
    pick.shuffle(players)
    return players


def widen(api, secret, now, found, duos, visited, leads):
    """Adds battles from the heights that are furthest from their aim. Returns how many logs were read.

    `leads` are players whose height is known already, as (height, tag).
    """
    counts, visits = Counter(), Counter()
    waiting = defaultdict(deque)
    queued = set(visited)

    def count(battle):
        for side in "ab":
            counts[height(battle, battle[side])] += 1

    def offer(where, tag):
        if where and tag and tag not in queued:
            queued.add(tag)
            waiting[where].append(tag)

    for battle in found:
        count(battle)
    for where, tag in leads:
        offer(where, tag)
    try:
        for tag, trophies in find_players(api, now, random.Random(now.isoformat())):
            offer(("ladder", None, max(step for step in TROPHY_STEPS if step <= trophies)), tag)
        while sum(visits.values()) < WIDE_PLAYERS:
            open_heights = [h for h, tags in waiting.items() if tags and counts[h] < aim(h)[0] and visits[h] < aim(h)[1]]
            if not open_heights:
                break
            where = min(open_heights, key=lambda h: (counts[h] / aim(h)[0], str(h)))
            tag = waiting[where].popleft()
            visits[where] += 1
            visited.add(tag)
            try:
                log = api.battle_log(tag)
            except Skip:
                continue
            for raw in log if isinstance(log, list) else []:
                if duo := read_duo(raw, secret):
                    duos.append(duo)
                if battle := read_battle(raw, secret):
                    found.append(battle)
                    count(battle)
                    # An opponent is as high as the player, so this leads to more of the same height.
                    offer(height(battle, battle["a"]), raw["opponent"][0].get("tag"))
    except Stop as problem:
        print(f"Search at other heights stopped early: {problem}")
    return sum(visits.values())


def collect(api, seed, secret, now):
    found, duos, leads, failed = [], [], [], 0
    visited = set()
    queue = [seed] if seed else []
    queued = set(queue)
    partners = []

    def keep(log):
        """Keeps every battle of one log that can be used, and queues everyone who played 2v2."""
        for raw in log:
            if battle := read_battle(raw, secret):
                found.append(battle)
                # The rankings hold only the highest league, so Ranked battles
                # below it are the surest way to others at that height.
                where = height(battle, battle["a"])
                if where and where[0] == "ranked" and where[1] < TOP_LEAGUE:
                    leads.append((where, raw["opponent"][0].get("tag")))
        for battle in filter(is_duo, log):
            if duo := read_duo(battle, secret):
                duos.append(duo)
            for side in [*battle["team"], *battle["opponent"]]:
                tag = side.get("tag")
                if tag and tag not in partners and len(partners) < DUO_PLAYERS:
                    partners.append(tag)

    def visit(tag):
        """Keeps the battles of one player and queues their Trophy Road opponents."""
        nonlocal failed
        visited.add(tag)
        try:
            log = api.battle_log(tag)
        except Skip:
            failed += 1
            return
        log = log if isinstance(log, list) else []
        keep(log)
        for battle in log:
            if battle.get("type") != "PvP":
                continue
            for side in battle.get("opponent") or []:
                other = side.get("tag")
                if other and other not in queued and len(queue) < LADDER_PLAYERS:
                    queued.add(other)
                    queue.append(other)

    try:
        board = api.get(f"/locations/global/pathoflegend/players?limit={TOP_PLAYERS}")
        top = [p["tag"] for p in board.get("items", [])][:TOP_PLAYERS]
    except Skip:
        top = []
    for tag in top:
        visit(tag)

    # Outwards from the seed and from every Trophy Road opponent of the top
    # players: a seed that plays only Ranked leads nowhere on its own.
    for tag in queue:
        if tag not in visited:
            visit(tag)

    if not found:
        raise Stop("Not one usable battle came back. The stored data stays as it was.")
    if failed > len(visited) / 4:
        raise Stop(f"{failed} of {len(visited)} logs failed. The stored data stays as it was.")

    # Whoever plays 2v2 leads to others who do. A problem here never costs the
    # battles found above.
    players = len(visited)
    try:
        for tag in partners:
            if tag not in visited:
                visited.add(tag)
                try:
                    log = api.battle_log(tag)
                except Skip:
                    continue
                keep(log if isinstance(log, list) else [])
    except Stop as problem:
        print(f"2v2 stopped early: {problem}")
    wider = widen(api, secret, now, found, duos, visited, leads)
    return found, duos, players, failed, wider


def iso(when):
    return datetime.strptime(when, TIME_FORMAT).strftime("%Y-%m-%dT%H:%M:%SZ")


def count_decks(sides):
    """Games, wins, layouts and players per deck, from (side, whether it won, day). A player counts once a day."""
    games, won, layouts, players = Counter(), Counter(), {}, defaultdict(set)
    for side, win, day in sides:
        key = deck_key(side)
        games[key] += 1
        won[key] += win
        layouts.setdefault(key, Counter())[tuple((c[0], c[2]) for c in side["k"])] += 1
        players[key].add((day, side["p"]))
    return games, won, layouts, players


def as_deck(layout):
    return {"cards": [i for i, _ in layout], "forms": {str(i): "evolution" if form == 1 else "hero" for i, form in layout if form in (1, 2)}}


def popular(games, won, layouts, players, most):
    """The decks most players use, in the layout they have most often."""
    shared = lambda key: len(players[key]) >= MIN_PLAYERS and len({day for day, _ in players[key]}) < len(players[key])  # noqa: E731
    decks = []
    for key in sorted(filter(shared, players), key=lambda k: (-len(players[k]), -games[k], k))[:most]:
        layout = min(layouts[key].items(), key=lambda x: (-x[1], x[0]))[0]
        decks.append({**as_deck(layout), "games": games[key], "wins": won[key], "players": len(players[key])})
    return decks


def height_decks(sides):
    """The popular decks at one height, an even sample of what everyone else plays there, and how many people play each card."""
    decks = popular(*count_decks(sides), HEIGHT_DECKS)
    listed = {tuple(sorted(deck["cards"])) for deck in decks}
    # Someone who plays a deck all day counts once, as in "players".
    others = {(day, side["p"], deck_key(side)): side for side, _, day in sides if tuple(deck_key(side)) not in listed}
    kept = list(others.values())
    step = max(1, len(kept) / OTHER_DECKS)
    sample = [as_deck([(card[0], card[2]) for card in kept[int(i * step)]["k"]]) for i in range(min(OTHER_DECKS, len(kept)))]
    met = Counter(card for *_, key in {(day, side["p"], deck_key(side)) for side, _, day in sides} for card in key)
    return {"decks": decks, "others": {"players": len(kept), "decks": sample}, "cards": sorted(map(list, met.items()))}


def mode_stats(battles, now, since):
    # The rare draws have no winner, so they say nothing about a win rate.
    battles = [b for b in battles if b["a"]["c"] != b["b"]["c"]]
    periods = []
    for days in PERIODS:
        # The first run covers about one day, so 7 days are complete after 6 more.
        if now - since < timedelta(days=days - 1):
            continue
        first = (now - timedelta(days=days)).strftime(TIME_FORMAT)
        inside = [b for b in battles if b["t"] >= first]
        if not inside:
            continue
        uses, wins = Counter(), Counter()
        for battle in inside:
            for me, other in ((battle["a"], battle["b"]), (battle["b"], battle["a"])):
                ids = deck_key(me)
                uses.update(ids)
                if me["c"] > other["c"]:
                    wins.update(ids)
        periods.append({"days": days, "battles": len(inside), "cards": [[i, uses[i], wins[i]] for i in sorted(uses)]})

    counted = count_decks(
        (me, me["c"] > other["c"], b["t"][:8]) for b in battles for me, other in ((b["a"], b["b"]), (b["b"], b["a"]))
    )

    sides, levels = defaultdict(list), Counter()
    for battle in battles:
        for me, other in ((battle["a"], battle["b"]), (battle["b"], battle["a"])):
            if where := height(battle, me):
                sides[where].append((me, me["c"] > other["c"], battle["t"][:8]))
                levels[where] += sum(card[1] for card in me["k"]) / len(me["k"])
    return {
        "battles": len(battles),
        "from": iso(battles[0]["t"]) if battles else None,
        "to": iso(battles[-1]["t"]) if battles else None,
        "periods": periods,
        "decks": popular(*counted, MAX_DECKS),
        # What is played differs by height. "games" counts played decks, two per battle, and "level" is their average card level.
        "heights": [
            {
                **place(where),
                "games": len(sides[where]),
                "level": round(levels[where] / len(sides[where]), 2),
                **height_decks(sides[where]),
            }
            for where in HEIGHTS
            if where in sides
        ],
    }


def duo_stats(duos, now):
    """What the app needs for 2v2: the teams people play now, and the decks seen most."""
    duos = [b for b in duos if b["a"][0]["c"] != b["b"][0]["c"]]
    first = (now - timedelta(days=DUO_DAYS)).strftime(TIME_FORMAT)
    recent = [b for b in duos if b["t"] >= first]
    # Each team once: whoever's log was read would otherwise count as an opponent for every game.
    teams = {tuple(map(deck_key, b[t])): b[t] for b in recent for t in "ab"}
    kept = list(teams.values())
    step = max(1, len(kept) / DUO_TEAMS)
    levels = {card[1] for b in recent for t in "ab" for side in b[t] for card in side["k"]}
    decks = count_decks((side, b[me][0]["c"] > b[other][0]["c"], b["t"][:8]) for b in duos for me, other in ("ab", "ba") for side in b[me])
    return {
        "battles": len(duos),
        "days": DUO_DAYS,
        "recent": len(recent),
        # The one level every card had, or None when levels differ and therefore matter.
        "level": levels.pop() if len(levels) == 1 else None,
        # Spread evenly over those days.
        "teams": [
            [as_deck([(card[0], card[2]) for card in side["k"]]) for side in kept[int(i * step)]]
            for i in range(min(DUO_TEAMS, len(kept)))
        ],
        "decks": popular(*decks, DUO_DECKS),
    }


def build_stats(battles, duos, now, since):
    return {
        "formatVersion": 1,
        "sample": False,
        "updatedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "collectingSince": since.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "modes": {m: mode_stats([b for b in battles if b["m"] == m], now, since) for m in MODES.values()},
        "duo": duo_stats(duos, now),
    }


def first_run(path, has_battles, now):
    """Keeps the start of collecting across runs."""
    if has_battles and path.exists():
        try:
            since = json.loads(path.read_text(encoding="utf-8"))["collectingSince"]
            return datetime.strptime(since, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        except (ValueError, KeyError, TypeError):
            pass
    return now


def run(folder, key, seed, now=None, api=None):
    now = now or datetime.now(timezone.utc)
    folder.mkdir(parents=True, exist_ok=True)
    battle_file, stats_file = folder / "battles.ndjson.gz", folder / "stats.json"
    duo_file = folder / "battles-2v2.ndjson.gz"
    old, old_duos = load(battle_file), load(duo_file)
    since = first_run(stats_file, bool(old), now)
    api = api or Api(key)
    found, new_duos, players, failed, wider = collect(api, seed, key, now)
    battles = merge(old, found, now)
    duos = merge(old_duos, new_duos, now, duo_key)
    save(battle_file, battles)
    save(duo_file, duos)
    stats_file.write_text(json.dumps(build_stats(battles, duos, now, since), separators=(",", ":")), encoding="utf-8")
    # Last, because everything above is worth more than these names.
    try:
        names = {str(card["id"]): card["name"] for card in api.get("/cards")["items"]}
        (folder / "cards.json").write_text(json.dumps(names, separators=(",", ":")), encoding="utf-8")
    except (Skip, Stop, KeyError, TypeError) as problem:
        print(f"No card names this time: {type(problem).__name__}")
    heights = Counter(height(b, b[side]) for b in battles for side in "ab")
    unique = len({battle_key(b) for b in battles})
    counts = Counter(b["m"] for b in battles)
    lines = [
        f"Requests: {api.requests}. Player logs read: {players - failed}, failed: {failed}. Read at other heights: {wider}.",
        f"Battles before: {len(old)}. Found: {len(found)}. Stored now: {len(battles)}, of which unique: {unique}.",
        f"Ranked: {counts['ranked']}. Trophy Road: {counts['ladder']}.",
        "Played decks per height: " + ", ".join(f"{m} {league or ''} {low}+: {heights[(m, league, low)]}" for m, league, low in HEIGHTS) + f", unknown: {heights[None]}.",
        f"2v2 before: {len(old_duos)}. Found: {len(new_duos)}. Stored now: {len(duos)}, by event or not: {dict(Counter(d['k'] for d in duos))}.",
    ]
    if unique != len(battles):
        raise Stop("The stored battles contain duplicates.")
    return lines


def main():
    key = os.environ.get("CR_API_KEY", "").strip()
    seed = os.environ.get("SEED_TAG", "").strip().upper().replace("O", "0").lstrip("#")
    if not key:
        raise Stop("CR_API_KEY is not set.")
    if not seed:
        print("SEED_TAG is not set, so only Ranked battles are collected.")
    print("\n".join(run(Path(sys.argv[1]), key, f"#{seed}" if seed else None)))


if __name__ == "__main__":
    try:
        main()
    except Stop as problem:
        sys.exit(f"Stopped: {problem}")
