/**
 * MRI 日常点検ツールの計算の中身。画面は持たない純粋な関数だけ。
 * ブラウザでは window.MriQaCore、Node では require() で使う。
 *
 * 式・ROI の決まりは scripts/mri-qa-provenance.json（NEMA MS 1・MS 3、ACR 手引き 2022 の原文との照合表）
 * だけを根拠にする。LIMITS と REF は scripts/test-mri-qa.js が照合表との一致を検査する。
 *   - SNR: NEMA MS 1 の方法1（同じ条件の2枚の差分）。式1を主、式2を併記
 *   - 均一性: NEMA MS 3 のピーク偏差（2.3.2）と ACR 方式（2.3.4）
 *   - ゴースト: ACR 手引き 2022 の 6.2〜6.3
 * ファントムの検出、ROI の自動配置、TOOL の値は規格に無い、このツールの決めごと。
 * 画像は { rows, cols, data, pixelSpacing:[縦,横] mm, phaseDirection } の形で受け取る。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MriQaCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LIMITS = { // 規格にある数値
    mroiMinFraction: 0.75,        // snr-mroi / uni-mroi
    sroiPixelFraction: 0.0015,    // uni-acr-in-nema
    ghostRoiArea_cm2: 10,         // acr-ghost-roi
    ghostRoiAspect: 4,            // acr-ghost-roi
    snrMaxInterval_s: 300,        // snr-conditions
    snrMaxSlice_mm: 10,           // snr-conditions（以下）
    uniMaxSlice_mm: 10,           // uni-scope（未満）
    uniMinMatrix: 128,            // uni-scope
    snrTrOverT1: 3,               // snr-conditions
    uniTrOverT1: 5,               // uni-scope
  };
  const FILTER_KERNEL = [1, 2, 1, 2, 4, 2, 1, 2, 1]; // uni-filter（和16で割る）
  const TOOL = { // このツールの決めごと（規格の値ではない）
    mroiDefaultFraction: 0.80, mroiMaxFraction: 0.90,
    meanShiftWarn: 0.02, sdRatioWarn: 0.10, shapeOverlapWarn: 0.95,
    ghostClear_px: 2,             // 背景 ROI とファントムの縁・FOV の縁とのすき間
    ghostMinWidth_px: 4,
  };

  function mean(a) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
  function sdUnbiased(a) {
    const m = mean(a); let s = 0;
    for (let i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / (a.length - 1));
  }
  function median(a) { const s = Float64Array.from(a).sort(); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; }

  /** 9点の低域フィルタ（NEMA MS 3 の 2.3.1）。画像の端は端の画素を延ばす（原文に決まりが無い） */
  function lowPass9(img) {
    const { rows, cols, data } = img, out = new Float64Array(rows * cols);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      let s = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const yy = Math.min(rows - 1, Math.max(0, y + j)), xx = Math.min(cols - 1, Math.max(0, x + i));
        s += FILTER_KERNEL[(j + 1) * 3 + i + 1] * data[yy * cols + xx];
      }
      out[y * cols + x] = s / 16;
    }
    return Object.assign({}, img, { data: out });
  }

  // ---------------------------------------------------------------- 形と ROI
  /** 画素の中心が形の中にあるか。g = {shape:'ellipse'|'rect', cx, cy, rx, ry}（画素。中心の画素の座標が整数） */
  function inside(g, x, y) {
    const u = (x - g.cx) / g.rx, v = (y - g.cy) / g.ry;
    return g.shape === 'rect' ? Math.abs(u) <= 1 && Math.abs(v) <= 1 : u * u + v * v <= 1;
  }
  /** 形の中の画素番号（画像の外は含まない） */
  function indices(g, rows, cols) {
    const out = [];
    for (let y = Math.max(0, Math.ceil(g.cy - g.ry)); y <= Math.min(rows - 1, Math.floor(g.cy + g.ry)); y++) {
      for (let x = Math.max(0, Math.ceil(g.cx - g.rx)); x <= Math.min(cols - 1, Math.floor(g.cx + g.rx)); x++) if (inside(g, x, y)) out.push(y * cols + x);
    }
    return out;
  }
  const pick = (data, idx) => { const v = new Float64Array(idx.length); for (let i = 0; i < idx.length; i++) v[i] = data[idx[i]]; return v; };

  /** 大津の方法のしきい値（値の上限は 99.9 パーセンタイルで切る） */
  function otsu(data) {
    const s = Float64Array.from(data).sort(), lo = s[0], hi = s[Math.floor((s.length - 1) * 0.999)];
    if (!(hi > lo)) return null;
    const B = 256, h = new Float64Array(B);
    for (let i = 0; i < data.length; i++) h[Math.min(B - 1, Math.max(0, Math.floor((data[i] - lo) / (hi - lo) * B)))]++;
    let sum = 0; for (let b = 0; b < B; b++) sum += b * h[b];
    let w0 = 0, s0 = 0, best = -1, at = 0;
    for (let b = 0; b < B - 1; b++) {
      w0 += h[b]; s0 += b * h[b];
      const w1 = data.length - w0;
      if (!w0 || !w1) continue;
      const d = s0 / w0 - (sum - s0) / w1, v = w0 * w1 * d * d;
      if (v > best) { best = v; at = b; }
    }
    return lo + (at + 1) / B * (hi - lo);
  }

  /** 4近傍のつながりに番号を振り、画素の一覧の配列を返す */
  function components(mask, rows, cols) {
    const seen = new Uint8Array(mask.length), out = [];
    for (let i0 = 0; i0 < mask.length; i0++) {
      if (!mask[i0] || seen[i0]) continue;
      const list = [i0]; seen[i0] = 1;
      for (let k = 0; k < list.length; k++) {
        const i = list[k], x = i % cols;
        const push = j => { if (mask[j] && !seen[j]) { seen[j] = 1; list.push(j); } };
        if (x > 0) push(i - 1); if (x < cols - 1) push(i + 1);
        if (i >= cols) push(i - cols); if (i + cols < mask.length) push(i + cols);
      }
      out.push(list);
    }
    return out;
  }

  /**
   * ファントムを見つける。なめらかにした画像で「背景と信号の中間」より明るい、いちばん大きなかたまり。
   * 戻り値 { geom, signal（穴を埋める前の印）, filled, area, overlap, touchesEdge }。見つからなければ例外
   */
  function detectPhantom(img) {
    const { rows, cols } = img, n = rows * cols, d = lowPass9(img).data;
    const t0 = otsu(d);
    if (t0 === null) throw new Error('画像がすべて同じ値です');
    const hi = [], lo = [];
    for (let i = 0; i < n; i++) (d[i] > t0 ? hi : lo).push(d[i]);
    if (!hi.length || !lo.length) throw new Error('ファントムを背景から分けられません');
    const t = (median(hi) + median(lo)) / 2;
    const mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) mask[i] = d[i] > t ? 1 : 0;
    const comps = components(mask, rows, cols).sort((a, b) => b.length - a.length);
    if (!comps.length || comps[0].length < 0.01 * n) throw new Error('ファントムが見つかりません（明るい領域が画像の 1% 未満）');
    const signal = new Uint8Array(n);
    for (const i of comps[0]) signal[i] = 1;
    // 画像の縁につながっていない「かたまりでない所」は穴（気泡・構造物）なので埋める
    const inv = signal.map(v => 1 - v), filled = signal.slice();
    for (const c of components(inv, rows, cols)) {
      if (!c.some(i => i < cols || i >= n - cols || i % cols === 0 || i % cols === cols - 1)) for (const i of c) filled[i] = 1;
    }
    let x0 = cols, x1 = -1, y0 = rows, y1 = -1, area = 0;
    for (let i = 0; i < n; i++) if (filled[i]) {
      const x = i % cols, y = (i - x) / cols; area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const geom = { shape: area / (w * h) >= 0.9 ? 'rect' : 'ellipse', cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: w / 2, ry: h / 2 };
    const gi = indices(geom, rows, cols); let both = 0;
    for (const i of gi) both += filled[i];
    return { geom, signal, filled, area, overlap: both / (area + gi.length - both), touchesEdge: x0 === 0 || y0 === 0 || x1 === cols - 1 || y1 === rows - 1 };
  }

  /** ファントムと同じ形・同じ中心で、面積が fraction 倍の ROI（MROI） */
  function mroiOf(geom, fraction) {
    const k = Math.sqrt(fraction);
    return Object.assign({}, geom, { rx: geom.rx * k, ry: geom.ry * k });
  }

  // ---------------------------------------------------------------- SNR（NEMA MS 1 方法1）
  function snr(img1, img2, idx) {
    if (img1.rows !== img2.rows || img1.cols !== img2.cols) throw new Error('2枚の画像の行列サイズが違います');
    const { rows, cols } = img1, diff = new Float64Array(rows * cols);
    for (let i = 0; i < diff.length; i++) diff[i] = img1.data[i] - img2.data[i];
    const signal = mean(pick(img1.data, idx)), signal2 = mean(pick(img2.data, idx));
    const sd1 = sdUnbiased(pick(diff, idx));
    if (!(sd1 > 0)) throw new Error('2枚の画素値がまったく同じです。同じ画像を2回選んでいないか確かめてください');
    const out = {
      signal, signal2, meanShift: signal2 / signal - 1, diffMean: signal - signal2,
      sd1, noise1: sd1 / Math.SQRT2, snr1: signal / (sd1 / Math.SQRT2),
      sd2: null, snr2: null, sdRatio: null, diff,
    };
    // 式2: 位相方向に隣り合う画素の差。両端とも MROI の中にある組だけ。
    // (0018,1312) は COL＝位相方向が列の向き（縦）、ROW＝行の向き（横）
    const step = { COL: cols, ROW: 1 }[img1.phaseDirection];
    if (step) {
      const m = new Uint8Array(rows * cols); for (const i of idx) m[i] = 1;
      let s = 0, k = 0;
      for (const i of idx) {
        if (step === 1 && i % cols === cols - 1) continue;
        const j = i + step;
        if (j < m.length && m[j]) { s += (diff[j] - diff[i]) * (diff[j] - diff[i]); k++; }
      }
      const sd2 = Math.sqrt(s / (2 * k)); // k ＝ Σ(mi − 1)
      if (sd2 > 0) { out.sd2 = sd2; out.snr2 = signal / (sd2 / Math.SQRT2); out.sdRatio = sd2 / sd1; }
    }
    return out;
  }

  // ---------------------------------------------------------------- 均一性（NEMA MS 3）
  const uniformityOf = (hi, lo) => (hi + lo > 0 && lo >= 0 ? 100 * (1 - (hi - lo) / (hi + lo)) : null);

  function uniformity(img, idx, useFilter) {
    const { rows, cols } = img, s = (useFilter ? lowPass9(img) : img).data;
    let max = -Infinity, min = Infinity;
    for (const i of idx) { if (s[i] > max) max = s[i]; if (s[i] < min) min = s[i]; }
    // SROI は前処理なしの画像で取る（2.3.4 はフィルタに触れていない。主の値がフィルタの設定で変わらないようにする）。
    // SROI: 画像の画素数の 0.15% の円。MROI に完全に収まる位置を1画素ずつ動かし、平均の最大・最小を探す
    const r = Math.sqrt(LIMITS.sroiPixelFraction * rows * cols / Math.PI), R = Math.floor(r), half = [];
    let count = 0;
    for (let dy = -R; dy <= R; dy++) { const h = Math.floor(Math.sqrt(r * r - dy * dy)); half.push(h); count += 2 * h + 1; }
    const m = new Uint8Array(rows * cols); for (const i of idx) m[i] = 1;
    const W = cols + 1, cs = new Float64Array(rows * W), cm = new Int32Array(rows * W);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      cs[y * W + x + 1] = cs[y * W + x] + img.data[y * cols + x]; cm[y * W + x + 1] = cm[y * W + x] + m[y * cols + x];
    }
    let hi = null, lo = null;
    for (const i of idx) {
      const x = i % cols, y = (i - x) / cols;
      if (x < R || y < R || x + R >= cols || y + R >= rows) continue;
      let v = 0, k = 0;
      for (let dy = -R; dy <= R; dy++) {
        const h = half[dy + R], a = (y + dy) * W + x - h, b = (y + dy) * W + x + h + 1;
        k += cm[b] - cm[a]; if (k < 0) break; v += cs[b] - cs[a];
      }
      if (k !== count) continue;
      v /= count;
      if (!hi || v > hi.mean) hi = { x, y, mean: v };
      if (!lo || v < lo.mean) lo = { x, y, mean: v };
    }
    return { filtered: !!useFilter, max, min, peak: uniformityOf(max, min), sroiRadius: r, sroiPixels: count, hi, lo, piu: hi ? uniformityOf(hi.mean, lo.mean) : null };
  }

  // ---------------------------------------------------------------- ゴースト（ACR 手引き 6.2〜6.3）
  /** 背景 ROI の4つの配置。置けないときは { error } */
  function ghostRois(geom, rows, cols, spacing) {
    if (!spacing) return { error: '画素の大きさ（PixelSpacing）が読めないため、10 cm² の ROI を置けません' };
    const [sy, sx] = spacing, A = LIMITS.ghostRoiArea_cm2 * 100, c = TOOL.ghostClear_px;
    const nominal = Math.sqrt(4 * A / (Math.PI * LIMITS.ghostRoiAspect)); // 楕円の短いほうの径 mm
    const make = (name, gap, across, along, limitLen, place) => { // across/along: 短径・長径の向きの画素の大きさ
      const width = Math.min(nominal, (gap - 2 * c) * across);
      if (!(width / across >= TOOL.ghostMinWidth_px)) return { name, error: name + '側の背景が狭すぎます' };
      const length = 4 * A / (Math.PI * width);
      if (length / along > limitLen - 2 * c) return { name, error: name + '側の背景が狭く、面積 10 cm² の ROI が画像に入りません' };
      return Object.assign({ name, shape: 'ellipse', aspect: length / width }, place(width / across / 2, length / along / 2));
    };
    // 縁の座標は画素の外側の端（-0.5 と cols-0.5）
    const L = geom.cx - geom.rx + 0.5, T = geom.cy - geom.ry + 0.5;
    const Rr = cols - 0.5 - (geom.cx + geom.rx), Bb = rows - 0.5 - (geom.cy + geom.ry);
    const clamp = (v, h, n) => Math.min(n - 0.5 - c - h, Math.max(-0.5 + c + h, v)); // 長径の向きだけ画像に収める
    const rois = [
      make('上', T, sy, sx, cols, (a, b) => ({ cx: clamp(geom.cx, b, cols), cy: -0.5 + T / 2, rx: b, ry: a })),
      make('下', Bb, sy, sx, cols, (a, b) => ({ cx: clamp(geom.cx, b, cols), cy: rows - 0.5 - Bb / 2, rx: b, ry: a })),
      make('左', L, sx, sy, rows, (a, b) => ({ cx: -0.5 + L / 2, cy: clamp(geom.cy, b, rows), rx: a, ry: b })),
      make('右', Rr, sx, sy, rows, (a, b) => ({ cx: cols - 0.5 - Rr / 2, cy: clamp(geom.cy, b, rows), rx: a, ry: b })),
    ];
    const bad = rois.filter(r => r.error).map(r => r.error);
    return bad.length ? { error: bad.join('。') + '。FOV を広げて撮ると測れます' } : { rois };
  }

  function ghosting(img, geom, mroiMean) {
    const { rows, cols } = img, g = ghostRois(geom, rows, cols, img.pixelSpacing);
    if (g.error) return { error: g.error, rois: null, ratio: null };
    let zeros = 0, total = 0;
    const v = g.rois.map(r => {
      const p = pick(img.data, indices(r, rows, cols)); total += p.length;
      let same = true; for (let i = 0; i < p.length; i++) { if (p[i] === 0) zeros++; if (p[i] !== p[0]) same = false; }
      return { mean: mean(p), same };
    });
    const means = { top: v[0].mean, bottom: v[1].mean, left: v[2].mean, right: v[3].mean };
    if (v.some(q => q.same)) {
      return { error: '背景が一定の値で塗りつぶされています（装置の背景処理や FOV の切り取り）。ゴーストが消されている可能性があるので、値を出しません', rois: g.rois, means, ratio: null };
    }
    return { rois: g.rois, means, zeroFraction: zeros / total, ratio: Math.abs((means.top + means.bottom - (means.left + means.right)) / (2 * mroiMean)) };
  }

  // ---------------------------------------------------------------- まとめ
  /**
   * opt: { fraction, filter, geom（手で決めた形。無ければ自動） }。img2 が無ければ SNR は出さない。
   * 戻り値の warnings は {code, text}
   */
  function analyze(img1, img2, opt) {
    const o = Object.assign({ fraction: TOOL.mroiDefaultFraction, filter: true, geom: null }, opt), { rows, cols } = img1, warnings = [];
    const warn = (code, text) => warnings.push({ code, text });
    if (!(o.fraction >= LIMITS.mroiMinFraction && o.fraction <= TOOL.mroiMaxFraction)) throw new Error('測る範囲は面積の 75〜90% で指定してください');
    let ph = null, geom = o.geom;
    if (geom) {
      if (![geom.cx, geom.cy, geom.rx, geom.ry].every(Number.isFinite) || geom.rx < 5 || geom.ry < 5) throw new Error('ファントムの位置と大きさを数字で入れてください');
      if (geom.cx - geom.rx < -0.5 || geom.cy - geom.ry < -0.5 || geom.cx + geom.rx > cols - 0.5 || geom.cy + geom.ry > rows - 0.5) throw new Error('指定したファントムの範囲が画像からはみ出しています');
    } else {
      ph = detectPhantom(img1); geom = ph.geom;
      if (ph.touchesEdge) warn('edge', 'ファントムが画像の端に接しています。はみ出していると面積の割合を正しく出せません');
      if (ph.overlap < TOOL.shapeOverlapWarn) warn('shape', '見つけた領域が円・楕円・長方形からずれています（重なり ' + Math.round(ph.overlap * 100) + '%）。枠の位置を確かめ、ずれていれば手で直してください');
    }
    const mroi = mroiOf(geom, o.fraction), idx = indices(mroi, rows, cols);
    // 面積の割合: 自動のときは見つけた領域に対する実際の割合、手動のときは指定した形に対する割合
    let enclosed, dark = 0;
    if (ph) { let k = 0; for (const i of idx) { k += ph.filled[i]; dark += 1 - ph.signal[i]; } enclosed = k / ph.area; } else enclosed = idx.length / indices(geom, rows, cols).length;
    if (enclosed < LIMITS.mroiMinFraction) warn('fraction', '測る範囲がファントムの面積の ' + (enclosed * 100).toFixed(1) + '% しかありません（規格は 75% 以上）。範囲を広げてください');
    if (dark) warn('dark', '測る範囲の中に信号の無い所があります（気泡・構造物・端の信号低下。' + dark + ' 画素）。均一性が低く出ます');
    if (Math.min(geom.rx - mroi.rx, geom.ry - mroi.ry) < 2) warn('margin', '測る範囲とファントムの縁が近すぎます（2画素未満）。縁の画素が混ざるおそれがあります');
    const mroiMean = mean(pick(img1.data, idx));
    if (!(mroiMean > 0)) throw new Error('測る範囲の平均が 0 以下です。強度画像（magnitude）を選んでください');

    const uni = uniformity(img1, idx, o.filter), ghost = ghosting(img1, geom, mroiMean);
    if (ghost.zeroFraction >= 0.5) warn('zeros', '背景の半分以上の画素が 0 です。装置の背景処理で、ゴーストが実際より小さく出ている可能性があります');
    let s = null, snrError = null;
    if (img2) {
      try { s = snr(img1, img2, idx); } catch (e) { snrError = e.message; }
      if (s) {
        if (Math.abs(s.meanShift) > TOOL.meanShiftWarn) warn('shift', '2枚の平均の信号が ' + (s.meanShift * 100).toFixed(1) + '% 違います。倍率の違い・再調整・装置の変動のどれかが考えられ、SNR は当てになりません');
        if (s.sdRatio !== null && Math.abs(1 - s.sdRatio) > TOOL.sdRatioWarn) warn('sdratio', '式1と式2の雑音が ' + Math.round(Math.abs(1 - s.sdRatio) * 100) + '% 違います。2枚の間のずれ・装置の不安定さのほか、補間（ZIP）やフィルタでも起こります');
      }
    }
    return { geom, auto: !!ph, mroi, mroiPixels: idx.length, enclosed, mroiMean, snr: s, snrError, uniformity: uni, ghost, warnings };
  }

  /** 撮像条件の点検。status は ok / off（規格の条件から外れる）/ unknown（画像から確かめられない）/ info */
  function checkConditions(a, b) {
    const out = [], add = (status, name, value, note) => out.push({ status, name, value, note });
    const f = (v, u) => (v === null || v === undefined ? '不明' : +v.toFixed(3) + (u || ''));
    if (b) {
      if (a.timeSec === null || b.timeSec === null) add('unknown', '2枚の間隔', '不明', '1枚目の終了から2枚目の開始まで5分未満（MS 1）');
      else {
        const dt = Math.abs(b.timeSec - a.timeSec);
        if (dt < LIMITS.snrMaxInterval_s) add('ok', '2枚の間隔', '開始どうしで ' + Math.round(dt) + ' 秒', '1枚目の終了から2枚目の開始まで5分未満（MS 1）');
        else add('unknown', '2枚の間隔', '開始どうしで ' + (dt / 60).toFixed(1) + ' 分', '規格は「1枚目の終了から」5分未満。画像には開始時刻しか無いので、撮像時間を引いて確かめてください');
      }
      const differ = [];
      const near = (p, q) => p === q || (p !== null && q !== null && Math.abs(p - q) <= 1e-3 * Math.max(1, Math.abs(p)));
      const arr = (p, q) => (!p && !q) || (!!p && !!q && p.length === q.length && p.every((v, i) => near(v, q[i])));
      for (const [k, n] of [['tr', 'TR'], ['te', 'TE'], ['flipAngle', 'フリップ角'], ['averages', '加算回数'], ['pixelBandwidth', '帯域'], ['sliceThickness', 'スライス厚'], ['fieldStrength', '磁場']]) if (!near(a[k], b[k])) differ.push(n);
      for (const [k, n] of [['receiveCoil', 'コイル'], ['scanningSequence', 'シーケンス'], ['phaseDirection', '位相方向'], ['imageType', '画像の種類']]) if (a[k] !== b[k]) differ.push(n);
      for (const [k, n] of [['pixelSpacing', '画素の大きさ'], ['acquisitionMatrix', '収集行列'], ['imageOrientation', '断面の向き']]) if (!arr(a[k], b[k])) differ.push(n);
      if (!(a.imagePosition && b.imagePosition ? a.imagePosition.every((v, i) => Math.abs(v - b.imagePosition[i]) < 0.1) : !a.imagePosition && !b.imagePosition)) differ.push('断面の位置');
      if (!near(a.slope, b.slope) || !near(a.intercept, b.intercept)) differ.push('画素値の倍率（Rescale）');
      add(differ.length ? 'off' : 'ok', '2枚の条件の一致', differ.length ? '違う項目: ' + differ.join('、') : '読めた項目はすべて一致', '2枚はまったく同じ条件で撮る（MS 1）');
      add('unknown', '2枚の間の再調整', '画像からは分からない', '間に調整・校正をしない（MS 1）');
    }
    const st = a.sliceThickness;
    add(st === null ? 'unknown' : st < LIMITS.uniMaxSlice_mm ? 'ok' : 'off', 'スライス厚', f(st, ' mm'), 'SNR は 10 mm 以下、均一性は 10 mm 未満');
    add(Math.min(a.rows, a.cols) >= LIMITS.uniMinMatrix ? 'ok' : 'off', '行列', a.cols + ' × ' + a.rows, '均一性は 128 × 128 以上');
    const am = (a.acquisitionMatrix || []).filter(v => v > 0);
    if (am.length === 2) {
      const interp = Math.max(...am) < Math.max(a.rows, a.cols);
      add('info', '収集行列', am.join(' × ') + (interp ? '（補間あり）' : ''), interp ? '補間した画像では隣どうしの画素の雑音が似るため、式2の雑音が小さく（SNR が高く）出ます' : '');
    }
    const sq = a.scanningSequence;
    add(!sq ? 'unknown' : /(^|\\)SE($|\\)/.test(sq) ? 'ok' : 'off', 'シーケンス', sq ? sq.replace(/\\/g, '・') : '不明', 'スピンエコー（SE）。SNR は推奨、均一性は条件');
    add('unknown', 'TR と T1', 'TR ' + f(a.tr, ' ms'), a.tr === null ? 'SNR は TR が T1 の3倍以上、均一性は5倍以上'
      : 'ファントムの T1 が SNR は ' + Math.floor(a.tr / LIMITS.snrTrOverT1) + ' ms 以下、均一性は ' + Math.floor(a.tr / LIMITS.uniTrOverT1) + ' ms 以下なら条件を満たす');
    add('unknown', '温度・負荷・フィルタ', '画像からは分からない', '22 ± 4 ℃、人体と等価な負荷、画像フィルタは切る');
    return out;
  }

  // ---------------------------------------------------------------- サンプル（計算で作った2枚）
  /** 円形ファントムの2枚。opt: { size, radius, signal, sigma, shading（端での低下率）, ghost（位相方向のずれ像の割合）, seed } */
  function makeSample(opt) {
    const o = Object.assign({ size: 256, radius: 80, signal: 1000, sigma: 10, shading: 0.08, ghost: 0.012, seed: 20261225, spacing: 1 }, opt), n = o.size;
    let st = o.seed >>> 0; // mulberry32
    const rnd = () => { st = (st + 0x6D2B79F5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
    const c = (n - 1) / 2, base = new Float64Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const q = ((x - c) ** 2 + (y - c) ** 2) / (o.radius * o.radius);
      if (q <= 1) base[y * n + x] = o.signal * (1 - o.shading * q);
    }
    const clean = base.slice(); // 位相方向（縦）に半 FOV ずれた N/2 ゴースト
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) clean[y * n + x] += o.ghost * base[((y + n / 2) % n) * n + x];
    const one = k => ({
      rows: n, cols: n, pixelSpacing: [o.spacing, o.spacing], phaseDirection: 'COL', slope: 1, intercept: 0,
      data: clean.map(v => Math.hypot(v + o.sigma * gauss(), o.sigma * gauss())),
      timeSec: 1e9 + k * 200, date: '', tr: 1000, te: 20, flipAngle: 90, averages: 1, pixelBandwidth: 150, sliceThickness: 5, fieldStrength: 1.5,
      acquisitionMatrix: [0, n, n, 0], imagePosition: [0, 0, 0], imageOrientation: [1, 0, 0, 0, 1, 0], scanningSequence: 'SE', imageType: '', receiveCoil: '',
      modality: 'MR', manufacturer: '', model: '', seriesNumber: k + 1, instanceNumber: 1, seriesInstanceUID: '', sopInstanceUID: 'sample-' + k,
    });
    return [one(0), one(1)];
  }

  return { LIMITS, TOOL, FILTER_KERNEL, lowPass9, indices, inside, detectPhantom, mroiOf, snr, uniformity, uniformityOf, ghostRois, ghosting, analyze, checkConditions, makeSample, mean, sdUnbiased };
});
