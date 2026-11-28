import datetime as dt
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import blog_ledger  # noqa: E402

MD = """# RT-Lab ブログ

## 記事バックログ

| 記事 | slug |
|---|---|
| 未公開 | future-post |

## 公開台帳（週次レビューでSearch Consoleから転記）

| 記事 | slug | 公開日 | 誘導先ツール | 表示回数 | クリック | 掲載順位 | 記入日 |
|---|---|---|---|---|---|---|---|
| 古い記事 | ssde-guide | 2026-07-13 | ct-dose-estimator | **0** | **0** | — | 2026-09-09 |
| 最近の記事 | mri-contrast-basics | 2026-10-08 | mri-simulator |  |  |  |  |
| 先週書いた記事 | drl-x | 2026-11-01 | drl-comparison | 10 | 1 | 9.0 | 2026-11-20 |

※ 同じ記事は記入日を変えて行を追加していく（noteの実績台帳と同じ方式）。

## 自動化運用
本文
"""

PAGES = {"/blog/mri-contrast-basics/": {"impressions": 2279, "clicks": 34, "position": 6.83},
         "/blog/ssde-guide/": {"impressions": 529, "clicks": 24, "position": 4.31},
         "/blog/drl-x/": {"impressions": 50, "clicks": 3, "position": 8.0}}
TODAY = dt.date(2026, 11, 30)


class BlogLedgerTest(unittest.TestCase):
    def setUp(self):
        self.out = blog_ledger.update_public_table(MD, PAGES, TODAY)
        self.before, self.after = MD.splitlines(), self.out.splitlines()

    def test_fills_empty_row_only_four_columns(self):
        line = next(ln for ln in self.after if "| mri-contrast-basics |" in ln)
        self.assertEqual(line, "| 最近の記事 | mri-contrast-basics | 2026-10-08 | mri-simulator | 2279 | 34 | 6.8 | 2026-11-30 |")

    def test_appends_row_when_latest_is_28_days_old(self):
        rows = [ln for ln in self.after if "| ssde-guide |" in ln]
        self.assertEqual(rows[0], "| 古い記事 | ssde-guide | 2026-07-13 | ct-dose-estimator | **0** | **0** | — | 2026-09-09 |")
        self.assertEqual(rows[1], "| 古い記事 | ssde-guide | 2026-07-13 | ct-dose-estimator | 529 | 24 | 4.3 | 2026-11-30 |")

    def test_recent_row_untouched(self):
        self.assertEqual([ln for ln in self.after if "| drl-x |" in ln],
                         ["| 先週書いた記事 | drl-x | 2026-11-01 | drl-comparison | 10 | 1 | 9.0 | 2026-11-20 |"])

    def test_other_sections_untouched(self):
        added = [ln for ln in self.after if ln not in self.before]
        removed = [ln for ln in self.before if ln not in self.after]
        self.assertEqual(len(added), 2)    # mri の記入と ssde の追加行
        self.assertEqual(len(removed), 1)  # mri の空の行だけ
        self.assertIn("| 未公開 | future-post |", self.out)
        self.assertTrue(self.out.endswith("本文\n"))

    def test_new_rows_stay_inside_table(self):
        i = self.after.index("| 古い記事 | ssde-guide | 2026-07-13 | ct-dose-estimator | 529 | 24 | 4.3 | 2026-11-30 |")
        self.assertTrue(self.after[i + 1].startswith("|") or self.after[i + 1] == "")
        self.assertLess(i, self.after.index("※ 同じ記事は記入日を変えて行を追加していく（noteの実績台帳と同じ方式）。"))

    def test_page_without_data_gets_zero(self):
        out = blog_ledger.update_public_table(MD, {}, TODAY)
        line = next(ln for ln in out.splitlines() if "| mri-contrast-basics |" in ln)
        self.assertTrue(line.endswith("| 0 | 0 | — | 2026-11-30 |"))

    def test_idempotent_same_day(self):
        self.assertEqual(blog_ledger.update_public_table(self.out, PAGES, TODAY), self.out)


if __name__ == "__main__":
    unittest.main()
