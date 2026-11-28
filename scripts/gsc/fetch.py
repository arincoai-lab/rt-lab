"""週次の取得・保存・欠けの検査。

実行: python3 scripts/gsc/fetch.py [--date YYYY-MM-DD] [--auth]
終了コード: 0 完全／2 欠けあり（保存はする）／3 認証エラー／4 通信・API のエラー
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import client  # noqa: E402
from pages import normalize_page  # noqa: E402

LAG_DAYS = 3
CLICK_TOLERANCE = 0.05
BASE_URL = "https://rt-ai-lab.com"


def windows(run_date: dt.date) -> dict[str, tuple[dt.date, dt.date]]:
    e = run_date - dt.timedelta(days=LAG_DAYS)
    d = dt.timedelta
    return {
        "cur28": (e - d(days=27), e),
        "prev28": (e - d(days=55), e - d(days=28)),
        "cur7": (e - d(days=6), e),
        "prev7": (e - d(days=13), e - d(days=7)),
    }


def merge_page_rows(rows: list[dict], page_index: int) -> list[dict]:
    """同じページの URL のゆれ（#見出しへのジャンプリンクなど）を1行にまとめる。

    クリックは足す。表示と順位は # のない URL の行（`/x/` と `/x/index.html` など）の合計・加重平均を使う
    （#ジャンプリンクは本体の結果と一緒に表示されるので、表示まで足すと CTR が実際より低く出る）。
    # のない行がなければ、表示が最多の行を使う。
    """
    groups: dict[tuple, list[dict]] = {}
    for r in rows:
        keys = list(r["keys"])
        page = normalize_page(keys[page_index])
        keys[page_index] = page
        groups.setdefault(tuple(keys), []).append(r)
    out = []
    for keys, rs in groups.items():
        page = keys[page_index]
        plain = [r for r in rs if "#" not in r["keys"][page_index]] or \
            [max(rs, key=lambda r: r["impressions"])]
        clicks = sum(r["clicks"] for r in rs)
        imps = sum(r["impressions"] for r in plain)
        pos = sum(r["position"] * r["impressions"] for r in plain) / imps if imps else plain[0]["position"]
        out.append({"keys": list(keys), "page": page, "clicks": clicks, "impressions": imps,
                    "ctr": clicks / imps if imps else 0.0, "position": pos,
                    "variant_impressions": sum(r["impressions"] for r in rs) - imps,
                    "urls": [r["keys"][page_index] for r in rs]})
    return out


def _with_page(rows: list[dict], page_index: int) -> list[dict]:
    return merge_page_rows(rows, page_index)


def _sum_row(rows: list[dict]) -> dict:
    clicks = sum(r["clicks"] for r in rows)
    imps = sum(r["impressions"] for r in rows)
    pos = sum(r["position"] * r["impressions"] for r in rows) / imps if imps else None
    return {"clicks": clicks, "impressions": imps, "ctr": clicks / imps if imps else 0.0, "position": pos}


def collect(svc, run_date: dt.date, page_windows: list[dict], query_fn=client.query) -> dict:
    """snapshot を作る。page_windows は改善台帳の判定に要る {page, start, end} の一覧。"""
    w = windows(run_date)
    snap: dict = {
        "meta": {
            "run_date": str(run_date),
            "site": client.SITE,
            "windows": {k: [str(a), str(b)] for k, (a, b) in w.items()},
            "fetched_at": dt.datetime.now().isoformat(timespec="seconds"),
        },
        "totals_daily": query_fn(svc, *w["cur28"], ["date"]),
    }
    for key in ("cur28", "prev28", "cur7", "prev7"):
        snap[f"pages_{key}"] = _with_page(query_fn(svc, *w[key], ["page"]), 0)
    snap["queries_cur28"] = query_fn(svc, *w["cur28"], ["query"])
    snap["query_page_cur28"] = _with_page(query_fn(svc, *w["cur28"], ["query", "page"]), 1)
    out = []
    for pw in page_windows:
        f = [{"dimension": "page", "operator": "equals", "expression": BASE_URL + pw["page"]}]
        rows = query_fn(svc, dt.date.fromisoformat(pw["start"]), dt.date.fromisoformat(pw["end"]),
                        ["date"], filters=f)
        out.append({**pw, **_sum_row(rows)})
    snap["page_windows"] = out
    return snap


def check_complete(snapshot: dict) -> list[str]:
    problems = []
    days = snapshot.get("totals_daily", [])
    if len(days) != 28:
        problems.append(f"日別データが {len(days)} 日分（28日分あるはず）")
    total = sum(r["clicks"] for r in days)
    pages = sum(r["clicks"] for r in snapshot.get("pages_cur28", []))
    if total and abs(pages - total) / total > CLICK_TOLERANCE:
        problems.append(f"ページ別のクリック合計 {pages} が日別の合計 {total} と ±5% 以上ずれている")
    return problems


def save_snapshot(snapshot: dict, root: pathlib.Path) -> pathlib.Path:
    base = root / "snapshots"
    name = snapshot["meta"]["run_date"]
    folder, n = base / name, 2
    while folder.exists():
        folder, n = base / f"{name}-{n}", n + 1
    folder.mkdir(parents=True)
    path = folder / "snapshot.json"
    path.write_text(json.dumps(snapshot, ensure_ascii=False, indent=1))
    return path


def main(argv: list[str] | None = None, page_windows: list[dict] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", type=dt.date.fromisoformat, default=dt.date.today())
    ap.add_argument("--auth", action="store_true", help="ブラウザで同意し直す")
    args = ap.parse_args(argv)
    try:
        creds = client.load_credentials(interactive=args.auth)
        if page_windows is None:
            import ledger
            page_windows = ledger.prepare_windows(client.data_dir() / "改善台帳.md", args.date)
        snap = collect(client.build_service(creds), args.date, page_windows)
    except client.AuthError as e:
        print(str(e))
        return 3
    except Exception as e:  # 通信・API の失敗。無人実行で traceback を出さず、1行で知らせる
        print(f"取得に失敗しました（{type(e).__name__}: {str(e)[:200]}）。次回の実行で取り直せます。")
        return 4
    problems = check_complete(snap)
    snap["meta"]["incomplete"] = bool(problems)
    snap["meta"]["problems"] = problems
    path = save_snapshot(snap, client.data_dir())
    print(json.dumps({"snapshot": str(path), "problems": problems}, ensure_ascii=False))
    return 2 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
