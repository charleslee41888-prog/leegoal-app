"""Fetch and cache real article cover images for Leegoal news cards (stdlib only)."""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import re
import sys
import urllib.parse
import urllib.request
from collections import Counter
from datetime import date, datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_NEWS = Path("C:/Users/lihaoran/HermesSpaces/muse-daily-space/data/news.json")
DEFAULT_CACHE = ROOT / "data/news_covers.json"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}

BAD_IMG_RE = re.compile(
    r"(logo|avatar|icon|favicon|qrcode|qr_|wx_share|share_img|change_logo|"
    r"default|placeholder|blank|spacer|loading|emoji|banner|toparr|button|"
    r"/uploads/event/|watermark|badge|ad_|_small\.|\.svg(\?|$)|\.ico(\?|$)|\.gif(\?|$))",
    re.I,
)
META_OG_RE = re.compile(
    r'<meta[^>]+(?:property|name)=["\'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["\'][^>]+content=["\']([^"\']+)["\']'
    r'|<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["\']',
    re.I,
)
JSON_LD_IMG_RE = re.compile(r'"image"\s*:\s*(?:"([^"]+)"|\[\s*"([^"]+)")', re.I)
IMG_TAG_RE = re.compile(r'<img[^>]+(?:data-original|data-src|src)=["\']([^"\']+)["\']', re.I)
TMT_COVER_RE = re.compile(
    r'https?://images\.tmtpost\.com/uploads/images/20\d{2}/\d{2}/[^"\'\\<>]+(?:\.webp|\.jpg|\.jpeg|\.png)(?:\?[^"\'\\<>]*)?',
    re.I,
)


def normalize_img_url(page_url: str, raw: str) -> str:
    raw = (raw or "").strip().replace(r"\/", "/").replace("&amp;", "&")
    if not raw or raw.startswith(("data:", "blob:", "javascript:")):
        return ""
    if raw.startswith("//"):
        raw = "https:" + raw
    full = urllib.parse.urljoin(page_url, raw)
    parts = urllib.parse.urlsplit(full)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return ""
    if BAD_IMG_RE.search(full):
        return ""
    return full


def strip_query(url: str) -> str:
    parts = urllib.parse.urlsplit(url)
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, parts.path, "", ""))


def extract_body_slice(page_url: str, html: str) -> str:
    host = (urllib.parse.urlsplit(page_url).hostname or "").lower()
    if "chinanews" in host:
        idx = html.find("left_zw")
        if idx != -1:
            return html[idx:idx + 8000]
    if "ithome" in host:
        idx = html.find('class="post_content"')
        if idx == -1:
            idx = html.find("paragraph")
        if idx != -1:
            return html[idx:idx + 8000]
    m = re.search(r"<article\b[^>]*>(.*?)</article>", html, re.I | re.S)
    if m:
        return m.group(1)[:15000]
    return ""


def extract_candidates(page_url: str, html: str) -> list[str]:
    host = (urllib.parse.urlsplit(page_url).hostname or "").lower()
    cands: list[str] = []

    def add(raw: str) -> None:
        norm = normalize_img_url(page_url, raw)
        if norm and norm not in cands:
            cands.append(norm)

    # 1. TMTPost exact article cover pattern (webp/hash uploads inside article)
    if "tmtpost" in host:
        for m in TMT_COVER_RE.finditer(html):
            u = m.group(0)
            if ".webp" in u.lower() or re.search(r"_[0-9]{8,}\.", u):
                add(u)
        for m in TMT_COVER_RE.finditer(html):
            add(m.group(0))

    # 2. Precise article body images
    body = extract_body_slice(page_url, html)
    if body:
        for m in IMG_TAG_RE.finditer(body):
            add(m.group(1))

    # 3. JSON-LD image
    for m in JSON_LD_IMG_RE.finditer(html):
        add(m.group(1) or m.group(2) or "")

    # 4. og:image / twitter:image (still filtered through BAD_IMG_RE + cross-article dedup)
    for m in META_OG_RE.finditer(html):
        add(m.group(1) or m.group(2) or "")

    # 5. Fallback: any image in current year path
    if not cands:
        for m in IMG_TAG_RE.finditer(html):
            u = m.group(1)
            if re.search(r"/202[5-9]/", u):
                add(u)

    return cands[:12]


def fetch_page_candidates(url: str, timeout: int = 8) -> list[str]:
    try:
        req = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            ctype = (resp.headers.get("Content-Type") or "").lower()
            if "html" not in ctype and "xml" not in ctype and ctype:
                return []
            raw = resp.read(350_000)
            html = raw.decode("utf-8", errors="ignore")
            return extract_candidates(url, html)
    except Exception:
        return []


def load_cache(path: Path) -> dict[str, str]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        if isinstance(data, dict):
            return {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, str)}
    except Exception:
        pass
    return {}


def save_cache(path: Path, cache: dict[str, str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(cache, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def fetch_covers_for_items(
    items: list[dict],
    cache_path: Path = DEFAULT_CACHE,
    *,
    refresh: bool = False,
    max_items: int = 40,
    timeout: int = 8,
) -> dict[str, str]:
    cache = load_cache(cache_path)
    pending: list[str] = []
    seen_urls: set[str] = set()
    for item in items:
        url = (item.get("source_url") or "").strip()
        if not url or url in seen_urls or item.get("cover_url"):
            continue
        seen_urls.add(url)
        if refresh or url not in cache:
            pending.append(url)
    pending = pending[:max_items]
    if not pending:
        return cache

    cand_map: dict[str, list[str]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futures = {pool.submit(fetch_page_candidates, url, timeout): url for url in pending}
        for fut in concurrent.futures.as_completed(futures):
            url = futures[fut]
            try:
                cand_map[url] = fut.result()
            except Exception:
                cand_map[url] = []

    # Cross-article banner deduplication per domain: discard any image appearing in >=2 articles
    domain_base_counts: dict[str, Counter[str]] = {}
    for url, cands in cand_map.items():
        dom = (urllib.parse.urlsplit(url).hostname or "").lower()
        counter = domain_base_counts.setdefault(dom, Counter())
        for base in {strip_query(c) for c in cands}:
            counter[base] += 1

    # Also penalize any URL already reused in cache
    existing_base_counts = Counter(strip_query(v) for v in cache.values() if v)

    for url in pending:
        dom = (urllib.parse.urlsplit(url).hostname or "").lower()
        cands = cand_map.get(url, [])
        chosen = ""
        for c in cands:
            base = strip_query(c)
            if domain_base_counts.get(dom, Counter())[base] >= 2:
                continue
            if existing_base_counts[base] >= 1 and base not in {strip_query(cache.get(url, ""))}:
                continue
            # Prefer clean URL without overly tall resize tricks, keep original query for CDNs that need it
            chosen = c
            existing_base_counts[base] += 1
            break
        cache[url] = chosen

    save_cache(cache_path, cache)
    return cache


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--news", type=Path, default=DEFAULT_NEWS)
    parser.add_argument("--cache", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--refresh", action="store_true", help="Re-fetch covers even if cached")
    parser.add_argument("--days", type=int, default=7, help="Only scan articles from the last N days")
    args = parser.parse_args()

    data = json.loads(args.news.read_text(encoding="utf-8-sig"))
    items = data.get("items", [])
    items = sorted(items, key=lambda x: x.get("date", ""), reverse=True)
    if args.days > 0 and items:
        try:
            ref = date.fromisoformat(items[0]["date"])
            items = [x for x in items if (ref - date.fromisoformat(x["date"])).days <= args.days]
        except Exception:
            pass

    cache = fetch_covers_for_items(items, args.cache, refresh=args.refresh, max_items=80)
    found = sum(1 for x in items if cache.get(x.get("source_url", "")))
    print(f"Fetched covers ({datetime.now(timezone.utc).isoformat(timespec='seconds')}): {found}/{len(items)} articles have real cover images -> {args.cache}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
