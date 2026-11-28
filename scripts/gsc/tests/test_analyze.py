import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import analyze  # noqa: E402


def prow(page, clicks, imps, pos):
    return {"keys": ["https://rt-ai-lab.com" + page], "page": page, "clicks": clicks,
            "impressions": imps, "ctr": clicks / imps if imps else 0.0, "position": pos}


def qrow(q, clicks, imps, pos):
    return {"keys": [q], "clicks": clicks, "impressions": imps, "ctr": clicks / imps if imps else 0.0,
            "position": pos}


def qprow(q, page, clicks, imps, pos):
    r = qrow(q, clicks, imps, pos)
    r["keys"] = [q, "https://rt-ai-lab.com" + page]
    r["page"] = page
    return r


def snapshot():
    """架空のサイト。R1〜R4 に1件ずつ当たり、表示が少ないページが2件ある。"""
    cur = [
        prow("/blog/mri-like/", 30, 3000, 6.0),   # R1: 順位帯 4-7 で CTR 1%（中央値 8%）
        prow("/tool-a/", 80, 1000, 5.0),           # 4-7 の普通のページ
        prow("/tool-b/", 70, 900, 6.5),
        prow("/tool-c/", 90, 1000, 4.5),
        prow("/top3/", 60, 500, 2.0),              # 1-3
        prow("/blog/near/", 10, 400, 12.0),        # R2: 順位 12
        prow("/falling/", 20, 300, 5.5),           # R3: 前は 60 クリック
        prow("/new-page/", 15, 250, 5.0),          # 前の期間に行がない（R3 から外す）
        prow("/tiny-1/", 1, 20, 9.0),              # 表示が少ない
        prow("/tiny-2/", 0, 10, 15.0),
    ]
    prev = [prow(r["page"], r["clicks"], r["impressions"], r["position"]) for r in cur
            if r["page"] not in ("/new-page/", "/falling/")]
    prev.append(prow("/falling/", 60, 600, 5.0))
    days = [{"keys": [f"2026-11-{i:02d}"], "clicks": 13, "impressions": 300, "ctr": 0.04, "position": 6.0}
            for i in range(1, 29)]  # 合計 364 クリック
    queries = [qrow("水等価直径 計算", 4, 80, 25.0),   # R4: 順位 > 20
               qrow("造影剤 量", 20, 300, 5.0),
               qrow("ssde", 3, 40, 4.0),               # 題名に ssde が入っている → R4 にしない
               qrow("ほとんど出ない語", 0, 5, 30.0)]    # 表示 < 30
    qp = [qprow("造影剤 量", "/tool-a/", 20, 300, 5.0), qprow("ssde", "/tool-c/", 3, 40, 4.0),
          qprow("mri 造影", "/blog/mri-like/", 2, 500, 6.0), qprow("mri 造影剤 種類", "/blog/mri-like/", 1, 300, 7.0)]
    return {"meta": {"run_date": "2026-11-30", "windows": {"cur28": ["2026-10-31", "2026-11-27"],
                                                             "prev28": ["2026-10-03", "2026-10-30"]}},
            "totals_daily": days, "pages_cur28": cur, "pages_prev28": prev, "pages_cur7": [], "pages_prev7": [],
            "queries_cur28": queries, "query_page_cur28": qp, "page_windows": []}


TITLES = {"/tool-c/": {"title": "SSDE 計算ツール", "description": ""},
          "/tool-a/": {"title": "造影剤 量 計算", "description": ""}}


class BucketTest(unittest.TestCase):
    def test_bucket_edges(self):
        self.assertEqual(analyze.bucket(3.0), "1-3")
        self.assertEqual(analyze.bucket(3.01), "4-7")
        self.assertEqual(analyze.bucket(7.0), "4-7")
        self.assertEqual(analyze.bucket(12.0), "8-12")
        self.assertEqual(analyze.bucket(20.0), "13-20")
        self.assertEqual(analyze.bucket(20.5), "21+")

    def test_bucket_medians_ignore_low_impressions(self):
        m = analyze.bucket_medians(snapshot()["pages_cur28"])
        self.assertAlmostEqual(m["4-7"], 0.0722, places=3)  # 1%,6%,6.67%,7.78%,8%,9% の中央値
        self.assertNotIn("21+", m)


class CandidatesTest(unittest.TestCase):
    def setUp(self):
        self.c = analyze.find_candidates(snapshot(), set(), TITLES)

    def test_r1_hits_low_ctr_page(self):
        self.assertEqual([x["page"] for x in self.c["r1"]], ["/blog/mri-like/"])
        self.assertGreater(self.c["r1"][0]["expected_gain"], 0)
        self.assertEqual(self.c["r1"][0]["top_queries"][0]["query"], "mri 造影")

    def test_r2_position_range(self):
        self.assertEqual([x["page"] for x in self.c["r2"]], ["/blog/near/"])

    def test_r3_falling_page(self):
        self.assertEqual([x["page"] for x in self.c["r3"]], ["/falling/"])

    def test_r3_skips_pages_without_previous_rows(self):
        self.assertNotIn("/new-page/", [x["page"] for x in self.c["r3"]])

    def test_r4_query_missing_from_title(self):
        self.assertEqual([x["query"] for x in self.c["r4"]], ["水等価直径 計算"])

    def test_frozen_pages_excluded(self):
        c = analyze.find_candidates(snapshot(), {"/blog/mri-like/"}, TITLES)
        self.assertEqual(c["r1"], [])
        self.assertEqual(c["excluded"]["frozen"], 1)

    def test_excluded_low_impressions(self):
        self.assertEqual(self.c["excluded"]["low_impressions"], 2)

    def test_coverage_counts(self):
        self.assertAlmostEqual(self.c["coverage"], 27 / 364, places=4)

    def test_incomplete_snapshot_has_no_candidates(self):
        s = snapshot()
        s["meta"]["incomplete"] = True
        c = analyze.find_candidates(s, set(), TITLES)
        self.assertEqual(c["r1"] + c["r2"] + c["r3"] + c["r4"], [])


class RenderTest(unittest.TestCase):
    def test_render_escapes_pipes(self):
        s = snapshot()
        s["queries_cur28"].append(qrow("a|b\nc", 0, 50, 30.0))
        md = analyze.render_report(s, analyze.find_candidates(s, set(), TITLES), [])
        self.assertIn("a\\|b c", md)
        self.assertNotIn("a|b", md)

    def test_render_has_sections(self):
        s = snapshot()
        md = analyze.render_report(s, analyze.find_candidates(s, set(), TITLES),
                                   [{"number": 2, "page": "/x/", "kind": "R1", "verdict": "効いた", "reason": "CTR 2.0%→2.6%"}])
        self.assertIn("判定", md)
        self.assertIn("/x/", md)
        self.assertIn("GSC からの需要", md)
        self.assertIn("見えている検索語: クリックの 7%", md)


class TitlesTest(unittest.TestCase):
    def test_collect_titles(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            (root / "blog/x").mkdir(parents=True)
            (root / "blog/x/index.html").write_text(
                '<title>X の解説｜RT-Lab</title><meta name="description" content="説明 X">')
            (root / "index.html").write_text("<title>RT-Lab</title>")
            t = analyze.collect_titles(root)
        self.assertEqual(t["/blog/x/"], {"title": "X の解説｜RT-Lab", "description": "説明 X"})
        self.assertEqual(t["/"]["title"], "RT-Lab")


if __name__ == "__main__":
    unittest.main()


class ReviewFixesAnalyzeTest(unittest.TestCase):
    def test_r3_zero_clicks_not_falling(self):
        s = snapshot()
        s["pages_cur28"].append(prow("/zero/", 0, 300, 9.0))
        s["pages_prev28"].append(prow("/zero/", 0, 310, 9.0))
        c = analyze.find_candidates(s, set(), TITLES)
        self.assertNotIn("/zero/", [x["page"] for x in c["r3"]])

    def test_r3_flags_page_missing_from_current(self):
        s = snapshot()
        s["pages_prev28"].append(prow("/gone/", 40, 800, 6.0))
        c = analyze.find_candidates(s, set(), TITLES)
        gone = [x for x in c["r3"] if x["page"] == "/gone/"]
        self.assertEqual(len(gone), 1)
        self.assertEqual((gone[0]["clicks"], gone[0]["impressions"]), (0, 0))
