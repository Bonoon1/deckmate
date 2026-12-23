"""Trains the prediction model on the collected battles and tests it honestly.

Usage: python scripts/train/train.py <folder>
Reads battles.ndjson.gz and, when there is one, model.json (the live model). With
battles-2v2.ndjson.gz and cards.json it also checks how the model does in 2v2.
Always writes training.json, the report. Writes model.json only when the new
model may go live, and keeps the old one as model-previous.json.

The newest days are the test. They are never trained on, not even afterwards:
the model that goes live is exactly the one that was tested.
"""

import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.sparse import csr_matrix, hstack

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "collect"))
from collect import HEIGHTS, MODES, battle_key, deck_key, height, iso, load, place  # noqa: E402

MIN_BATTLES = 20_000
"""Below this the model may not go live."""
TEST_SHARE = 0.15
MIN_TEST = 1000
SUSPICIOUS_ACCURACY = 0.70
"""Card games are not this predictable, so more than this points to a data leak."""
MEMBERS = 4
"""Together they give the full model. Each differs from it as much as a model trained on its own
random draw of battles would, so where they disagree, the data is thin."""
MIN_HEIGHT_TEST = 200
"""With fewer test battles than this at one height, a result there is mostly luck."""
LEVEL_GAP = 0.5
"""From this many average card levels on, one side has a real advantage."""
MIN_LEVEL_TEST = 500
"""With fewer such test battles, nothing about levels can be checked."""
CLEAR = 3
"""A level effect has to be this many standard errors away from nothing."""
MIN_SEEN = 10
"""Pairs and matchups seen less often than this are left out."""
KNOWN_PAIR_SHARE = 0.004
"""Two cards are a normal pair from this many uses per training battle."""
DUO_PENALTY = 1000
"""How strongly the correction per card for 2v2 is pulled towards zero. Fixed, not chosen on the battles it is tested on."""
MIN_DUO_RULES = 10_000
"""2v2 battles before a team rule may count as proven. With fewer, a rule that does nothing looks good too easily."""
ROLES = Path(__file__).resolve().parents[2] / "data" / "card-roles.json"
DECIMALS = 3
FORMS = {1: "evolution", 2: "hero"}
NUISANCE = 5.0
"""Light penalty for what is only there to keep the card weights clean: rating, levels, tower."""

# How strongly each part is pulled towards zero; None leaves the part out. In
# order of weight: a heavier version is only chosen when it does better.
CANDIDATES = [
    {"cards": 300, "pairs": None, "matchups": None},
    {"cards": 1000, "pairs": None, "matchups": None},
    {"cards": 3000, "pairs": None, "matchups": None},
    {"cards": 1000, "pairs": 1000, "matchups": None},
    {"cards": 300, "pairs": None, "matchups": 200},
    {"cards": 1000, "pairs": None, "matchups": 100},
    {"cards": 1000, "pairs": None, "matchups": 200},
    {"cards": 1000, "pairs": None, "matchups": 400},
    {"cards": 3000, "pairs": None, "matchups": 200},
    {"cards": 1000, "pairs": 1000, "matchups": 200},
    {"cards": 1000, "pairs": 300, "matchups": 200},
]


# People avoid cards that do not fit together, so for a strange deck there is no
# data that says it is bad. Decks full of unusual pairs did win far less than a
# model without this expected, and a deck search would find exactly those.


class Data:
    """The battles as arrays. Side 0 is deck A, side 1 is deck B."""

    def __init__(self, battles):
        self.battles = battles
        sides = [[sorted(b[s]["k"]) for b in battles] for s in "ab"]
        raw = np.array(sides, dtype=np.int64).reshape(2, len(battles), 8, 3)
        self.ids, index = np.unique(raw[..., 0], return_inverse=True)
        self.cards = index.reshape(raw.shape[:3])
        self.forms = raw[..., 2]
        self.levels = raw[..., 1].mean(axis=2)
        self.won = np.array([b["a"]["c"] > b["b"]["c"] for b in battles], dtype=float)
        self.time = np.array([b["t"] for b in battles])
        self.mode = np.array([b["m"] for b in battles])
        rating = [[b[s]["r"] for s in "ab"] for b in battles]
        # Only the highest Ranked league has a rating, so against anyone lower there is nothing to compare.
        self.rating = np.array([(a - b) / 100 if a and b else 0 for a, b in rating], dtype=float)
        self.height = [height(b, b["a"]) for b in battles]
        towers = [[(b[s]["s"] or [0])[0] for b in battles] for s in "ab"]
        self.tower_ids, tower = np.unique(np.array(towers, dtype=np.int64), return_inverse=True)
        self.towers = tower.reshape(2, len(battles))

    def __len__(self):
        return len(self.battles)


def sparse(columns, values, width):
    """One row per battle, from the columns and values each battle has."""
    rows = np.repeat(np.arange(len(columns)), columns.shape[1])
    return csr_matrix((np.broadcast_to(values, columns.shape).ravel(), (rows, columns.ravel())), (len(columns), width))


def design(data):
    """Everything as deck A minus deck B, so swapping the decks flips the sign."""
    n = len(data.ids)
    a, b = data.cards
    first, second = np.triu_indices(8, 1)

    def difference(columns, width, values=(1, 1)):
        return sparse(columns[0], values[0], width) - sparse(columns[1], values[1], width)

    # Card index times three plus the form; the normal form gets no weight of its own.
    special = [(np.isin(f, list(FORMS))).astype(float) for f in data.forms]
    # Cards are sorted, so the first of a pair always has the lowest id.
    pairs = [side[:, first] * n + side[:, second] for side in (a, b)]
    x, y = np.repeat(a, 8, axis=1), np.tile(b, 8)
    against = np.sign(y - x).astype(float)
    levels = data.levels[0] - data.levels[1]
    rating = [data.rating * (data.mode == m) for m in MODES.values()]
    return {
        "cards": difference((a, b), n),
        "forms": difference([c * 3 + f % 3 for c, f in zip(data.cards, data.forms)], 3 * n, special),
        "pairs": difference(pairs, n * n),
        "matchups": sparse(np.minimum(x, y) * n + np.maximum(x, y), against, n * n),
        "nuisance": hstack([
            csr_matrix(np.column_stack([*rating, levels])),
            difference([t[:, None] for t in data.towers], len(data.tower_ids)),
        ]).tocsr(),
    }


def unusual(data, rows, games):
    """Per battle the difference in unusual pairs, counted in the given training battles.

    It is the share of the 28 pairs that are hardly ever played together, squared.
    """
    n = len(data.ids)
    first, second = np.triu_indices(8, 1)
    pairs = data.cards[..., first] * n + data.cards[..., second]
    seen = np.bincount(pairs[:, rows].ravel(), minlength=n * n)
    seen[seen < MIN_SEEN] = 0
    share = (1 - np.minimum(1, seen[pairs] / games).mean(axis=2)) ** 2
    return csr_matrix((share[0] - share[1])[:, None])


def fit(x, won, penalty, weight, known=0):
    """Logistic regression without a constant: neither side starts ahead. `known` is what is already predicted."""
    transposed = x.T.tocsr()

    def loss(w):
        z = known + x @ w
        chance = 1 / (1 + np.exp(-z))
        value = (weight * np.logaddexp(0, np.where(won > 0, -z, z))).sum() + (penalty * w * w).sum() / 2
        return value, transposed @ (weight * (chance - won)) + penalty * w

    return minimize(loss, np.zeros(x.shape[1]), jac=True, method="L-BFGS-B", options={"maxiter": 300}).x


def train(data, parts, rows, strength, weight=None):
    """Weights per part, each as long as the full list of cards or pairs."""
    penalties = {**strength, "forms": strength["cards"], "unusual": NUISANCE, "nuisance": NUISANCE}
    used, columns = [], {}
    for name, part in parts.items():
        if penalties[name] is None:
            continue
        part = part[rows]
        seen = part.getnnz(axis=0)
        columns[name] = np.flatnonzero(seen >= (MIN_SEEN if name in ("pairs", "matchups") else 1))
        used.append(part[:, columns[name]])
    penalty = np.concatenate([np.full(len(c), float(penalties[name])) for name, c in columns.items()])
    found = fit(hstack(used).tocsr(), data.won[rows], penalty, np.ones(len(rows)) if weight is None else weight)
    weights, at = {}, 0
    for name, c in columns.items():
        weights[name] = np.zeros(parts[name].shape[1])
        weights[name][c] = found[at : at + len(c)]
        at += len(c)
    return weights


def predict_log_odds(parts, weights, rows):
    """What the app predicts: rating, levels and tower count as equal."""
    return sum(parts[name][rows] @ w for name, w in weights.items() if name != "nuisance")


def as_member(data, weights, name):
    ids, n = data.ids, len(data.ids)

    def keep(values, key):
        rounded = np.round(values, DECIMALS)
        return {key(i): float(rounded[i]) for i in np.flatnonzero(rounded)}

    pair = lambda i: f"{ids[i // n]}-{ids[i % n]}"  # noqa: E731
    member = {
        "name": name,
        "share": 1 / MEMBERS,
        "cards": keep(weights["cards"], lambda i: str(ids[i])),
        "forms": keep(weights["forms"], lambda i: f"{ids[i // 3]}:{FORMS[i % 3]}"),
        "unusual": round(float(weights["unusual"][0]), DECIMALS),
    }
    for part in ("pairs", "matchups"):
        if part in weights:
            member[part] = keep(weights[part], pair)
    return member


def score(model, a, b):
    """Log-odds that deck A wins, from the exported file. Must match src/engine/model.ts.

    A deck is a list of [card, form] with form 0 (normal), 1 (evolution) or 2 (hero).
    """

    def own(member, deck):
        total = 0.0
        for i, (card, form) in enumerate(deck):
            total += member["cards"].get(str(card), 0)
            if form in FORMS:
                total += member.get("forms", {}).get(f"{card}:{FORMS[form]}", 0)
            for other, _ in deck[i + 1 :]:
                total += member.get("pairs", {}).get(f"{min(card, other)}-{max(card, other)}", 0)
        return total

    def strange(deck):
        known = 0.0
        for i, (card, _) in enumerate(deck):
            for other, _ in deck[i + 1 :]:
                known += min(1, model["support"]["pairs"].get(f"{min(card, other)}-{max(card, other)}", 0) / model["pairGames"])
        return (1 - known / 28) ** 2

    difference = strange(a) - strange(b) if "pairGames" in model else 0
    total = 0.0
    for member in model["members"]:
        odds = own(member, a) - own(member, b) + member.get("unusual", 0) * difference
        matchups = member.get("matchups", {})
        for x, _ in a:
            for y, _ in b:
                if x != y:
                    odds += matchups.get(f"{min(x, y)}-{max(x, y)}", 0) * (1 if x < y else -1)
        total += member["share"] * odds
    return total


def score_battles(model, battles):
    deck = lambda side: [[c[0], c[2]] for c in side["k"]]  # noqa: E731
    return np.array([score(model, deck(b["a"]), deck(b["b"])) for b in battles])


def score_teams(model, a, b):
    """Log-odds that team A wins: the average of the four deck pairs. Must match predictTeams in src/engine/model.ts."""
    edge = model.get("duo", {}).get("cards", {})
    own = lambda team: sum(edge.get(str(card), 0) for deck in team for card, _ in deck)  # noqa: E731
    return sum(score(model, x, y) for x in a for y in b) / 4 + own(a) - own(b)


def team_gap(battles, test):
    """Per battle 1, 0 or -1: whether only team A, both or neither, or only team B passes."""
    return np.array([float(test(*b["a"])) - float(test(*b["b"])) for b in battles])


def check_duo(model, duos, names):
    """How the model, which learned from 1v1 only, does in 2v2. Returns (report, weights per card).

    The weights say what each card does better or worse in 2v2, for the whole team.
    They are None unless they clearly helped on the newest days, which they never saw.
    """
    battles = [b for b in duos if b["a"][0]["c"] != b["b"][0]["c"]]
    if len(battles) < MIN_TEST:
        return None, None
    plain = {k: v for k, v in model.items() if k != "duo"}
    team = lambda sides: [[[c[0], c[2]] for c in side["k"]] for side in sides]  # noqa: E731
    odds = np.array([score_teams(plain, team(b["a"]), team(b["b"])) for b in battles])
    won = np.array([b["a"][0]["c"] > b["b"][0]["c"] for b in battles], dtype=float)

    ids = sorted({card for b in battles for t in "ab" for side in b[t] for card in deck_key(side)})
    at = {card: i for i, card in enumerate(ids)}
    cards = np.zeros((len(battles), len(ids)))
    for row, b in zip(cards, battles):
        for t, sign in (("a", 1), ("b", -1)):
            for side in b[t]:
                row[[at[card] for card in deck_key(side)]] += sign
    known, test, _ = split_by_day(np.array([b["t"] for b in battles]), np.arange(len(battles)), TEST_SHARE)
    correction, weights = {"used": False, "games": len(test), "gain": None, "error": None}, None
    if len(known) >= MIN_TEST and len(test) >= MIN_TEST:
        x = csr_matrix(cards)
        found = np.round(fit(x[known], won[known], np.full(len(ids), float(DUO_PENALTY)), np.ones(len(known)), odds[known]), DECIMALS)
        loss = lambda z: np.logaddexp(0, np.where(won[test] > 0, -z, z))  # noqa: E731
        gain = loss(odds[test]) - loss(odds[test] + x[test] @ found)
        error = float(gain.std() / len(test) ** 0.5)
        correction |= {"gain": float(gain.mean()), "error": error, "used": bool(gain.mean() >= CLEAR * error > 0)}
        if correction["used"]:
            weights = {str(card): float(w) for card, w in zip(ids, found) if w}

    # The rules src/engine/duo.ts builds teams by, tested on what the cards do not explain already.
    roles = json.loads(ROLES.read_text(encoding="utf-8"))
    of = {card: set((roles.get(str(card)) or roles.get(names.get(str(card), "")) or {"roles": ()})["roles"]) for card in ids}
    has = lambda side, role: any(role in of[card] for card in deck_key(side))  # noqa: E731
    rules = {
        "win-condition": lambda x, y: has(x, "win-condition") and has(y, "win-condition"),
        "big-spell": lambda x, y: has(x, "big-spell") or has(y, "big-spell"),
        "building": lambda x, y: has(x, "building") or has(y, "building"),
        "shared-cards": lambda x, y: len({*deck_key(x)} & {*deck_key(y)}) <= 1,
    }
    # A card without a role could be anything, so battles with one say nothing about roles.
    clear = np.array([all(of[card] for t in "ab" for side in b[t] for card in deck_key(side)) for b in battles])
    tested = []
    for rule, passes in rules.items():
        rows = np.ones(len(battles), dtype=bool) if rule == "shared-cards" else clear
        effect, error = level_effect(team_gap(battles, passes)[rows], odds[rows], won[rows])
        tested.append({
            "rule": rule,
            "effect": round(effect, DECIMALS),
            "error": round(error, DECIMALS) if np.isfinite(error) else None,
            "confirmed": bool(rows.sum() >= MIN_DUO_RULES and effect >= CLEAR * error),
        })
    report = {"battles": len(battles), "accuracy": accuracy(odds, won), "correction": correction, "rules": tested, "needed": MIN_DUO_RULES}
    print(f"2v2: {len(battles)} battles, the favourite won {report['accuracy']:.1%}. Correction per card: {correction}.")
    print("2v2 rules: " + ", ".join(f"{r['rule']} {r['effect']} (error {r['error']})" for r in tested) + f". Cards without a role: {sum(not r for r in of.values())}.")
    return report, weights


def simple_model(data, rows):
    """The early estimate the app shows without a model: the average win rate of the cards.

    Like src/engine/baseline.ts, but here from the training battles only.
    """
    won = np.stack([data.won[rows], 1 - data.won[rows]])
    uses, wins = np.zeros(len(data.ids)), np.zeros(len(data.ids))
    ranked = data.mode[rows] == "ranked"
    for side in (0, 1):
        cards = data.cards[side][rows][ranked]
        np.add.at(uses, cards, 1)
        np.add.at(wins, cards, won[side][ranked][:, None])
    chance = (wins + 100) / (uses + 200)
    weights = np.log(chance / (1 - chance)) / 8
    return {"members": [{"share": 1, "cards": {str(i): w for i, w in zip(data.ids, weights)}}]}


def log_loss(odds, won):
    return float(np.logaddexp(0, np.where(won > 0, -odds, odds)).mean())


def accuracy(odds, won):
    # An exact tie is a coin flip, so it is half right.
    return float(np.where(odds == 0, 0.5, (odds > 0) == (won > 0)).mean())


def level_effect(gap, odds, won):
    """Log-odds for one average level more, and its standard error, given what is known without levels."""
    weight, spread = 0.0, 0.0
    for _ in range(30):
        chance = 1 / (1 + np.exp(-(odds + weight * gap)))
        spread = (chance * (1 - chance) * gap * gap).sum()
        if spread == 0:
            return 0.0, float("inf")
        weight += (gap * (won - chance)).sum() / spread
    return float(weight), float(spread**-0.5)


def check_levels(data, parts, weights, known, test):
    """Whether the newest battles confirm what the training battles say about levels.

    Players are matched on trophies, so this never proves what a level does by itself.
    It does tell whether levels keep predicting who wins, by about as much as was learned.
    """
    at = len(MODES)
    trained = float(weights["nuisance"][at])
    rest = weights["nuisance"].copy()
    rest[at] = 0
    odds = predict_log_odds(parts, weights, slice(None)) + parts["nuisance"] @ rest
    gap = data.levels[0] - data.levels[1]
    _, trained_error = level_effect(gap[known], odds[known], data.won[known])
    tested, tested_error = level_effect(gap[test], odds[test], data.won[test])
    games = int((np.abs(gap[test]) >= LEVEL_GAP).sum())
    clear = trained >= CLEAR * trained_error and tested >= CLEAR * tested_error
    same = abs(trained - tested) <= 2 * (trained_error**2 + tested_error**2) ** 0.5
    finite = lambda x: round(x, DECIMALS) if np.isfinite(x) else None  # noqa: E731
    return {
        "reliable": bool(games >= MIN_LEVEL_TEST and clear and same),
        "games": games,
        "needed": MIN_LEVEL_TEST,
        "trained": round(trained, DECIMALS),
        "trainedError": finite(trained_error),
        "tested": round(tested, DECIMALS),
        "testedError": finite(tested_error),
    }


def calibration(odds, won):
    """Do favourites win as often as predicted? Seen from the favourite, because A and B are arbitrary."""
    chance = 1 / (1 + np.exp(-np.abs(odds)))
    right = (odds > 0) == (won > 0)
    rows = []
    for low, high in ((0.5, 0.525), (0.525, 0.55), (0.55, 0.575), (0.575, 0.6), (0.6, 0.65), (0.65, 1.01)):
        inside = (chance >= low) & (chance < high)
        if inside.sum() >= 50:
            rows.append({"predicted": float(chance[inside].mean()), "actual": float(right[inside].mean()), "games": int(inside.sum())})
    return rows


def split_by_day(time, rows, share):
    """Splits off the newest whole days. Everything of one day stays on one side."""
    days = Counter(t[:8] for t in time[rows])
    wanted, count, start = max(MIN_TEST, share * len(rows)), 0, None
    for day in sorted(days, reverse=True):
        count, start = count + days[day], day
        if count >= wanted:
            break
    newer = np.array([t[:8] >= start for t in time[rows]])
    return rows[~newer], rows[newer], start


def evaluate(data, odds, simple, test, train_rows):
    won = data.won[test]
    keys = lambda rows: [[tuple(d) for d in data.cards[s][rows]] for s in (0, 1)]  # noqa: E731
    known = set().union(*keys(train_rows))
    unseen = np.array([a not in known or b not in known for a, b in zip(*keys(test))])
    part = lambda mask: {"games": int(mask.sum()), "accuracy": accuracy(odds[mask], won[mask]) if mask.any() else None}  # noqa: E731
    return {
        "accuracy": accuracy(odds, won),
        "baselineAccuracy": accuracy(simple, won),
        "logLoss": log_loss(odds, won),
        "baselineLogLoss": log_loss(simple, won),
        "trainGames": len(train_rows),
        "testGames": len(test),
        "testFrom": iso(min(data.time[test])),
        "testTo": iso(max(data.time[test])),
        "unseenDecks": part(unseen),
        "modes": {m: part(data.mode[test] == m) for m in MODES.values()},
        "calibration": calibration(odds, won),
        "heights": [
            {"mode": h[0], **place(h), **part(mask)}
            for h in HEIGHTS
            if (mask := np.array([data.height[i] == h for i in test])).sum() >= MIN_HEIGHT_TEST
        ],
    }


def verdict(battles, evaluation, against_live):
    """Why the model may not go live, or None when it may."""
    margin = 1.96 * (0.25 / evaluation["testGames"]) ** 0.5
    if evaluation["accuracy"] > SUSPICIOUS_ACCURACY:
        return "too-good"
    if battles < MIN_BATTLES:
        return "not-enough-data"
    if evaluation["accuracy"] - margin <= 0.5 or evaluation["logLoss"] >= np.log(2):
        return "not-better-than-guessing"
    if evaluation["accuracy"] <= evaluation["baselineAccuracy"] or evaluation["logLoss"] >= evaluation["baselineLogLoss"]:
        return "not-better-than-simple"
    if against_live and against_live["new"] > against_live["live"]:
        return "worse-than-live"
    return None


def compare(live, model, battles):
    """Log loss of both models on test battles that neither has trained on."""
    if not live:
        return None
    fair = [b for b in battles if iso(b["t"]) >= live["trainedTo"]]
    if len(fair) < MIN_TEST:
        # Too little to judge a new model by, so the live one stays.
        return {"games": len(fair), "new": 1.0, "live": 0.0}
    won = np.array([b["a"]["c"] > b["b"]["c"] for b in fair], dtype=float)
    return {"games": len(fair), **{k: log_loss(score_battles(m, fair), won) for k, m in (("new", model), ("live", live))}}


def build(battles, live=None, now=None, duos=(), names=None):
    """Returns (model, report). The caller decides what to do with them."""
    now = (now or datetime.now(timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")
    battles = [b for b in battles if b["a"]["c"] != b["b"]["c"]]
    report = {"formatVersion": 1, "checkedAt": now, "battles": len(battles), "needed": MIN_BATTLES}
    if len({b["t"][:8] for b in battles}) < 3 or len(battles) < 5 * MIN_TEST:
        return None, {**report, "live": False, "reason": "not-enough-data", "evaluation": None}
    if len({battle_key(b) for b in battles}) != len(battles):
        raise ValueError("The battles contain duplicates, so one could be in both training and test.")

    data = Data(battles)
    parts = design(data)
    known, test, test_day = split_by_day(data.time, np.arange(len(data)), TEST_SHARE)
    # Settings are chosen on days before the test days, so the test stays unseen.
    learn, check, _ = split_by_day(data.time, known, TEST_SHARE)
    if len(learn) < MIN_TEST:
        return None, {**report, "live": False, "reason": "not-enough-data", "evaluation": None}
    tried = []
    learned = {**parts, "unusual": unusual(data, learn, KNOWN_PAIR_SHARE * len(learn))}
    for strength in CANDIDATES:
        odds = predict_log_odds(learned, train(data, learned, learn, strength), check)
        tried.append((log_loss(odds, data.won[check]), accuracy(odds, data.won[check]), strength))
    best = min(tried, key=lambda t: t[0])[2]

    pair_games = max(MIN_SEEN, round(KNOWN_PAIR_SHARE * len(known)))
    parts["unusual"] = unusual(data, known, pair_games)
    draw = np.random.default_rng(1)
    full = train(data, parts, known, best)
    samples = [
        train(data, parts, known, best, np.bincount(draw.integers(len(known), size=len(known)), minlength=len(known)).astype(float))
        for _ in range(MEMBERS)
    ]
    # The average of the samples alone predicted worse than the full model, so that is put back in the middle.
    middle = {part: sum(s[part] for s in samples) / MEMBERS for part in full}
    members = [
        as_member(data, {part: full[part] + s[part] - middle[part] for part in full}, f"sample {i + 1}")
        for i, s in enumerate(samples)
    ]
    nuisance = full["nuisance"]
    levels = check_levels(data, parts, full, known, test)

    first, second = np.triu_indices(8, 1)
    count = lambda x: np.unique(x, return_counts=True)  # noqa: E731
    seen = data.cards[:, known]
    pair_ids, pair_counts = count(seen[..., first] * len(data.ids) + seen[..., second])
    model = {
        "formatVersion": 1,
        "sample": False,
        "version": f"trained-{now}",
        "trainedAt": now,
        # No battle from this moment on was used for training.
        "trainedTo": iso(f"{test_day}T000000"),
        "members": members,
        "pairGames": pair_games,
        # Per average level of the eight cards. Only used when unseen battles confirm it.
        "levelWeight": levels["trained"] if levels["reliable"] else None,
        "ratingWeight": round(float(nuisance[0]), DECIMALS),
        "support": {
            "cards": {str(data.ids[i]): int(c) for i, c in zip(*count(seen))},
            "pairs": {
                f"{data.ids[i // len(data.ids)]}-{data.ids[i % len(data.ids)]}": int(c)
                for i, c in zip(pair_ids, pair_counts)
                if c >= MIN_SEEN
            },
        },
    }
    # Tested as the app uses it: from the rounded file, not from the arrays.
    tested = [battles[i] for i in test]
    odds = score_battles(model, tested)
    model["evaluation"] = {**evaluate(data, odds, score_battles(simple_model(data, known), tested), test, known), "levels": levels}
    against = compare(live, model, tested)
    reason = verdict(len(battles), model["evaluation"], against)
    report |= {"live": reason is None or live is not None, "reason": reason, "evaluation": model["evaluation"]}
    # About the model the app is going to use.
    duo, weights = check_duo(model if reason is None or not live else live, duos, names or {})
    if reason is None and weights:
        model["duo"] = {"cards": weights}
    elif duo and reason is not None:
        # A model that stays does not change, so it keeps the correction it went live with, or none.
        duo["correction"]["used"] = bool(live and live.get("duo"))
    report["duo"] = duo

    print("Settings tried on the days before the test (log loss, accuracy):")
    for loss, right, strength in tried:
        print(f"  {loss:.4f}  {right:.1%}  {strength}{'  <- chosen' if strength is best else ''}")
    e = model["evaluation"]
    print(f"Battles: {len(battles)}, trained on {len(known)}, tested on {len(test)} from {e['testFrom']}.")
    print(f"Accuracy {e['accuracy']:.1%}, simple model {e['baselineAccuracy']:.1%}. Log loss {e['logLoss']:.4f}, simple model {e['baselineLogLoss']:.4f}, guessing 0.6931.")
    print(f"Unseen decks: {e['unseenDecks']}. By mode: {e['modes']}.")
    print("By height: " + ", ".join(f"{h['mode']} {h['league'] or ''} {h['from']}+ {h['accuracy']:.1%} of {h['games']}" for h in e["heights"]) + ".")
    print(f"Fully unusual deck: {full['unusual'][0]:.2f} log-odds. A pair is normal from {pair_games} uses.")
    print(
        f"One average level more: {levels['trained']} log-odds in training, {levels['tested']} (error {levels['testedError']}) in the test, "
        f"with {levels['games']} test battles that had a real difference. {'Used' if levels['reliable'] else 'Not used'} for upgrades."
    )
    if against:
        print(f"Against the live model: {against}.")
    print(f"Goes live: {'yes' if reason is None else 'no, ' + reason}.")
    return model if reason is None else None, report


def run(folder):
    model_file = folder / "model.json"
    live = json.loads(model_file.read_text(encoding="utf-8")) if model_file.exists() else None
    names_file = folder / "cards.json"
    names = json.loads(names_file.read_text(encoding="utf-8")) if names_file.exists() else {}
    model, report = build(load(folder / "battles.ndjson.gz"), live, duos=load(folder / "battles-2v2.ndjson.gz"), names=names)
    compact = lambda x: json.dumps(x, separators=(",", ":"))  # noqa: E731
    if model:
        if live:
            (folder / "model-previous.json").write_text(compact(live), encoding="utf-8")
        model_file.write_text(compact(model), encoding="utf-8")
    (folder / "training.json").write_text(compact(report), encoding="utf-8")


if __name__ == "__main__":
    run(Path(sys.argv[1]))
