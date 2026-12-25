import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from pages import normalize_page  # noqa: E402


class NormalizePageTest(unittest.TestCase):
    def test_normalize_page_variants(self):
        self.assertEqual(normalize_page("https://rt-ai-lab.com/blog/x/index.html?a=1"), "/blog/x/")
        self.assertEqual(normalize_page("/blog/x"), "/blog/x/")
        self.assertEqual(normalize_page("https://rt-ai-lab.com/"), "/")
        self.assertEqual(normalize_page("https://rt-ai-lab.com"), "/")
        self.assertEqual(normalize_page("blog/x/index.html"), "/blog/x/")
        self.assertEqual(normalize_page("https://rt-ai-lab.com/a/#top"), "/a/")

    def test_keeps_non_html_files(self):
        self.assertEqual(normalize_page("https://rt-ai-lab.com/sitemap.xml"), "/sitemap.xml")


if __name__ == "__main__":
    unittest.main()
