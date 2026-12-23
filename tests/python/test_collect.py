import copy
import gzip
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[2] / "scripts" / "collect"))
import collect as c  # noqa: E402

NOW = datetime(2026, 12, 22, 12, tzinfo=timezone.utc)
KEY = "test-secret"


def cards(start, form=0):
    out = [{"id": 26000000 + start + i, "name": "x", "level": 10, "maxLevel": 14, "elixirCost": 3} for i in range(8)]
    if form:
        out[0]["evolutionLevel"] = form
    return out


def side(tag, crowns, start, form=0):
    tower = [{"id": 159000000, "level": 14, "maxLevel": 16}]
    return {"tag": tag, "name": f"Name of {tag}", "crowns": crowns, "startingTrophies": 7000, "cards": cards(start, form), "supportCards": tower}


def battle(me, other, minutes=10, kind="pathOfLegend", **extra):
    when = (NOW - timedelta(minutes=minutes)).strftime("%Y%m%dT%H%M%S.000Z")
    mode = 72000464 if kind == "pathOfLegend" else c.LADDER_MODE
    return {"type": kind, "battleTime": when, "gameMode": {"id": mode}, "deckSelection": "collection", "team": [me], "opponent": [other], **extra}


def flipped(b):
    return {**b, "team": b["opponent"], "opponent": b["team"]}


class FakeApi(c.Api):
    """Answers from a dictionary of logs, through the real request code."""

    def __init__(self, logs, top, statuses=()):
        self.logs, self.top, self.statuses, self.slept = logs, top, list(statuses), []
        self.time = 0.0
        super().__init__(KEY, get=self.answer, sleep=self.pause, clock=lambda: self.time)

    def pause(self, seconds):
        self.slept.append(seconds)
        self.time += seconds

    def answer(self, url, headers):
        if self.statuses:
            status = self.statuses.pop(0)
            if status != 200:
                return status, {}, b""
        if "/locations/" in url:
            return 200, {}, json.dumps({"items": [{"tag": t} for t in self.top]}).encode()
        tag = url.split("/players/")[1].split("/")[0].replace("%23", "#")
        return (200, {}, json.dumps(self.logs[tag]).encode()) if tag in self.logs else (404, {}, b"")


class Reading(unittest.TestCase):
    def test_keeps_only_normal_1v1(self):
        good = battle(side("#A", 1, 0), side("#B", 0, 20))
        self.assertEqual(c.read_battle(good, KEY)["m"], "ranked")
        self.assertEqual(c.read_battle(battle(side("#A", 1, 0), side("#B", 0, 20), kind="PvP"), KEY)["m"], "ladder")
        short = copy.deepcopy(good)
        short["team"][0]["cards"].pop()
        for bad in (
            {**good, "type": "trail"}, {**good, "type": "clanMate2v2"}, {**good, "eventTag": "#E"},
            {**good, "tournamentTag": "#T"}, {**good, "deckSelection": "draft"}, {**good, "team": good["team"] * 2},
            {**good, "battleTime": "soon"}, {**good, "type": "PvP"}, {**good, "opponent": []}, short, {}, {"type": "PvP"},
        ):
            self.assertIsNone(c.read_battle(bad, KEY))

    def test_level_and_privacy(self):
        text = json.dumps(c.read_battle(battle(side("#SECRET1", 1, 0), side("#SECRET2", 0, 20)), KEY))
        self.assertIn("[26000000, 12, 0]", text)
        self.assertNotIn("SECRET", text)
        self.assertNotIn("Name of", text)
        self.assertNotEqual(c.hash_player("#A", "20261221", KEY), c.hash_player("#A", "20261222", KEY))

    def test_same_battle_from_both_logs(self):
        b = battle(side("#A", 1, 0), side("#B", 0, 20))
        one, two = c.read_battle(b, KEY), c.read_battle(flipped(b), KEY)
        self.assertEqual(one, two)
        # A new key gives other hashes, but the battle is still recognised.
        self.assertEqual(c.battle_key(one), c.battle_key(c.read_battle(b, "other key")))


def duo(team, other, minutes=10, **extra):
    return {**battle(side("#x", 0, 0), side("#y", 0, 0), minutes, "trail"), "gameMode": {"id": 72000051, "name": "TeamVsTeam"}, "eventTag": "#EVENT", "team": team, "opponent": other, **extra}


class Duos(unittest.TestCase):
    def setUp(self):
        self.a, self.b, self.x, self.y = side("#A", 1, 0), side("#B", 1, 10), side("#X", 0, 20), side("#Y", 0, 30)
        self.good = duo([self.a, self.b], [self.x, self.y])

    def test_keeps_only_2v2_with_own_decks(self):
        kept = c.read_duo(self.good, KEY)
        self.assertEqual((kept["m"], kept["k"], kept["e"]), ("2v2", "trail", "#EVENT"))
        self.assertEqual([len(kept["a"]), len(kept["b"])], [2, 2])
        self.assertEqual({s["c"] for s in kept["a"]} | {s["c"] for s in kept["b"]}, {0, 1})
        self.assertEqual(c.read_duo({**self.good, "type": "clanMate2v2", "eventTag": None}, KEY)["k"], "clanMate2v2")
        short = copy.deepcopy(self.good)
        short["team"][1]["cards"].pop()
        for bad in (
            {**self.good, "gameMode": {"id": 1, "name": "TeamVsTeam_Touchdown_Draft"}}, {**self.good, "deckSelection": "draft"},
            {**self.good, "tournamentTag": "#T"}, {**self.good, "team": [self.a]}, {**self.good, "battleTime": "soon"},
            {**self.good, "gameMode": None}, short, {}, battle(side("#A", 1, 0), side("#B", 0, 20)),
        ):
            self.assertIsNone(c.read_duo(bad, KEY))
        # And the other way round: 2v2 never ends up among the 1v1 battles.
        self.assertIsNone(c.read_battle(self.good, KEY))

    def test_same_battle_from_all_four_logs(self):
        seen = [duo(*teams) for teams in (
            ([self.a, self.b], [self.x, self.y]), ([self.b, self.a], [self.y, self.x]),
            ([self.x, self.y], [self.a, self.b]), ([self.y, self.x], [self.a, self.b]),
        )]
        read = [c.read_duo(b, KEY) for b in seen]
        self.assertTrue(all(r == read[0] for r in read))
        self.assertEqual(len(c.merge([], read, NOW, c.duo_key)), 1)
        # Other partners with the same four decks make another battle.
        self.assertEqual(len(c.merge([], [read[0], c.read_duo(duo([self.a, self.x], [self.b, self.y]), KEY)], NOW, c.duo_key)), 2)

    def test_no_names_or_tags(self):
        text = json.dumps(c.read_duo(duo([side("#SECRET1", 1, 0), self.b], [self.x, side("#SECRET2", 0, 30)]), KEY))
        self.assertNotIn("SECRET", text)
        self.assertNotIn("Name of", text)


class Requests(unittest.TestCase):
    def test_slows_down_after_429(self):
        api = FakeApi({}, ["#A"], [429, 429, 200])
        api.get("/locations/x")
        self.assertEqual(api.slept[0], 5)
        self.assertEqual(api.gap, 4 / c.REQUESTS_PER_SECOND)

    def test_never_faster_than_the_limit(self):
        api = FakeApi({"#A": []}, [])
        for _ in range(21):
            api.battle_log("#A")
        self.assertGreaterEqual(api.time, 20 / c.REQUESTS_PER_SECOND - 1e-6)

    def test_stops_or_skips(self):
        for status in (401, 403, 503):
            with self.assertRaises(c.Stop) as caught:
                FakeApi({}, [], [status]).battle_log("#SECRET")
            self.assertNotIn("SECRET", str(caught.exception))
        with self.assertRaises(c.Stop):
            FakeApi({}, [], [429] * 9).battle_log("#A")
        for statuses in ([404], [500] * 3, [0] * 3):
            with self.assertRaises(c.Skip):
                FakeApi({}, [], statuses).battle_log("#A")


class Runs(unittest.TestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.shared = battle(side("#A", 1, 0, form=1), side("#B", 0, 20))
        self.ladder = [battle(side("#SEED", 2, 10), side(f"#L{i}", 0, 20), 60 + i, "PvP") for i in range(3)]
        self.logs = {
            "#A": [self.shared], "#B": [flipped(self.shared), battle(side("#B", 3, 20), side("#C", 1, 0), 30)],
            "#SEED": self.ladder, **{f"#L{i}": [flipped(self.ladder[i])] for i in range(3)},
        }

    def go(self, now=NOW, **kw):
        return c.run(self.folder, KEY, "#SEED", now, FakeApi(kw.get("logs", self.logs), ["#A", "#B"], kw.get("statuses", ())))

    def test_two_runs_give_no_duplicates(self):
        self.go()
        first = c.load(self.folder / "battles.ndjson.gz")
        self.assertEqual(len(first), 5)
        extra = battle(side("#A", 0, 0), side("#D", 1, 20), 5)
        self.go(NOW + timedelta(hours=12), logs={**self.logs, "#A": [self.shared, extra]})
        second = c.load(self.folder / "battles.ndjson.gz")
        self.assertEqual(len(second), 6)
        self.assertEqual(len({c.battle_key(b) for b in second}), 6)
        self.assertEqual([b for b in second if b in first], first)

    def test_finds_trophy_road_without_a_useful_seed(self):
        """Opponents of the top players lead to more players, and theirs again."""
        first = battle(side("#A", 1, 0), side("#X", 0, 20), 40, "PvP")
        second = battle(side("#X", 1, 20), side("#Y", 0, 10), 50, "PvP")
        third = battle(side("#Y", 3, 10), side("#Z", 0, 30), 55, "PvP")
        logs = {"#A": [self.shared, first], "#B": [], "#SEED": [self.shared], "#X": [flipped(first), second], "#Y": [flipped(second), third], "#Z": []}
        self.go(logs=logs)
        self.assertEqual(sum(b["m"] == "ladder" for b in c.load(self.folder / "battles.ndjson.gz")), 3)

    def test_2v2_leads_to_partners_and_stays_apart(self):
        first = duo([side("#A", 1, 0), side("#P", 1, 10)], [side("#Q", 0, 20), side("#R", 0, 30)])
        second = duo([side("#P", 0, 10), side("#Q", 0, 20)], [side("#S", 2, 0), side("#T", 2, 30)], 20)
        private = battle(side("#P", 1, 10), side("#Z", 0, 30), 15)
        logs = {**self.logs, "#A": [self.shared, first], "#P": [first, second, private], "#Q": [first, second]}
        self.go()
        before = {p.name: p.read_bytes() for p in self.folder.iterdir() if "2v2" not in p.name}
        lines = self.go(logs=logs)
        duos = c.load(self.folder / "battles-2v2.ndjson.gz")
        self.assertEqual(len(duos), 2)
        self.assertIn("Stored now: 2", lines[-1])
        # The 1v1 battles and figures are what they were without 2v2.
        self.assertEqual(c.load(self.folder / "battles.ndjson.gz"), self.unzip(before["battles.ndjson.gz"]))
        self.assertEqual((self.folder / "stats.json").read_bytes(), before["stats.json"])
        # A second run keeps them once, and they leave after the same number of days.
        self.go(logs=logs)
        self.assertEqual(c.load(self.folder / "battles-2v2.ndjson.gz"), duos)
        self.assertEqual(c.merge(duos, [], NOW + timedelta(days=c.KEEP_DAYS + 1), c.duo_key), [])

    @staticmethod
    def unzip(data):
        return [json.loads(line) for line in gzip.decompress(data).decode().splitlines()]

    def test_trouble_during_2v2_keeps_the_1v1_battles(self):
        first = duo([side("#A", 1, 0), side("#P", 1, 10)], [side("#Q", 0, 20), side("#R", 0, 30)])
        logs = {**self.logs, "#A": [self.shared, first]}
        # The ranking and the six logs work; after that the game goes down.
        with redirect_stdout(io.StringIO()) as out:
            self.go(logs=logs, statuses=[200] * 7 + [503])
        self.assertIn("2v2 stopped early", out.getvalue())
        self.assertNotIn("#", out.getvalue())
        self.assertEqual(len(c.load(self.folder / "battles.ndjson.gz")), 5)
        self.assertEqual(len(c.load(self.folder / "battles-2v2.ndjson.gz")), 1)

    def test_old_battles_leave(self):
        self.go()
        later = NOW + timedelta(days=c.KEEP_DAYS + 1)
        self.assertEqual(c.merge(c.load(self.folder / "battles.ndjson.gz"), [], later), [])

    def test_a_failed_run_changes_nothing(self):
        self.go()
        before = {p.name: p.read_bytes() for p in self.folder.iterdir()}
        for kw in ({"statuses": [403]}, {"statuses": [200, 200, 503]}, {"logs": {}}, {"logs": {"#A": [self.shared]}}):
            with self.assertRaises(c.Stop):
                self.go(**kw)
        self.assertEqual(before, {p.name: p.read_bytes() for p in self.folder.iterdir()})

    def test_output_has_no_tags(self):
        out = io.StringIO()
        with redirect_stdout(out):
            print("\n".join(self.go()))
        self.assertNotIn("#", out.getvalue())

    def test_stats(self):
        self.go()
        stats = json.loads((self.folder / "stats.json").read_text())
        ranked = stats["modes"]["ranked"]
        self.assertEqual(ranked["battles"], 2)
        self.assertEqual([p["days"] for p in ranked["periods"]], [1])
        uses = {i: (u, w) for i, u, w in ranked["periods"][0]["cards"]}
        self.assertEqual(uses[26000000], (2, 1))
        self.assertEqual(uses[26000020], (2, 1))
        self.assertEqual(sum(u for u, _ in uses.values()), 2 * 2 * 8)
        self.assertEqual(sum(w for _, w in uses.values()), 2 * 8)
        self.assertEqual(stats["modes"]["ladder"]["battles"], 3)
        # Week and month appear only once collecting has gone on that long.
        for days, shown in ((5, [1]), (6, [1, 7]), (29, [1, 7, 30])):
            now = NOW + timedelta(days=days)
            fresh = [c.read_battle(battle(side("#A", 1, 0), side("#B", 0, 20), 10 - days * 1440), KEY)]
            self.assertEqual([p["days"] for p in c.mode_stats(fresh, now, NOW)["periods"]], shown)

    def test_popular_decks_and_draws(self):
        many = [c.read_battle(battle(side("#A", i % 2, 0, form=2), side("#B", 0, 20), i), KEY) for i in range(1, 21)]
        stats = c.mode_stats(sorted(many, key=lambda b: b["t"]), NOW, NOW)
        self.assertEqual(stats["battles"], 10)
        self.assertEqual([(d["games"], d["wins"]) for d in stats["decks"]], [(10, 10), (10, 0)])
        self.assertEqual(stats["decks"][0]["forms"], {"26000000": "hero"})


if __name__ == "__main__":
    unittest.main()
