import datetime as dt
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import ledger  # noqa: E402

D = dt.date


def m(imps, ctr, pos, clicks=None):
    return {"impressions": imps, "ctr": ctr, "position": pos,
            "clicks": clicks if clicks is not None else round(imps * ctr)}


class JudgeTest(unittest.TestCase):
    R1 = {"kind": "R1"}

    def test_judge_effective(self):
        v, _ = ledger.judge(self.R1, m(300, 0.020, 8.0), m(320, 0.026, 7.5), touched=False)
        self.assertEqual(v, "効いた")

    def test_judge_not_effective(self):
        v, _ = ledger.judge(self.R1, m(300, 0.020, 8.0), m(320, 0.022, 7.5), touched=False)
        self.assertEqual(v, "効かない")

    def test_judge_low_impressions(self):
        v, reason = ledger.judge(self.R1, m(300, 0.020, 8.0), m(150, 0.04, 7.5), touched=False)
        self.assertEqual(v, "判定不能")
        self.assertIn("表示", reason)

    def test_judge_position_moved(self):
        v, reason = ledger.judge(self.R1, m(300, 0.020, 8.0), m(320, 0.05, 4.5), touched=False)
        self.assertEqual(v, "判定不能")
        self.assertIn("順位", reason)

    def test_judge_touched(self):
        v, reason = ledger.judge(self.R1, m(300, 0.020, 8.0), m(320, 0.05, 7.5), touched=True)
        self.assertEqual(v, "判定不能")
        self.assertIn("合計10行以上", reason)

    def test_r2_uses_clicks(self):
        v, _ = ledger.judge({"kind": "R2"}, m(300, 0.02, 9.0, clicks=10), m(300, 0.02, 8.0, clicks=12), touched=False)
        self.assertEqual(v, "効いた")


LEDGER = """# 改善台帳（RT-Lab 検索の点検）

| 番号 | ページ | 種類 | 直した内容 | PR | 本番日 | 基準(表示/CTR/順位) | 判定日 | 判定 | メモ |
|---|---|---|---|---|---|---|---|---|---|
| 1 | /a/ | R1 | 題名 | #50 | 2026-10-01 | 300/2.00%/8.0 | 2026-11-03 | 効いた | |
| 2 | /b/ | R1 | 説明文 | #51 |  |  |  |  | |
| 3 | /c/ | R2 | 中身 | #52 | 2026-10-20 | 200/3.00%/9.0 | 2026-11-22 |  | |
"""


class LedgerFileTest(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory()
        self.path = pathlib.Path(self.d.name, "改善台帳.md")
        self.path.write_text(LEDGER)

    def tearDown(self):
        self.d.cleanup()

    def test_read_ledger(self):
        rows = ledger.read_ledger(self.path)
        self.assertEqual([r["番号"] for r in rows], ["1", "2", "3"])
        self.assertEqual(rows[1]["PR"], "#51")
        self.assertEqual(rows[1]["本番日"], "")

    def test_update_cells_keeps_other_rows(self):
        before = self.path.read_text().splitlines()
        ledger.update_cells(self.path, 2, {"本番日": "2026-11-01", "判定日": "2026-12-04"})
        after = self.path.read_text().splitlines()
        changed = [i for i, (a, b) in enumerate(zip(before, after)) if a != b]
        self.assertEqual(len(changed), 1)
        self.assertIn("2026-11-01", after[changed[0]])
        self.assertIn("#51", after[changed[0]])

    def test_update_cells_rejects_other_columns(self):
        with self.assertRaises(ValueError):
            ledger.update_cells(self.path, 2, {"ページ": "/z/"})

    def test_append_entry_numbers_and_escapes(self):
        ledger.append_entry(self.path, {"ページ": "/d/", "種類": "R1", "直した内容": "題名 a|b", "PR": "#53"})
        rows = ledger.read_ledger(self.path)
        self.assertEqual(rows[-1]["番号"], "4")
        self.assertEqual(rows[-1]["直した内容"], "題名 a|b")

    def test_append_to_header_only_ledger(self):
        p = pathlib.Path(self.d.name, "empty.md")
        ledger.ensure_ledger(p)
        ledger.append_entry(p, {"ページ": "/d/", "種類": "R1", "直した内容": "x", "PR": "#9"})
        self.assertEqual(ledger.read_ledger(p)[0]["番号"], "1")


class FakeRun:
    def __init__(self, outputs):
        self.outputs = outputs
        self.calls = []

    def __call__(self, args, **kw):
        self.calls.append(args)
        for key, (code, out) in self.outputs.items():
            if key in " ".join(args):
                return subprocess.CompletedProcess(args, code, out, "")
        return subprocess.CompletedProcess(args, 1, "", "unexpected")


class GhGitTest(unittest.TestCase):
    def test_deploy_date_from_matching_run(self):
        run = FakeRun({
            "pr view": (0, json.dumps({"state": "MERGED", "mergeCommit": {"oid": "abc"}})),
            "run list": (0, json.dumps([
                {"headSha": "zzz", "conclusion": "success", "updatedAt": "2026-11-02T01:00:00Z"},
                {"headSha": "abc", "conclusion": "failure", "updatedAt": "2026-11-01T00:00:00Z"},
                {"headSha": "abc", "conclusion": "success", "updatedAt": "2026-11-01T09:00:00Z"}])),
        })
        # 2026-11-01T09:00Z は太平洋時間で 11/01（Search Console の日付は太平洋時間）
        self.assertEqual(ledger.deploy_date(50, runner=run), D(2026, 11, 1))

    def test_deploy_date_none_when_gh_fails(self):
        self.assertIsNone(ledger.deploy_date(50, runner=FakeRun({})))

    def test_deploy_date_none_when_not_merged(self):
        run = FakeRun({"pr view": (0, json.dumps({"state": "OPEN", "mergeCommit": None}))})
        self.assertIsNone(ledger.deploy_date(50, runner=run))


class WindowsFlowTest(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory()
        self.path = pathlib.Path(self.d.name, "改善台帳.md")
        self.path.write_text(LEDGER)

    def tearDown(self):
        self.d.cleanup()

    def test_prepare_fills_deploy_date_and_requests_windows(self):
        wins = ledger.prepare_windows(self.path, D(2026, 11, 30), deploy_fn=lambda pr: D(2026, 11, 2))
        rows = {r["番号"]: r for r in ledger.read_ledger(self.path)}
        self.assertEqual(rows["2"]["本番日"], "2026-11-02")
        self.assertEqual(rows["2"]["判定日"], "2026-12-05")  # 本番日 +33
        got = {(w["number"], w["which"]): (w["start"], w["end"]) for w in wins}
        self.assertEqual(got[(2, "base")], ("2026-10-05", "2026-11-01"))
        self.assertEqual(got[(3, "after")], ("2026-10-23", "2026-11-19"))
        self.assertNotIn((1, "after"), got)  # 判定済み
        self.assertNotIn((2, "after"), got)  # まだ判定日でない

    def test_apply_results_writes_base_and_verdict(self):
        wins = ledger.prepare_windows(self.path, D(2026, 11, 30), deploy_fn=lambda pr: D(2026, 11, 2))
        res = []
        for w in wins:
            r = {**w, "impressions": 250, "clicks": 12, "ctr": 12 / 250, "position": 8.5}
            res.append(r)
        verdicts = ledger.apply_results(self.path, res, touched_fn=lambda a, b: set())
        rows = {r["番号"]: r for r in ledger.read_ledger(self.path)}
        self.assertEqual(rows["2"]["基準(表示/CTR/順位)"], "250/4.80%/8.5")
        self.assertEqual(rows["3"]["判定"], "効いた")  # R2: クリック 200*3%=6 → 12
        self.assertEqual([v["number"] for v in verdicts], [3])

    def test_apply_results_no_deploy_date_is_unjudgeable(self):
        ledger.prepare_windows(self.path, D(2027, 1, 30), deploy_fn=lambda pr: None)
        rows = {r["番号"]: r for r in ledger.read_ledger(self.path)}
        self.assertEqual(rows["2"]["本番日"], "")
        self.assertIn("本番日", rows["2"]["メモ"])


if __name__ == "__main__":
    unittest.main()


class ReviewFixesLedgerTest(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory()
        self.path = pathlib.Path(self.d.name, "改善台帳.md")
        self.path.write_text(LEDGER)

    def tearDown(self):
        self.d.cleanup()

    def test_touched_pages_fetches_and_follows_first_parent(self):
        run = FakeRun({"fetch": (0, ""), "git log": (0, "")})
        ledger.touched_pages(D(2026, 11, 1), D(2026, 11, 28), runner=run)
        self.assertEqual(run.calls[0][:3], ["git", "fetch", "origin"])
        log = next(c for c in run.calls if c[1] == "log")
        self.assertIn("--first-parent", log)
        self.assertIn("--diff-merges=first-parent", log)

    def test_r2_position_rise_still_judged(self):
        v, _ = ledger.judge({"kind": "R2"}, m(300, 0.01, 12.0, clicks=3), m(600, 0.05, 6.0, clicks=30), touched=False)
        self.assertEqual(v, "効いた")

    def test_apply_results_handles_empty_base(self):
        wins = ledger.prepare_windows(self.path, D(2026, 11, 30), deploy_fn=lambda pr: D(2026, 11, 2))
        res = [{**w, "impressions": 0, "clicks": 0, "ctr": 0.0, "position": None} for w in wins]
        ledger.apply_results(self.path, res, touched_fn=lambda a, b: set())
        rows = {r["番号"]: r for r in ledger.read_ledger(self.path)}
        self.assertEqual(rows["2"]["基準(表示/CTR/順位)"], "0/0.00%/—")
        self.assertEqual(rows["3"]["判定"], "判定不能")

    def test_prepare_skips_base_until_data_final(self):
        # 本番日 11/29 → 基準は 11/01〜11/28。11/30 の実行では確定値が 11/27 までなので取らない
        wins = ledger.prepare_windows(self.path, D(2026, 11, 30), deploy_fn=lambda pr: D(2026, 11, 29))
        self.assertNotIn((2, "base"), {(w["number"], w["which"]) for w in wins})
        wins = ledger.prepare_windows(self.path, D(2026, 12, 1), deploy_fn=lambda pr: D(2026, 11, 29))
        self.assertIn((2, "base"), {(w["number"], w["which"]) for w in wins})


def patch(path, added=0, deleted=0, lines=()):
    """`git log -p -U0` の1ファイル分。lines は +/- を付けた行をそのまま足す。"""
    body = ["-old"] * deleted + ["+new"] * added + list(lines)
    return "\n".join([f"diff --git a/{path} b/{path}", "index 1..2 100644", f"--- a/{path}", f"+++ b/{path}",
                      "@@ -1 +1 @@", *body]) + "\n"


class TouchedPagesTest(unittest.TestCase):
    def touched(self, *patches):
        run = FakeRun({"fetch": (0, ""), "git log": (0, "\n".join(patches))})
        return ledger.touched_pages(D(2026, 11, 1), D(2026, 11, 28), runner=run)

    def test_maps_index_html_and_ignores_other_files(self):
        got = self.touched(patch("blog/x/index.html", 20), patch("assets/site.css", 50), patch("index.html", 12))
        self.assertEqual(got, {"/blog/x/", "/"})

    def test_small_edits_ignored(self):
        self.assertEqual(self.touched(patch("blog/x/index.html", 4), patch("tool/index.html", 7)), set())

    def test_threshold_boundary(self):
        self.assertEqual(self.touched(patch("a/index.html", 9), patch("b/index.html", 10)), {"/b/"})

    def test_replaced_line_counts_once(self):
        self.assertEqual(self.touched(patch("a/index.html", 9, 9)), set())

    def test_deletions_count(self):
        self.assertEqual(self.touched(patch("a/index.html", 0, 10)), {"/a/"})

    def test_small_edits_add_up_over_period(self):
        self.assertEqual(self.touched(patch("a/index.html", 6), patch("b/index.html", 1), patch("a/index.html", 4)), {"/a/"})

    def test_title_or_description_change_always_counts(self):
        got = self.touched(patch("a/index.html", lines=["-<title>旧</title>", "+<title>新</title>"]),
                           patch("b/index.html", lines=['+  <meta name="description" content="新">']))
        self.assertEqual(got, {"/a/", "/b/"})

    def test_svg_title_and_og_description_do_not_count(self):
        got = self.touched(patch("a/index.html", lines=['+<svg><title>図</title></svg>',
                                                        '+<meta property="og:description" content="x">']))
        self.assertEqual(got, set())

    def test_body_lines_that_look_like_headers(self):
        got = self.touched(patch("a/index.html", lines=["--- a/z/index.html", "+++ b/z/index.html"] * 10))
        self.assertEqual(got, {"/a/"})

    def test_large_edit_in_many_page_commit_counts(self):
        # 12ページを一度に変えても、大きく変えたページだけを数える（2026-12-27 の PR #64 の形）
        small = [patch(f"tool{i}/index.html", 1, 1) for i in range(12)]
        self.assertEqual(self.touched(*small, patch("blog/x/index.html", 116, 27)), {"/blog/x/"})

    def test_git_log_failure_raises(self):
        run = FakeRun({"fetch": (0, ""), "git log": (1, "")})
        with self.assertRaises(RuntimeError):
            ledger.touched_pages(D(2026, 11, 1), D(2026, 11, 28), runner=run)

    def test_quoted_path_does_not_leak_into_previous_page(self):
        quoted = patch("a/index.html", 20).replace("diff --git a/a/index.html b/a/index.html", 'diff --git "a/\\346/index.html" "b/\\346/index.html"')
        self.assertEqual(self.touched(patch("a/index.html", 1), quoted), set())


class TouchedPagesRealGitTest(unittest.TestCase):
    """git に渡す引数の誤りは FakeRun では見つからないので、本物のリポジトリで確かめる。"""

    def setUp(self):
        self.d = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.d.name)
        self.git("init", "-q", "-b", "main")
        self.commit("2026-10-01T12:00:00", {p: "x\n" * 30 for p in ("old/index.html", "gone/index.html", "small/index.html")})

    def tearDown(self):
        self.d.cleanup()

    def git(self, *args, date="2026-10-01T12:00:00"):
        env = {**os.environ, "GIT_AUTHOR_DATE": date, "GIT_COMMITTER_DATE": date,
               "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull}
        subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args],
                       cwd=self.root, env=env, check=True, capture_output=True)

    def commit(self, date, files):
        for path, text in files.items():
            f = self.root / path
            if text is None:
                f.unlink()
                continue
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(text)
        self.git("add", "-A", date=date)
        self.git("commit", "-q", "-m", "c", date=date)

    def touched(self, cwd=None):
        self.git("update-ref", "refs/remotes/origin/main", "main")

        def run(args, **kw):
            if args[1] == "fetch":
                return subprocess.CompletedProcess(args, 0, "", "")
            return subprocess.run(args, **kw)
        return ledger.touched_pages(D(2026, 11, 1), D(2026, 11, 28), runner=run, cwd=str(cwd or self.root))

    def test_period_includes_first_and_last_day_only(self):
        self.commit("2026-10-31T23:30:00", {"before/index.html": "a\n" * 20})
        self.commit("2026-11-01T00:00:30", {"first/index.html": "a\n" * 20})
        self.commit("2026-11-28T23:59:00", {"last/index.html": "a\n" * 20})
        self.commit("2026-11-29T00:30:00", {"after/index.html": "a\n" * 20})
        self.assertEqual(self.touched(), {"/first/", "/last/"})

    def test_merge_delete_no_newline_and_small_edit(self):
        self.git("switch", "-q", "-c", "topic")
        self.commit("2026-10-20T12:00:00", {"merged/index.html": "a\n" * 19 + "a", "gone/index.html": None,
                                            "small/index.html": "x\n" * 30 + "y\n" * 4})
        self.git("switch", "-q", "main")
        self.git("merge", "-q", "--no-ff", "-m", "m", "topic", date="2026-11-10T12:00:00")
        self.assertEqual(self.touched(), {"/merged/", "/gone/"})

    def test_same_result_from_subdirectory(self):
        self.commit("2026-11-10T12:00:00", {"new/index.html": "a\n" * 20})
        self.assertEqual(self.touched(cwd=self.root / "old"), {"/new/"})
