import io
import json
import random
import sys
import tempfile
import unittest
from collections import Counter
from contextlib import redirect_stdout
from datetime import datetime, timedelta
from itertools import combinations
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).parents[2]
sys.path[:0] = [str(ROOT / "scripts" / "train"), str(ROOT / "scripts" / "collect")]
import collect as c  # noqa: E402
import numpy as np  # noqa: E402
from scipy.sparse import csr_matrix  # noqa: E402
import train as t  # noqa: E402

PARITY = ROOT / "tests" / "fixtures" / "parity.json"


def world(count, days=6, seed=1, level=None):
    """Made-up battles in which some cards are stronger, and some beat certain others.

    `level` gives the log-odds of one average level more on a day; without it everyone has level 16.
    """
    r = random.Random(seed)
    strength = {26000000 + i: r.gauss(0, 0.25) for i in range(30)}
    beats = {(x, y): r.gauss(0, 0.2) for x in strength for y in strength if x < y}
    out = []
    for i in range(count):
        sides = []
        for _ in "ab":
            ids = r.sample(sorted(strength), 8)
            own = r.choice([13, 14, 15]) if level else 16
            sides.append({"p": "x", "c": 0, "r": 2000, "k": [[x, own + (r.choice([0, 1]) if level else 0), r.choice([1, 2]) if j < 2 else 0] for j, x in enumerate(ids)], "s": [159000000, 16]})
        odds = sum(sum(strength[k[0]] for k in s["k"]) * sign for s, sign in zip(sides, (1, -1)))
        for x, y in ((k[0], m[0]) for k in sides[0]["k"] for m in sides[1]["k"]):
            odds += beats.get((x, y), 0) - beats.get((y, x), 0)
        if level:
            odds += level(i * days // count) * sum(sign * k[1] / 8 for s, sign in zip(sides, (1, -1)) for k in s["k"])
        sides[0 if r.random() < 1 / (1 + np.exp(-odds)) else 1]["c"] = 1
        when = datetime(2026, 12, 1) + timedelta(seconds=int(i * days * 86400 / count))
        out.append({"t": when.strftime(c.TIME_FORMAT), "m": "ladder" if i % 4 == 0 else "ranked", "a": sides[0], "b": sides[1]})
    return out


def quiet(battles, live=None):
    with redirect_stdout(io.StringIO()):
        return t.build(battles, live)


class Training(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        few = [{"cards": 30, "pairs": None, "matchups": None}, {"cards": 30, "pairs": 300, "matchups": 30}]
        for name, value in (("MIN_BATTLES", 3000), ("MIN_TEST", 300), ("CANDIDATES", few), ("SUSPICIOUS_ACCURACY", 0.9)):
            patch = mock.patch.object(t, name, value)
            patch.start()
            cls.addClassCleanup(patch.stop)
        cls.battles = world(4000)
        cls.model, cls.report = quiet(cls.battles)

    def test_beats_guessing_on_unseen_battles(self):
        self.assertIsNone(self.report["reason"])
        e = self.model["evaluation"]
        self.assertGreater(e["accuracy"], 0.6)
        self.assertLess(e["logLoss"], np.log(2))
        self.assertEqual(e["trainGames"] + e["testGames"], len(self.battles))

    def test_results_per_height(self):
        ladder = [h for h in self.report["evaluation"]["heights"] if h["mode"] == "ladder"]
        ranked = [h for h in self.report["evaluation"]["heights"] if h["mode"] == "ranked"]
        self.assertEqual(ladder, [])  # too few test battles to say anything
        self.assertEqual([(h["league"], h["from"], h["to"], h["games"]) for h in ranked], [(7, 2000, 2400, self.report["evaluation"]["modes"]["ranked"]["games"])])

    def test_no_rating_is_no_difference(self):
        battles = world(3)
        for b, (one, two) in zip(battles, ((2100, 2000), (2100, None), (0, 2000))):
            b["a"]["r"], b["b"]["r"] = one, two
        self.assertEqual(list(t.Data(battles).rating), [1, 0, 0])

    def test_no_battle_is_in_both_training_and_test(self):
        data = t.Data(self.battles)
        known, test, day = t.split_by_day(data.time, np.arange(len(data)), t.TEST_SHARE)
        self.assertFalse(set(known) & set(test))
        self.assertLess(max(data.time[known]), min(data.time[test]))
        self.assertFalse({x[:8] for x in data.time[known]} & {x[:8] for x in data.time[test]})
        self.assertEqual(self.model["trainedTo"], c.iso(f"{day}T000000"))
        self.assertLess(c.iso(max(data.time[known])), self.model["trainedTo"])
        with self.assertRaises(ValueError):
            quiet([*self.battles, self.battles[0]])

    def test_the_test_battles_never_change_the_model(self):
        """Turning every test result around may change the score, but not one weight."""
        turned = [b if c.iso(b["t"]) < self.model["trainedTo"] else {**b, "a": {**b["a"], "c": b["b"]["c"]}, "b": {**b["b"], "c": b["a"]["c"]}} for b in self.battles]
        with mock.patch.object(t, "verdict", return_value=None):
            model, _ = quiet(turned)
        self.assertEqual(model["members"], self.model["members"])
        self.assertAlmostEqual(model["evaluation"]["accuracy"], 1 - self.model["evaluation"]["accuracy"])

    def test_the_file_predicts_what_was_trained(self):
        """The slow walk through the exported file against the matrices used in training."""
        data = t.Data(self.battles)
        everything = np.arange(len(data))
        # High enough for these random decks to have both usual and unusual pairs.
        parts = t.design(data)
        rows = np.arange(200)
        # Every made-up deck is played once, so here one player is enough to call it copied.
        with mock.patch.object(t, "COPIED", 1):
            parts = t.with_counted(data, parts, everything, 600)
        learned = t.train(data, parts, everything, {**t.CANDIDATES[1], "ranked": 30, "roles": 30, "top": 30, "special": 30, "decks": 10, "card_levels": 30})
        weights = t.settle(data, learned, everything)
        self.assertFalse(np.allclose(weights["forms"], learned["forms"]))
        with mock.patch.object(t, "DECIMALS", 9):
            model = {
                "members": [{**t.as_member(data, weights, "x"), "share": 1}],
                "pairGames": 600,
                "special": t.in_file(data, weights["special"], ordered=True),
                "modes": {
                    "ladder": {"scale": 1, "level": 0, "decks": t.copied_in_file(data, weights["decks"], 1)},
                    "ranked": {"scale": 1, "level": 0},
                    "top": {"scale": 1, "level": 0, "versus": t.in_file(data, weights["top_matchups"])},
                },
            }
        self.assertTrue(model["special"] and model["modes"]["ladder"]["decks"] and model["modes"]["top"]["versus"])
        pairs = Counter(f"{x}-{y}" for b in self.battles for s in "ab" for x, y in combinations(sorted(k[0] for k in b[s]["k"]), 2))
        model["support"] = {"pairs": {k: n for k, n in pairs.items() if n >= t.MIN_SEEN}}
        self.assertNotEqual(model["members"][0]["unusual"], 0)
        self.assertNotEqual(model["members"][0]["ranked"]["unusual"], 0)
        self.assertTrue(data.role_names and np.any(weights["roles"]))
        np.testing.assert_allclose(t.score_battles(model, self.battles[:200]), t.predict_log_odds(parts, weights, rows), atol=1e-6)
        # Moving strength from one part to another may not change a thing.
        np.testing.assert_allclose(t.predict_log_odds(parts, learned, rows), t.predict_log_odds(parts, weights, rows), atol=1e-9)

    def test_a_deck_is_copied_from_ten_players_on(self):
        """The same player on one day counts once, and only decks on Trophy Road get a correction."""
        first, second = (sorted(b["a"]["k"]) for b in self.battles[:2])
        battle = lambda deck, player, mode="ladder": {**self.battles[2], "m": mode, "a": {**self.battles[2]["a"], "k": deck, "p": player}}  # noqa: E731
        battles = [battle(first, f"p{i}") for i in range(10)] + [battle(second, f"p{i % 9}") for i in range(30)] + [battle(first, "p1", "ranked")]
        data = t.Data(battles)
        rows = np.arange(len(data))
        self.assertEqual([tuple(data.ids[d]) for d in data.decks[t.copied(data, rows) > 0]], [tuple(k[0] for k in first)])
        columns = t.copied_columns(data, rows).toarray()
        self.assertEqual(np.abs(columns[:10]).sum(axis=1).tolist(), [2] * 10)
        self.assertEqual(np.abs(columns[10:]).sum(), 0)
        # Counted in the training battles only.
        self.assertEqual(t.copied(data, rows[:9]).sum(), 0)

    def test_predictions_that_are_too_sure_are_toned_down(self):
        r = np.random.default_rng(1)
        data = t.Data(self.battles)
        odds, rows = r.normal(size=len(data)), np.arange(len(data))
        for real, low, high in ((0.5, 0.35, 0.65), (1, 1, 1), (1.5, 1, 1)):
            data.won = (r.random(len(data)) < 1 / (1 + np.exp(-odds * np.where(data.mode == "ranked", real, 1)))).astype(float)
            scale = t.too_sure(data, odds, rows)
            self.assertTrue(low <= scale["ranked"] <= high, scale)
            self.assertEqual(scale["ladder"], 1)
        # Without a single battle there is no reason to change anything.
        self.assertEqual(t.too_sure(data, odds[:0], rows[:0]), {"ranked": 1, "ladder": 1})

    def test_strength_and_matchup_get_scales_of_their_own_only_with_proof(self):
        r = np.random.default_rng(3)
        data = t.Data(self.battles)
        rows, columns = np.arange(len(data)), r.normal(size=(len(data), 2))
        self.assertEqual(set(data.group), {"ladder", "top"})
        top = data.group == "top"
        for strong, met in ((0.7, 0.7), (0.2, 1), (0.3, 1.6)):
            odds = columns @ [strong, met]
            data.won = (r.random(len(data)) < 1 / (1 + np.exp(-np.where(top, odds, columns.sum(axis=1))))).astype(float)
            found = t.scales(data, columns, rows)
            # One scale, and with this few battles luck can move it a little.
            self.assertEqual(*found["ladder"])
            self.assertGreater(found["ladder"][0], 0.8)
            self.assertEqual(found["top"][0] == found["top"][1], strong == met, found)
            for got, real in zip(found["top"], (strong, min(1, met))):
                self.assertAlmostEqual(got, real, delta=0.12)
        self.assertEqual(t.scales(data, columns[:0], rows[:0]), {name: (1, 1) for name in t.GROUPS})

    def test_the_file_keeps_both_scales_apart(self):
        """Taking the strength out of the matchups and putting it back in the cards may not change a prediction."""
        with mock.patch.object(t, "scales", return_value={"ladder": (1, 1), "ranked": (0.5, 0.5), "top": (0.3, 0.9)}), mock.patch.object(t, "DECIMALS", 9):
            model, _ = quiet(self.battles)
        self.assertNotIn("cards", model["modes"]["ladder"])
        self.assertEqual((model["modes"]["top"]["scale"], model["modes"]["top"]["matchups"]), (0.3, 0.9))
        one = {**model, "modes": {**model["modes"], "top": {"scale": 1, "matchups": 1, "level": 0}}}
        known = [b for b in self.battles if f"{b['t'][:4]}-{b['t'][4:6]}-{b['t'][6:8]}" < model["trainedTo"][:10]]
        uses = Counter(k[0] for b in known if b["m"] == "ranked" for s in "ab" for k in b[s]["k"])
        cards = lambda deck: [[k[0], k[2]] for k in deck["k"]]  # noqa: E731
        against = lambda deck: sum(n * 8 / sum(uses.values()) * self.matchup(model, card, other) for card, _ in deck for other, n in uses.items())  # noqa: E731
        for b in [b for b in self.battles if b["m"] == "ranked"][:20]:
            a, z = cards(b["a"]), cards(b["b"])
            met = sum(self.matchup(model, x, y) for x, _ in a for y, _ in z)
            general = against(a) - against(z)
            strong = t.score(one, a, z, "top") - met + general
            self.assertAlmostEqual(t.score(model, a, z, "top"), 0.3 * strong + 0.9 * (met - general), places=6)

    @staticmethod
    def matchup(model, x, y):
        found = sum(m["share"] * m.get("matchups", {}).get(f"{min(x, y)}-{max(x, y)}", 0) for m in model["members"])
        return found if x < y else -found if x > y else 0

    def test_groups(self):
        side = {"r": 0}
        battle = lambda **x: {"m": "ranked", "a": side, "b": side, **x}  # noqa: E731
        self.assertEqual([t.group(b) for b in (battle(m="ladder", l=7), battle(l=1), battle(l=5), battle(l=6), battle(l=7), battle(), battle(b={"r": 1800}))],
                         ["ladder", "ranked", "ranked", "top", "top", "ranked", "top"])

    def test_learns_what_cards_do_differently_in_ranked(self):
        """The same cards, but in Ranked the strong ones are the weak ones."""
        turn = lambda b: {**b, "a": {**b["a"], "c": b["b"]["c"]}, "b": {**b["b"], "c": b["a"]["c"]}}  # noqa: E731
        battles = [turn(b) if b["m"] == "ranked" else b for b in self.battles]
        few = [{"cards": 30, "pairs": None, "matchups": None}, {"cards": 30, "pairs": None, "matchups": None, "ranked": 10}]
        with mock.patch.object(t, "CANDIDATES", few):
            model, _ = quiet(battles)
        self.assertIn("ranked", model["members"][0])
        modes = model["evaluation"]["modes"]
        self.assertGreater(min(modes["ranked"]["accuracy"], modes["ladder"]["accuracy"]), 0.55)

    def test_learns_what_cards_do_differently_in_the_lower_leagues(self):
        """The same cards, but in league 3 the strong ones are the weak ones, and in league 7 nothing changes."""
        turn = lambda b: {**b, "a": {**b["a"], "c": b["b"]["c"]}, "b": {**b["b"], "c": b["a"]["c"]}}  # noqa: E731
        low = lambda b: turn({**b, "l": 3, "a": {**b["a"], "r": 0}, "b": {**b["b"], "r": 0}})  # noqa: E731
        ranked = [b for b in world(8000, seed=4) if b["m"] == "ranked"]
        battles = [low(b) if i % 2 else {**b, "l": 7} for i, b in enumerate(ranked)]
        plain = {"cards": 30, "pairs": None, "matchups": None, "ranked": 300}
        right = []
        for low_strength in ({}, {"low": 10}):
            with mock.patch.object(t, "CANDIDATES", [{**plain, **low_strength}]), mock.patch.object(t, "verdict", return_value=None):
                model, _ = quiet(battles)
            heights = {h["league"]: h["accuracy"] for h in model["evaluation"]["heights"]}
            right.append((heights[3], heights[7]))
            self.assertEqual("cards" in model["modes"]["ranked"], bool(low_strength))
        self.assertLess(min(right[0]), 0.55)
        self.assertGreater(min(right[1]), 0.55)

    def test_swapping_the_decks_mirrors_the_chance(self):
        for b in self.battles[:50]:
            a, z = ([[k[0], k[2]] for k in b[s]["k"]] for s in "ab")
            self.assertAlmostEqual(t.score(self.model, a, z), -t.score(self.model, z, a))

    def test_unseen_decks_are_counted_apart(self):
        # Every made-up deck is new, so all test battles count.
        self.assertEqual(self.report["evaluation"]["unseenDecks"]["games"], self.report["evaluation"]["testGames"])


class Levels(unittest.TestCase):
    def test_more_battles_never_turn_a_clear_effect_down(self):
        """With many battles a small difference is certain as well, and that says nothing against levels."""
        r = np.random.default_rng(2)
        n = 200_000
        data = mock.Mock(ids=np.arange(8), roles=np.zeros((8, 1)), cards=np.zeros((2, n, 8), dtype=int))
        data.levels = np.stack([r.normal(14, 0.7, n), r.normal(14, 0.7, n)])
        data.card_levels = np.repeat(data.levels[:, :, None], 8, axis=2)
        gap = data.levels[0] - data.levels[1]
        known, test = np.arange(n // 2), np.arange(n // 2, n)
        weights = {"levels": np.array([0.6, 0, 0]), "nuisance": np.zeros(1)}
        parts = {"levels": csr_matrix(np.column_stack([gap, 0 * gap, 0 * gap])), "nuisance": csr_matrix((n, 1))}
        for newest, reliable in ((0.52, True), (0.25, False)):
            data.won = (r.random(n) < 1 / (1 + np.exp(-gap * np.where(np.arange(n) < n // 2, 0.6, newest)))).astype(float)
            with mock.patch.object(t, "predict_log_odds", return_value=np.zeros(n)):
                report, _ = t.check_levels(data, parts, weights, known, test)
            self.assertGreater(report["trained"] - report["tested"], 2 * (report["trainedError"] ** 2 + report["testedError"] ** 2) ** 0.5)
            self.assertEqual(report["reliable"], reliable)

    def test_more_ranked_battles_in_the_test_change_nothing(self):
        """A level is worth more in Ranked. When only the share of Ranked grows, levels are as reliable as before."""
        r = np.random.default_rng(6)
        n = 200_000
        data = mock.Mock(ids=np.arange(8), roles=np.zeros((8, 1)), cards=np.zeros((2, n, 8), dtype=int))
        data.levels = np.stack([r.normal(14, 0.7, n), r.normal(14, 0.7, n)])
        data.card_levels = np.repeat(data.levels[:, :, None], 8, axis=2)
        gap, half = data.levels[0] - data.levels[1], np.arange(n) < n // 2
        ranked = r.random(n) < np.where(half, 0.03, 0.4)
        data.won = (r.random(n) < 1 / (1 + np.exp(-gap * (0.45 + 0.6 * ranked)))).astype(float)
        weights = {"levels": np.array([0.45, 0.6, 0]), "nuisance": np.zeros(1)}
        parts = {"levels": csr_matrix(np.column_stack([gap, gap * ranked, 0 * gap])), "nuisance": csr_matrix((n, 1))}
        with mock.patch.object(t, "predict_log_odds", return_value=np.zeros(n)):
            report, _ = t.check_levels(data, parts, weights, np.flatnonzero(half), np.flatnonzero(~half))
        self.assertTrue(report["reliable"], report)
        self.assertAlmostEqual(report["trained"], 0.45, delta=0.03)
        self.assertAlmostEqual(report["tested"], 0.45, delta=0.03)

    def outcome(self, level, needed=300):
        few = [{"cards": 30, "pairs": None, "matchups": 30}]
        with mock.patch.multiple(t, MIN_BATTLES=3000, MIN_TEST=300, CANDIDATES=few, SUSPICIOUS_ACCURACY=0.9, MIN_LEVEL_TEST=needed):
            model, report = quiet(world(4000, level=level))
        return model["levelWeight"], report["evaluation"]["levels"]

    def test_counts_when_unseen_battles_confirm_it(self):
        weight, levels = self.outcome(lambda day: 0.6)
        self.assertTrue(levels["reliable"])
        self.assertEqual(weight, levels["trained"])
        self.assertAlmostEqual(weight, 0.6, delta=0.15)

    def test_does_not_count_without_proof(self):
        for name, level, needed in (
            ("no effect", lambda day: 0.0001, 300),
            ("gone in the newest days", lambda day: 0.6 if day < 5 else 0, 300),
            ("the other way around", lambda day: -0.6, 300),
            ("too few test battles", lambda day: 0.6, 5000),
            ("everyone has the same level", None, 300),
        ):
            with self.subTest(name):
                weight, levels = self.outcome(level, needed)
                self.assertIsNone(weight)
                self.assertFalse(levels["reliable"])
                json.dumps(levels, allow_nan=False)

    def test_effect_and_error(self):
        r = np.random.default_rng(1)
        gap, odds = r.normal(size=20_000), r.normal(size=20_000) / 2
        won = (r.random(20_000) < 1 / (1 + np.exp(-(odds + 0.5 * gap)))).astype(float)
        weight, error = t.level_effect(gap, odds, won)
        self.assertLess(abs(weight - 0.5), 3 * error)
        self.assertLess(error, 0.03)


def duo_world(count, edge, seed=3, days=4):
    """Made-up 2v2 battles in which cards have the given log-odds for their team."""
    r = random.Random(seed)
    out = []
    for i in range(count):
        teams = [[r.sample(sorted(edge), 8) for _ in "xy"] for _ in "ab"]
        odds = sum(edge[x] for deck in teams[0] for x in deck) - sum(edge[x] for deck in teams[1] for x in deck)
        won = r.random() < 1 / (1 + np.exp(-odds))
        a, b = ([{"p": "x", "c": crowns, "k": [[x, 11, 0] for x in deck], "s": None} for deck in team] for team, crowns in zip(teams, (won, not won)))
        when = datetime(2026, 12, 1) + timedelta(seconds=int(i * days * 86400 / count))
        out.append({"t": when.strftime(c.TIME_FORMAT), "m": "2v2", "a": a, "b": b})
    return out


class Duo(unittest.TestCase):
    CARDS = [26000000 + i for i in range(30)]
    MODEL = {"members": [{"share": 1, "cards": {}}]}

    def check(self, edge, count=3000, model=None):
        with mock.patch.multiple(t, MIN_TEST=300, DUO_PENALTY=30), redirect_stdout(io.StringIO()):
            return t.check_duo(model or self.MODEL, duo_world(count, edge), {})

    def test_corrects_cards_only_when_new_battles_agree(self):
        r = random.Random(1)
        report, weights = self.check({x: r.gauss(0, 0.3) for x in self.CARDS})
        self.assertTrue(report["correction"]["used"])
        self.assertGreater(len(weights), 20)
        report, weights = self.check(dict.fromkeys(self.CARDS, 0))
        self.assertFalse(report["correction"]["used"])
        self.assertIsNone(weights)
        json.dumps(report, allow_nan=False)

    def test_a_model_that_knows_it_all_needs_no_correction(self):
        r = random.Random(1)
        edge = {x: r.gauss(0, 0.3) for x in self.CARDS}
        # One card of a team is half of what the average of four deck pairs sees.
        report, weights = self.check(edge, model={"members": [{"share": 1, "cards": {str(x): 2 * w for x, w in edge.items()}}]})
        self.assertGreater(report["accuracy"], 0.7)
        self.assertIsNone(weights)

    def test_too_few_battles_say_nothing(self):
        self.assertEqual(self.check(dict.fromkeys(self.CARDS, 0), count=200), (None, None))

    def test_a_rule_needs_enough_battles(self):
        # Every card without strength, but teams that share at most one card win 4 out of 5.
        r = random.Random(2)
        battles = duo_world(3000, dict.fromkeys(self.CARDS, 0))
        few = lambda team: len({*c.deck_key(team[0])} & {*c.deck_key(team[1])}) <= 1  # noqa: E731
        for b in battles:
            if few(b["a"]) != few(b["b"]):
                upset = r.random() < 0.2
                for team in "ab":
                    for side in b[team]:
                        side["c"] = int(few(b[team]) != upset)
        for needed, confirmed in ((10_000, False), (2000, True)):
            with mock.patch.multiple(t, MIN_TEST=300, MIN_DUO_RULES=needed), redirect_stdout(io.StringIO()):
                rules = {r["rule"]: r for r in t.check_duo(self.MODEL, battles, {})[0]["rules"]}
            self.assertEqual(rules["shared-cards"]["confirmed"], confirmed)
            self.assertGreater(rules["shared-cards"]["effect"], 1)

    def test_goes_live_with_the_model(self):
        few = [{"cards": 30, "pairs": None, "matchups": None}]
        r = random.Random(1)
        duos = duo_world(3000, {x: r.gauss(0, 0.3) for x in self.CARDS})
        with mock.patch.multiple(t, MIN_BATTLES=3000, MIN_TEST=300, CANDIDATES=few, SUSPICIOUS_ACCURACY=0.9, DUO_PENALTY=30), redirect_stdout(io.StringIO()):
            battles = world(4000)
            model, report = t.build(battles, duos=duos)
            self.assertTrue(report["duo"]["correction"]["used"])
            self.assertTrue(model["duo"]["cards"])
            # A live model that stays is not changed, so it has no correction either.
            with mock.patch.object(t, "verdict", return_value="worse-than-live"):
                _, report = t.build(battles, {k: v for k, v in model.items() if k != "duo"}, duos=duos)
            self.assertFalse(report["duo"]["correction"]["used"])


class GoingLive(unittest.TestCase):
    GOOD = {"testGames": 5000, "accuracy": 0.56, "baselineAccuracy": 0.53, "logLoss": 0.68, "baselineLogLoss": 0.69}

    def test_reasons_to_stay_out(self):
        for change, battles, against, reason in (
            ({}, 20_000, None, None),
            ({}, 19_999, None, "not-enough-data"),
            ({"accuracy": 0.75}, 20_000, None, "too-good"),
            ({"accuracy": 0.51, "baselineAccuracy": 0.5}, 20_000, None, "not-better-than-guessing"),
            ({"baselineAccuracy": 0.57}, 20_000, None, "not-better-than-simple"),
            ({"logLoss": 0.691}, 20_000, None, "not-better-than-simple"),
            ({}, 20_000, {"new": 0.68, "live": 0.67}, "worse-than-live"),
            ({}, 20_000, {"new": 0.68, "live": 0.68}, None),
        ):
            self.assertEqual(t.verdict(battles, {**self.GOOD, **change}, against), reason)

    def test_files(self):
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            c.save(folder / "battles.ndjson.gz", world(50))
            with redirect_stdout(io.StringIO()):
                t.run(folder)
            self.assertFalse((folder / "model.json").exists())
            report = json.loads((folder / "training.json").read_text())
            self.assertEqual((report["live"], report["reason"], report["battles"]), (False, "not-enough-data", 50))
            # A new model replaces the live one, which is kept.
            for model, live in (({"n": 1}, None), ({"n": 2}, {"n": 1}), (None, {"n": 2})):
                with mock.patch.object(t, "build", return_value=(model, {})) as build:
                    t.run(folder)
                self.assertEqual(build.call_args.args[1], live)
            self.assertEqual(json.loads((folder / "model.json").read_text()), {"n": 2})
            self.assertEqual(json.loads((folder / "model-previous.json").read_text()), {"n": 1})

    def test_compares_only_on_battles_new_to_both(self):
        battles = world(400, days=2)
        model = {"trainedTo": "2026-12-02T00:00:00Z", "members": []}
        with mock.patch.object(t, "MIN_TEST", 100):
            self.assertEqual(t.compare(model, model, battles)["games"], 200)
            self.assertIsNone(t.compare(None, model, battles))
        # Too few battles to judge by: the live model stays.
        few = t.compare(model, model, battles)
        self.assertEqual(t.verdict(20_000, self.GOOD, few), "worse-than-live")


class Parity(unittest.TestCase):
    def test_same_outcome_as_the_app(self):
        """tests/model.test.ts checks the same file with the code of the app."""
        fixture = json.loads(PARITY.read_text())
        chance = lambda odds: 1 / (1 + np.exp(-odds))  # noqa: E731
        model = fixture["model"]
        for x in fixture["battles"]:
            self.assertAlmostEqual(chance(t.score(model, x["a"], x["b"])), x["chance"], places=9)
            self.assertAlmostEqual(chance(t.score(model, x["a"], x["b"], "ranked")), x["ranked"], places=9)
            self.assertAlmostEqual(chance(t.score(model, x["a"], x["b"], "top")), x["top"], places=9)
            levels = [[[card, level] for (card, _), level in zip(x[s], had)] for s, had in zip("ab", x["levels"])]
            for mode, expected in x["withLevels"].items():
                self.assertAlmostEqual(chance(t.score(model, x["a"], x["b"], mode) + t.lead(model, *levels, mode)), expected, places=9)
        # Many at once gives the same as one by one.
        for group in t.GROUPS:
            sides = np.array([[x[s] for x in fixture["battles"]] for s in "ab"])
            odds = t.score_all(model, sides[..., 0], sides[..., 1], np.full(sides.shape[1], group))
            np.testing.assert_allclose(chance(odds), [x["chance" if group == "ladder" else group] for x in fixture["battles"]], atol=1e-9)
        duos = [{t_: [{"k": [[card, 11, form] for card, form in deck]} for deck in x[t_]] for t_ in "ab"} for x in fixture["teams"]]
        plain = {k: v for k, v in model.items() if k != "duo"}
        np.testing.assert_allclose(t.score_duos(plain, duos), [t.score_teams(plain, x["a"], x["b"]) for x in fixture["teams"]], atol=1e-9)
        for x in fixture["teams"]:
            self.assertAlmostEqual(1 / (1 + np.exp(-t.score_teams(fixture["model"], x["a"], x["b"]))), x["chance"], places=9)


if __name__ == "__main__":
    unittest.main()
