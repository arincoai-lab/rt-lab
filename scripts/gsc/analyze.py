"""直しどころの規則（R1〜R4）と週次報告。数字だけで決め、毎回同じ結果になる。

実行: python3 scripts/gsc/analyze.py <snapshot.json> [--titles titles.json] [--frozen /a/,/b/]
      python3 scripts/gsc/analyze.py --collect-titles <rt-lab のルート> > titles.json
標準出力に候補の JSON。snapshot が欠けありなら終了コード 2（候補なし）。
しきい値は仮の値（設計 §7）。4週回したあとに1回だけ見直す。
"""
from __future__ import annotations

import argparse
import html
import json
import pathlib
import re
import statistics
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from pages import normalize_page  # noqa: E402

R1_MIN_IMPRESSIONS = 200
R1_CTR_RATIO = 0.5
R2_POSITION = (8.0, 20.0)
R2_MIN_IMPRESSIONS = 100
R3_MIN_PREV_IMPRESSIONS = 200
R3_DROP = 0.30
R4_MIN_IMPRESSIONS = 30
R4_POSITION = 20.0
MEDIAN_MIN_IMPRESSIONS = 50
LOW_IMPRESSIONS = R2_MIN_IMPRESSIONS
REPORT_TOP = 5


def bucket(position: float) -> str:
    if position <= 3:
        return "1-3"
    if position <= 7:
        return "4-7"
    if position <= 12:
        return "8-12"
    if position <= 20:
        return "13-20"
    return "21+"


def bucket_medians(pages: list[dict]) -> dict[str, float]:
    groups: dict[str, list[float]] = {}
    for p in pages:
        if p["impressions"] >= MEDIAN_MIN_IMPRESSIONS:
            groups.setdefault(bucket(p["position"]), []).append(p["clicks"] / p["impressions"])
    return {k: statistics.median(v) for k, v in groups.items()}


def _tokens(query: str) -> list[str]:
    return [t for t in re.split(r"\s+", query.strip().lower()) if len(t) >= 2]


def _top_queries(qp_rows: list[dict], page: str, n: int = 3) -> list[dict]:
    rows = sorted((r for r in qp_rows if r["page"] == page), key=lambda r: -r["impressions"])[:n]
    return [{"query": r["keys"][0], "impressions": r["impressions"], "clicks": r["clicks"],
             "position": r["position"]} for r in rows]


def _cand(p: dict, kind: str, gain: float, qp: list[dict]) -> dict:
    return {"page": p["page"], "kind": kind, "impressions": p["impressions"], "clicks": p["clicks"],
            "ctr": p["clicks"] / p["impressions"] if p["impressions"] else 0.0,
            "position": p["position"], "expected_gain": round(gain, 1), "top_queries": _top_queries(qp, p["page"])}


def find_candidates(snapshot: dict, frozen_pages: set[str], titles: dict[str, dict]) -> dict:
    days = snapshot.get("totals_daily", [])
    total_clicks = sum(r["clicks"] for r in days)
    q_clicks = sum(r["clicks"] for r in snapshot.get("queries_cur28", []))
    cur = snapshot.get("pages_cur28", [])
    out = {"r1": [], "r2": [], "r3": [], "r4": [],
           "excluded": {"low_impressions": sum(1 for p in cur if p["impressions"] < LOW_IMPRESSIONS),
                        "frozen": sum(1 for p in cur if p["page"] in frozen_pages)},
           "coverage": q_clicks / total_clicks if total_clicks else 0.0,
           "medians": {}}
    if snapshot.get("meta", {}).get("incomplete"):
        return out
    med = bucket_medians(cur)
    out["medians"] = med
    qp = snapshot.get("query_page_cur28", [])
    prev = {p["page"]: p for p in snapshot.get("pages_prev28", [])}
    for p in cur:
        if p["page"] in frozen_pages or not p["impressions"]:
            continue
        ctr = p["clicks"] / p["impressions"]
        m = med.get(bucket(p["position"]))
        if p["impressions"] >= R1_MIN_IMPRESSIONS and m is not None and ctr < m * R1_CTR_RATIO:
            out["r1"].append(_cand(p, "R1", p["impressions"] * (m - ctr), qp))
        if R2_POSITION[0] <= p["position"] <= R2_POSITION[1] and p["impressions"] >= R2_MIN_IMPRESSIONS:
            target = med.get("4-7", ctr)
            out["r2"].append(_cand(p, "R2", max(0.0, p["impressions"] * (target - ctr)), qp))
        b = prev.get(p["page"])
        if b and b["impressions"] >= R3_MIN_PREV_IMPRESSIONS and (
                (b["clicks"] > 0 and p["clicks"] <= b["clicks"] * (1 - R3_DROP))
                or p["impressions"] <= b["impressions"] * (1 - R3_DROP)):
            c = _cand(p, "R3", b["clicks"] - p["clicks"], qp)
            c["prev"] = {"clicks": b["clicks"], "impressions": b["impressions"], "position": b["position"]}
            out["r3"].append(c)
    cur_pages = {p["page"] for p in cur}
    for page, b in prev.items():  # 検索結果から消えたページ（前はあって今はない）
        if page in cur_pages or page in frozen_pages or b["impressions"] < R3_MIN_PREV_IMPRESSIONS:
            continue
        gone = {"page": page, "clicks": 0, "impressions": 0, "position": b["position"]}
        c = _cand(gone, "R3", b["clicks"], qp)
        c["prev"] = {"clicks": b["clicks"], "impressions": b["impressions"], "position": b["position"]}
        c["missing"] = True
        out["r3"].append(c)
    for k in ("r1", "r2", "r3"):
        out[k].sort(key=lambda c: -c["expected_gain"])
    for q in snapshot.get("queries_cur28", []):
        if q["impressions"] < R4_MIN_IMPRESSIONS:
            continue
        text = q["keys"][0]
        landing = max((r for r in qp if r["keys"][0] == text), key=lambda r: r["impressions"], default=None)
        title = (titles.get(landing["page"], {}).get("title", "") if landing else "").lower()
        missing = bool(landing) and not all(t in title for t in _tokens(text))
        if q["position"] > R4_POSITION or missing:
            out["r4"].append({"query": text, "impressions": q["impressions"], "clicks": q["clicks"],
                              "position": q["position"], "landing": landing["page"] if landing else None})
    out["r4"].sort(key=lambda r: -r["impressions"])
    return out


def _cell(s) -> str:
    return str(s).replace("|", "\\|").replace("\r", " ").replace("\n", " ")


def _totals(rows: list[dict]) -> tuple[int, int]:
    return sum(r["clicks"] for r in rows), sum(r["impressions"] for r in rows)


def render_report(snapshot: dict, cands: dict, verdicts: list[dict]) -> str:
    meta = snapshot.get("meta", {})
    w = meta.get("windows", {}).get("cur28", ["?", "?"])
    lines = [f"# RT-Lab 検索の点検（{w[0]}〜{w[1]}）", ""]
    if meta.get("incomplete"):
        lines += ["**データが欠けているため、今週は直す案を出しません。**", ""]
        lines += [f"- {_cell(p)}" for p in meta.get("problems", [])]
        return "\n".join(lines) + "\n"
    c, i = _totals(snapshot.get("totals_daily", []))
    pc, pi = _totals(snapshot.get("pages_prev28", []))
    pos = (sum(r["position"] * r["impressions"] for r in snapshot.get("totals_daily", [])) / i) if i else 0
    diff = f"（前の28日のページ別合計比 {(c - pc) / pc:+.0%}）" if pc else ""
    lines += [f"クリック {c:,}{diff}・表示 {i:,}・CTR {c / i if i else 0:.1%}・平均順位 {pos:.1f}", ""]
    lines += ["## 判定（直したページ）", ""]
    if verdicts:
        lines += [f"- #{v['number']} {_cell(v['page'])}（{v['kind']}）→ **{v['verdict']}**：{_cell(v['reason'])}"
                  for v in verdicts]
    else:
        lines.append("- 今週判定するものはありません")
    labels = {"r1": "R1 表示されるのにクリックされない（題名・説明文）",
              "r2": "R2 あと少しで上位（中身を足す）",
              "r3": "R3 落ちている（原因を調べる）"}
    med = cands.get("medians", {})
    for k, label in labels.items():
        lines += ["", f"## {label}", ""]
        if not cands[k]:
            lines.append("- なし")
            continue
        lines += ["| ページ | 表示 | クリック | CTR | 順位 | 順位帯の中央値 | 見込み | 主な検索語 |", "|---|---|---|---|---|---|---|---|"]
        for x in cands[k][:REPORT_TOP]:
            m = med.get(bucket(x["position"]))
            tq = "、".join(_cell(q["query"]) for q in x["top_queries"]) or "（伏せられている）"
            lines.append(f"| {_cell(x['page'])} | {x['impressions']:,} | {x['clicks']} | {x['ctr']:.1%} | "
                         f"{x['position']:.1f} | {'' if m is None else f'{m:.1%}'} | {x['expected_gain']} | {tq} |")
    lines += ["", "## GSC からの需要（scout に渡す・未検証）", ""]
    if cands["r4"]:
        lines += ["| 検索語 | 表示 | クリック | 順位 | 出ているページ |", "|---|---|---|---|---|"]
        lines += [f"| {_cell(q['query'])} | {q['impressions']} | {q['clicks']} | {q['position']:.1f} | "
                  f"{_cell(q['landing'] or '（不明）')} |" for q in cands["r4"]]
    else:
        lines.append("- なし")
    ex = cands["excluded"]
    lines += ["", f"見えている検索語: クリックの {cands['coverage']:.0%}／除外したページ "
                  f"{ex['low_impressions']}（表示 {LOW_IMPRESSIONS} 未満）＋判定中 {ex['frozen']}／欠けの検査: OK"]
    return "\n".join(lines) + "\n"


_TITLE = re.compile(r"<title>(.*?)</title>", re.S | re.I)
_DESC = re.compile(r'<meta\s+name="description"\s+content="(.*?)"', re.S | re.I)


def collect_titles(repo_root: pathlib.Path) -> dict[str, dict]:
    out = {}
    for f in sorted(repo_root.glob("**/index.html")):
        rel = f.relative_to(repo_root).as_posix()
        if rel.startswith((".", "_site/", "scripts/", "test-data/")) or "/." in rel:
            continue
        text = f.read_text(errors="ignore")
        t, d = _TITLE.search(text), _DESC.search(text)
        out[normalize_page(rel)] = {"title": html.unescape(t.group(1).strip()) if t else "",
                                    "description": html.unescape(d.group(1).strip()) if d else ""}
    return out


def main(argv: list[str] | None = None) -> int:
    import client
    ap = argparse.ArgumentParser()
    ap.add_argument("snapshot", nargs="?")
    ap.add_argument("--titles")
    ap.add_argument("--frozen", default="")
    ap.add_argument("--collect-titles", metavar="ROOT")
    ap.add_argument("--no-git", action="store_true", help="28日以内にコミットのあったページを外さない")
    args = ap.parse_args(argv)
    if args.collect_titles:
        print(json.dumps(collect_titles(pathlib.Path(args.collect_titles)), ensure_ascii=False, indent=1))
        return 0
    snap = json.loads(pathlib.Path(args.snapshot).read_text())
    titles = json.loads(pathlib.Path(args.titles).read_text()) if args.titles else {}
    import datetime as dt
    import ledger
    repo = str(pathlib.Path(__file__).resolve().parents[2])
    run_date = dt.date.fromisoformat(snap["meta"]["run_date"])
    ledger_path = client.data_dir() / "改善台帳.md"
    ledger.ensure_ledger(ledger_path)
    verdicts = [] if snap.get("meta", {}).get("incomplete") else ledger.apply_results(
        ledger_path, snap.get("page_windows", []),
        touched_fn=lambda a, b: ledger.touched_pages(a, b, cwd=repo))
    frozen = {normalize_page(p) for p in args.frozen.split(",") if p.strip()}
    frozen |= {normalize_page(r["ページ"]) for r in ledger.read_ledger(ledger_path) if not r["判定"]}
    if not args.no_git:
        frozen |= ledger.touched_pages(run_date - dt.timedelta(days=28), run_date, cwd=repo)
    cands = find_candidates(snap, frozen, titles)
    report_dir = client.data_dir() / "reports"
    report_dir.mkdir(parents=True, exist_ok=True)
    path = report_dir / f"{snap['meta']['run_date']}.md"
    path.write_text(render_report(snap, cands, verdicts))
    print(json.dumps({"report": str(path), **{k: cands[k] for k in ("r1", "r2", "r3", "r4")},
                      "coverage": cands["coverage"], "excluded": cands["excluded"]}, ensure_ascii=False))
    return 2 if snap.get("meta", {}).get("incomplete") else 0


if __name__ == "__main__":
    sys.exit(main())
