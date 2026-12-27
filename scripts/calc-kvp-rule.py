#!/usr/bin/env python3
"""blog/mas-kvp-basics/ の計算値（kVp 15%ルールのずれ・骨のコントラスト）を求める。

使い方: python3 scripts/calc-kvp-rule.py   （依存: spekpy, xraydb, numpy）

前提: W 12°・総ろ過 3.0 mm Al、被写体は水、検出器は CsI 0.6 mm（充填 80%）のエネルギー積分型。
一次X線だけを数える。散乱線・グリッド・電気ノイズは入れていない。
"""
import json

import numpy as np
import spekpy as sp
import xraydb

AL_MM, CSI_CM, CSI_DENSITY = 3.0, 0.06, 4.51 * 0.8


def mu(formula, density, kev):
    return xraydb.material_mu(formula, kev * 1000, density=density)


def signal(kv, water_cm, bone_cm=0):
    """1 mAs あたりの検出器信号と、体に入る側の空気カーマ（どちらも相対値）。"""
    s = sp.Spek(kvp=kv, th=12, dk=0.5, z=100)
    s.filter("Al", AL_MM)
    entrance = s.get_kerma()
    if bone_cm:
        s.filter("Bone, Cortical (ICRP)", bone_cm * 10)
    kev, fluence = s.get_spectrum()
    out = fluence * np.exp(-mu("H2O", 1.0, kev) * water_cm)
    absorbed = kev * (1 - np.exp(-mu("CsI", CSI_DENSITY, kev) * CSI_CM))
    return float((out * absorbed).sum()), float(entrance)


def main():
    res = {"needed_mAs_percent_at_kV_x1.15": {}, "bone_contrast_percent": {}}
    for kv in (60, 70, 80, 90, 100, 110, 120):
        res["needed_mAs_percent_at_kV_x1.15"][kv] = {
            w: round(100 * signal(kv, w)[0] / signal(kv * 1.15, w)[0], 1) for w in (5, 10, 20)}
    for kv in (70, 80, 100, 120):
        res["bone_contrast_percent"][kv] = round(
            100 * (1 - signal(kv, 19, bone_cm=1)[0] / signal(kv, 20)[0]), 1)
    base, base_in = signal(80, 20)
    res["from_80kV_20mAs_20cm"] = {}
    for kv in (70, 92, 100):
        sig, entrance = signal(kv, 20)
        need, rule = 20 * base / sig, 20 * 2 ** (-(kv - 80) / 12)
        res["from_80kV_20mAs_20cm"][kv] = {
            "mAs_calc": round(need, 1), "mAs_rule": round(rule, 1),
            "entrance_percent_with_rule": round(100 * rule / 20 * entrance / base_in, 1)}
    res["primary_half_value_water_cm_at_20cm"] = {
        kv: round(float(np.log(2) / np.log(signal(kv, 19.5)[0] / signal(kv, 20.5)[0])), 2)
        for kv in (60, 80, 100)}
    print(json.dumps(res, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
