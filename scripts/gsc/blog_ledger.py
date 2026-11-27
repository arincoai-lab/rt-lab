"""ブログ企画台帳（content-hub/rt-lab-blog.md）の「公開台帳」の数字を埋める。

台帳の決まり「同じ記事は記入日を変えて行を追加していく」に従う:
- 数字が空の行は埋める（表示回数・クリック・掲載順位・記入日の4列だけ）
- 最新の行の記入日から28日以上たった記事は、行を1つ足す
- それ以外は何もしない。ほかの節・行・列は1文字も変えない

実行: python3 scripts/gsc/blog_ledger.py <snapshot.json> [--ledger PATH] [--date YYYY-MM-DD]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import pathlib
import re
import sys

SECTION = "## 公開台帳"
COLS = ["記事", "slug", "公開日", "誘導先ツール", "表示回数", "クリック", "掲載順位", "記入日"]
APPEND_AFTER_DAYS = 28
DEFAULT_LEDGER = pathlib.Path.home() / "Documents/Claude/Projects/content-hub/rt-lab-blog.md"


def _cells(line: str) -> list[str]:
    return [c.strip() for c in line.strip().strip("|").split("|")]


def _line(cells: list[str]) -> str:
    return "| " + " | ".join(cells) + " |"


def _values(pages: dict, slug: str, today: dt.date) -> list[str]:
    p = pages.get(f"/blog/{slug}/")
    if not p:
        return ["0", "0", "—", str(today)]
    return [str(p["impressions"]), str(p["clicks"]), f"{p['position']:.1f}", str(today)]


def update_public_table(md: str, pages: dict[str, dict], today: dt.date) -> str:
    lines = md.split("\n")
    try:
        start = next(i for i, ln in enumerate(lines) if ln.startswith(SECTION))
    except StopIteration:
        return md
    rows = []  # (行番号, cells)
    i = start + 1
    while i < len(lines) and not lines[i].startswith("|"):
        i += 1
    header = i
    i += 2  # 見出し行と区切り行を飛ばす
    while i < len(lines) and lines[i].startswith("|"):
        rows.append((i, _cells(lines[i])))
        i += 1
    if header >= len(lines) or _cells(lines[header]) != COLS:
        return md
    last_table_line = i - 1
    latest: dict[str, tuple[int, list[str]]] = {}
    for idx, cells in rows:
        latest[cells[1]] = (idx, cells)
    appended = []
    for slug, (idx, cells) in latest.items():
        if not cells[4] and not cells[7]:
            lines[idx] = _line(cells[:4] + _values(pages, slug, today))
            continue
        m = re.match(r"\d{4}-\d{2}-\d{2}", cells[7])
        if m and (today - dt.date.fromisoformat(m.group(0))).days >= APPEND_AFTER_DAYS:
            appended.append(_line(cells[:4] + _values(pages, slug, today)))
    lines[last_table_line + 1:last_table_line + 1] = appended
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
    ap = argparse.ArgumentParser()
    ap.add_argument("snapshot")
    ap.add_argument("--ledger", type=pathlib.Path, default=DEFAULT_LEDGER)
    ap.add_argument("--date", type=dt.date.fromisoformat, default=dt.date.today())
    args = ap.parse_args(argv)
    snap = json.loads(pathlib.Path(args.snapshot).read_text())
    if snap.get("meta", {}).get("incomplete"):
        print("snapshot に欠けがあるため更新しない")
        return 2
    pages = {r["page"]: r for r in snap.get("pages_cur28", [])}
    before = args.ledger.read_text()
    after = update_public_table(before, pages, args.date)
    if after != before:
        args.ledger.write_text(after)
    print(json.dumps({"ledger": str(args.ledger), "changed": after != before}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
