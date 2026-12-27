#!/usr/bin/env python3
"""blog/mri-contrast-basics/ の比較図（T1強調・T2強調・プロトン密度強調・FLAIR）を作る。

使い方: python3 scripts/generate-mri-contrast-figure.py --font <日本語フォント.ttf>
出力:   assets/blog/mri-t1-t2-pd-flair.png（1000x1140）

模式ファントムの形・緩和値・信号の式は mri-simulator/index.html と同じ（buildPhantom / TISSUES / SEQ）。
患者画像は使っていない。FLAIR の TI だけは、ツールのプリセット（TR≫T1 の近似値 2426 ms）でなく、
TR 9000 ms を入れた式で脳脊髄液がゼロになる 2168 ms を使う。
依存: numpy, Pillow
"""
import argparse
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "blog", "mri-t1-t2-pd-flair.png")

# T1[ms], T2[ms], プロトン密度（mri-simulator の TISSUES と同じ値）
TISSUES = {
    "air": (1, 0.1, 0.0), "fat": (260, 80, 0.90), "bone": (250, 1, 0.05),
    "csf": (3500, 1500, 1.00), "gm": (950, 100, 0.80), "wm": (600, 80, 0.70),
    "lesion": (1200, 150, 0.75),
}
KEYS = list(TISSUES)
IDX = {k: i for i, k in enumerate(KEYS)}

# 名前, 説明, TR, TE, TI, 表示の明るさ（ウインドウ調整にあたる倍率）
PANELS = [
    ("T1強調", "水は黒・脂肪は白", 500, 15, None, 1.45),
    ("T2強調", "水は白", 4000, 100, None, 1.45),
    ("PD強調", "明暗の差が小さい", 2500, 15, None, 1.20),
    ("FLAIR", "水だけ黒いT2強調", 9000, 100, 2168, 2.40),
]
PANEL, GAP, LABEL = 490, 20, 70
SUPER = 4          # 縁をなめらかにするための拡大率
CROP = (14, 2, 226, 238)  # ファントム座標（240x240）で使う範囲


def signal(tissue, tr, te, ti):
    t1, t2, pd = TISSUES[tissue]
    mz = 1 - math.exp(-tr / t1) if ti is None else \
        abs(1 - 2 * math.exp(-ti / t1) + math.exp(-tr / t1))
    return pd * mz * math.exp(-te / t2)


def phantom():
    n = 240 * SUPER
    y, x = np.mgrid[0:n, 0:n] / SUPER
    dx, dy = x - 120, y - 120

    def ell(rx, ry):
        return (dx / rx) ** 2 + (dy / ry) ** 2

    lab = np.full((n, n), IDX["air"], np.uint8)
    lab[ell(100, 112) <= 1] = IDX["fat"]
    lab[ell(94, 106) <= 1] = IDX["bone"]
    inner = ell(88, 100) <= 1
    lab[inner] = IDX["csf"]
    theta = np.arctan2(dy, dx)
    wob = 1 + 0.05 * np.sin(11 * theta) + 0.025 * np.sin(23 * theta + 1.3)
    rx, ry = 83 * wob, 95 * wob
    e = (dx / rx) ** 2 + (dy / ry) ** 2
    brain = (ell(83, 95) <= 1) & (e <= 1)
    lab[brain] = IDX["gm"]
    lab[brain & (e <= (1 - 12 / ((rx + ry) / 2)) ** 2)] = IDX["wm"]

    for ox, oy, a, b, rot, k in [
        (-15, -4, 12, 26, -0.28, "csf"), (15, -4, 12, 26, 0.28, "csf"),
        (0, 2, 3, 16, 0, "csf"),
        (-30, -2, 12, 16, -0.2, "gm"), (30, -2, 12, 16, 0.2, "gm"),
        (40, -30, 9, 7, 0.3, "lesion"), (-34, 26, 6, 5, 0, "lesion"),
    ]:
        c, s = math.cos(rot), math.sin(rot)
        u, v = (dx - ox) * c + (dy - oy) * s, -(dx - ox) * s + (dy - oy) * c
        lab[inner & ((u / a) ** 2 + (v / b) ** 2 <= 1)] = IDX[k]
    return lab


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--font", required=True)
    font_path = ap.parse_args().font

    def font(size, weight):
        f = ImageFont.truetype(font_path, size)
        try:
            f.set_variation_by_axes([weight])
        except OSError:
            pass  # 可変フォントでなければそのまま使う
        return f

    lab = phantom()
    cell = PANEL + LABEL
    canvas = Image.new("L", (PANEL * 2 + GAP, cell * 2 + GAP), 0)
    draw = ImageDraw.Draw(canvas)
    for i, (name, note, tr, te, ti, gain) in enumerate(PANELS):
        lut = np.array([min(1, signal(k, tr, te, ti) * gain) * 255 for k in KEYS])
        im = Image.fromarray(lut[lab].astype(np.uint8)).crop([c * SUPER for c in CROP])
        w = round(PANEL * im.width / im.height)
        ox, oy = (i % 2) * (PANEL + GAP), (i // 2) * (cell + GAP)
        canvas.paste(im.resize((w, PANEL), Image.LANCZOS), (ox + (PANEL - w) // 2, oy + LABEL))
        big, small = font(34, 700), font(24, 400)
        draw.text((ox + 16, oy + 50), name, 255, big, anchor="ls")
        draw.text((ox + PANEL - 12, oy + 50), note, 205, small, anchor="rs")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    canvas.save(OUT)
    print(OUT, canvas.size, os.path.getsize(OUT))


if __name__ == "__main__":
    main()
