"""Make sure Leegoal's latest hub.json actually reaches GitHub Pages.

The "Deploy Leegoal Pages" workflow occasionally fails at actions/deploy-pages
with `No artifacts named "github-pages"` even though the upload step succeeded
(seen on 2026-12-15 and 2026-12-17). A plain rerun fails the same way, but a
fresh workflow_dispatch run deploys fine. This script runs right after
`sync_data.py --push` (called by the 08:30 cron):

1. find the Deploy Leegoal Pages run for the current HEAD commit and wait for it;
2. if it failed (or no run shows up), dispatch deploy-pages.yml on main via API;
3. wait for the dispatched run to succeed, then confirm the live hub.json
   matches the local news.latest_date;
4. exit 1 with a message when the site still is not up to date.
"""

import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = "charleslee41888-prog/leegoal-app"
WORKFLOW = "deploy-pages.yml"
LIVE_HUB = "https://charleslee41888-prog.github.io/leegoal-app/data/hub.json"
API = f"https://api.github.com/repos/{REPO}"
# The WindowsApps-bundled git can deny CreateProcess from a service/cron env; prefer the installed one.
GIT = "C:/Program Files/Git/cmd/git.exe"


def git_exe():
    return GIT if os.path.isfile(GIT) else "git"


def run(cmd, **kw):
    return subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, **kw)


def head_sha():
    return run([git_exe(), "rev-parse", "HEAD"]).stdout.strip()


def github_token():
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"}
    r = run(
        [git_exe(), "-c", "credential.helper=", "-c", "credential.helper=manager", "credential", "fill"],
        input=f"protocol=https\nhost=github.com\npath={REPO}.git\n\n",
        env=env,
    )
    for line in r.stdout.splitlines():
        if line.startswith("password="):
            return line.split("=", 1)[1].strip()
    return ""


def api(method, path, tok, body=None):
    req = urllib.request.Request(
        API + path,
        method=method,
        headers={
            "Authorization": f"Bearer {tok}",
            "Accept": "application/vnd.github+json",
            "Content-Type": "application/json",
            "User-Agent": "leegoal-pages-watchdog",
        },
        data=json.dumps(body).encode("utf-8") if body is not None else None,
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        raw = resp.read()
        return resp.status, (json.loads(raw) if raw else None)


def find_run(tok, sha):
    _, data = api("GET", f"/actions/workflows/{WORKFLOW}/runs?per_page=10", tok)
    for item in (data or {}).get("workflow_runs", []):
        if item.get("head_sha") == sha:
            return item
    return None


def wait_for_run(tok, sha, timeout):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            item = find_run(tok, sha)
        except Exception as exc:  # network hiccup: keep waiting
            print(f"pages_watchdog: run lookup failed: {exc}")
            item = None
        if item and item.get("status") == "completed":
            return item
        time.sleep(10)
    return None


def live_latest_date():
    req = urllib.request.Request(LIVE_HUB + f"?t={int(time.time())}", headers={"User-Agent": "leegoal-pages-watchdog"})
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.loads(resp.read())["news"]["latest_date"]


def main():
    try:
        getattr(sys.stdout, "reconfigure", lambda **_: None)(encoding="utf-8")
    except Exception:
        pass
    local = json.loads((ROOT / "web/data/hub.json").read_text(encoding="utf-8"))
    want = local["news"]["latest_date"]
    tok = github_token()
    if not tok:
        print("pages_watchdog: no GitHub token in credential manager", file=sys.stderr)
        return 1
    sha = head_sha()
    item = wait_for_run(tok, sha, 75)
    if item is None or item.get("conclusion") != "success":
        state = item.get("conclusion") if item else "no run found"
        print(f"pages_watchdog: deploy run for {sha[:7]} = {state}; dispatching a fresh run")
        api("POST", f"/actions/workflows/{WORKFLOW}/dispatches", tok, {"ref": "main"})
        time.sleep(20)
        item = wait_for_run(tok, sha, 110)
        if item is None or item.get("conclusion") != "success":
            state = item.get("conclusion") if item else "no run found"
            print(f"pages_watchdog: dispatched deploy run = {state}", file=sys.stderr)
            return 1
    live = None
    for _ in range(6):
        try:
            live = live_latest_date()
        except Exception as exc:
            print(f"pages_watchdog: live hub fetch failed: {exc}")
        if live == want:
            print(f"pages_watchdog: live hub is at {want}, OK")
            return 0
        time.sleep(8)
    print(f"pages_watchdog: live hub still at {live}, expected {want}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
