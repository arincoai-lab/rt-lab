"""Search Console API の認証と取得の入口。

google のライブラリは関数の中で import する（分析・判定のテストを CI で依存なしに回すため）。
認証の情報（oauth-client.json / token.json）の中身は表示しない。
"""
from __future__ import annotations

import datetime as dt
import os
import pathlib

SITE = "sc-domain:rt-ai-lab.com"
SCOPES = ["https://www.googleapis.com/auth/webmasters.readonly"]
ROW_LIMIT = 25000
REAUTH_HINT = "認証が切れました。`python3 scripts/gsc/fetch.py --auth` を実行してください。"


class AuthError(Exception):
    """認証できない（トークンがない・更新に失敗した）。"""


def config_dir() -> pathlib.Path:
    return pathlib.Path(os.environ.get("RTLAB_GSC_DIR", pathlib.Path.home() / ".config/rt-lab-gsc"))


def data_dir() -> pathlib.Path:
    default = pathlib.Path.home() / "Documents/Claude/Projects/content-hub/metrics/gsc"
    return pathlib.Path(os.environ.get("RTLAB_GSC_DATA", default))


def _creds_from_file(path: pathlib.Path):
    from google.oauth2.credentials import Credentials
    return Credentials.from_authorized_user_file(str(path), SCOPES)


def _refresh_error_types() -> tuple:
    from google.auth.exceptions import RefreshError
    return (RefreshError,)


def _request():
    from google.auth.transport.requests import Request
    return Request()


def _save_token(creds, path: pathlib.Path) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(creds.to_json())
    path.chmod(0o600)


def load_credentials(interactive: bool = False):
    """保存済みトークンを読み、必要なら更新する。interactive=True のときだけブラウザで同意する。"""
    token = config_dir() / "token.json"
    try:
        creds = _creds_from_file(token) if token.exists() else None
    except (ValueError, OSError) as e:
        if not interactive:
            raise AuthError(f"{REAUTH_HINT}（トークンを読めない: {type(e).__name__}）") from e
        creds = None
    if creds is not None and creds.expired and creds.refresh_token:
        try:
            creds.refresh(_request())
        except _refresh_error_types() as e:
            if not interactive:
                raise AuthError(f"{REAUTH_HINT}（{type(e).__name__}）") from e
            creds = None
        else:
            _save_token(creds, token)
    if creds is not None and creds.valid:
        return creds
    if not interactive:
        raise AuthError(REAUTH_HINT)
    client_file = config_dir() / "oauth-client.json"
    if not client_file.exists():
        raise AuthError(f"OAuth クライアントの JSON がありません: {client_file}")
    from google_auth_oauthlib.flow import InstalledAppFlow
    creds = InstalledAppFlow.from_client_secrets_file(str(client_file), SCOPES).run_local_server(port=0)
    _save_token(creds, token)
    return creds


def build_service(creds):
    from googleapiclient.discovery import build
    return build("searchconsole", "v1", credentials=creds, cache_discovery=False)


def query(svc, start: dt.date, end: dt.date, dimensions: list[str],
          filters: list[dict] | None = None) -> list[dict]:
    """全行を取り切って返す（25,000 行ごとに startRow で続きを取る）。"""
    out: list[dict] = []
    while True:
        body = {"startDate": str(start), "endDate": str(end), "dimensions": dimensions,
                "rowLimit": ROW_LIMIT, "startRow": len(out)}
        if filters:
            body["dimensionFilterGroups"] = [{"filters": filters}]
        page = svc.searchanalytics().query(siteUrl=SITE, body=body).execute().get("rows", [])
        out.extend(page)
        if len(page) < ROW_LIMIT:
            return out
