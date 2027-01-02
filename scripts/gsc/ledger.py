"""改善台帳（直したページの記録）と、本番に出てから28日後の判定。

台帳は追記と決まった列の書き換えだけ。行は消さない。
"""
from __future__ import annotations

import datetime as dt
import json
import pathlib
import re
import subprocess
import sys
from zoneinfo import ZoneInfo

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from pages import normalize_page  # noqa: E402

COLUMNS = ["番号", "ページ", "種類", "直した内容", "PR", "本番日", "基準(表示/CTR/順位)", "判定日", "判定", "メモ"]
WRITABLE = {"本番日", "基準(表示/CTR/順位)", "判定日", "判定", "メモ"}
HEADER = "# 改善台帳（RT-Lab 検索の点検）\n\n" \
         "直したページを1行1件で記録する。追記と、本番日・基準・判定日・判定・メモの書き換えだけ。行は消さない。\n\n" \
         "| " + " | ".join(COLUMNS) + " |\n|" + "---|" * len(COLUMNS) + "\n"
REPO = "arincoai-lab/rt-lab"
GSC_TZ = ZoneInfo("America/Los_Angeles")  # Search Console の日付は太平洋時間

MIN_IMPRESSIONS = 200
RATIO = 1.2
POSITION_SHIFT = 3.0
BASE_DAYS = 28
AFTER_OFFSET = 3
AFTER_DAYS = 28
DATA_LAG = 3
TOUCHED_MIN_LINES = 10  # 期間内の変更がこの行数以上なら「中身を変えた」とみなす（関連リンクの追記は1〜7行）
_DIFF_FILE = re.compile(r"^diff --git a/(.+) b/\1$")
_HEAD_TEXT = re.compile(r'^[+-]\s*(?:<title>|<meta\s+name="description")')
_SPLIT = re.compile(r"(?<!\\)\|")


def _cells(line: str) -> list[str]:
    parts = _SPLIT.split(line.strip())[1:-1]
    return [p.strip().replace("\\|", "|") for p in parts]


def _line(row: dict) -> str:
    return "| " + " | ".join(str(row.get(c, "")).replace("|", "\\|").replace("\n", " ") for c in COLUMNS) + " |"


def ensure_ledger(path: pathlib.Path) -> None:
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(HEADER)


def _row_lines(lines: list[str]) -> list[int]:
    return [i for i, ln in enumerate(lines) if ln.startswith("| ") and re.match(r"\|\s*\d+\s*\|", ln)]


def read_ledger(path: pathlib.Path) -> list[dict]:
    lines = path.read_text().splitlines()
    return [dict(zip(COLUMNS, _cells(lines[i]))) for i in _row_lines(lines)]


def append_entry(path: pathlib.Path, entry: dict) -> int:
    ensure_ledger(path)
    rows = read_ledger(path)
    number = max((int(r["番号"]) for r in rows), default=0) + 1
    text = path.read_text()
    if not text.endswith("\n"):
        text += "\n"
    path.write_text(text + _line({**entry, "番号": number}) + "\n")
    return number


def update_cells(path: pathlib.Path, number: int, changes: dict) -> None:
    bad = set(changes) - WRITABLE
    if bad:
        raise ValueError(f"書き換えてよい列ではない: {sorted(bad)}")
    lines = path.read_text().splitlines()
    for i in _row_lines(lines):
        row = dict(zip(COLUMNS, _cells(lines[i])))
        if row["番号"] == str(number):
            lines[i] = _line({**row, **changes})
            path.write_text("\n".join(lines) + "\n")
            return
    raise KeyError(f"台帳に番号 {number} がない")


def deploy_date(pr_number: int, runner=subprocess.run) -> dt.date | None:
    """PR のマージのコミットで最初に成功した deploy の完了日（太平洋時間）。取れなければ None。"""
    try:
        pr = runner(["gh", "pr", "view", str(pr_number), "--repo", REPO, "--json", "mergeCommit,state"],
                    capture_output=True, text=True)
        if pr.returncode != 0:
            return None
        info = json.loads(pr.stdout)
        if info.get("state") != "MERGED" or not info.get("mergeCommit"):
            return None
        sha = info["mergeCommit"]["oid"]
        runs = runner(["gh", "run", "list", "--repo", REPO, "--workflow", "deploy.yml", "--limit", "100",
                       "--json", "headSha,conclusion,updatedAt"], capture_output=True, text=True)
        if runs.returncode != 0:
            return None
        ok = sorted(r["updatedAt"] for r in json.loads(runs.stdout)
                    if r["headSha"] == sha and r["conclusion"] == "success")
    except (OSError, ValueError, KeyError, TypeError):
        return None
    if not ok:
        return None
    t = dt.datetime.fromisoformat(ok[0].replace("Z", "+00:00"))
    return t.astimezone(GSC_TZ).date()


def touched_pages(since: dt.date, until: dt.date, runner=subprocess.run, cwd: str | None = None) -> set[str]:
    """origin/main で、期間中に検索の数字へ響く変更があったページ（`<dir>/index.html` → `/<dir>/`）。

    題名・説明文の変更は1行でも数える。ほかは期間内の変更行数の合計が TOUCHED_MIN_LINES 以上のときだけ数える。
    """
    got = runner(["git", "fetch", "origin", "main"], capture_output=True, text=True, cwd=cwd)
    if got.returncode != 0:
        raise RuntimeError("git fetch に失敗（最新のコミットが分からないので判定しない）")
    # rt-lab はマージコミットで取り込むので、main に入った日（--first-parent）とマージで入った差分（--diff-merges）で見る。
    # 時刻のない --since は「その日の今の時刻」からになり初日を取りこぼすので、00:00:00 を付ける
    res = runner(["git", "log", "origin/main", "--first-parent", "--diff-merges=first-parent",
                  f"--since={since} 00:00:00",
                  f"--until={until} 23:59:59", "--format=", "-p", "-U0", "--no-renames", "--no-color",
                  "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "--", ":(top)*index.html"],
                 capture_output=True, encoding="utf-8", errors="replace", cwd=cwd)
    if res.returncode != 0:
        raise RuntimeError("git log に失敗（コミットの有無が分からないので判定しない）")
    return _changed_pages(res.stdout)


def _changed_pages(diff: str) -> set[str]:
    lines: dict[str, int] = {}
    pages: set[str] = set()
    page, in_hunk, added, deleted = None, False, 0, 0

    def close() -> None:
        if page:  # 1行の書き換えは「-」と「+」の2行で出るので、多いほうを変更行数とする
            lines[page] = lines.get(page, 0) + max(added, deleted)

    for ln in diff.split("\n"):
        if ln.startswith("diff --git "):
            close()
            m = _DIFF_FILE.match(ln)  # 引用符つきのパス（日本語など）は合わないので数えない
            path = m.group(1) if m else ""
            page = normalize_page(path) if path.rsplit("/", 1)[-1] == "index.html" else None
            in_hunk, added, deleted = False, 0, 0
        elif ln.startswith("@@"):
            in_hunk = True
        elif in_hunk and page and ln[:1] in ("+", "-"):
            added += ln[0] == "+"
            deleted += ln[0] == "-"
            if _HEAD_TEXT.match(ln):
                pages.add(page)
    close()
    return pages | {p for p, n in lines.items() if n >= TOUCHED_MIN_LINES}


def _fmt_base(r: dict) -> str:
    pos = "—" if r.get("position") is None else f"{r['position']:.1f}"
    return f"{r['impressions']}/{r['ctr']:.2%}/{pos}"


def _parse_base(s: str) -> dict | None:
    mt = re.match(r"\s*(\d+)/([\d.]+)%/([\d.]+|—)\s*$", s or "")
    if not mt:
        return None
    imps, ctr = int(mt.group(1)), float(mt.group(2)) / 100
    pos = None if mt.group(3) == "—" else float(mt.group(3))
    return {"impressions": imps, "ctr": ctr, "position": pos, "clicks": round(imps * ctr)}


def judge(entry: dict, base: dict, after: dict, touched: bool) -> tuple[str, str]:
    kind = entry.get("kind", entry.get("種類"))
    metric = "ctr" if kind == "R1" else "clicks"
    label = {"ctr": "CTR", "clicks": "クリック"}[metric]
    fmt = (lambda v: f"{v:.1%}") if metric == "ctr" else (lambda v: f"{v}")
    change = f"{label} {fmt(base[metric])}→{fmt(after[metric])}、表示 {base['impressions']}→{after['impressions']}"
    if touched:
        return "判定不能", f"判定期間中に同じページの題名・説明文が変わったか、変更が合計{TOUCHED_MIN_LINES}行以上あった（{change}）"
    if base["impressions"] < MIN_IMPRESSIONS or after["impressions"] < MIN_IMPRESSIONS:
        return "判定不能", f"表示が {MIN_IMPRESSIONS} 未満の期間がある（{change}）"
    # 順位の動きで判定不能にするのは R1 だけ（R2 は順位を上げるための直しなので、順位が動いて当然）
    if kind == "R1" and base["position"] is not None and after["position"] is not None and \
            abs(after["position"] - base["position"]) >= POSITION_SHIFT:
        return "判定不能", f"順位が {base['position']:.1f}→{after['position']:.1f} と ±{POSITION_SHIFT:.0f} 以上動いた（{change}）"
    b, a = base[metric], after[metric]
    effective = a > 0 if b == 0 else a / b >= RATIO
    note = "（R3 は仮の規則: 前の水準に戻ったかではなく、クリック1.2倍で見ている）" if kind == "R3" else ""
    return ("効いた" if effective else "効かない"), change + note


def _num(row: dict) -> int:
    return int(row["番号"])


def prepare_windows(path: pathlib.Path, today: dt.date, deploy_fn=deploy_date) -> list[dict]:
    """本番日を埋め、取得が要る期間（基準・判定）の一覧を返す。"""
    ensure_ledger(path)
    wins = []
    for row in read_ledger(path):
        if row["判定"]:
            continue
        if not row["本番日"]:
            pr = re.sub(r"\D", "", row["PR"])
            d = deploy_fn(int(pr)) if pr else None
            if d is None:
                update_cells(path, _num(row), {"メモ": f"本番日が取れない（PR {row['PR'] or 'なし'}・{today} 時点）"})
                continue
            row["本番日"] = str(d)
            update_cells(path, _num(row), {"本番日": str(d), "判定日": str(d + dt.timedelta(days=AFTER_OFFSET + AFTER_DAYS - 1 + DATA_LAG)), "メモ": ""})
        d = dt.date.fromisoformat(row["本番日"])
        page = normalize_page(row["ページ"])
        if not _parse_base(row["基準(表示/CTR/順位)"]) and d - dt.timedelta(days=1) <= today - dt.timedelta(days=DATA_LAG):
            wins.append({"number": _num(row), "which": "base", "page": page,
                         "start": str(d - dt.timedelta(days=BASE_DAYS)), "end": str(d - dt.timedelta(days=1))})
        a_start, a_end = d + dt.timedelta(days=AFTER_OFFSET), d + dt.timedelta(days=AFTER_OFFSET + AFTER_DAYS - 1)
        if today >= a_end + dt.timedelta(days=DATA_LAG):
            wins.append({"number": _num(row), "which": "after", "page": page,
                         "start": str(a_start), "end": str(a_end)})
    return wins


def apply_results(path: pathlib.Path, results: list[dict], touched_fn=touched_pages) -> list[dict]:
    """取得した期間の数字を台帳に書き、判定する。判定した行を返す。"""
    by_num: dict[int, dict] = {}
    for r in results:
        by_num.setdefault(r["number"], {})[r["which"]] = r
    rows = {_num(r): r for r in read_ledger(path)}
    verdicts = []
    for num, got in sorted(by_num.items()):
        row = rows[num]
        if "base" in got:
            update_cells(path, num, {"基準(表示/CTR/順位)": _fmt_base(got["base"])})
            row["基準(表示/CTR/順位)"] = _fmt_base(got["base"])
        if "after" not in got:
            continue
        base = _parse_base(row["基準(表示/CTR/順位)"])
        a = got["after"]
        try:
            touched = row["ページ"] and normalize_page(row["ページ"]) in touched_fn(
                dt.date.fromisoformat(a["start"]), dt.date.fromisoformat(a["end"]))
        except RuntimeError as e:
            update_cells(path, num, {"メモ": str(e)})
            continue
        if base is None:
            verdict, reason = "判定不能", "基準の数字がない"
        else:
            verdict, reason = judge({"kind": row["種類"]}, base, a, bool(touched))
        update_cells(path, num, {"判定": verdict, "メモ": reason})
        verdicts.append({"number": num, "page": row["ページ"], "kind": row["種類"], "verdict": verdict, "reason": reason})
    return verdicts
