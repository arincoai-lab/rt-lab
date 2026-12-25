import datetime as dt
import json
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import fetch  # noqa: E402


def daily(n, clicks_each=10):
    start = dt.date(2026, 10, 31)
    return [{"keys": [str(start + dt.timedelta(days=i))], "clicks": clicks_each,
             "impressions": 100, "ctr": 0.1, "position": 5.0} for i in range(n)]


def page_rows(total_clicks):
    return [{"keys": ["https://rt-ai-lab.com/a/"], "page": "/a/", "clicks": total_clicks,
             "impressions": 1000, "ctr": 0.1, "position": 5.0}]


class WindowsTest(unittest.TestCase):
    def test_windows_for_2026_11_30(self):
        w = fetch.windows(dt.date(2026, 11, 30))
        self.assertEqual(w["cur28"], (dt.date(2026, 10, 31), dt.date(2026, 11, 27)))
        self.assertEqual(w["prev28"], (dt.date(2026, 10, 3), dt.date(2026, 10, 30)))
        self.assertEqual(w["cur7"], (dt.date(2026, 11, 21), dt.date(2026, 11, 27)))
        self.assertEqual(w["prev7"], (dt.date(2026, 11, 14), dt.date(2026, 11, 20)))


class CheckCompleteTest(unittest.TestCase):
    def test_complete(self):
        snap = {"totals_daily": daily(28), "pages_cur28": page_rows(280)}
        self.assertEqual(fetch.check_complete(snap), [])

    def test_check_complete_missing_day(self):
        snap = {"totals_daily": daily(27), "pages_cur28": page_rows(270)}
        self.assertEqual(len(fetch.check_complete(snap)), 1)

    def test_check_complete_click_mismatch(self):
        base = daily(28)
        base[0]["clicks"] = 440 - 27 * 10  # 日別合計 440
        self.assertEqual(len(fetch.check_complete({"totals_daily": base, "pages_cur28": page_rows(400)})), 1)
        self.assertEqual(fetch.check_complete({"totals_daily": base, "pages_cur28": page_rows(443)}), [])

    def test_zero_clicks_is_not_mismatch(self):
        snap = {"totals_daily": daily(28, clicks_each=0), "pages_cur28": page_rows(0)}
        self.assertEqual(fetch.check_complete(snap), [])


class SaveSnapshotTest(unittest.TestCase):
    def test_save_snapshot_does_not_overwrite(self):
        snap = {"meta": {"run_date": "2026-11-30"}, "totals_daily": []}
        with tempfile.TemporaryDirectory() as d:
            p1 = fetch.save_snapshot(snap, pathlib.Path(d))
            p2 = fetch.save_snapshot(snap, pathlib.Path(d))
            self.assertEqual(p1.parent.name, "2026-11-30")
            self.assertEqual(p2.parent.name, "2026-11-30-2")
            self.assertEqual(json.loads(p1.read_text())["meta"]["run_date"], "2026-11-30")


class MergeVariantsTest(unittest.TestCase):
    def r(self, url, clicks, imps, pos):
        return {"keys": [url], "clicks": clicks, "impressions": imps, "ctr": 0, "position": pos}

    def test_merges_anchor_variants(self):
        rows = [self.r("https://rt-ai-lab.com/blog/c/", 131, 1828, 4.6),
                self.r("https://rt-ai-lab.com/blog/c/#why", 1, 522, 4.8),
                self.r("https://rt-ai-lab.com/blog/c/#idr", 0, 494, 4.9),
                self.r("https://rt-ai-lab.com/x/", 5, 50, 7.0)]
        got = {m["page"]: m for m in fetch.merge_page_rows(rows, page_index=0)}
        self.assertEqual(len(got), 2)
        c = got["/blog/c/"]
        self.assertEqual(c["clicks"], 132)
        self.assertEqual(c["impressions"], 1828)
        self.assertEqual(c["position"], 4.6)
        self.assertEqual(c["variant_impressions"], 1016)
        self.assertAlmostEqual(c["ctr"], 132 / 1828)

    def test_only_anchor_rows_uses_largest(self):
        rows = [self.r("https://rt-ai-lab.com/y/#a", 0, 30, 9.0), self.r("https://rt-ai-lab.com/y/#b", 1, 80, 8.0)]
        (m,) = fetch.merge_page_rows(rows, page_index=0)
        self.assertEqual((m["clicks"], m["impressions"], m["position"]), (1, 80, 8.0))

    def test_merges_query_page_by_pair(self):
        rows = [{"keys": ["q", "https://rt-ai-lab.com/c/"], "clicks": 2, "impressions": 10, "ctr": 0, "position": 3.0},
                {"keys": ["q", "https://rt-ai-lab.com/c/#a"], "clicks": 1, "impressions": 9, "ctr": 0, "position": 3.0},
                {"keys": ["r", "https://rt-ai-lab.com/c/"], "clicks": 0, "impressions": 4, "ctr": 0, "position": 6.0}]
        got = fetch.merge_page_rows(rows, page_index=1)
        self.assertEqual(sorted((m["keys"][0], m["clicks"]) for m in got), [("q", 3), ("r", 0)])


class CollectTest(unittest.TestCase):
    def test_collect_adds_normalized_page_and_windows(self):
        calls = []

        def fake_query(svc, start, end, dims, filters=None):
            calls.append((start, end, tuple(dims), bool(filters)))
            if dims == ["page"]:
                return [{"keys": ["https://rt-ai-lab.com/b/index.html"], "clicks": 1,
                         "impressions": 5, "ctr": 0.2, "position": 4.0}]
            return []

        snap = fetch.collect(None, dt.date(2026, 11, 30),
                             [{"page": "/b/", "start": "2026-10-01", "end": "2026-10-28"}],
                             query_fn=fake_query)
        self.assertEqual(snap["pages_cur28"][0]["page"], "/b/")
        self.assertEqual(snap["meta"]["windows"]["cur28"], ["2026-10-31", "2026-11-27"])
        self.assertEqual(snap["page_windows"][0]["page"], "/b/")
        self.assertTrue(any(f for *_, f in calls))  # ページ別の期間はフィルタつきで取る


if __name__ == "__main__":
    unittest.main()


class ReviewFixesFetchTest(unittest.TestCase):
    def test_plain_variants_sum_impressions(self):
        rows = [{"keys": ["https://rt-ai-lab.com/x/"], "clicks": 10, "impressions": 500, "ctr": 0, "position": 5.0},
                {"keys": ["https://rt-ai-lab.com/x/index.html"], "clicks": 10, "impressions": 300, "ctr": 0, "position": 7.0},
                {"keys": ["https://rt-ai-lab.com/x/#a"], "clicks": 1, "impressions": 400, "ctr": 0, "position": 5.0}]
        (mrow,) = fetch.merge_page_rows(rows, page_index=0)
        self.assertEqual((mrow["clicks"], mrow["impressions"]), (21, 800))
        self.assertAlmostEqual(mrow["position"], (5.0 * 500 + 7.0 * 300) / 800)

    def test_main_network_error_exit_4(self):
        from unittest import mock
        with mock.patch.object(fetch.client, "load_credentials", return_value=object()), \
             mock.patch.object(fetch.client, "build_service", side_effect=OSError("network down")):
            self.assertEqual(fetch.main(["--date", "2026-11-30"], page_windows=[]), 4)
