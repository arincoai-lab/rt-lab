import datetime as dt
import json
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
        self.assertIn("コミット", reason)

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

    def test_touched_pages_maps_index_html(self):
        run = FakeRun({"fetch": (0, ""), "git log": (0, "@@c1\nblog/x/index.html\nassets/site.css\nindex.html\n\n@@c2\ntool/index.html\n")})
        got = ledger.touched_pages(D(2026, 11, 1), D(2026, 11, 28), runner=run)
        self.assertEqual(got, {"/blog/x/", "/", "/tool/"})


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
        run = FakeRun({"fetch": (0, ""), "git log": (0, "blog/x/index.html\n")})
        ledger.touched_pages(D(2026, 11, 1), D(2026, 11, 28), runner=run)
        self.assertEqual(run.calls[0][:3], ["git", "fetch", "origin"])
        log = next(c for c in run.calls if c[1] == "log")
        self.assertIn("--first-parent", log)
        self.assertIn("-m", log)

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


class SitewideCommitTest(unittest.TestCase):
    def test_sitewide_commits_ignored(self):
        many = "\n".join(f"tool{i}/index.html" for i in range(12))
        out = f"@@aaa\n{many}\n\n@@bbb\nblog/x/index.html\nassets/site.css\n"
        run = FakeRun({"fetch": (0, ""), "git log": (0, out)})
        got = ledger.touched_pages(D(2026, 11, 1), D(2026, 11, 28), runner=run)
        self.assertEqual(got, {"/blog/x/"})
