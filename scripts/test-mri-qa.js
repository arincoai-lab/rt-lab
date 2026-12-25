#!/usr/bin/env node
/**
 * MRI 日常点検ツール（mri-qa/mri-qa-core.js・mri-dicom.js）の回帰テスト。
 *
 *   node scripts/test-mri-qa.js
 *
 * 守りたいこと:
 *  1. 数値・式が原典の照合表（scripts/mri-qa-provenance.json）と一致する
 *  2. 答えの分かっている画像（手計算できる小さな画像・雑音の大きさを決めて作った画像）で正しい値が出る
 *  3. 出してはいけないときに値を出さない（同じ画像2枚・背景の塗りつぶし・ROI が入らない・圧縮 DICOM など）
 *  4. DICOM の読み取りで、画素値・位相方向・時刻を取り違えない。患者情報を拾わない
 *  5. 規格に「適合」と書かない。ACR の許容値を結果の判定に使わない（照合表の design_note の約束）
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.dirname(__dirname);
const C = require(path.join(ROOT, 'mri-qa/mri-qa-core.js'));
const D = require(path.join(ROOT, 'mri-qa/mri-dicom.js'));
const L = require(path.join(ROOT, 'mri-qa/mri-qa-log.js'));
const prov = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/mri-qa-provenance.json'), 'utf8'));
const claim = id => { const it = prov.items.find(i => i.id === id); if (!it) throw new Error('照合表に ' + id + ' が無い'); return it.claim; };

let pass = 0, fail = 0;
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL ' + msg); } };
const near = (a, b, tol, msg) => check(Number.isFinite(a) && Math.abs(a - b) <= tol, msg + '（' + a + ' / 期待 ' + b + ' ± ' + tol + '）');
const throws = (f, re, msg) => { try { f(); check(false, msg + '（例外が出ない）'); } catch (e) { check(re.test(e.message), msg + '（' + e.message + '）'); } };
const codes = r => r.warnings.map(w => w.code);
const image = (rows, cols, f, extra) => {
  const data = new Float64Array(rows * cols);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) data[y * cols + x] = f(x, y);
  return Object.assign({ rows, cols, data, pixelSpacing: [1, 1], phaseDirection: 'COL' }, extra);
};

// ---------------------------------------------------------------- 1. 照合表
{
  const L = C.LIMITS, has = (id, re, m) => check(re.test(claim(id)), '照合表 ' + id + ' の記載と違う: ' + m);
  has('snr-mroi', new RegExp(L.mroiMinFraction * 100 + '% 以上'), 'MROI（SNR）');
  has('uni-mroi', new RegExp(L.mroiMinFraction * 100 + '% 以上'), 'MROI（均一性）');
  has('uni-acr-in-nema', new RegExp('約 ' + (L.sroiPixelFraction * 100).toFixed(2) + '%'), 'SROI');
  has('acr-ghost-roi', new RegExp('約 ' + L.ghostRoiAspect + ':1、面積 約 ' + L.ghostRoiArea_cm2 + ' cm²'), '背景 ROI');
  has('snr-conditions', new RegExp(L.snrMaxInterval_s / 60 + '分未満'), '2枚の間隔');
  has('snr-conditions', new RegExp('TR ≥ ' + L.snrTrOverT1 + '×T1、スライス厚 ≤ ' + L.snrMaxSlice_mm + ' mm'), 'SNR の条件');
  has('uni-scope', new RegExp('TR ≥ ' + L.uniTrOverT1 + '×T1、スピンエコー、スライス厚 < ' + L.uniMaxSlice_mm + ' mm、行列 ≥ ' + L.uniMinMatrix), '均一性の条件');
  const k = C.FILTER_KERNEL;
  has('uni-filter', new RegExp('\\[' + [k.slice(0, 3), k.slice(3, 6), k.slice(6)].map(r => r.join(' ')).join('; ') + '\\]、重みの和 ' + k.reduce((a, b) => a + b)), 'フィルタの核');
  check(C.TOOL.mroiDefaultFraction >= L.mroiMinFraction, '既定の測る範囲が 75% 未満');
}

// ---------------------------------------------------------------- 2. 手計算できる小さな画像
{
  // 2×3 の範囲。差 = [[1,2,4],[3,8,6]]。平均 4、偏差平方和 9+4+0+1+16+4=34 → SD=√(34/5)
  const d = [1, 2, 4, 3, 8, 6], a = image(2, 3, (x, y) => 100 + d[y * 3 + x]), b = image(2, 3, () => 100), idx = [0, 1, 2, 3, 4, 5];
  const S = 104, s = C.snr(a, b, idx);
  near(s.signal, S, 1e-12, '信号は差分前の画像1の平均');
  near(s.snr1, S / (Math.sqrt(34 / 5) / Math.SQRT2), 1e-10, 'SNR 式1');
  // 縦に隣り合う差: 2, 6, 2 → 44 / (2×3)
  near(s.snr2, S / (Math.sqrt(44 / 6) / Math.SQRT2), 1e-10, 'SNR 式2（位相＝縦 COL）');
  // 横に隣り合う差: 1, 2, 5, -2 → 34 / (2×4)
  a.phaseDirection = 'ROW';
  near(C.snr(a, b, idx).snr2, S / (Math.sqrt(34 / 8) / Math.SQRT2), 1e-10, 'SNR 式2（位相＝横 ROW。行の端をまたがない）');
  a.phaseDirection = null;
  check(C.snr(a, b, idx).snr2 === null, '位相方向が不明なら式2は出さない');
  a.phaseDirection = 'ROW'; // MROI の外の画素を使わない: 画素1を抜くと 0-1・1-2 の組が消える → 差 5, -2
  near(C.snr(a, b, [0, 2, 3, 4, 5]).sd2, Math.sqrt(29 / 4), 1e-10, '式2は両端が範囲の中の組だけ');
  throws(() => C.snr(a, a, idx), /まったく同じ/, '同じ画像2枚では SNR を出さない');
  throws(() => C.snr(a, image(3, 2, () => 1), idx), /行列サイズ/, '行列サイズが違えば止める');
  near(C.uniformityOf(110, 90), 90, 1e-12, 'PIU の式');
  check(C.uniformityOf(10, -1) === null, '負の画素では均一度を出さない');
  const f = C.lowPass9(image(5, 5, (x, y) => (x === 2 && y === 2 ? 16 : 0))).data;
  check([6, 7, 8, 11, 12, 13, 16, 17, 18].every((i, q) => f[i] === C.FILTER_KERNEL[q]) && f.reduce((p, q) => p + q) === 16, 'フィルタの応答');
  check(C.lowPass9(image(4, 4, () => 7)).data.every(v => v === 7), '一様な画像はフィルタで変わらない（端も）');
}

// ---------------------------------------------------------------- 3. 答えを決めて作った画像
{
  // 均一・ゴーストなし・SNR 100。画素数約 16,000 なので SD の誤差は 0.6% 程度（許容は 3%）
  for (const [sigma, seed] of [[10, 1], [20, 2], [5, 3]]) {
    const r = C.analyze(...C.makeSample({ sigma, shading: 0, ghost: 0, seed }));
    near(r.snr.snr1, 1000 / sigma, 30 / sigma, 'SNR 式1（σ=' + sigma + '）');
    near(r.snr.snr2, 1000 / sigma, 30 / sigma, 'SNR 式2（σ=' + sigma + '）');
    check(r.ghost.ratio < 0.001, 'ゴーストの無い画像の比は 0.1% 未満');
    check(r.warnings.length === 0, '素直な画像で注意が出ない（' + codes(r) + '）');
    near(r.enclosed, 0.8, 0.01, '面積の割合 80%');
    near(r.geom.rx, 80, 1, '検出した半径'); near(r.geom.cx, 127.5, 0.6, '検出した中心');
  }
  // 雑音なしのゆるい放物面: 中心 1000、縁で 20% 低下、範囲は面積 80%（縁で 16% 低下）
  const [q] = C.makeSample({ sigma: 0, shading: 0.2, ghost: 0 }), g = { shape: 'ellipse', cx: 127.5, cy: 127.5, rx: 80, ry: 80 };
  const r = C.analyze(q, null, { geom: g, filter: false });
  near(r.uniformity.peak, C.uniformityOf(1000, 840), 0.2, 'ピーク偏差の均一度');
  check(r.uniformity.piu > r.uniformity.peak && r.uniformity.piu < 100, 'ACR 方式はピーク偏差より高く出る（平均するため）');
  check(r.snr === null && r.snrError === null, '1枚なら SNR を出さない');
  // SROI を総当たりで確かめる
  const [n1] = C.makeSample({ size: 128, radius: 40, sigma: 30, spacing: 2 }), nr = C.analyze(n1, null, { filter: false }), u = nr.uniformity;
  const inM = new Set(C.indices(nr.mroi, 128, 128)); let hi = -Infinity, lo = Infinity;
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const p = C.indices({ shape: 'ellipse', cx: x, cy: y, rx: u.sroiRadius, ry: u.sroiRadius }, 128, 128);
    if (p.length !== u.sroiPixels || !p.every(i => inM.has(i))) continue;
    const m = p.reduce((s, i) => s + n1.data[i], 0) / p.length; hi = Math.max(hi, m); lo = Math.min(lo, m);
  }
  near(u.hi.mean, hi, 1e-6, 'SROI の最大（総当たりと一致）'); near(u.lo.mean, lo, 1e-6, 'SROI の最小（総当たりと一致）');
  near(C.uniformity(q, C.indices(r.mroi, 256, 256), false).sroiPixels, 98, 5, '256×256 の SROI は約 100 画素');
  // フィルタを掛けると雑音による低下が減る
  const uf = C.analyze(n1, null, { filter: true }).uniformity;
  check(uf.peak > u.peak, 'フィルタで雑音の影響が減る'); check(uf.piu === u.piu, 'ACR 方式の値はフィルタの設定で変わらない');
}

// ---------------------------------------------------------------- 4. ゴースト
{
  const g = { shape: 'ellipse', cx: 127.5, cy: 127.5, rx: 80, ry: 80 };
  const spacing = [1, 1], G = C.ghostRois(g, 256, 256, spacing);
  check(G.rois && G.rois.length === 4, '背景 ROI を4つ置ける');
  const rowsCols = [256, 256], ph = new Set(C.indices(g, ...rowsCols));
  for (const r of G.rois) {
    const p = C.indices(r, ...rowsCols);
    near(p.length / 100, 10, 0.4, r.name + 'の ROI は約 10 cm²'); near(r.aspect, 4, 1e-9, r.name + 'の ROI は 4:1');
    check(p.every(i => !ph.has(i)), r.name + 'の ROI がファントムに重ならない');
    check(r.cx - r.rx > -0.5 && r.cy - r.ry > -0.5 && r.cx + r.rx < 255.5 && r.cy + r.ry < 255.5, r.name + 'の ROI が画像の中');
  }
  // 上下 40・左右 10、信号 1000 → |(80-20)/(2000)| = 3%。向きを変えても同じ
  const top = G.rois.slice(0, 2);
  const mk = v => image(256, 256, (x, y) => (ph.has(y * 256 + x) ? 1000 : v(x, y)));
  const jit = (x, y) => (x + y) % 2; // 一定値の塗りつぶしと見なされないための ±1
  near(C.ghosting(mk((x, y) => (top.some(r => C.inside(r, x, y)) ? 40 : 10) + jit(x, y)), g, 1000).ratio, 0.03, 2e-4, 'ゴースト比（位相＝縦）');
  near(C.ghosting(mk((x, y) => (top.some(r => C.inside(r, x, y)) ? 10 : 40) + jit(x, y)), g, 1000).ratio, 0.03, 2e-4, 'ゴースト比（位相＝横）');
  // 画素が正方形でない・狭い背景: 面積 10 cm² を保って細長くなる
  const N = C.ghostRois(g, 190, 256, [1, 1]); // cy=127.5 だと下がはみ出す
  check(!!N.error, '背景が無い側があれば置かない');
  const slim = C.ghostRois({ shape: 'ellipse', cx: 127.5, cy: 127.5, rx: 112, ry: 112 }, 256, 256, [1, 1]);
  check(slim.rois && slim.rois.every(r => r.aspect > 4 && Math.abs(Math.PI * r.rx * r.ry - 1000) < 1e-6), '狭いときは細長くして面積を保つ');
  const an = C.ghostRois({ shape: 'ellipse', cx: 127.5, cy: 63.5, rx: 80, ry: 40 }, 128, 256, [2, 1]);
  check(an.rois && an.rois.every(r => Math.abs(Math.PI * r.rx * r.ry * 2 - 1000) < 1e-6), '縦横で画素の大きさが違っても 10 cm²');
  check(/PixelSpacing/.test(C.ghostRois(g, 256, 256, null).error), '画素の大きさが不明なら置かない');
  const z = C.ghosting(mk(() => 0), g, 1000);
  check(z.ratio === null && /塗りつぶ/.test(z.error), '背景が 0 で塗りつぶされていれば「0%」と出さない');
  check(C.ghosting(mk((x, y) => (x < 40 ? 0 : 5 + jit(x, y))), g, 1000).ratio === null, '片側だけの塗りつぶしでも値を出さない');
  const zr = C.analyze(mk((x, y) => ((x + y) % 3 ? 0 : 5)), null);
  check(codes(zr).includes('zeros'), '背景の多くが 0 なら注意を出す');
  // サンプルの入れたゴースト（縦に半 FOV、1.2%）が値に出る。レイリー雑音と打ち消すので下限だけ見る
  const s = C.analyze(...C.makeSample({ sigma: 1, ghost: 0.05, shading: 0 }));
  check(s.ghost.means.top > s.ghost.means.left * 5, '位相方向の背景だけ上がる');
  near(s.ghost.ratio, 0.05, 0.003, '入れたゴースト 5% が戻る');
}

// ---------------------------------------------------------------- 5. 検出と注意
{
  const noise = (x, y) => ((x * 7919 + y * 104729) % 11);
  const rect = C.analyze(image(200, 220, (x, y) => (x >= 50 && x < 170 && y >= 40 && y < 150 ? 800 : 0) + noise(x, y)), null);
  check(rect.geom.shape === 'rect', '長方形のファントム'); near(rect.enclosed, 0.8, 0.02, '長方形の割合');
  const ell = C.analyze(image(200, 220, (x, y) => (((x - 110) / 70) ** 2 + ((y - 95) / 45) ** 2 <= 1 ? 800 : 0) + noise(x, y)), null);
  check(ell.geom.shape === 'ellipse', '楕円のファントム'); near(ell.geom.rx, 70, 1.5, '楕円の横'); near(ell.geom.ry, 45, 1.5, '楕円の縦');
  const hole = C.analyze(image(256, 256, (x, y) => (Math.hypot(x - 128, y - 128) <= 80 && Math.hypot(x - 128, y - 90) > 8 ? 800 : 0) + noise(x, y)), null);
  check(codes(hole).includes('dark'), '気泡が範囲に入れば注意'); near(hole.geom.ry, 80, 1.5, '気泡があっても外形を取れる');
  check(codes(C.analyze(image(128, 128, (x, y) => (Math.hypot(x - 64, y - 30) <= 40 ? 800 : 0) + noise(x, y)), null)).includes('edge'), '画像の端に接すれば注意');
  check(codes(C.analyze(image(256, 256, (x, y) => (x > 60 && y > 60 && x + y < 300 ? 800 : 0) + noise(x, y)), null)).includes('shape'), '三角形なら形の注意');
  throws(() => C.analyze(image(64, 64, () => 5), null), /同じ値/, '一様な画像');
  const [a, b] = C.makeSample();
  throws(() => C.analyze(a, b, { fraction: 0.5 }), /75〜90%/, '75% 未満は受け付けない');
  throws(() => C.analyze(a, b, { geom: { shape: 'ellipse', cx: 10, cy: 10, rx: 50, ry: 50 } }), /はみ出/, '手動の枠のはみ出し');
  const same = C.analyze(a, a); check(same.snr === null && /まったく同じ/.test(same.snrError) && same.uniformity.piu > 0, '同じ画像でも均一性は出し、SNR だけ止める');
  const b2 = Object.assign({}, b, { data: b.data.map(v => v * 1.05) });
  check(codes(C.analyze(a, b2)).includes('shift'), '2枚の信号が 5% 違えば注意');
  const drift = Object.assign({}, b, { data: b.data.map((v, i) => v * (1 + 0.03 * Math.sin((i % 256) / 25))) });
  const dr = C.analyze(a, drift); check(codes(dr).includes('sdratio') && dr.snr.snr2 > dr.snr.snr1, 'ゆっくりした差は式1にだけ効き、注意が出る');
  const cond = (p, q) => Object.fromEntries(C.checkConditions(p, q).map(c => [c.name, c]));
  let k = cond(a, b);
  check(k['2枚の間隔'].status === 'ok' && k['2枚の条件の一致'].status === 'ok' && k['シーケンス'].status === 'ok', 'そろった2枚の点検');
  check(cond(a, Object.assign({}, b, { timeSec: a.timeSec + 300 }))['2枚の間隔'].status === 'unknown', '開始の差が5分以上なら、違反と決めつけず確かめてもらう');
  check(cond(a, Object.assign({}, b, { timeSec: null }))['2枚の間隔'].status === 'unknown', '時刻が無ければ不明');
  for (const [p, name] of [[{ te: 30 }, 'TE'], [{ slope: 2 }, 'Rescale'], [{ imagePosition: [0, 0, 5] }, '断面の位置'], [{ receiveCoil: 'X' }, 'コイル']]) {
    k = cond(a, Object.assign({}, b, p)); check(k['2枚の条件の一致'].status === 'off' && k['2枚の条件の一致'].value.includes(name), '条件の違いを見つける: ' + name);
  }
  check(cond(Object.assign({}, a, { sliceThickness: 10 }))['スライス厚'].status === 'off', '10 mm ちょうどは均一性の条件（10 mm 未満）から外れる');
  check(cond(Object.assign({}, a, { scanningSequence: 'GR' }))['シーケンス'].status === 'off', 'グラジエントエコー');
  check(/補間あり/.test(cond(Object.assign({}, a, { acquisitionMatrix: [0, 128, 128, 0] }))['収集行列'].value), '補間の表示');
}

// ---------------------------------------------------------------- 6. DICOM
function dicom(o) {
  const ts = o.ts || '1.2.840.10008.1.2.1', explicit = ts !== '1.2.840.10008.1.2', le = ts !== '1.2.840.10008.1.2.2';
  const long = /^(OB|OW|SQ|UN|UT)$/;
  const u16 = (v, l) => { const b = Buffer.alloc(2); l ? b.writeUInt16LE(v & 0xFFFF) : b.writeUInt16BE(v & 0xFFFF); return b; };
  const u32 = (v, l) => { const b = Buffer.alloc(4); l ? b.writeUInt32LE(v) : b.writeUInt32BE(v); return b; };
  const el = (g, e, vr, val, ex = explicit, l = le, undef = false) => {
    let v = Buffer.isBuffer(val) ? val : vr === 'US' ? Buffer.concat([].concat(val).map(x => u16(x, l))) : Buffer.from(String(val), 'latin1');
    if (v.length % 2) v = Buffer.concat([v, Buffer.from(vr === 'UI' ? '\0' : ' ')]);
    const len = undef ? 0xFFFFFFFF : v.length;
    return Buffer.concat([u16(g, l), u16(e, l), ex ? (long.test(vr) ? Buffer.concat([Buffer.from(vr), Buffer.alloc(2), u32(len, l)]) : Buffer.concat([Buffer.from(vr), u16(len, l)])) : u32(len, l), v]);
  };
  const tag = (g, e, len) => Buffer.concat([u16(g, le), u16(e, le), u32(len, le)]);
  // 中に「偽の行数」と患者名が入ったシーケンス（長さ未定義・項目も長さ未定義、入れ子つき）
  const inner = Buffer.concat([el(0x28, 0x10, 'US', 9), el(0x10, 0x10, 'PN', 'NESTED^NAME'),
    el(0x40, 0x275, 'SQ', Buffer.concat([tag(0xFFFE, 0xE000, 10), Buffer.alloc(10, 1), tag(0xFFFE, 0xE0DD, 0)]), explicit, le, true)]);
  const seq = el(0x08, 0x1140, 'SQ', Buffer.concat([tag(0xFFFE, 0xE000, 0xFFFFFFFF), inner, tag(0xFFFE, 0xE00D, 0), tag(0xFFFE, 0xE0DD, 0)]), explicit, le, true);
  const px = o.pixels, body = [
    el(0x08, 0x08, 'CS', 'ORIGINAL\\PRIMARY\\M\\NORM'), el(0x08, 0x22, 'DA', o.date || '20261225'), el(0x08, 0x32, 'TM', o.time || '235900.5'), el(0x08, 0x60, 'CS', 'MR'),
    el(0x08, 0x80, 'LO', 'SECRET HOSPITAL'), seq, el(0x10, 0x10, 'PN', 'SECRET^NAME'), el(0x10, 0x20, 'LO', 'SECRET-ID'),
    el(0x18, 0x20, 'CS', 'SE'), el(0x18, 0x50, 'DS', '5'), el(0x18, 0x80, 'DS', '1000'), el(0x18, 0x1310, 'US', [0, 4, 3, 0]), el(0x18, 0x1312, 'CS', o.phase || 'ROW'),
    el(0x28, 0x02, 'US', o.spp || 1), el(0x28, 0x04, 'CS', 'MONOCHROME2'), el(0x28, 0x08, 'IS', o.frames || 1),
    el(0x28, 0x10, 'US', 2), el(0x28, 0x11, 'US', 3), el(0x28, 0x30, 'DS', '0.5\\0.75'),
    el(0x28, 0x100, 'US', 16), el(0x28, 0x101, 'US', o.bits || 16), el(0x28, 0x102, 'US', (o.bits || 16) - 1), el(0x28, 0x103, 'US', o.signed ? 1 : 0),
    el(0x28, 0x1052, 'DS', o.intercept === undefined ? '-10' : o.intercept), el(0x28, 0x1053, 'DS', o.slope === undefined ? '0.5' : o.slope),
    el(0x7FE0, 0x10, 'OW', Buffer.concat(px.map(v => u16(v, le)))),
  ];
  const b = Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), el(2, 0x10, 'UI', ts, true, true), ...body]);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}
{
  const px = [0, 100, 200, 300, 400, 65535];
  for (const ts of ['1.2.840.10008.1.2', '1.2.840.10008.1.2.1', '1.2.840.10008.1.2.2']) {
    const r = D.parse(dicom({ ts, pixels: px }));
    check(r.rows === 2 && r.cols === 3, ts + ': 行と列（入れ子の中の値と取り違えない）');
    check([...r.data].join() === px.map(v => v * 0.5 - 10).join(), ts + ': Rescale を当てた画素値');
    check(r.pixelSpacing.join() === '0.5,0.75' && r.phaseDirection === 'ROW' && r.tr === 1000 && r.sliceThickness === 5, ts + ': 撮像条件');
    check(r.acquisitionMatrix.join() === '0,4,3,0', ts + ': 収集行列');
    check(!/SECRET|NESTED/.test(JSON.stringify(r)), ts + ': 患者名・ID・施設名を拾わない');
  }
  // 日付をまたぐ撮像の間隔
  const t = (d, m) => D.parse(dicom({ pixels: px, date: d, time: m })).timeSec;
  near(t('20261226', '000130') - t('20261225', '235930'), 120, 1e-6, '日をまたいだ時刻の差');
  // 12ビット: 上位の余りのビットを無視。符号つき 12ビット
  check([...D.parse(dicom({ pixels: [0xF001, 2, 3, 4, 5, 0x0FFF], bits: 12, slope: 1, intercept: 0 })).data].join() === '1,2,3,4,5,4095', '余りのビットを無視');
  check([...D.parse(dicom({ pixels: [0x0FFF, 0x0800, 3, 4, 5, 6], bits: 12, signed: true, slope: 1, intercept: 0 })).data].join() === '-1,-2048,3,4,5,6', '符号つき 12ビット');
  throws(() => D.parse(dicom({ ts: '1.2.840.10008.1.2.4.70', pixels: px })), /圧縮/, '圧縮 DICOM');
  throws(() => D.parse(dicom({ pixels: px, frames: 20 })), /複数枚/, 'Enhanced（複数枚）');
  throws(() => D.parse(dicom({ pixels: px, spp: 3 })), /カラー/, 'カラー');
  throws(() => D.parse(dicom({ pixels: px, slope: '0' })), /RescaleSlope/, '傾き 0');
  throws(() => D.parse(dicom({ pixels: px.slice(0, 4) })), /足りません/, '画素が足りない');
  throws(() => D.parse(new ArrayBuffer(500)), /DICOM ファイルではありません/, 'DICOM でない');
  const whole = dicom({ pixels: px });
  for (let n = 140; n < whole.byteLength; n += 7) { let ok = false; try { D.parse(whole.slice(0, n)); } catch (e) { ok = !(e instanceof RangeError || e instanceof TypeError); } check(ok, '途中で切れたファイル（' + n + ' バイト）は分かる言葉で断る'); }
}

// ---------------------------------------------------------------- 6b. 記録と推移
{
  const [a, b] = C.makeSample(); Object.assign(a, { manufacturer: '=cmd|X', model: 'M "1", 改行\n入り', receiveCoil: '-HEAD', date: '20261225', patientName: 'SECRET' });
  const r = C.analyze(a, b), info = { name: '  1号機　頭部 ', date: '20261225', coilType: '多チャンネル', norm: 'なし', fraction: 80 };
  const e = L.makeEntry(a, r, info);
  check(e.name === '1号機　頭部' && e.date === '2026-12-25' && /^\d\d:\d\d:\d\d$/.test(e.time), '名前・日付・時刻');
  near(e.snr1, r.snr.snr1, 0.005, '記録の SNR'); near(e.ghost, r.ghost.ratio * 100, 0.0005, '記録のゴースト比は %');
  check(Object.keys(e).join() === L.COLUMNS.map(c => c[0]).join() && !/SECRET|sample-0/.test(JSON.stringify(e)), '決めた列だけを残す（画像・UID・患者情報を持たない）');
  const mk = p => L.normalize(Object.assign({}, e, p));
  // CSV の往復
  const list = [mk({ base: true }), mk({ date: '2026-12-26', snr1: null, snr2: null, ghost: null, model: "'quoted" }), mk({ name: '=2+3', time: '' })];
  let back = L.parseCsv(L.toCsv(list));
  check(back.errors.length === 0 && back.items.length === 3, 'CSV を読み戻せる');
  check(back.items.every((q, i) => L.COLUMNS.every(([k]) => q[k] === (typeof list[i][k] === 'string' ? list[i][k].replace(/[\t\r\n]+/g, ' ') : list[i][k]))), 'CSV の往復で値が変わらない');
  check(!/(^|,)"[=+\-@][^0-9]/m.test(L.toCsv(list)), '式として実行される文字列を書き出さない');
  // 表計算ソフトで保存し直したもの: 引用符なし・日付 2026/1/5・時刻 8:30・列の並べ替え
  back = L.parseCsv('均一性ACR方式(%),SNR(式1),撮像日,撮像時刻,メモ\r\n96.5,100,2026/1/5,8:30,x\r\n\r\nabc,1,2026/1/6,,\n96,1,2026/2/30,,\n');
  check(back.items.length === 1 && back.items[0].date === '2026-01-05' && back.items[0].time === '08:30:00' && back.items[0].piu === 96.5 && back.items[0].name === '名前なし', '保存し直した CSV');
  check(back.errors.length === 2 && /数字/.test(back.errors[0]) && /撮像日/.test(back.errors[1]), '読めない行は知らせる');
  throws(() => L.parseCsv('a,b\n1,2'), /このツールで書き出した CSV ではありません/, '別の CSV'); throws(() => L.parseCsv('"abc'), /引用符/, '切れた CSV');
  check(L.decode(new Uint8Array([0x8E, 0x42, 0x91, 0x9C, 0x93, 0xFA]).buffer) === '撮像日', 'Shift_JIS'); check(L.decode(new TextEncoder().encode('撮像日').buffer) === '撮像日', 'UTF-8');
  // まとめ・基準
  let m = L.merge([list[0]], [mk({ snr1: 50 })]); check(m.replaced === 1 && m.list.length === 1 && m.list[0].snr1 === 50 && m.list[0].base, '同じ日時は置き換え、基準の印を引き継ぐ');
  m = L.merge([mk({ time: '' })], [mk({ time: '', snr1: 50 }), mk({ time: '' })]); check(m.added === 1 && m.replaced === 1, '時刻が無ければ、値も同じときだけ同じ点検とみなす');
  m = L.merge([list[0]], [mk({ date: '2026-12-20', base: true })]); check(m.list.filter(q => q.base).length === 1 && m.list[0].date === '2026-12-20', '基準は1つだけ・古い順');
  let g = L.group(m.list, e.name); check(g.chosen && g.base.date === '2026-12-25', '選んだ基準');
  g = L.group(L.setBase(m.list, m.list[0]), e.name); check(g.base.date === '2026-12-20', '基準を変える');
  check(L.group([mk({}), mk({ date: '2026-12-01' })], e.name).base.date === '2026-12-01', '選んでいなければ最も古い記録');
  near(L.change(mk({ snr1: 90 }), mk({ snr1: 100 }), 'snr1'), -10, 1e-9, 'SNR の変化は %'); near(L.change(mk({ piu: 95 }), mk({ piu: 97 }), 'piu'), -2, 1e-9, '均一性の変化はポイント');
  check(L.change(mk({ snr1: null }), e, 'snr1') === null, '値が無ければ差を出さない');
  check(L.differs(mk({ tr: 2000, norm: 'あり', coil: 'X' }), e).join() === 'コイル名,感度補正,TR', '条件の違い'); check(L.differs(mk({ norm: '不明', te: null }), e).length === 0 && L.differs(e, e).length === 0, '不明な項目は比べない');
  // 保存の往復
  check(JSON.stringify(L.deserialize(L.serialize(list))) === JSON.stringify(L.merge([], list).list), '保存の往復'); check(L.deserialize(null).length === 0, '記録が無い');
  throws(() => L.deserialize('{"version":9,"entries":[]}'), /形式/, '違う版の記録は読まない'); throws(() => L.deserialize('{bad'), /./, '壊れた記録');
  check(L.normDate('2026-02-30') === null && L.normDate('20260105') === '2026-01-05' && L.normTime('25:00') === '', '日付と時刻の点検');
  for (const [v, s, f, c] of [[[97.1, 96.9], 9.7, 0, Infinity], [[99.9, 99.5], 4, 0, 100], [[0.1, 0.12], 1, 0, Infinity], [[5], 1, 0, Infinity], [[30, 200], 10, 0, Infinity]]) {
    const ax = L.axis(v, s, f, c); check(ax.min >= f && ax.max <= c && ax.min <= Math.min(...v) && ax.max >= Math.max(...v) && ax.max - ax.min >= s * 0.99 && ax.ticks.length >= 3 && ax.ticks.length <= 7 && ax.ticks.every(t => Math.abs(+t.toFixed(ax.digits) - t) < 1e-9), '縦軸 ' + v + ' → ' + JSON.stringify(ax));
  }
}

// ---------------------------------------------------------------- 7. ページの文面の約束
{
  const file = path.join(ROOT, 'mri-qa/index.html'), html = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  check(!!html, 'mri-qa/index.html がある');
  const text = html.replace(/<style[\s\S]*?<\/style>/g, '');
  check(!/JIS/.test(text), 'JIS に触れない（本文が未入手）');
  check(!/(に|へ)(準拠|適合)(した|して(?!い(ない|ません))|する|です)/.test(text), '規格に準拠・適合とは書かない');
  check(/多チャンネル/.test(text), '多チャンネルコイルが規格の対象外であることを書く');
  const result = (html.match(/<div class="panel" id="result"[\s\S]*?<\/div><!-- \/result -->/) || [''])[0];
  check(!!result && !/87\.5|0\.030|3\.0%|2\.5%/.test(result), '結果の欄に ACR の許容値を並べない');
  check(!/sessionStorage|indexedDB|fetch\(|XMLHttpRequest|sendBeacon|WebSocket/.test(html), '送信する処理・ほかの保存先を持たない');
  check((html.match(/localStorage\.setItem/g) || []).length === 1 && html.includes('localStorage.setItem(KEY, L.serialize('), '保存するのは記録（mri-qa-log.js の列）だけ');
  check(/このブラウザに保存します/.test(text) && /CSV/.test(text), '保存することを画面に書く');
}

console.log('\n  pass ' + pass + ' / fail ' + fail);
if (fail) process.exit(1);
console.log('  すべてのチェックを通過しました。');
