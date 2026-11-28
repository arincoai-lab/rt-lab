"""ページの表記をそろえる（API・改善台帳・git のファイル名を同じキーで突き合わせるため）。"""
from __future__ import annotations

from urllib.parse import urlsplit


def normalize_page(url_or_path: str) -> str:
    """`https://rt-ai-lab.com/blog/x/index.html?a=1` → `/blog/x/`。ルートは `/`。"""
    s = url_or_path.strip()
    path = urlsplit(s).path if "://" in s else s.split("?", 1)[0].split("#", 1)[0]
    if not path.startswith("/"):
        path = "/" + path
    if path.endswith("/index.html"):
        path = path[: -len("index.html")]
    last = path.rsplit("/", 1)[-1]
    if last and "." not in last:
        path += "/"
    return path or "/"
