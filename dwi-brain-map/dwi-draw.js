/* 断面の模式図を DWI / ADC map 風に描く。dwi-shapes.js の形を使う（ツール本体と記事の図の作成で共用）。 */
(function () {
  'use strict';
  const S = window.DwiShapes, D = window.DwiData;
  const TONE = { dwi: { gm: 112, wm: 80, dgm: 98, mid: 94, csf: 14, les: 250 }, adc: { gm: 118, wm: 104, dgm: 108, mid: 110, csf: 236, les: 34 } };
  const g = v => `rgb(${v},${v},${v})`;
  const cache = new Map();

  /** 病変の無い土台。粗さ（grid）ごとに一度だけ描く */
  function base(slice, seq, grid) {
    const key = slice + seq + grid; if (cache.has(key)) return cache.get(key);
    const [bx, by, bw, bh] = S[slice].box, T = TONE[seq], k = grid / bw * 2, big = document.createElement('canvas');
    big.width = Math.round(bw * k); big.height = Math.round(bh * k);
    const c = big.getContext('2d');
    c.fillStyle = '#000'; c.fillRect(0, 0, big.width, big.height);
    c.setTransform(k, 0, 0, k, -bx * k, -by * k);
    const both = f => { for (const m of [1, -1]) { c.save(); c.scale(m, 1); f(); c.restore(); } };
    for (const [tone, d] of S[slice].parts) both(() => { const p = new Path2D(d); c.fillStyle = c.strokeStyle = g(T[tone]); c.lineWidth = 0.8; c.fill(p); c.stroke(p); });
    both(() => { c.strokeStyle = g(seq === 'dwi' ? 48 : 180); c.lineWidth = 2.2; c.lineCap = 'round'; for (const d of S[slice].sulci) c.stroke(new Path2D(d)); });
    c.strokeStyle = g(seq === 'dwi' ? 30 : 205); c.lineWidth = 2.6;
    for (const [a, b] of S[slice].fissure) { c.beginPath(); c.moveTo(0, a); c.lineTo(0, b); c.stroke(); }
    const o = { cv: big, k }; cache.set(key, o); return o;
  }

  /** lesions = [{ id, side, level }]。粗い格子に描いてから拡大し、DWI らしいぼけと雑音を付ける */
  window.DwiDraw = function (cv, slice, seq, lesions, grid, width) {
    const [bx, by, bw, bh] = S[slice].box, b = base(slice, seq, grid), w = Math.round(grid), h = Math.round(grid * bh / bw);
    const big = document.createElement('canvas'); big.width = b.cv.width; big.height = b.cv.height;
    const c = big.getContext('2d'); c.drawImage(b.cv, 0, 0); c.setTransform(b.k, 0, 0, b.k, -bx * b.k, -by * b.k);
    for (const l of lesions) for (const m of [1, -1]) if (D.byId(l.id).noside || (m === 1) === (l.side === 'L')) {
      c.save(); c.scale(m, 1); c.fillStyle = g(l.level || TONE[seq].les);
      for (const [id, d] of S[slice].regions) if (id === l.id) c.fill(new Path2D(d));
      c.restore();
    }
    const sm = document.createElement('canvas'); sm.width = w; sm.height = h;
    const s = sm.getContext('2d'); s.imageSmoothingQuality = 'high'; s.drawImage(big, 0, 0, w, h);
    const im = s.getImageData(0, 0, w, h); let seed = 7;
    for (let i = 0; i < im.data.length; i += 4) { seed = (seed * 16807) % 2147483647; im.data[i] = im.data[i + 1] = im.data[i + 2] = Math.max(0, im.data[i] + (seed / 2147483647 - 0.5) * 18); }
    s.putImageData(im, 0, 0);
    cv.width = width; cv.height = Math.round(width * bh / bw);
    const o = cv.getContext('2d'); o.imageSmoothingQuality = 'high'; o.drawImage(sm, 0, 0, cv.width, cv.height);
  };
})();
