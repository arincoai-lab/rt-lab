/**
 * MRI 日常点検ツールの「記録」の中身（1回の点検＝1件）。画面も保存も持たない純粋な関数だけ。
 * ブラウザでは window.MriQaLog、Node では require() で使う。
 *
 * 記録するのは計算した値と撮像条件だけ。画像・患者氏名・ID・施設名・UID は持たない。
 * CSV は書き出しと読み込みで同じ列（COLUMNS）を使う。表計算ソフトで開いて保存し直したもの
 * （日付が 2026/12/25・文字コードが Shift_JIS）も読めるようにする。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MriQaLog = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = 1, MAX_NAME = 40, MAX_ENTRIES = 5000;
  // [キー, CSV の見出し, 型（s 文字・n 数・b ○か空）, 書き出しの桁数]
  const COLUMNS = [
    ['name', '記録の名前', 's'], ['date', '撮像日', 's'], ['time', '撮像時刻', 's'], ['base', '基準', 'b'],
    ['snr1', 'SNR(式1)', 'n', 2], ['snr2', 'SNR(式2)', 'n', 2], ['piu', '均一性ACR方式(%)', 'n', 2], ['peak', '均一性ピーク偏差(%)', 'n', 2], ['ghost', 'ゴースト比(%)', 'n', 3],
    ['mean', '信号の平均', 'n', 2], ['noise', '雑音(式1)', 'n', 3], ['shift', '2枚の信号差(%)', 'n', 2],
    ['maker', 'メーカー', 's'], ['model', '機種', 's'], ['field', '磁場(T)', 'n'], ['coil', 'コイル名', 's'], ['coilType', 'コイルの種類', 's'], ['norm', '感度補正', 's'],
    ['tr', 'TR(ms)', 'n'], ['te', 'TE(ms)', 'n'], ['nex', '加算回数', 'n'], ['bw', '帯域(Hz/px)', 'n'], ['slice', 'スライス厚(mm)', 'n'], ['matrix', '行列', 's'], ['pixel', '画素(mm)', 's'],
    ['fraction', '測る範囲の設定(%)', 'n'], ['filter', 'ピーク偏差の9点フィルタ', 's'], ['frame', '枠', 's'], ['warn', '注意', 's'],
  ];
  const REQUIRED = ['date', 'piu'];
  // 値を比べる前提になる条件。違えば「条件が違う」と示し、グラフの線から外す
  const CONDITIONS = [['maker', 'メーカー'], ['model', '機種'], ['field', '磁場'], ['coil', 'コイル名'], ['coilType', 'コイルの種類'], ['norm', '感度補正'], ['tr', 'TR'], ['te', 'TE'],
    ['nex', '加算回数'], ['bw', '帯域'], ['slice', 'スライス厚'], ['matrix', '行列'], ['pixel', '画素の大きさ'], ['fraction', '測る範囲']];

  const pad = (v, n) => String(v).padStart(n || 2, '0');
  function normDate(s) {
    const m = String(s || '').trim().match(/^(\d{4})[-/.年]?(\d{1,2})[-/.月]?(\d{1,2})日?$/);
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? m[1] + '-' + pad(m[2]) + '-' + pad(m[3]) : null;
  }
  function normTime(s) {
    const m = String(s || '').trim().match(/^(\d{1,2}):(\d\d)(?::(\d\d)(?:\.\d+)?)?$/);
    return m && +m[1] < 24 && +m[2] < 60 && +(m[3] || 0) < 60 ? pad(m[1]) + ':' + m[2] + ':' + (m[3] || '00') : '';
  }
  const cleanName = s => String(s || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_NAME);

  /** 計算結果から1件を作る。a: 画像1、r: MriQaCore.analyze の戻り値、info: {name, date, coilType, norm, fraction} */
  function makeEntry(a, r, info) {
    const s = r.snr, u = r.uniformity, g = r.ghost, t = a.timeSec === null || a.timeSec === undefined ? '' : new Date(Math.floor(a.timeSec) * 1000).toISOString().slice(11, 19);
    return normalize({
      name: info.name, date: info.date, time: t, base: false,
      snr1: s ? s.snr1 : null, snr2: s ? s.snr2 : null, piu: u.piu, peak: u.peak, ghost: g.ratio === null ? null : g.ratio * 100,
      mean: r.mroiMean, noise: s ? s.noise1 : null, shift: s ? s.meanShift * 100 : null,
      maker: a.manufacturer, model: a.model, field: a.fieldStrength, coil: a.receiveCoil, coilType: info.coilType, norm: info.norm,
      tr: a.tr, te: a.te, nex: a.averages, bw: a.pixelBandwidth, slice: a.sliceThickness, matrix: a.cols + 'x' + a.rows,
      pixel: a.pixelSpacing ? +a.pixelSpacing[1].toFixed(4) + 'x' + +a.pixelSpacing[0].toFixed(4) : '',
      fraction: info.fraction, filter: u.filtered ? 'あり' : 'なし', frame: r.auto ? '自動' : '手動',
      warn: r.warnings.map(w => w.text).concat(r.snrError || [], g.error || []).join(' / '),
    });
  }

  /** 型と桁をそろえる（保存・CSV・読み戻しのどれを通っても同じ値になる）。決められた列だけを残す */
  function normalize(e) {
    const out = {};
    for (const [k, , type, digits] of COLUMNS) {
      const v = e[k];
      if (type === 'n') out[k] = typeof v === 'number' && Number.isFinite(v) ? (digits === undefined ? v : +v.toFixed(digits)) : null;
      else if (type === 'b') out[k] = v === true;
      else out[k] = v === null || v === undefined ? '' : String(v);
    }
    out.name = cleanName(out.name) || '名前なし';
    out.date = normDate(out.date); out.time = normTime(out.time);
    if (!out.date) throw new Error('撮像日が読めません');
    return out;
  }

  const when = e => e.date + 'T' + (e.time || '00:00:00');
  const byTime = (a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0);
  /** 同じ点検か。時刻があれば名前＋日時、無ければ値も含めて全部同じとき */
  const sameCheck = (a, b) => a.name === b.name && a.date === b.date && a.time === b.time && (a.time !== '' || COLUMNS.every(([k]) => k === 'base' || a[k] === b[k]));

  /** list に items を足した新しい配列。同じ点検は新しい方で置き換え、基準の印は引き継ぐ */
  function merge(list, items) {
    const out = list.slice(); let added = 0, replaced = 0;
    for (const e of items) {
      const i = out.findIndex(o => sameCheck(o, e)), base = e.base && !out.some((o, j) => j !== i && o.name === e.name && o.base);
      if (i >= 0) { out[i] = Object.assign({}, e, { base: out[i].base || base }); replaced++; } else { out.push(Object.assign({}, e, { base })); added++; }
    }
    if (out.length > MAX_ENTRIES) throw new Error('記録が ' + MAX_ENTRIES + ' 件を超えます。古い記録を CSV に書き出してから消してください');
    return { list: out.sort(byTime), added, replaced };
  }
  const names = list => [...new Set(list.map(e => e.name))].sort((a, b) => a.localeCompare(b, 'ja'));
  /** 名前ごとの記録（古い順）と基準。基準の印が無ければ、いちばん古い記録を基準にする */
  function group(list, name) {
    const items = list.filter(e => e.name === name).sort(byTime), chosen = items.find(e => e.base);
    return { items, base: chosen || items[0] || null, chosen: !!chosen };
  }
  const setBase = (list, target) => list.map(e => (e.name === target.name ? Object.assign({}, e, { base: e === target }) : e));

  /** 基準と違う条件の名前。どちらかが不明な項目は比べない */
  function differs(e, base) {
    const unknown = v => v === null || v === undefined || v === '' || v === '不明';
    return CONDITIONS.filter(([k]) => {
      const a = e[k], b = base[k];
      if (unknown(a) || unknown(b)) return false;
      return typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) > 1e-3 * Math.max(1, Math.abs(b)) : a !== b;
    }).map(q => q[1]);
  }
  /** 基準との差。SNR は比（%）、均一性とゴースト比は % の値どうしの引き算（ポイント） */
  function change(e, base, key) {
    if (e[key] === null || base[key] === null) return null;
    return key === 'snr1' ? (base[key] > 0 ? (e[key] / base[key] - 1) * 100 : null) : e[key] - base[key];
  }

  // ---------------------------------------------------------------- CSV
  // 表計算ソフトで式として実行されないよう、= + - @ で始まる文字列には ' を付ける（読み込みで外す）
  const guard = t => (/^['=+\-@]/.test(t) ? "'" + t : t);
  const cell = (e, [k, , type]) => (type === 'n' ? (e[k] === null ? '' : String(e[k])) : type === 'b' ? (e[k] ? '○' : '') : guard(e[k].replace(/[\t\r\n]+/g, ' ')));
  const row = e => COLUMNS.map(c => cell(e, c));
  const toCsv = list => '\ufeff' + [COLUMNS.map(c => c[1])].concat(list.map(row)).map(r => r.map(v => '"' + v.replace(/"/g, '""') + '"').join(',')).join('\r\n') + '\r\n';

  function splitCsv(text) {
    const rows = [[]]; let v = '', q = false;
    const s = text.replace(/^\ufeff/, '');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c !== '"') v += c; else if (s[i + 1] === '"') { v += c; i++; } else q = false; }
      else if (c === '"' && v === '') q = true;
      else if (c === ',') { rows[rows.length - 1].push(v); v = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; rows[rows.length - 1].push(v); v = ''; rows.push([]); }
      else v += c;
    }
    if (q) throw new Error('CSV の引用符が閉じていません（途中で切れている可能性）');
    rows[rows.length - 1].push(v);
    return rows.filter(r => r.some(x => x.trim() !== ''));
  }
  /** 戻り値 { items, errors }。読めない行は飛ばさず errors に行番号つきで返す */
  function parseCsv(text) {
    const rows = splitCsv(text), items = [], errors = [], head = (rows[0] || []).map(h => h.trim());
    const at = COLUMNS.map(c => head.indexOf(c[1]));
    if (REQUIRED.some(k => at[COLUMNS.findIndex(c => c[0] === k)] < 0)) throw new Error('このツールで書き出した CSV ではありません（見出しの「撮像日」「均一性ACR方式(%)」が無い）');
    rows.slice(1).forEach((r, i) => {
      try {
        const e = {};
        COLUMNS.forEach(([k, h, type], c) => {
          const t = at[c] < 0 || r[at[c]] === undefined ? '' : r[at[c]].trim();
          if (type === 'n') {
            if (t !== '' && !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) throw new Error('「' + h + '」が数字ではありません');
            e[k] = t === '' ? null : Number(t);
          } else e[k] = type === 'b' ? t !== '' : t.replace(/^'(?=['=+\-@])/, '');
        });
        items.push(normalize(e));
      } catch (x) { errors.push((i + 2) + '行目: ' + x.message); }
    });
    return { items, errors };
  }
  /** CSV のバイト列を文字にする。UTF-8 で読めなければ Shift_JIS（Excel で保存し直したもの） */
  function decode(buffer) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch (e) { return new TextDecoder('shift_jis').decode(buffer); }
  }

  // ---------------------------------------------------------------- 保存用の文字列
  const serialize = list => JSON.stringify({ version: VERSION, entries: list });
  function deserialize(text) {
    if (text === null || text === '') return [];
    const o = JSON.parse(text);
    if (!o || o.version !== VERSION || !Array.isArray(o.entries)) throw new Error('記録の形式が違います');
    return o.entries.map(normalize).sort(byTime);
  }

  /** グラフの縦軸 { min, max, ticks }。わずかな変動を大きく見せないよう、minSpan より狭くしない */
  function axis(values, minSpan, floor, ceil) {
    let lo = Math.min(...values), hi = Math.max(...values);
    const span = Math.max((hi - lo) * 1.2, minSpan), mid = (lo + hi) / 2;
    lo = mid - span / 2; hi = mid + span / 2;
    if (lo < floor) { hi += floor - lo; lo = floor; }
    if (hi > ceil) { lo = Math.max(floor, lo - (hi - ceil)); hi = ceil; }
    const raw = (hi - lo) / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= raw * 0.999);
    const min = Math.max(floor, Math.floor(lo / step + 1e-9) * step), max = Math.min(ceil, Math.ceil(hi / step - 1e-9) * step), ticks = [];
    for (let t = min; t <= max + step * 1e-6; t += step) ticks.push(+t.toFixed(10));
    return { min, max, ticks, digits: Math.max(0, -Math.floor(Math.log10(step) + 1e-9) + (step / p === 2.5 ? 1 : 0)) };
  }

  /** 計算で作った推移の例（保存しない） */
  function sampleEntries() {
    const out = [], n = 14;
    for (let i = 0; i < n; i++) {
      const w = Math.sin(i * 2.3) + 0.6 * Math.cos(i * 5.1), drop = i > 9 ? (i - 9) * 3.2 : 0;
      const d = new Date(Date.UTC(2026, 8, 7 + i * 7)).toISOString().slice(0, 10), other = i === 6;
      out.push(normalize({ name: 'サンプル', date: d, time: '08:30:00', base: false, snr1: (other ? 134 : 97) + w * 0.9 - drop, snr2: (other ? 134 : 97) + w * 0.8 - drop, piu: 96.6 + w * 0.12 - drop * 0.03, peak: 95 + w * 0.2, ghost: 0.45 + w * 0.05 + drop * 0.03,
        mean: 970, noise: 10, shift: 0.02, field: 1.5, tr: 1500, te: 20, nex: other ? 2 : 1, slice: 5, matrix: '256x256', pixel: '1x1', fraction: 80, filter: 'あり', frame: '自動', warn: '', coilType: '不明', norm: 'なし' }));
    }
    return out;
  }

  return { COLUMNS, CONDITIONS, MAX_NAME, makeEntry, normalize, normDate, normTime, cleanName, merge, names, group, setBase, differs, change, row, toCsv, parseCsv, decode, serialize, deserialize, axis, sampleEntries, when };
});
