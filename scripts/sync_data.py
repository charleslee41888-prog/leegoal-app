"""Build Leegoal's public JSON files from the two local spaces."""

import argparse
import json
import os
import re
import subprocess
import sys
from collections import Counter
from datetime import date, datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
SPACES = Path("C:/Users/lihaoran/HermesSpaces")
HUB = ROOT / "web/data/hub.json"
VERSION = ROOT / "web/version.json"
SECTIONS = ("news", "promos", "todos", "jobs")
CATEGORIES = ("AI与前沿科技", "赚钱与就业", "科研与毕业")
SOURCE_CATEGORIES = {"财经与商业": "赚钱与就业", "国内与北京": "科研与毕业"}
STATUSES = {"即将过期": "expiring", "可领": "available", "待验证": "unverified", "已结束": "expired"}
STATUS_ORDER = {status: index for index, status in enumerate(STATUSES)}
# 超过这个天数的新闻不再进入 hub.json（muse-daily-space 的 news.json 仍是全量），避免线上数据无限膨胀。
NEWS_RETENTION_DAYS = 60


def load_object(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict):
            raise ValueError("expected a JSON object")
        return data
    except ValueError as exc:
        raise ValueError(f"{path}: {exc}") from exc


def read_optional(path):
    try:
        return load_object(path)
    except FileNotFoundError:
        return {}


def read_ui_version(previous_version):
    try:
        source = (ROOT / "web/app.js").read_text(encoding="utf-8-sig")
        match = re.search(r'^\s*const\s+UI_VERSION\s*=\s*"([^"\r\n]+)"\s*;', source, re.MULTILINE)
        if match:
            return match.group(1)
    except (OSError, UnicodeError):
        pass
    previous = previous_version.get("ui_version", "")
    return previous if isinstance(previous, str) else ""


def parse_day(value, field):
    if isinstance(value, str):
        try:
            day = date.fromisoformat(value)
            if day.isoformat() == value:
                return day
        except ValueError:
            pass
    raise ValueError(f"{field} must be a valid YYYY-MM-DD date, got {value!r}")


def nonblank(value):
    return isinstance(value, str) and bool(value.strip())


def require_strings(item, fields, *, nonempty=False):
    for field in fields.split():
        value = item.get(field)
        if not isinstance(value, str) or (nonempty and not nonblank(value)):
            expected = "a nonempty string" if nonempty else "a string"
            raise ValueError(f"{field} must be {expected}")


def records(data, prepare, today):
    items = data.get("items")
    if not isinstance(items, list):
        raise ValueError("items must be a list")
    seen_ids = set()
    result = []
    for index, item in enumerate(items):
        try:
            if not isinstance(item, dict):
                raise ValueError("expected an object")
            record = prepare(item, today)
            if record["id"] in seen_ids:
                raise ValueError(f"duplicate id {record['id']!r}")
            seen_ids.add(record["id"])
            result.append(record)
        except ValueError as exc:
            raise ValueError(f"items[{index}]: {exc}") from exc
    return result


def prepare_news(item, today):
    require_strings(item, "id title summary laoma_take source_name source_url category", nonempty=True)
    category = SOURCE_CATEGORIES.get(item["category"], item["category"])
    if category not in CATEGORIES:
        raise ValueError(f"unknown category {category!r}")
    if item.get("lang") not in ("zh", "en") or item.get("priority") not in ("headline", "pick"):
        raise ValueError("lang must be zh/en and priority must be headline/pick")
    tags = item.get("tags")
    if not isinstance(tags, list) or not all(map(nonblank, tags)):
        raise ValueError("tags must be a list of nonempty strings")
    topics = item.get("topics", [])
    if not isinstance(topics, list) or not all(map(nonblank, topics)):
        raise ValueError("topics must be a list of nonempty strings")
    topics = list(dict.fromkeys(t.strip() for t in topics))
    if not isinstance(item.get("archived", False), bool):
        raise ValueError("archived must be a boolean")
    url = item["source_url"]
    try:
        parts = urlsplit(url)
        parts.port  # Validate the port if present.
    except ValueError as exc:
        raise ValueError(f"invalid source_url {url!r}") from exc
    if (
        not url.startswith(("http://", "https://"))
        or not parts.hostname
        or any(char.isspace() for char in url)
        or not (parts.path.strip("/") or parts.query)
    ):
        raise ValueError("source_url must be an HTTP(S) article URL")
    day = parse_day(item.get("date"), "date")
    cover_url = item.get("cover_url")
    if cover_url is not None and not isinstance(cover_url, str):
        raise ValueError("cover_url must be a string")
    return dict(item, category=category, topics=topics, archived=(today - day).days > 7, **({"cover_url": cover_url.strip()} if isinstance(cover_url, str) and cover_url.strip() else {}))


def build_news(data, today):
    if type(data.get("schema_version")) is not int or data["schema_version"] != 1:
        raise ValueError("schema_version must be the integer 1")
    if "updated_at" not in data or not isinstance(data["updated_at"], (str, type(None))):
        raise ValueError("updated_at must be a string or null")
    if not isinstance(data.get("meta_log"), list):
        raise ValueError("meta_log must be a list")
    items = records(data, prepare_news, today)
    urls = set()
    for item in items:
        url = item["source_url"].rstrip("/")
        if url in urls:
            raise ValueError(f"duplicate source_url {url!r}")
        urls.add(url)
    items.sort(key=lambda item: (
        -date.fromisoformat(item["date"]).toordinal(),
        item["priority"] != "headline",
        CATEGORIES.index(item["category"]),
        item["id"],
    ))
    items = [item for item in items if (today - date.fromisoformat(item["date"])).days <= NEWS_RETENTION_DAYS]
    dates = list(dict.fromkeys(item["date"] for item in items))
    archived = sum(item["archived"] for item in items)
    counts = Counter(item["category"] for item in items)
    topic_counts = Counter(topic for item in items for topic in item["topics"])
    return {
        "updated_at": data["updated_at"],
        "latest_date": dates[0] if dates else None,
        "stats": {
            "total": len(items),
            "active": len(items) - archived,
            "archived": archived,
            "by_category": {category: counts[category] for category in CATEGORIES},
            "by_topic": dict(sorted(topic_counts.items())),
        },
        "dates": dates,
        "items": items,
    }


def prepare_promo(item, today):
    require_strings(item, "id name category link source_layer", nonempty=True)
    require_strings(item, "threshold amount note")
    if type(item.get("difficulty")) is not int or not 1 <= item["difficulty"] <= 5:
        raise ValueError("difficulty must be an integer from 1 to 5")
    priority = item.get("priority", [])
    if not isinstance(priority, list) or not all(isinstance(value, str) for value in priority):
        raise ValueError("priority must be a list of strings")
    if not isinstance(item.get("unverified", False), bool):
        raise ValueError("unverified must be a boolean")
    if "deadline" not in item:
        raise ValueError("deadline is required")
    deadline = item["deadline"]
    days_left = (parse_day(deadline, "deadline") - today).days if deadline is not None else None
    urgent = False
    if days_left is not None and days_left < 0:
        status = "已结束"
    elif item["source_layer"] == "社区线索" or item.get("unverified") is True:
        status = "待验证"
    elif days_left is not None and days_left <= 3:
        status = "即将过期"
        urgent = days_left <= 1
    else:
        status = "可领"
    return dict(item, priority=priority, status=status, urgent=urgent, days_left=days_left)


def build_todos(data, today):
    if type(data.get("schema_version")) is not int or data["schema_version"] != 1:
        raise ValueError("schema_version must be the integer 1")
    items = data.get("items")
    if not isinstance(items, list):
        raise ValueError("items must be a list")
    seen = set()
    result = []
    for index, item in enumerate(items):
        try:
            if not isinstance(item, dict):
                raise ValueError("expected an object")
            require_strings(item, "id title", nonempty=True)
            if item["id"] in seen:
                raise ValueError(f"duplicate id {item['id']!r}")
            seen.add(item["id"])
            if "note" in item and not isinstance(item["note"], str):
                raise ValueError("note must be a string")
            if not isinstance(item.get("done", False), bool):
                raise ValueError("done must be a boolean")
            due = parse_day(item.get("due"), "due") if item.get("due") is not None else None
            remind = parse_day(item.get("remind_on"), "remind_on") if item.get("remind_on") is not None else None
            done = item.get("done", False)
            days_left = (due - today).days if due is not None else None
            if done:
                status = "done"
            elif days_left is None:
                status = "someday"
            elif days_left < 0:
                status = "overdue"
            elif days_left == 0:
                status = "today"
            else:
                status = "upcoming"
            result.append(dict(
                item, done=done, status=status, days_left=days_left,
                remind_today=bool(remind is not None and not done and remind <= today),
            ))
        except ValueError as exc:
            raise ValueError(f"items[{index}]: {exc}") from exc
    order = {"overdue": 0, "today": 1, "upcoming": 2, "someday": 3, "done": 4}
    result.sort(key=lambda item: (
        item["done"], order[str(item["status"])],
        item["days_left"] if item["days_left"] is not None else 0, item["id"],
    ))
    counts = Counter(item["status"] for item in result)
    return {
        "updated_at": data.get("updated_at"),
        "stats": {
            "total": len(result), "open": len(result) - counts["done"], "done": counts["done"],
            "today": counts["today"], "overdue": counts["overdue"],
        },
        "items": result,
    }


def load_todos(path, today):
    if not path.exists():
        return {
            "updated_at": None,
            "stats": {"total": 0, "open": 0, "done": 0, "today": 0, "overdue": 0},
            "items": [],
        }
    data = load_object(path)
    try:
        return build_todos(data, today)
    except ValueError as exc:
        raise ValueError(f"{path}: {exc}") from exc


JOB_KINDS = ("企业研发", "AI4S", "国央企", "体制内", "教职", "博后")
JOB_KIND_ORDER = {kind: index for index, kind in enumerate(JOB_KINDS)}
JOB_HISTORY_DAYS = 180  # 过期岗位保留半年做行情分析，更早的丢弃


def build_jobs(data, today):
    if type(data.get("schema_version")) is not int or data["schema_version"] != 1:
        raise ValueError("schema_version must be the integer 1")
    note = data.get("market_note", "")
    if not isinstance(note, str):
        raise ValueError("market_note must be a string")
    items = data.get("items")
    if not isinstance(items, list):
        raise ValueError("items must be a list")
    seen = set()
    result = []
    for index, item in enumerate(items):
        try:
            if not isinstance(item, dict):
                raise ValueError("expected an object")
            require_strings(item, "id title org kind direction location source_name source_url note", nonempty=True)
            if item["kind"] not in JOB_KINDS:
                raise ValueError(f"unknown kind {item['kind']!r}")
            if item["id"] in seen:
                raise ValueError(f"duplicate id {item['id']!r}")
            seen.add(item["id"])
            url = item["source_url"]
            if not url.startswith(("http://", "https://")):
                raise ValueError("source_url must be an HTTP(S) URL")
            deadline = parse_day(item.get("deadline"), "deadline") if item.get("deadline") is not None else None
            days_left = (deadline - today).days if deadline is not None else None
            expired = bool(days_left is not None and days_left < 0)
            if expired and -days_left > JOB_HISTORY_DAYS:
                continue  # 过期超过半年，行情档案也不需要了
            result.append(dict(item, days_left=days_left, expired=expired))
        except ValueError as exc:
            raise ValueError(f"items[{index}]: {exc}") from exc
    result.sort(key=lambda it: (
        it["expired"], JOB_KIND_ORDER[it["kind"]],
        it["days_left"] if it["days_left"] is not None else 10 ** 6, it["id"],
    ))
    active = [it for it in result if not it["expired"]]
    kinds = Counter(it["kind"] for it in active)
    return {
        "updated_at": data.get("updated_at"),
        "market_note": note,
        "stats": {"total": len(result), "active": len(active), "history": len(result) - len(active),
                  "by_kind": {k: kinds[k] for k in JOB_KINDS}},
        "items": result,
    }


def load_jobs(path, today):
    if not path.exists():
        return {"updated_at": None, "market_note": "", "stats": {"total": 0, "active": 0, "history": 0, "by_kind": {k: 0 for k in JOB_KINDS}}, "items": []}
    data = load_object(path)
    try:
        return build_jobs(data, today)
    except ValueError as exc:
        raise ValueError(f"{path}: {exc}") from exc


def build_promos(data, today):
    meta = data.get("meta")
    if not isinstance(meta, dict) or not nonblank(meta.get("updated")):
        raise ValueError("meta.updated must be a nonempty string")
    items = records(data, prepare_promo, today)
    items.sort(key=lambda item: (
        not item["urgent"],
        STATUS_ORDER[item["status"]],
        item["days_left"] is None,
        item["days_left"],
        item["difficulty"],
        item["id"],
    ))
    counts = Counter(item["status"] for item in items)
    return {
        "updated_at": meta["updated"],
        "stats": {"total": len(items), **{key: counts[status] for status, key in STATUSES.items()}},
        "items": items,
    }


def load_space(path, build, today):
    data = load_object(path)
    try:
        return build(data, today)
    except ValueError as exc:
        raise ValueError(f"{path}: {exc}") from exc


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    temp = NamedTemporaryFile(dir=path.parent, delete=False)
    try:
        temp_path = Path(temp.name)
        with temp:
            temp.write(payload.encode("utf-8"))
        temp_path.replace(path)
    finally:
        temp_path.unlink(missing_ok=True)


def write_revision(path, data, previous, timestamp_key, now):
    previous_data = {key: value for key, value in previous.items() if key != timestamp_key}
    if previous_data != data or not nonblank(previous.get(timestamp_key)):
        write_json(path, {**data, timestamp_key: now})


def push_outputs(out, version_out):
    # The WindowsApps-bundled git can deny CreateProcess (WinError 5) from a service/cron env;
    # prefer the installed git so manual runs and the cron behave the same.
    installed = "C:/Program Files/Git/cmd/git.exe"
    git_exe = installed if os.path.isfile(installed) else "git"

    def git(*args, **options):
        return subprocess.run([git_exe, *args], cwd=ROOT, **options)

    root = git("rev-parse", "--show-toplevel", capture_output=True, text=True)
    if root.returncode != 0 or Path(root.stdout.strip()).resolve() != ROOT:
        print("Skipping --push: Leegoal is not at the root of a Git repository.")
        return
    if git("remote", "get-url", "origin", capture_output=True).returncode != 0:
        print("Skipping --push: Git remote 'origin' is not configured.")
        return
    if (out.resolve(), version_out.resolve()) != (HUB, VERSION):
        print("Skipping --push: use the default output paths to publish to origin.")
        return
    paths = ("web/data/hub.json", *(f"web/data/{name}.json" for name in SECTIONS), "web/version.json")
    git("add", "--", *paths, check=True)
    changes = git("diff", "--cached", "--quiet", "--", *paths)
    if changes.returncode == 1:
        git("commit", "--only", "-m", "Sync Leegoal hub data", "--", *paths, check=True)
        git("push", "origin", "HEAD", check=True)
    else:
        changes.check_returncode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--news", type=Path, default=SPACES / "muse-daily-space/data/news.json")
    parser.add_argument("--promos", type=Path, default=SPACES / "lingjidan-space/data/promos.json")
    parser.add_argument("--todos", type=Path, default=ROOT / "data/todos.json")
    parser.add_argument("--jobs", type=Path, default=ROOT / "data/jobs.json")
    parser.add_argument("--out", type=Path, default=HUB)
    parser.add_argument("--version-out", type=Path, default=VERSION)
    parser.add_argument("--covers", type=Path, default=ROOT / "data/news_covers.json")
    parser.add_argument("--fetch-covers", action="store_true", help="Fetch missing article cover images into --covers cache")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--today", metavar="YYYY-MM-DD")
    parser.add_argument("--app-version")
    parser.add_argument("--ui-version")
    parser.add_argument("--version-code", type=int, default=1)
    parser.add_argument("--apk-url")
    parser.add_argument("--push", action="store_true")
    args = parser.parse_args()

    try:
        today = date.today() if args.today is None else parse_day(args.today, "--today")
        if args.version_code < 1:
            raise ValueError("--version-code must be positive")
        app_version = args.app_version
        if app_version is None:
            app_version = read_optional(ROOT / "package.json").get("version", "1.0.0")
        if not nonblank(app_version):
            raise ValueError("app version must be a nonempty string")

        if not args.check:
            shards = {name: args.out.parent / f"{name}.json" for name in SECTIONS}
            targets = [path.resolve() for path in (args.out, args.version_out, *shards.values())]
            inputs = {path.resolve() for path in (args.news, args.promos, args.todos, args.jobs)}
            if len(set(targets)) != len(targets) or inputs.intersection(targets):
                raise ValueError("outputs must be distinct from each other and from the inputs")

        news = load_space(args.news, build_news, today)
        if args.fetch_covers and not args.check:
            from fetch_news_covers import fetch_covers_for_items
            fetch_covers_for_items(news["items"], args.covers, max_items=40)
        if args.covers.is_file():
            try:
                cover_cache = json.loads(args.covers.read_text(encoding="utf-8-sig"))
                if isinstance(cover_cache, dict):
                    for item in news["items"]:
                        if not item.get("cover_url"):
                            cached_cover = cover_cache.get(item["source_url"], "")
                            if isinstance(cached_cover, str) and cached_cover.startswith(("http://", "https://")):
                                item["cover_url"] = cached_cover
            except ValueError:
                pass
        promos = load_space(args.promos, build_promos, today)
        todos = load_todos(args.todos, today)
        jobs = load_jobs(args.jobs, today)
        if not args.check:
            previous_version = read_optional(args.version_out)
            previous_hub = read_optional(args.out)
            previous_shards = {name: read_optional(path) for name, path in shards.items()}
            now = datetime.now(timezone.utc).isoformat(timespec="seconds")
            hub = {"schema_version": 1, "news": news, "promos": promos, "todos": todos, "jobs": jobs}
            version = {
                "app_name": "Leegoal",
                "package_id": "com.leegoal.app",
                "latest_version": app_version,
                "ui_version": read_ui_version(previous_version) if args.ui_version is None else args.ui_version,
                "version_code": args.version_code,
                "apk_url": previous_version.get("apk_url", "") if args.apk_url is None else args.apk_url,
                "release_notes": previous_version.get("release_notes", ""),
            }
            write_revision(args.out, hub, previous_hub, "generated_at", now)
            for name, path in shards.items():
                data = {"schema_version": 1, **hub[name]}
                write_revision(path, data, previous_shards[name], timestamp_key="generated_at", now=now)
            write_revision(args.version_out, version, previous_version, "updated_at", now)
            if args.push:
                push_outputs(args.out, args.version_out)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"Leegoal sync failed: {exc}", file=sys.stderr)
        return 1

    news_stats, promo_stats = news["stats"], promos["stats"]
    todo_stats = todos["stats"]
    job_stats = jobs["stats"]
    print(
        f"Synced Leegoal hub: News {news_stats['total']} (active {news_stats['active']}) | "
        f"Promos {promo_stats['total']} (available {promo_stats['available']}, "
        f"expiring {promo_stats['expiring']}, unverified {promo_stats['unverified']}, "
        f"expired {promo_stats['expired']}) | "
        f"Todos {todo_stats['open']} open (today {todo_stats['today']}, overdue {todo_stats['overdue']}) | "
        f"Jobs {job_stats['active']} active"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
