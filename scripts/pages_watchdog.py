"""Make sure Leegoal's latest hub.json actually reaches GitHub Pages.

The "Deploy Leegoal Pages" workflow occasionally fails at actions/deploy-pages
with `No artifacts named "github-pages"` even though the upload step succeeded
(seen on 2026-12-15 and 2026-12-17). A plain rerun fails the same way, but a
fresh workflow_dispatch run deploys fine. This script runs right after
`sync_data.py --push` (called by the 08:30 cron):

1. find the Deploy Leegoal Pages run for the current HEAD commit and wait for it;
2. if it failed, or the live hub.json is still stale, dispatch deploy-pages.yml
   on main via the API (up to two attempts) and wait for the new run;
3. confirm the live hub.json's generated_at matches the local one;
4. exit 1 with a message when the site still is not up to date.

`--force` skips step 1 and dispatches immediately (for testing).
"""

import argparse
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


def wait_for_run(tok, sha, timeout, exclude_id=None):
    """Wait for the newest completed run for sha; ignore the run with exclude_id."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            item = find_run(tok, sha)
        except Exception as exc:  # network hiccup: keep waiting
            print(f"pages_watchdog: run lookup failed: {exc}")
            item = None
        if item and item.get("id") != exclude_id and item.get("status") == "completed":
            return item
        time.sleep(10)
    return None


def live_hub():
    req = urllib.request.Request(LIVE_HUB + f"?t={int(time.time())}", headers={"User-Agent": "leegoal-pages-watchdog"})
    with urllib.request.urlopen(req, timeout=25) as resp:
        data = json.loads(resp.read())
    return data.get("generated_at"), (data.get("news") or {}).get("latest_date")


def live_matches(want_gen, want_date, tries=6, pause=8):
    gen = None
    for _ in range(tries):
        try:
            gen, date = live_hub()
        except Exception as exc:
            print(f"pages_watchdog: live hub fetch failed: {exc}")
            gen, date = None, None
        if want_gen and gen == want_gen:
            return True
        if not want_gen and date == want_date:
            return True
        time.sleep(pause)
    print(f"pages_watchdog: live hub generated_at={gen}, expected {want_gen} (date {want_date})")
    return False


def main():
    try:
        getattr(sys.stdout, "reconfigure", lambda **_: None)(encoding="utf-8")
    except Exception:
        pass
    parser = argparse.ArgumentParser()
    parser.add_argument("--force", action="store_true", help="dispatch a deploy immediately, skip the run check")
    args = parser.parse_args()

    local = json.loads((ROOT / "web/data/hub.json").read_text(encoding="utf-8"))
    want_gen = local.get("generated_at")
    want_date = local["news"]["latest_date"]
    tok = github_token()
    if not tok:
        print("pages_watchdog: no GitHub token in credential manager", file=sys.stderr)
        return 1
    sha = head_sha()

    item = None
    if not args.force:
        item = wait_for_run(tok, sha, 60)
        if item is not None and item.get("conclusion") == "success":
            if live_matches(want_gen, want_date):
                print(f"pages_watchdog: deploy ok and live hub is current ({want_date}), no action needed")
                return 0
            print("pages_watchdog: deploy run says success but live hub is stale; dispatching a fresh deploy")
        else:
            state = item.get("conclusion") if item else "no run found"
            print(f"pages_watchdog: deploy run for {sha[:7]} = {state}; dispatching a fresh deploy")

    last_id = item.get("id") if item else None
    for attempt in (1, 2):
        try:
            api("POST", f"/actions/workflows/{WORKFLOW}/dispatches", tok, {"ref": "main"})
        except Exception as exc:
            print(f"pages_watchdog: dispatch attempt {attempt} request failed: {exc}", file=sys.stderr)
            time.sleep(10)
            continue
        time.sleep(15)
        new_run = wait_for_run(tok, sha, 110, exclude_id=last_id)
        state = new_run.get("conclusion") if new_run else "no new run found"
        if new_run:
            last_id = new_run.get("id")
        print(f"pages_watchdog: dispatch attempt {attempt} -> {state}")
        if new_run is not None and new_run.get("conclusion") == "success":
            if live_matches(want_gen, want_date):
                print(f"pages_watchdog: live hub is current ({want_date}), OK")
                return 0
            print("pages_watchdog: dispatched run succeeded but live hub still stale; retrying")
    print(f"pages_watchdog: gave up, live hub still not at {want_date}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
