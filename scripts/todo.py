"""Leegoal 待办管理：读写 data/todos.json，改完可自动同步上线。

用法:
  python scripts/todo.py list
  python scripts/todo.py add "给导师发周报" --due 2026-12-16 [--remind 2026-12-15] [--note "带实验结果"] [--push]
  python scripts/todo.py done <id> [--push]
  python scripts/todo.py reopen <id> [--push]
  python scripts/todo.py edit <id> [--title ...] [--due ...] [--remind ...] [--note ...] [--push]
  python scripts/todo.py rm <id> [--push]

日期一律 YYYY-MM-DD；--due "" / --remind "" 表示清空。
--push 会在保存后调用 scripts/sync_data.py --push 更新 hub.json 并推上 GitHub Pages。
"""

import argparse
import json
import subprocess
import sys
from datetime import date, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[1]
TODOS = ROOT / "data/todos.json"
STATUS_LABELS = {"overdue": "逾期", "today": "今天", "upcoming": "未到", "someday": "未定日期", "done": "完成"}


def load():
    if TODOS.exists():
        data = json.loads(TODOS.read_text(encoding="utf-8-sig"))
    else:
        data = {"schema_version": 1, "updated_at": None, "items": []}
    if "items" not in data or not isinstance(data["items"], list):
        raise SystemExit("data/todos.json 结构不对：缺少 items 列表")
    return data


def save(data):
    data["updated_at"] = datetime.now().astimezone().isoformat(timespec="seconds")
    payload = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    TODOS.parent.mkdir(parents=True, exist_ok=True)
    tmp = NamedTemporaryFile("w", encoding="utf-8", newline="\n", dir=TODOS.parent, delete=False)
    try:
        tmp_path = Path(tmp.name)
        with tmp:
            tmp.write(payload)
        tmp_path.replace(TODOS)
    finally:
        tmp_path.unlink(missing_ok=True)


def check_day(value):
    if value is None:
        return None
    value = value.strip()
    if value in ("", "-", "none", "null"):
        return None
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        raise SystemExit(f"日期格式不对：{value!r}，要 YYYY-MM-DD")


def next_id(data, today):
    prefix = f"td-{today.strftime('%Y%m%d')}-"
    used = {it.get("id") for it in data["items"]}
    n = 1
    while f"{prefix}{n:02d}" in used:
        n += 1
    return f"{prefix}{n:02d}"


def find(data, key):
    for it in data["items"]:
        if it.get("id") == key:
            return it
    matches = [it for it in data["items"] if key in str(it.get("title", "")) or key in str(it.get("id", ""))]
    if len(matches) == 1:
        return matches[0]
    if not matches:
        raise SystemExit(f"找不到待办：{key}")
    raise SystemExit("匹配到多条，请写完整 id：" + ", ".join(str(it.get("id")) for it in matches))


def status_of(item, today):
    if item.get("done"):
        return "done", None
    due = item.get("due")
    if not due:
        return "someday", None
    days = (date.fromisoformat(due) - today).days
    if days < 0:
        return "overdue", days
    if days == 0:
        return "today", 0
    return "upcoming", days


def fmt(item, today):
    status, days = status_of(item, today)
    mark = "[✓]" if item.get("done") else "[ ]"
    when = item.get("due") or "-------"
    extra = ""
    if status == "overdue":
        extra = f"（逾期 {-days} 天）"
    elif status == "today":
        extra = "（今天）"
    elif item.get("remind_on"):
        extra = f"（{item['remind_on']} 提醒）"
    title = item.get("title", "")
    note = f"  // {item['note']}" if item.get("note") else ""
    return f"{mark} {item.get('id')}  {when}  {title}{extra}{note}"


def cmd_list(data, args, today):
    items = data["items"]
    order = {"overdue": 0, "today": 1, "upcoming": 2, "someday": 3, "done": 4}
    items = sorted(items, key=lambda it: (it.get("done", False), order[status_of(it, today)[0]],
                                          it.get("due") or "9999", it.get("id", "")))
    if args.all:
        for it in items:
            print(fmt(it, today))
        return
    opens = [it for it in items if not it.get("done")]
    dones = [it for it in items if it.get("done")]
    for it in opens:
        print(fmt(it, today))
    if dones:
        print(f"-- 已完成 {len(dones)} 条（--all 查看）")
    if not opens and not dones:
        print("（暂无待办）")


def cmd_add(data, args, today):
    title = args.title.strip()
    if not title:
        raise SystemExit("标题不能为空")
    item = {
        "id": next_id(data, today),
        "title": title,
        "note": (args.note or "").strip(),
        "due": check_day(args.due),
        "remind_on": check_day(args.remind),
        "done": False,
        "created_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "done_at": None,
    }
    data["items"].append(item)
    print("已添加：" + fmt(item, today))


def cmd_done(data, args, today):
    item = find(data, args.key)
    item["done"] = True
    item["done_at"] = datetime.now().astimezone().isoformat(timespec="seconds")
    print("已完成：" + fmt(item, today))


def cmd_reopen(data, args, today):
    item = find(data, args.key)
    item["done"] = False
    item["done_at"] = None
    print("已重开：" + fmt(item, today))


def cmd_edit(data, args, today):
    item = find(data, args.key)
    if args.title is not None:
        item["title"] = args.title.strip() or item["title"]
    if args.note is not None:
        item["note"] = args.note.strip()
    if args.due is not None:
        item["due"] = check_day(args.due)
    if args.remind is not None:
        item["remind_on"] = check_day(args.remind)
    print("已修改：" + fmt(item, today))


def cmd_rm(data, args, today):
    item = find(data, args.key)
    data["items"] = [it for it in data["items"] if it is not item]
    print("已删除：" + fmt(item, today))


def main():
    try:
        getattr(sys.stdout, "reconfigure", lambda **_: None)(encoding="utf-8")
    except Exception:
        pass
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("list", help="列出待办")
    p.add_argument("--all", action="store_true")

    p = sub.add_parser("add", help="新增待办")
    p.add_argument("title")
    p.add_argument("--due", help="截止/要做日期 YYYY-MM-DD")
    p.add_argument("--remind", help="提醒日 YYYY-MM-DD（当天早安带上）")
    p.add_argument("--note", default="")
    p.add_argument("--push", action="store_true")

    for name, func, help_text in (
        ("done", cmd_done, "标记完成"),
        ("reopen", cmd_reopen, "重新打开"),
        ("rm", cmd_rm, "删除"),
    ):
        p = sub.add_parser(name, help=help_text)
        p.add_argument("key")
        p.add_argument("--push", action="store_true")

    p = sub.add_parser("edit", help="修改待办")
    p.add_argument("key")
    p.add_argument("--title")
    p.add_argument("--due")
    p.add_argument("--remind")
    p.add_argument("--note")
    p.add_argument("--push", action="store_true")

    args = parser.parse_args()
    today = date.today()
    data = load()
    handler = {"list": cmd_list, "add": cmd_add, "done": cmd_done, "reopen": cmd_reopen, "edit": cmd_edit, "rm": cmd_rm}[args.cmd]
    handler(data, args, today)
    if args.cmd != "list":
        save(data)
        print(f"已写入 {TODOS}")
        if getattr(args, "push", False):
            res = subprocess.run([sys.executable, str(ROOT / "scripts" / "sync_data.py"), "--push"], cwd=ROOT)
            if res.returncode:
                raise SystemExit(res.returncode)
    return 0


if __name__ == "__main__":
    sys.exit(main())
