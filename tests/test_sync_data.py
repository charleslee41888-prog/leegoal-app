import json
import subprocess
import sys
import unittest
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parents[1]
TODAY = "2026-12-15"


def news_item(item_id, day, category="AI与前沿科技", priority="pick", **overrides):
    return {
        "id": item_id,
        "date": day,
        "category": category,
        "title": "测试新闻",
        "summary": "摘要",
        "laoma_take": "点评",
        "source_name": "Test News",
        "source_url": f"https://example.com/articles/{item_id}",
        "lang": "zh",
        "priority": priority,
        "tags": ["测试"],
        **overrides,
    }


def promo(item_id, deadline, **overrides):
    return {
        "id": item_id,
        "name": "测试活动",
        "category": "Token",
        "link": "https://example.com/promo",
        "threshold": "注册",
        "amount": "100",
        "deadline": deadline,
        "difficulty": 2,
        "note": "",
        "source_layer": "官方确认",
        **overrides,
    }


class SyncDataTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.script = ROOT / "scripts" / "sync_data.py"
        self.news = self.root / "news.json"
        self.promos = self.root / "promos.json"
        self.todos_file = self.root / "todos.json"
        self.jobs_file = self.root / "jobs.json"
        self.hub = self.root / "public" / "data" / "hub.json"
        self.shards = {name: self.hub.with_name(f"{name}.json") for name in ("news", "promos", "todos", "jobs")}
        self.version = self.root / "public" / "version.json"
        self.set_news([])
        self.set_promos([])
        self.set_todos([])
        self.set_jobs([])

    def write_json(self, path, value):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")

    def read_json(self, path):
        return json.loads(path.read_text(encoding="utf-8"))

    def set_news(self, items):
        self.write_json(self.news, {
            "schema_version": 1,
            "updated_at": "2026-12-15T03:10:00+00:00",
            "items": items,
            "meta_log": [],
        })

    def set_promos(self, items):
        self.write_json(self.promos, {"meta": {"updated": "2026-12-15 07:05"}, "items": items})

    def set_todos(self, items):
        self.write_json(self.todos_file, {"schema_version": 1, "updated_at": None, "items": items})

    def set_jobs(self, items, note=""):
        self.write_json(self.jobs_file, {
            "schema_version": 1, "updated_at": None, "market_note": note, "items": items,
        })

    def sync(self, *args):
        return subprocess.run([
            sys.executable, "-X", "utf8", str(self.script),
            "--news", str(self.news), "--promos", str(self.promos), "--todos", str(self.todos_file),
            "--jobs", str(self.jobs_file),
            "--out", str(self.hub), "--version-out", str(self.version),
            "--today", TODAY, *args,
        ], cwd=self.root, capture_output=True, text=True, encoding="utf-8")

    def sync_ok(self, *args):
        result = self.sync(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result

    def test_news_summary_sort_and_archive(self):
        self.set_news([
            news_item("expired", "2026-12-07"),
            news_item("z-ai", TODAY),
            news_item("jobs", TODAY, "赚钱与就业"),
            news_item("headline", TODAY, "国内与北京", "headline"),
            news_item("a-ai", TODAY),
            news_item("research", "2026-12-08", "科研与毕业", "headline"),
        ])
        self.sync_ok()
        hub = self.read_json(self.hub)
        self.assertEqual(hub["schema_version"], 1)
        self.assertIsNotNone(datetime.fromisoformat(hub["generated_at"]).utcoffset())
        news = hub["news"]
        self.assertEqual(news["dates"], [TODAY, "2026-12-08", "2026-12-07"])
        self.assertEqual(news["latest_date"], TODAY)
        self.assertEqual(news["updated_at"], "2026-12-15T03:10:00+00:00")
        self.assertEqual(news["stats"], {
            "total": 6, "active": 5, "archived": 1,
            "by_category": {"AI与前沿科技": 3, "赚钱与就业": 1, "科研与毕业": 2},
            "by_topic": {},
        })
        self.assertEqual([item["id"] for item in news["items"]], [
            "headline", "a-ai", "z-ai", "jobs", "research", "expired",
        ])
        self.assertEqual([item["archived"] for item in news["items"]], [False] * 5 + [True])

    def test_news_topics_passthrough(self):
        self.set_news([
            news_item("policy-a", TODAY, "赚钱与就业", topics=["国家政策", " 国家政策 "]),
            news_item("policy-b", TODAY, "科研与毕业", topics=["国家政策"]),
            news_item("plain", TODAY),
        ])
        self.sync_ok()
        news = self.read_json(self.hub)["news"]
        by_id = {item["id"]: item for item in news["items"]}
        self.assertEqual(by_id["policy-a"]["topics"], ["国家政策"])
        self.assertEqual(by_id["policy-b"]["category"], "科研与毕业")
        self.assertEqual(by_id["plain"]["topics"], [])
        self.assertEqual(news["stats"]["by_topic"], {"国家政策": 2})
        self.set_news([news_item("bad", TODAY, topics="国家政策")])
        result = self.sync()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("items[0]: topics", result.stderr)

    def test_news_retention_window(self):
        self.set_news([
            news_item("too-old", "2026-10-15"),
            news_item("edge", "2026-10-16"),
            news_item("fresh", TODAY),
        ])
        self.sync_ok()
        news = self.read_json(self.hub)["news"]
        self.assertEqual([item["id"] for item in news["items"]], ["fresh", "edge"])
        self.assertEqual(news["dates"], [TODAY, "2026-10-16"])
        self.assertEqual(news["stats"]["total"], 2)

    def test_todos_status_sort_and_stats(self):
        self.set_todos([
            {"id": "td-done", "title": "已办完", "due": TODAY, "done": True},
            {"id": "td-someday", "title": "没日期", "due": None, "done": False},
            {"id": "td-up", "title": "后天", "due": "2026-12-17", "done": False},
            {"id": "td-today", "title": "今天要交", "due": TODAY, "done": False, "remind_on": TODAY},
            {"id": "td-over", "title": "逾期了", "due": "2026-12-13", "done": False},
            {"id": "td-up2", "title": "明天", "due": "2026-12-16", "done": False, "remind_on": "2026-12-16"},
        ])
        self.sync_ok()
        todos = self.read_json(self.hub)["todos"]
        self.assertEqual([item["id"] for item in todos["items"]], [
            "td-over", "td-today", "td-up2", "td-up", "td-someday", "td-done",
        ])
        by_id = {item["id"]: item for item in todos["items"]}
        self.assertEqual(by_id["td-over"]["status"], "overdue")
        self.assertEqual(by_id["td-over"]["days_left"], -2)
        self.assertEqual(by_id["td-today"]["status"], "today")
        self.assertTrue(by_id["td-today"]["remind_today"])
        self.assertFalse(by_id["td-up2"]["remind_today"])
        self.assertEqual(by_id["td-up2"]["status"], "upcoming")
        self.assertEqual(by_id["td-someday"]["status"], "someday")
        self.assertIsNone(by_id["td-someday"]["days_left"])
        self.assertEqual(by_id["td-done"]["status"], "done")
        self.assertEqual(todos["stats"], {
            "total": 6, "open": 5, "done": 1, "today": 1, "overdue": 1,
        })
        self.set_todos([{"id": "td-bad", "title": "坏", "due": "2026-02-30", "done": False}])
        result = self.sync()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("items[0]: due", result.stderr)
        self.set_todos([{"id": "td-bad", "title": "坏", "due": None, "done": "yes"}])
        result = self.sync()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("items[0]: done", result.stderr)

    def test_jobs_sort_expired_and_stats(self):
        base = {"direction": "电池/新能源", "location": "北京", "source_name": "官方",
                "source_url": "https://example.com/job", "note": "点评"}
        self.set_jobs([
            dict(base, id="jm-post", title="博后", org="所", kind="博后", deadline="2027-01-12"),
            dict(base, id="jm-fac", title="教职", org="校", kind="教职", deadline=None),
            dict(base, id="jm-ai4s", title="AI4S岗", org="公司", kind="AI4S", deadline="2027-01-01"),
            dict(base, id="jm-ent", title="研发", org="厂", kind="企业研发", deadline="2026-12-30"),
            dict(base, id="jm-old", title="过期博后", org="所", kind="博后", deadline="2026-12-14"),
        ], note="本期观察")
        self.sync_ok()
        jobs = self.read_json(self.hub)["jobs"]
        self.assertEqual(jobs["market_note"], "本期观察")
        self.assertEqual([item["id"] for item in jobs["items"]], [
            "jm-ent", "jm-ai4s", "jm-fac", "jm-post", "jm-old",
        ])
        by_id = {item["id"]: item for item in jobs["items"]}
        self.assertEqual(by_id["jm-ent"]["days_left"], 15)
        self.assertFalse(by_id["jm-ent"]["expired"])
        self.assertIsNone(by_id["jm-fac"]["days_left"])
        self.assertTrue(by_id["jm-old"]["expired"])
        self.assertEqual(jobs["stats"], {
            "total": 5, "active": 4, "history": 1,
            "by_kind": {"企业研发": 1, "AI4S": 1, "国央企": 0, "体制内": 0, "教职": 1, "博后": 1},
        })
        self.set_jobs([dict(base, id="jm-bad", title="x", org="y", kind="实习", deadline=None)])
        result = self.sync()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("items[0]: unknown kind", result.stderr)

    def test_promo_boundaries_and_order(self):
        self.set_promos([
            promo("past", "2026-12-14", unverified=True, source_layer="社区线索"),
            promo("today", TODAY),
            promo("tomorrow", "2026-12-16", difficulty=1),
            promo("in-three", "2026-12-18"),
            promo("z-tied", "2026-12-19"),
            promo("a-tied", "2026-12-19"),
            promo("easier", "2026-12-19", difficulty=1),
            promo("open", None),
            promo("community", TODAY, source_layer="社区线索"),
            promo("flagged", "2026-12-16", unverified=True, priority=["easy"]),
        ])
        self.sync_ok()
        promos = self.read_json(self.hub)["promos"]
        self.assertEqual(promos["updated_at"], "2026-12-15 07:05")
        self.assertEqual(promos["stats"], {
            "total": 10, "available": 4, "expiring": 3, "unverified": 2, "expired": 1,
        })
        self.assertEqual(
            [(item["id"], item["days_left"], item["status"], item["urgent"]) for item in promos["items"]],
            [
                ("today", 0, "即将过期", True),
                ("tomorrow", 1, "即将过期", True),
                ("in-three", 3, "即将过期", False),
                ("easier", 4, "可领", False),
                ("a-tied", 4, "可领", False),
                ("z-tied", 4, "可领", False),
                ("open", None, "可领", False),
                ("community", 0, "待验证", False),
                ("flagged", 1, "待验证", False),
                ("past", -1, "已结束", False),
            ],
        )
        self.assertEqual(promos["items"][0]["priority"], [])
        self.assertEqual(promos["items"][-2]["priority"], ["easy"])

    def test_shards_match_hub_and_update_independently(self):
        self.set_news([news_item("first", TODAY)])
        self.set_promos([promo("first", TODAY)])
        self.set_todos([{"id": "first", "title": "待办"}])
        self.set_jobs([], note="本期观察")
        self.sync_ok()
        hub = self.read_json(self.hub)
        original = {}
        for name, path in self.shards.items():
            shard = self.read_json(path)
            self.assertEqual(shard, {"schema_version": 1, "generated_at": hub["generated_at"], **hub[name]})
            shard["generated_at"] = "2020-01-01T00:00:00+00:00"
            self.write_json(path, shard)
            original[name] = path.read_bytes()

        self.set_jobs([], note="新观察")
        self.sync_ok()
        hub = self.read_json(self.hub)
        for name in ("news", "promos", "todos"):
            self.assertEqual(self.shards[name].read_bytes(), original[name])
        jobs = self.read_json(self.shards["jobs"])
        self.assertEqual(jobs["market_note"], "新观察")
        self.assertEqual(jobs["generated_at"], hub["generated_at"])

    def test_shard_path_collisions(self):
        for name, path in self.shards.items():
            with self.subTest(name=name):
                result = self.sync(f"--{name}", str(path))
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("outputs must be distinct", result.stderr)
        for option in ("--version-out", "--out"):
            result = self.sync(option, str(self.shards["news"]))
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("outputs must be distinct", result.stderr)
        self.assertFalse(self.hub.parent.parent.exists())

    def test_check_does_not_write(self):
        result = self.sync_ok("--check", "--push")
        self.assertEqual(result.stdout.strip(), (
            "Synced Leegoal hub: News 0 (active 0) | "
            "Promos 0 (available 0, expiring 0, unverified 0, expired 0) | "
            "Todos 0 open (today 0, overdue 0) | Jobs 0 active"
        ))
        self.assertFalse(self.hub.parent.parent.exists())
        outputs = (self.hub, self.version, *self.shards.values())
        for path in outputs:
            self.assertFalse(path.exists())
            self.write_json(path, {"original": True})
        self.sync_ok("--check")
        for path in outputs:
            self.assertEqual(self.read_json(path), {"original": True})

    def test_ui_version_from_app_and_fallback(self):
        script = self.root / "scripts" / "sync_data.py"
        script.parent.mkdir()
        script.write_bytes(self.script.read_bytes())
        self.script = script
        app = self.root / "web" / "app.js"
        app.parent.mkdir()
        self.sync_ok()
        self.assertEqual(self.read_json(self.version)["ui_version"], "")
        app.write_text('  const UI_VERSION = "3.2.1";', encoding="utf-8")
        self.sync_ok()
        self.assertEqual(self.read_json(self.version)["ui_version"], "3.2.1")
        app.write_text('const OTHER = "4";', encoding="utf-8")
        self.sync_ok()
        self.assertEqual(self.read_json(self.version)["ui_version"], "3.2.1")
        app.unlink()
        self.sync_ok()
        self.assertEqual(self.read_json(self.version)["ui_version"], "3.2.1")

    def test_version_preserves_release_metadata(self):
        self.write_json(self.version, {
            "apk_url": "https://example.com/Leegoal.apk",
            "release_notes": "已有发布说明",
        })
        self.sync_ok("--app-version", "2.0.1", "--version-code", "7", "--ui-version", "2.1.0")
        version = self.read_json(self.version)
        self.assertEqual(
            {key: value for key, value in version.items() if key != "updated_at"},
            {
                "app_name": "Leegoal", "package_id": "com.leegoal.app",
                "latest_version": "2.0.1", "version_code": 7, "ui_version": "2.1.0",
                "apk_url": "https://example.com/Leegoal.apk", "release_notes": "已有发布说明",
            },
        )
        self.assertIsNotNone(datetime.fromisoformat(version["updated_at"]).utcoffset())
        self.sync_ok("--apk-url", "", "--app-version", "2.0.1", "--version-code", "7")
        self.assertEqual(self.read_json(self.version)["apk_url"], "")

    def test_bad_data_fails_without_writing(self):
        for invalid_item, field in (
            (promo("bad", "2026-12-15", difficulty=True), "difficulty"),
            (promo("bad", "2026-02-30"), "deadline"),
        ):
            with self.subTest(field=field):
                self.set_promos([invalid_item])
                result = self.sync()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f"items[0]: {field}", result.stderr)
                self.assertFalse(self.hub.exists())
                self.assertFalse(self.version.exists())
        self.set_promos([])
        self.set_news([news_item("bad", TODAY, "unexpected")])
        result = self.sync("--check")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("items[0]: unknown category", result.stderr)


if __name__ == "__main__":
    unittest.main()
