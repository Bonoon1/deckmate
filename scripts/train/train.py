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
from scipy.sparse import csr_matrix, diags, hstack

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "collect"))
from collect import HEIGHTS, MODES, TOP_LEAGUE, battle_key, deck_key, height, iso, load, place  # noqa: E402

MIN_BATTLES = 20_000
"""Below this the model may not go live."""
MAX_BATTLES = 600_000
"""The newest battles that are used. More would take too long, and older ones say less about the game of today."""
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
TOP_LEAGUES = 6
"""From this Ranked league on the best players meet each other. No deck is much stronger there than
another, and who meets whom decides more, so these battles get scales of their own."""
GROUPS = ("ladder", "ranked", "top")
ALIKE = 0.25
"""Two level effects that differ by this share are about the same, however exactly both are known."""
MIN_SEEN = 10
"""Pairs and matchups seen less often than this are left out."""
COPIED = 10
"""A deck that at least this many people play is one that others copy. On Trophy Road those win less than their cards say."""
KNOWN_PAIR_SHARE = 0.004
"""Two cards are a normal pair from this many uses per training battle."""
DUO_PENALTY = 1000
"""How strongly the correction per card for 2v2 is pulled towards zero. Fixed, not chosen on the battles it is tested on."""
MIN_DUO_RULES = 10_000
"""2v2 battles before a team rule may count as proven. With fewer, a rule that does nothing looks good too easily."""
ROLES = Path(__file__).resolve().parents[2] / "data" / "card-roles.json"
DECIMALS = 3
SEEN_OFTEN = ("pairs", "matchups", "top_matchups", "special")
APART = ("levels", "card_levels", "nuisance")
"""What a prediction for two decks leaves out."""
FORMS = {1: "evolution", 2: "hero"}
NUISANCE = 5.0
"""Light penalty for what is only there to keep the card weights clean: rating, levels, tower."""

# How strongly each part is pulled towards zero; None leaves the part out. In
# order of weight: a heavier version is only chosen when it does better. "ranked"
# is what cards do differently in Ranked, "roles" is what kinds of cards do
# against each other, which also says something about two cards that hardly met.
# "low" is what cards do differently in Ranked below the highest leagues: people
# play other decks there, and without it those of the top counted for everyone.
# "top" is what cards do differently against each other in the highest leagues,
# "special" is what an Evolution or Hero does against each card, "decks" is what
# popular decks do differently on Trophy Road, and "card_levels" is what a level
# does on one card apart from its roles.
FULL = {"cards": 500, "pairs": 1000, "matchups": 300, "ranked": 300, "roles": 1500, "low": 300, "top": 300, "special": 500, "decks": 10, "card_levels": 300}
CANDIDATES = [
    {"cards": 1000, "pairs": None, "matchups": None},
    {"cards": 1000, "pairs": None, "matchups": 200},
    {"cards": 1000, "pairs": 1000, "matchups": 200},
    {"cards": 1000, "pairs": 1000, "matchups": 200, "ranked": 300},
    {"cards": 1000, "pairs": 1000, "matchups": 200, "ranked": 300, "roles": 1500},
    {"cards": 1000, "pairs": 1000, "matchups": 400, "ranked": 300, "roles": 1500, "low": 300},
    {"cards": 1000, "pairs": 1000, "matchups": 200, "ranked": 300, "roles": 1500, "low": 300},
    {**FULL, "matchups": 400, "top": 1000, "special": 1000, "decks": 30, "card_levels": 1000},
    FULL,
]


# People avoid cards that do not fit together, so for a strange deck there is no
# data that says it is bad. Decks full of unusual pairs did win far less than a
# model without this expected, and a deck search would find exactly those.


def role_table(names):
    """The roles of a card by its id, as a function. Cards that nobody has described yet have none."""
    roles = json.loads(ROLES.read_text(encoding="utf-8"))
    return lambda card: set((roles.get(str(card)) or roles.get(names.get(str(card), "")) or {"roles": ()})["roles"])


def group(battle):
    """Which scales a battle gets: those of Trophy Road, of Ranked, or of the highest Ranked leagues."""
    if battle["m"] != "ranked":
        return "ladder"
    # Battles from before 2026-12-23 have no league, but only the highest one has a rating.
    league = battle.get("l") or (TOP_LEAGUE if battle["a"]["r"] or battle["b"]["r"] else 0)
    return "top" if league >= TOP_LEAGUES else "ranked"


class Data:
    """The battles as arrays. Side 0 is deck A, side 1 is deck B."""

    def __init__(self, battles, names=None):
        self.battles = battles
        sides = [[sorted(b[s]["k"]) for b in battles] for s in "ab"]
        raw = np.array(sides, dtype=np.int64).reshape(2, len(battles), 8, 3)
        self.ids, index = np.unique(raw[..., 0], return_inverse=True)
        self.cards = index.reshape(raw.shape[:3])
        self.forms = raw[..., 2]
        self.card_levels = raw[..., 1].astype(float)
        self.levels = self.card_levels.mean(axis=2)
        self.won = np.array([b["a"]["c"] > b["b"]["c"] for b in battles], dtype=float)
        self.time = np.array([b["t"] for b in battles])
        self.mode = np.array([b["m"] for b in battles])
        self.group = np.array([group(b) for b in battles])
        rating = [[b[s]["r"] for s in "ab"] for b in battles]
        # Only the highest Ranked league has a rating, so against anyone lower there is nothing to compare.
        self.rating = np.array([(a - b) / 100 if a and b else 0 for a, b in rating], dtype=float)
        self.height = [height(b, b["a"]) for b in battles]
        roles = role_table(names or {})
        of = [roles(card) for card in self.ids]
        self.role_names = sorted(set().union(*of))
        self.roles = np.array([[role in mine for role in self.role_names] for mine in of], dtype=float)
        towers = [[(b[s]["s"] or [0])[0] for b in battles] for s in "ab"]
        self.tower_ids, tower = np.unique(np.array(towers, dtype=np.int64), return_inverse=True)
        self.towers = tower.reshape(2, len(battles))
        decks, deck = np.unique(self.cards.reshape(-1, 8), axis=0, return_inverse=True)
        self.decks, self.deck = decks, deck.reshape(2, len(battles))
        # A player has a new code every day, so whoever plays a deck on two days counts twice.
        codes, player = np.unique([[b[s]["p"] for b in battles] for s in "ab"], return_inverse=True)
        self.player = player.reshape(2, len(battles))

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
    rating = [data.rating * (data.mode == m) for m in MODES.values()]
    cards = difference((a, b), n)
    forms = difference([c * 3 + f % 3 for c, f in zip(data.cards, data.forms)], 3 * n, special)
    one, other = np.triu_indices(len(data.role_names), 1)
    count = data.roles[data.cards].sum(axis=2)
    ranked = in_ranked(data)
    matchups = sparse(np.minimum(x, y) * n + np.maximum(x, y), against, n * n)
    # The card in its special form first, whatever its id, and then the card it meets.
    mine, theirs = np.repeat(special[0], 8, axis=1), np.tile(special[1], 8)
    in_form = sparse(x * n + y, mine, n * n) - sparse(y * n + x, theirs, n * n)
    in_form.eliminate_zeros()
    return {
        "cards": cards,
        "forms": forms,
        "pairs": difference(pairs, n * n),
        "matchups": matchups,
        "top_matchups": (diags((data.group == "top").astype(float)) @ matchups).tocsr(),
        "special": in_form.tocsr(),
        "ranked_cards": (ranked @ cards).tocsr(),
        "ranked_forms": (ranked @ forms).tocsr(),
        "low_cards": (diags((data.group == "ranked").astype(float)) @ cards).tocsr(),
        # Per two roles: how often the first in A meets the second in B, minus the other way around.
        "roles": csr_matrix(count[0][:, one] * count[1][:, other] - count[0][:, other] * count[1][:, one]),
        "levels": csr_matrix(level_columns(data)),
        "card_levels": difference((a, b), n, above_middle(data)),
        "nuisance": hstack([
            csr_matrix(np.column_stack(rating)),
            difference([t[:, None] for t in data.towers], len(data.tower_ids)),
        ]).tocsr(),
    }


def in_ranked(data):
    """Keeps the rows of Ranked battles and empties all others."""
    return diags((data.mode == "ranked").astype(float))


def above_middle(data):
    """How far each card is above or below the average of all 16 cards in its battle, in levels."""
    return data.card_levels - data.card_levels.mean(axis=(0, 2))[:, None]


def level_columns(data):
    """The average level of deck A minus that of B, the same for Ranked only, and then for each role.

    A card counts for its role by how far it is above or below all 16 cards, so
    having more cards of a role is not mistaken for having higher ones.
    """
    gap = data.levels[0] - data.levels[1]
    above = above_middle(data)
    per_role = [(high[:, :, None] * data.roles[cards]).sum(axis=1) / 8 for high, cards in zip(above, data.cards)]
    return np.column_stack([gap, gap * (data.mode == "ranked"), per_role[0] - per_role[1]])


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


def copied(data, rows):
    """Which decks others copy, counted in the given training battles, as a 1 or 0 for each deck."""
    people = np.unique(np.stack([data.deck[:, rows].ravel(), data.player[:, rows].ravel()]), axis=1)[0]
    return (np.bincount(people, minlength=len(data.decks)) >= COPIED).astype(float)


def copied_columns(data, rows):
    """For Trophy Road only: a column for every deck that is copied, and the last one for all of them together."""
    known = copied(data, rows)
    here = diags((data.group == "ladder").astype(float))
    n = len(data.decks)
    side = lambda deck: sparse(np.column_stack([deck, np.full(len(deck), n)]), np.column_stack([known[deck]] * 2), n + 1)  # noqa: E731
    found = (here @ (side(data.deck[0]) - side(data.deck[1]))).tocsr()
    found.eliminate_zeros()
    return found


def fit(x, won, penalty, weight, known=0, start=None):
    """Logistic regression without a constant: neither side starts ahead. `known` is what is already predicted.

    `start` only saves time: the outcome is the same from anywhere.
    """
    transposed = x.T.tocsr()

    def loss(w):
        z = known + x @ w
        chance = 1 / (1 + np.exp(-z))
        value = (weight * np.logaddexp(0, np.where(won > 0, -z, z))).sum() + (penalty * w * w).sum() / 2
        return value, transposed @ (weight * (chance - won)) + penalty * w

    return minimize(loss, np.zeros(x.shape[1]) if start is None else start, jac=True, method="L-BFGS-B", options={"maxiter": 300}).x


def penalties(strength):
    """How strongly each part is pulled towards zero, for the parts that are used."""
    ranked = strength.get("ranked")
    found = {
        "cards": strength["cards"],
        "forms": strength["cards"],
        "pairs": strength["pairs"],
        "matchups": strength["matchups"],
        "roles": strength.get("roles"),
        "unusual": NUISANCE,
        "ranked_cards": ranked,
        "ranked_forms": ranked and strength["cards"],
        "ranked_unusual": ranked and NUISANCE,
        "low_cards": strength.get("low"),
        "top_matchups": strength.get("top"),
        "special": strength.get("special"),
        "decks": strength.get("decks"),
        "card_levels": strength.get("card_levels"),
        "levels": NUISANCE,
        "nuisance": NUISANCE,
    }
    return {name: value for name, value in found.items() if value is not None}


def train(data, parts, rows, strength, weight=None, start=None):
    """Weights per part, each as long as the full list of cards or pairs. `start` are weights to begin from."""
    used, columns, penalty = [], {}, []
    for name, value in penalties(strength).items():
        part = parts[name][rows]
        columns[name] = np.flatnonzero(part.getnnz(axis=0) >= (MIN_SEEN if name in SEEN_OFTEN else 1))
        used.append(part[:, columns[name]])
        # What all copied decks have in common is a single number, so it hardly has to be held back.
        shared = name == "decks" and columns[name] == parts[name].shape[1] - 1
        penalty.append(np.where(shared, NUISANCE, float(value)) * np.ones(len(columns[name])))
    begin = None if start is None else np.concatenate([start[name][c] for name, c in columns.items()])
    found = fit(hstack(used).tocsr(), data.won[rows], np.concatenate(penalty), np.ones(len(rows)) if weight is None else weight, start=begin)
    weights, at = {}, 0
    for name, c in columns.items():
        weights[name] = np.zeros(parts[name].shape[1])
        weights[name][c] = found[at : at + len(c)]
        at += len(c)
    return weights


def with_counted(data, parts, rows, games):
    """The parts with those that depend on what the training battles hold: the unusual pairs and the decks that are copied."""
    strange = unusual(data, rows, games)
    return {**parts, "unusual": strange, "ranked_unusual": (in_ranked(data) @ strange).tocsr(), "decks": copied_columns(data, rows)}


def settle(data, weights, rows):
    """Gives a special form what it does against everything people play, and leaves only the differences to its matchups.

    No prediction changes, but this way the strength of a form is in one place.
    """
    if "special" not in weights:
        return weights
    n = len(data.ids)
    table = weights["special"].reshape(n, n)
    uses = np.bincount(data.cards[:, rows].ravel(), minlength=n)
    general = table @ (uses / uses.sum())
    forms = np.unique((data.cards * 3 + data.forms % 3)[:, rows][np.isin(data.forms[:, rows], list(FORMS))])
    added = np.zeros(3 * n)
    added[forms] = 8 * general[forms // 3]
    return {**weights, "forms": weights["forms"] + added, "special": (table - (table.any(axis=1) * general)[:, None]).ravel()}


def predict_log_odds(parts, weights, rows):
    """What the cards say: rating, levels and tower count as equal."""
    return sum(parts[name][rows] @ w for name, w in weights.items() if name not in APART)


def too_sure(data, odds, rows):
    """Per mode what to multiply the predictions by, so they come true as often as they say.

    Never above 1, and exactly 1 unless battles the model had not seen show clearly that it is too sure.
    """
    found = {}
    for mode in MODES.values():
        here = data.mode[rows] == mode
        scale, error = level_effect(odds[here], np.zeros(here.sum()), data.won[rows][here])
        found[mode] = round(max(0.0, scale), DECIMALS) if scale + 2 * error < 1 else 1.0
    return found


def versus(data, weights, name="ranked"):
    """What every card does against every other card in one of the GROUPS, their roles included. Swapping the two flips the sign."""
    n = len(data.ids)
    upper = np.zeros((n, n))
    for part in ("matchups", *(["top_matchups"] if name == "top" else [])):
        if part in weights:
            upper = upper + np.reshape(weights[part], (n, n))
    if "roles" in weights:
        between = np.zeros((len(data.role_names),) * 2)
        between[np.triu_indices(len(data.role_names), 1)] = weights["roles"]
        upper = upper + data.roles @ (between - between.T) @ data.roles.T
    upper = np.triu(upper, 1)
    return upper - upper.T


def reach(data, weights, rows):
    """Per group what each card adds against everything people play there: the part of its matchups that makes a deck strong in general."""
    found = {}
    for name in GROUPS:
        uses = np.bincount(data.cards[:, rows[data.group[rows] == name]].ravel(), minlength=len(data.ids))
        found[name] = 8 * versus(data, weights, name) @ (uses / max(1, uses.sum()))
    return found


def strength_and_matchup(data, parts, weights, rows, general):
    """The predictions in two columns: how strong both decks are in general, and what is left when these two meet."""
    against = sum((parts[name][rows] @ weights[name] for name in ("matchups", "top_matchups", "special", "roles") if name in weights), np.zeros(len(rows)))
    decks = np.zeros(len(rows))
    for name, worth in general.items():
        here = data.group[rows] == name
        decks[here] = (worth[data.cards[0][rows[here]]] - worth[data.cards[1][rows[here]]]).sum(axis=1)
    return np.column_stack([predict_log_odds(parts, weights, rows) - against + decks, against - decks])


def scales(data, columns, rows):
    """Per group what to multiply the two columns of `strength_and_matchup` by.

    They are the same, one scale per mode, unless battles the model had not seen
    show clearly that a group needs two. Neither is ever above 1.
    """
    both = columns.sum(axis=1)
    shared, found = too_sure(data, both, rows), {}
    for name in GROUPS:
        one = shared["ladder" if name == "ladder" else "ranked"]
        found[name] = (one, one)
        here = data.group[rows] == name
        if here.sum() < MIN_TEST:
            continue
        won = data.won[rows][here]
        single, _ = level_effect(both[here], np.zeros(here.sum()), won)
        two = fit(csr_matrix(columns[here]), won, np.zeros(2), np.ones(here.sum()))
        proof = 2 * here.sum() * (log_loss(single * both[here], won) - log_loss(columns[here] @ two, won))
        if proof >= CLEAR**2:
            found[name] = tuple(round(float(np.clip(scale, 0, 1)), DECIMALS) for scale in two)
    return found


def as_member(data, weights, name):
    ids, n = data.ids, len(data.ids)

    def keep(values, key):
        rounded = np.round(values, DECIMALS)
        return {key(i): float(rounded[i]) for i in np.flatnonzero(rounded)}

    pair = lambda i: f"{ids[i // n]}-{ids[i % n]}"  # noqa: E731
    if "roles" in weights:
        # What roles do against each other becomes a part of every two cards, so the app needs no roles for it.
        weights = {**weights, "matchups": np.triu(versus(data, weights)).ravel()}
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
    if "ranked_cards" in weights:
        member["ranked"] = {
            "cards": keep(weights["ranked_cards"], lambda i: str(ids[i])),
            "forms": keep(weights["ranked_forms"], lambda i: f"{ids[i // 3]}:{FORMS[i % 3]}"),
            "unusual": round(float(weights["ranked_unusual"][0]), DECIMALS),
        }
    return member


def in_file(data, values, scale=1.0, ordered=False):
    """Weights for two cards as they are in the file. `ordered` when it matters which one comes first."""
    ids, n = data.ids, len(data.ids)
    table = np.round(scale * np.reshape(values, (n, n)), DECIMALS)
    return {f"{ids[x]}-{ids[y]}": float(table[x, y]) for x, y in zip(*np.nonzero(table if ordered else np.triu(table, 1)))}


def copied_in_file(data, weights, scale):
    """What to add for each deck that is copied: what they have in common and what is true for this one only."""
    known = np.flatnonzero(weights[:-1])
    return {",".join(str(data.ids[card]) for card in data.decks[i]): round(float(scale * (weights[i] + weights[-1])), DECIMALS) for i in known}


def setting(model, name):
    """How a model counts in one group. One from before there were three knows only the modes, and one scale for everything."""
    modes = model.get("modes", {})
    found = modes.get(name) or modes.get("ladder" if name == "ladder" else "ranked", {})
    scale = found.get("scale", 1)
    return {"scale": scale, "matchups": found.get("matchups", scale), "level": found.get("level", 0), **{part: found.get(part, {}) for part in ("cards", "versus", "decks")}}


def without_decks(model):
    """The model without what copied decks do differently. For 2v2, where people play other decks."""
    return {**model, "modes": {name: {k: v for k, v in how.items() if k != "decks"} for name, how in model.get("modes", {}).items()}}


def score(model, a, b, name="ladder"):
    """Log-odds that deck A wins in one of the GROUPS, from the exported file. Must match src/engine/model.ts.

    A deck is a list of [card, form] with form 0 (normal), 1 (evolution) or 2 (hero).
    """
    ranked, how = name != "ladder", setting(model, name)

    def own(member, deck):
        total = 0.0
        extra = member.get("ranked", {}) if ranked else {}
        for i, (card, form) in enumerate(deck):
            total += member["cards"].get(str(card), 0) + extra.get("cards", {}).get(str(card), 0)
            if form in FORMS:
                key = f"{card}:{FORMS[form]}"
                total += member.get("forms", {}).get(key, 0) + extra.get("forms", {}).get(key, 0)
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
    total = sum(how["cards"].get(str(card), 0) for card, _ in a) - sum(how["cards"].get(str(card), 0) for card, _ in b)
    copied_deck = lambda deck: how["decks"].get(",".join(str(card) for card in sorted(card for card, _ in deck)), 0)  # noqa: E731
    total += copied_deck(a) - copied_deck(b)
    special = model.get("special", {})
    for x, x_form in a:
        for y, y_form in b:
            total += how["matchups"] * ((x_form in FORMS) * special.get(f"{x}-{y}", 0) - (y_form in FORMS) * special.get(f"{y}-{x}", 0))
            total += how["versus"].get(f"{min(x, y)}-{max(x, y)}", 0) * (1 if x < y else -1)
    for member in model["members"]:
        unusual = member.get("unusual", 0) + (member.get("ranked", {}).get("unusual", 0) if ranked else 0)
        odds = how["scale"] * (own(member, a) - own(member, b) + unusual * difference)
        matchups = member.get("matchups", {})
        for x, _ in a:
            for y, _ in b:
                if x != y:
                    odds += how["matchups"] * matchups.get(f"{min(x, y)}-{max(x, y)}", 0) * (1 if x < y else -1)
        total += member["share"] * odds
    return total


def lead(model, a, b, name="ladder"):
    """Log-odds that the levels of deck A add against deck B in one of the GROUPS. Must match levelLead in src/engine/model.ts.

    A deck is a list of [card, level]. 0 for a model that does not know what a level is worth.
    """
    if model.get("levelWeight") is None:
        return 0.0
    extra = setting(model, name)["level"]
    middle = sum(level for deck in (a, b) for _, level in deck) / (len(a) + len(b))
    worth = lambda card: model.get("cardLevels", {}).get(str(card), model["levelWeight"] / 8) + extra / 8  # noqa: E731
    return sum(sign * (level - middle) * worth(card) for deck, sign in ((a, 1), (b, -1)) for card, level in deck)


def score_all(model, cards, forms, groups):
    """The same as `score` for many battles at once. `cards` and `forms` are sides by battles by 8, `groups` says for each battle which of the GROUPS it is in."""
    ids, at = np.unique(cards, return_inverse=True)
    n, at = len(ids), at.reshape(cards.shape)
    index = {str(card): i for i, card in enumerate(ids)}

    def row(weights):
        found = np.zeros(n)
        for card, w in weights.items():
            if card in index:
                found[index[card]] = w
        return found

    def form_row(weights):
        found = np.zeros((n, 3))
        for key, w in weights.items():
            card, form = key.split(":")
            if card in index:
                found[index[card], 1 if form == FORMS[1] else 2] = w
        return found

    def table(weights, mirror):
        """The ids are sorted, so the lowest id is also the lowest index."""
        found = np.zeros((n, n))
        for key, w in weights.items():
            low, high = key.split("-")
            if low in index and high in index:
                found[index[low], index[high]], found[index[high], index[low]] = w, w * mirror
        return found

    form = np.where(np.isin(forms, list(FORMS)), forms, 0)
    first, second = np.triu_indices(8, 1)
    difference = 0
    if "pairGames" in model:
        seen = table(model["support"]["pairs"], 1)
        known = np.minimum(1, seen[at[..., first], at[..., second]] / model["pairGames"]).mean(axis=2)
        difference = (1 - known[0]) ** 2 - (1 - known[1]) ** 2
    ranked, how = groups != "ladder", {name: setting(model, name) for name in GROUPS}
    each = lambda key: np.select([groups == name for name in GROUPS], [how[name][key] for name in GROUPS])  # noqa: E731
    scale, by_matchup, total = each("scale"), each("matchups"), np.zeros(cards.shape[1])
    met_by = np.zeros((n, n))
    for key, w in model.get("special", {}).items():
        x, y = key.split("-")
        if x in index and y in index:
            met_by[index[x], index[y]] = w
    extra_versus = {name: table(how[name]["versus"], -1) for name in GROUPS if how[name]["versus"]}
    for i in range(8):
        for j in range(8):
            x, y = at[0][:, i], at[1][:, j]
            total += by_matchup * ((form[0][:, i] > 0) * met_by[x, y] - (form[1][:, j] > 0) * met_by[y, x])
            for name, weights in extra_versus.items():
                total += weights[x, y] * (groups == name)
    for name in GROUPS:
        worth = row(how[name]["cards"])[at].sum(axis=2)
        total += (worth[0] - worth[1]) * (groups == name)
        if how[name]["decks"]:
            for i in np.flatnonzero(groups == name):
                one, other = (how[name]["decks"].get(",".join(map(str, sorted(cards[side, i].tolist()))), 0) for side in (0, 1))
                total[i] += one - other
    for member in model["members"]:
        extra = member.get("ranked", {})
        sides = 0
        for card, special, where in (
            (row(member["cards"]), form_row(member.get("forms", {})), 1),
            (row(extra.get("cards", {})), form_row(extra.get("forms", {})), ranked),
        ):
            sides = sides + (card[at] + special[at, form]).sum(axis=2) * where
        sides = sides + table(member.get("pairs", {}), 1)[at[..., first], at[..., second]].sum(axis=2)
        odds = sides[0] - sides[1] + (member.get("unusual", 0) + extra.get("unusual", 0) * ranked) * difference
        against, met = table(member.get("matchups", {}), -1), 0
        for i in range(8):
            for j in range(8):
                met = met + against[at[0][:, i], at[1][:, j]]
        total += member["share"] * (scale * odds + by_matchup * met)
    return total


def score_battles(model, battles):
    raw = np.array([[b[s]["k"] for b in battles] for s in "ab"], dtype=np.int64)
    return score_all(model, raw[..., 0], raw[..., 2], np.array([group(b) for b in battles]))


def score_levels(model, battles):
    deck = lambda side: [[c[0], c[1]] for c in side["k"]]  # noqa: E731
    return np.array([lead(model, deck(b["a"]), deck(b["b"]), group(b)) for b in battles])


def score_teams(model, a, b):
    """Log-odds that team A wins: the average of the four deck pairs. Must match predictTeams in src/engine/model.ts."""
    edge = model.get("duo", {}).get("cards", {})
    model = without_decks(model)
    own = lambda team: sum(edge.get(str(card), 0) for deck in team for card, _ in deck)  # noqa: E731
    return sum(score(model, x, y) for x in a for y in b) / 4 + own(a) - own(b)


def score_duos(model, duos):
    """The same as `score_teams` for many battles at once, for a model without a correction for 2v2."""
    raw = np.array([[[side["k"] for side in b[t]] for b in duos] for t in "ab"], dtype=np.int64)
    nowhere = np.full(len(duos), "ladder")
    model = without_decks(model)
    return sum(score_all(model, *(np.stack([raw[0][:, x, :, i], raw[1][:, y, :, i]]) for i in (0, 2)), nowhere) for x in (0, 1) for y in (0, 1)) / 4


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
    odds = score_duos(plain, battles)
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
    roles = role_table(names)
    of = {card: roles(card) for card in ids}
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
    """Whether the newest battles confirm what the training battles say about levels. Returns (report, log-odds per level of each card).

    Players are matched on trophies, so this never proves what a level does by itself.
    It does tell whether levels keep predicting who wins, by about as much as was learned.
    """
    # A level is worth more in Ranked, and that is known apart. Without it, a test with more Ranked
    # battles than the training had would look as if levels had changed.
    in_ranked_only = parts["levels"][:, 1] @ weights["levels"][1:2]
    rest = predict_log_odds(parts, weights, slice(None)) + parts["nuisance"] @ weights["nuisance"] + in_ranked_only
    gap = data.levels[0] - data.levels[1]
    trained, trained_error = level_effect(gap[known], rest[known], data.won[known])
    tested, tested_error = level_effect(gap[test], rest[test], data.won[test])
    games = int((np.abs(gap[test]) >= LEVEL_GAP).sum())
    clear = trained >= CLEAR * trained_error and tested >= CLEAR * tested_error
    same = abs(trained - tested) <= max(2 * (trained_error**2 + tested_error**2) ** 0.5, ALIKE * trained)
    reliable = bool(games >= MIN_LEVEL_TEST and clear and same)

    # A level is worth more on one card than on another. That counts only when the
    # differences between cards, on top of the average level, come back in the test.
    per_card = (weights["levels"][0] + data.roles @ weights["levels"][2:]) / 8 + weights.get("card_levels", 0)
    uses = np.bincount(data.cards[:, known].ravel(), minlength=len(data.ids))
    above = above_middle(data)
    pattern = (above * (per_card - (per_card * uses).sum() / uses.sum())[data.cards]).sum(axis=2)
    known_levels = rest + trained * gap
    returned, returned_error = level_effect((pattern[0] - pattern[1])[test], known_levels[test], data.won[test])
    by_card = bool(reliable and returned >= CLEAR * returned_error and abs(returned - 1) <= max(2 * returned_error, 0.5))
    finite = lambda x: round(x, DECIMALS) if np.isfinite(x) else None  # noqa: E731
    return {
        "reliable": reliable,
        "games": games,
        "needed": MIN_LEVEL_TEST,
        "trained": round(trained, DECIMALS),
        "trainedError": finite(trained_error),
        "tested": round(tested, DECIMALS),
        "testedError": finite(tested_error),
        # 1 means that the differences between cards came back exactly as learned, 0 that they did not.
        "cards": {"used": by_card, "returned": round(returned, DECIMALS), "error": finite(returned_error)},
    }, per_card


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


def evaluate(data, odds, simple, test, train_rows, levels=None):
    """`odds` count levels as equal, which is what the app shows for a deck. `levels` is what they add when both players are known."""
    won = data.won[test]
    keys = lambda rows: [[tuple(d) for d in data.cards[s][rows]] for s in (0, 1)]  # noqa: E731
    known = set().union(*keys(train_rows))
    unseen = np.array([a not in known or b not in known for a, b in zip(*keys(test))])
    part = lambda mask, odds=odds: {"games": int(mask.sum()), "accuracy": accuracy(odds[mask], won[mask]) if mask.any() else None}  # noqa: E731
    both = None if levels is None else odds + levels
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
        **({} if both is None else {"withLevels": {
            "accuracy": accuracy(both, won),
            "logLoss": log_loss(both, won),
            "modes": {m: part(data.mode[test] == m, both) for m in MODES.values()},
        }}),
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
    # They are in order of time.
    battles = [b for b in battles if b["a"]["c"] != b["b"]["c"]][-MAX_BATTLES:]
    report = {"formatVersion": 1, "checkedAt": now, "battles": len(battles), "needed": MIN_BATTLES}
    if len({b["t"][:8] for b in battles}) < 3 or len(battles) < 5 * MIN_TEST:
        return None, {**report, "live": False, "reason": "not-enough-data", "evaluation": None}
    if len({battle_key(b) for b in battles}) != len(battles):
        raise ValueError("The battles contain duplicates, so one could be in both training and test.")

    data = Data(battles, names)
    parts = design(data)
    known, test, test_day = split_by_day(data.time, np.arange(len(data)), TEST_SHARE)
    # Settings are chosen on days before the test days, so the test stays unseen.
    learn, check, _ = split_by_day(data.time, known, TEST_SHARE)
    if len(learn) < MIN_TEST:
        return None, {**report, "live": False, "reason": "not-enough-data", "evaluation": None}
    tried = []
    learned = with_counted(data, parts, learn, KNOWN_PAIR_SHARE * len(learn))
    for strength in CANDIDATES:
        weights = train(data, learned, learn, strength)
        odds = predict_log_odds(learned, weights, check)
        tried.append((log_loss(odds, data.won[check]), accuracy(odds, data.won[check]), strength, weights))
    _, _, best, weights = min(tried, key=lambda t: t[0])
    weights = settle(data, weights, learn)
    scale = scales(data, strength_and_matchup(data, learned, weights, check, reach(data, weights, learn)), check)

    pair_games = max(MIN_SEEN, round(KNOWN_PAIR_SHARE * len(known)))
    parts = with_counted(data, parts, known, pair_games)
    draw = np.random.default_rng(1)
    full = train(data, parts, known, best)
    samples = [
        train(data, parts, known, best, np.bincount(draw.integers(len(known), size=len(known)), minlength=len(known)).astype(float), full)
        for _ in range(MEMBERS)
    ]
    full, *samples = (settle(data, weights, known) for weights in (full, *samples))
    # The average of the samples alone predicted worse than the full model, so that is put back in the middle.
    middle = {part: sum(s[part] for s in samples) / MEMBERS for part in full}
    members = [
        as_member(data, {part: full[part] + s[part] - middle[part] for part in full}, f"sample {i + 1}")
        for i, s in enumerate(samples)
    ]
    levels, per_card = check_levels(data, parts, full, known, test)
    general = reach(data, full, known)

    def counts(name):
        """How the file counts in one group.

        `cards` holds what is only true here: what cards do differently in the lower Ranked leagues,
        and what belongs to the strength of a deck, because `matchups` multiplies all of a matchup.
        `versus` and `decks` are more of that: for two cards that meet, and for exactly this deck.
        """
        strong, met = scale[name]
        worth = (strong - met) * general[name]
        if name == "ranked" and "low_cards" in full:
            worth = worth + strong * full["low_cards"]
        return {
            "scale": strong,
            "matchups": met,
            **({"cards": {str(i): round(float(w), DECIMALS + 1) for i, w in zip(data.ids, worth)}} if worth.any() else {}),
            **({"versus": in_file(data, full["top_matchups"], met)} if name == "top" and "top_matchups" in full else {}),
            **({"decks": copied_in_file(data, full["decks"], strong)} if name == "ladder" and "decks" in full else {}),
            # What one average level does more than levelWeight says.
            "level": 0.0 if name == "ladder" else round(float(full["levels"][1]), DECIMALS),
        }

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
        "modes": {name: counts(name) for name in GROUPS},
        # What a card in a special form does against each card, on top of the matchup itself.
        **({"special": in_file(data, full["special"], ordered=True)} if "special" in full else {}),
        "pairGames": pair_games,
        # Per average level of the eight cards. Only used when unseen battles confirm it.
        "levelWeight": levels["trained"] if levels["reliable"] else None,
        # Per level of this one card. A card that is missing counts as the average.
        **({"cardLevels": {str(i): round(float(w), DECIMALS + 1) for i, w in zip(data.ids, per_card)}} if levels["cards"]["used"] else {}),
        "ratingWeight": round(float(full["nuisance"][0]), DECIMALS),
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
    ahead = score_levels(model, tested) if levels["reliable"] else None
    model["evaluation"] = {**evaluate(data, odds, score_battles(simple_model(data, known), tested), test, known, ahead), "levels": levels}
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
    for loss, right, strength, _ in tried:
        print(f"  {loss:.4f}  {right:.1%}  {strength}{'  <- chosen' if strength is best else ''}")
    e = model["evaluation"]
    print(f"Battles: {len(battles)}, trained on {len(known)}, tested on {len(test)} from {e['testFrom']}.")
    print(f"Accuracy {e['accuracy']:.1%}, simple model {e['baselineAccuracy']:.1%}. Log loss {e['logLoss']:.4f}, simple model {e['baselineLogLoss']:.4f}, guessing 0.6931.")
    print(f"Unseen decks: {e['unseenDecks']}. By mode: {e['modes']}. Multiplied by (strength, matchup) {scale}.")
    if ahead is not None:
        print(f"With the levels of both players: {e['withLevels']}.")
    print("By height: " + ", ".join(f"{h['mode']} {h['league'] or ''} {h['from']}+ {h['accuracy']:.1%} of {h['games']}" for h in e["heights"]) + ".")
    print(f"Fully unusual deck: {full['unusual'][0]:.2f} log-odds. A pair is normal from {pair_games} uses.")
    print(
        f"One average level more: {levels['trained']} log-odds in training, {levels['tested']} (error {levels['testedError']}) in the test, "
        f"with {levels['games']} test battles that had a real difference. {'Used' if levels['reliable'] else 'Not used'} for upgrades. "
        f"Differences between cards: {levels['cards']}."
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
