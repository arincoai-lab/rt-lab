import datetime as dt
import os
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import client  # noqa: E402


class FakeRequest:
    def __init__(self, rows):
        self._rows = rows

    def execute(self):
        return {"rows": self._rows} if self._rows else {}


class FakeSearchAnalytics:
    def __init__(self, pages):
        self.pages = pages
        self.bodies = []

    def query(self, siteUrl, body):
        self.bodies.append(body)
        start = body.get("startRow", 0)
        return FakeRequest(self.pages.get(start, []))


class FakeService:
    def __init__(self, pages):
        self.sa = FakeSearchAnalytics(pages)

    def searchanalytics(self):
        return self.sa


def rows(n, prefix):
    return [{"keys": [f"{prefix}{i}"], "clicks": 1, "impressions": 2, "ctr": 0.5, "position": 3.0}
            for i in range(n)]


class ClientTest(unittest.TestCase):
    def test_config_dir_env_override(self):
        with mock.patch.dict(os.environ, {"RTLAB_GSC_DIR": "/tmp/xyz-gsc"}):
            self.assertEqual(client.config_dir(), pathlib.Path("/tmp/xyz-gsc"))

    def test_data_dir_env_override(self):
        with mock.patch.dict(os.environ, {"RTLAB_GSC_DATA": "/tmp/xyz-data"}):
            self.assertEqual(client.data_dir(), pathlib.Path("/tmp/xyz-data"))

    def test_query_paginates(self):
        svc = FakeService({0: rows(25000, "a"), 25000: rows(3, "b")})
        got = client.query(svc, dt.date(2026, 11, 1), dt.date(2026, 11, 28), ["page"])
        self.assertEqual(len(got), 25003)
        self.assertEqual(svc.sa.bodies[0]["startDate"], "2026-11-01")
        self.assertEqual(svc.sa.bodies[0]["rowLimit"], 25000)
        self.assertEqual(svc.sa.bodies[1]["startRow"], 25000)

    def test_query_passes_filters(self):
        svc = FakeService({0: rows(1, "a")})
        f = [{"dimension": "page", "operator": "equals", "expression": "https://rt-ai-lab.com/x/"}]
        client.query(svc, dt.date(2026, 11, 1), dt.date(2026, 11, 2), ["date"], filters=f)
        self.assertEqual(svc.sa.bodies[0]["dimensionFilterGroups"], [{"filters": f}])

    def test_load_credentials_reports_refresh_failure(self):
        class RefreshError(Exception):
            pass

        fake_creds = mock.Mock(expired=True, refresh_token="r", valid=False)
        fake_creds.refresh.side_effect = RefreshError("invalid_grant")
        with tempfile.TemporaryDirectory() as d:
            pathlib.Path(d, "token.json").write_text("{}")
            with mock.patch.dict(os.environ, {"RTLAB_GSC_DIR": d}), \
                 mock.patch.object(client, "_creds_from_file", return_value=fake_creds), \
                 mock.patch.object(client, "_refresh_error_types", return_value=(RefreshError,)), \
                 mock.patch.object(client, "_request", return_value=object()):
                with self.assertRaises(client.AuthError) as cm:
                    client.load_credentials(interactive=False)
        self.assertIn("python3 scripts/gsc/fetch.py --auth", str(cm.exception))

    def test_load_credentials_without_token_non_interactive(self):
        with tempfile.TemporaryDirectory() as d:
            with mock.patch.dict(os.environ, {"RTLAB_GSC_DIR": d}):
                with self.assertRaises(client.AuthError):
                    client.load_credentials(interactive=False)


if __name__ == "__main__":
    unittest.main()


class ReviewFixesClientTest(unittest.TestCase):
    def test_corrupt_token_is_auth_error(self):
        with tempfile.TemporaryDirectory() as d:
            pathlib.Path(d, "token.json").write_text("not json")
            with mock.patch.dict(os.environ, {"RTLAB_GSC_DIR": d}), \
                 mock.patch.object(client, "_creds_from_file", side_effect=ValueError("bad")):
                with self.assertRaises(client.AuthError):
                    client.load_credentials(interactive=False)

    def test_save_token_creates_dir_with_0600(self):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d, "sub", "token.json")
            client._save_token(mock.Mock(to_json=lambda: "{}"), path)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
