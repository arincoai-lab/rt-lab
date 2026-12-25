/**
 * MRI 日常点検ツール: DICOM の読み込み（非圧縮・1ファイル1枚のグレースケールだけ）。
 * ブラウザでは window.MriDicom、Node では require() で使う。
 *
 * 患者氏名・患者ID・生年月日・施設名は読み取らない（WANTED に無いタグは値を取り出さずに読み飛ばす）。
 * 入れ子（シーケンス）の中のタグは拾わない。同じ番号のタグが中にもあり、取り違えるため。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MriDicom = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TS = {
    '1.2.840.10008.1.2': { explicit: false, le: true },
    '1.2.840.10008.1.2.1': { explicit: true, le: true },
    '1.2.840.10008.1.2.2': { explicit: true, le: false },
  };
  // 32bit の長さを持つ VR（PS3.5 7.1.2）
  const LONG_VR = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);
  const UNDEF = 0xFFFFFFFF;

  // 読み取るタグと型（Implicit VR ではファイルに型が無いので、ここの型で読む）
  const WANTED = {
    0x00080008: ['imageType', 'CS'], 0x00080018: ['sopInstanceUID', 'UI'],
    0x00080022: ['acquisitionDate', 'DA'], 0x0008002A: ['acquisitionDateTime', 'DT'], 0x00080032: ['acquisitionTime', 'TM'],
    0x00080060: ['modality', 'CS'], 0x00080070: ['manufacturer', 'LO'], 0x00081090: ['model', 'LO'],
    0x00180020: ['scanningSequence', 'CS'], 0x00180050: ['sliceThickness', 'DS'], 0x00180080: ['tr', 'DS'], 0x00180081: ['te', 'DS'],
    0x00180083: ['averages', 'DS'], 0x00180087: ['fieldStrength', 'DS'], 0x00180095: ['pixelBandwidth', 'DS'],
    0x00181250: ['receiveCoil', 'SH'], 0x00181310: ['acquisitionMatrix', 'USn'], 0x00181312: ['phaseDirection', 'CS'], 0x00181314: ['flipAngle', 'DS'],
    0x0020000E: ['seriesInstanceUID', 'UI'], 0x00200011: ['seriesNumber', 'IS'], 0x00200013: ['instanceNumber', 'IS'],
    0x00200032: ['imagePosition', 'DS'], 0x00200037: ['imageOrientation', 'DS'],
    0x00280002: ['samplesPerPixel', 'US'], 0x00280004: ['photometric', 'CS'], 0x00280008: ['numberOfFrames', 'IS'],
    0x00280010: ['rows', 'US'], 0x00280011: ['cols', 'US'], 0x00280030: ['pixelSpacing', 'DS'],
    0x00280100: ['bitsAllocated', 'US'], 0x00280101: ['bitsStored', 'US'], 0x00280102: ['highBit', 'US'], 0x00280103: ['pixelRepresentation', 'US'],
    0x00281052: ['rescaleIntercept', 'DS'], 0x00281053: ['rescaleSlope', 'DS'],
  };

  function parse(arrayBuffer) {
    const dv = new DataView(arrayBuffer);
    const len = dv.byteLength;
    if (len < 140 || String.fromCharCode(dv.getUint8(128), dv.getUint8(129), dv.getUint8(130), dv.getUint8(131)) !== 'DICM') {
      throw new Error('DICOM ファイルではありません（先頭に DICM の印が無い）');
    }

    /** 要素の頭を読む。{tag, vr, length, start}。start は値の先頭 */
    function header(pos, explicit, le) {
      if (pos + 8 > len) throw new Error('ファイルが途中で切れています');
      const tag = ((dv.getUint16(pos, le) << 16) | dv.getUint16(pos + 2, le)) >>> 0;
      if ((tag >>> 16) === 0xFFFE || !explicit) return { tag, vr: '', length: dv.getUint32(pos + 4, le), start: pos + 8 };
      const vr = String.fromCharCode(dv.getUint8(pos + 4), dv.getUint8(pos + 5));
      if (!LONG_VR.has(vr)) return { tag, vr, length: dv.getUint16(pos + 6, le), start: pos + 8 };
      if (pos + 12 > len) throw new Error('ファイルが途中で切れています');
      return { tag, vr, length: dv.getUint32(pos + 8, le), start: pos + 12 };
    }
    /** 長さが未定義のシーケンスを、終わりの印まで読み飛ばす */
    function skipSequence(pos, explicit, le) {
      for (;;) {
        const h = header(pos, explicit, le);
        if (h.tag === 0xFFFEE0DD) return h.start;
        if (h.tag !== 0xFFFEE000) throw new Error('DICOM の構造を読み取れません（シーケンスの区切りが不正）');
        pos = h.length === UNDEF ? skipItem(h.start, explicit, le) : h.start + h.length;
      }
    }
    function skipItem(pos, explicit, le) {
      for (;;) {
        const h = header(pos, explicit, le);
        if (h.tag === 0xFFFEE00D) return h.start;
        // VR が UN で長さ未定義の中身は Implicit VR（PS3.5 6.2.2）
        pos = h.length === UNDEF ? skipSequence(h.start, explicit && h.vr !== 'UN', le) : h.start + h.length;
      }
    }
    function text(start, length) {
      let s = '';
      for (let i = start; i < start + length; i++) s += String.fromCharCode(dv.getUint8(i));
      return s.replace(/\0/g, '').trim();
    }

    let pos = 132, tsUid = '';
    while (pos + 8 <= len && dv.getUint16(pos, true) === 0x0002) {
      const h = header(pos, true, true);
      if (h.start + h.length > len) throw new Error('ファイルが途中で切れています');
      if (h.tag === 0x00020010) tsUid = text(h.start, h.length);
      pos = h.start + h.length;
    }
    const ts = TS[tsUid];
    if (!ts) throw new Error('対応していない保存形式です（圧縮 DICOM など。転送構文 ' + (tsUid || '不明') + '）。非圧縮で書き出し直してください');

    const raw = {};
    let pixel = null;
    while (pos + 8 <= len) {
      const h = header(pos, ts.explicit, ts.le);
      if (h.tag === 0x7FE00010) {
        if (h.length === UNDEF) throw new Error('圧縮された画素データには対応していません');
        pixel = h; break;
      }
      if (h.length === UNDEF) { pos = skipSequence(h.start, ts.explicit && h.vr !== 'UN', ts.le); continue; }
      if (h.start + h.length > len) throw new Error('ファイルが途中で切れています');
      const w = WANTED[h.tag];
      if (w) {
        if (w[1] === 'US' || w[1] === 'USn') {
          const v = [];
          for (let i = 0; i + 2 <= h.length; i += 2) v.push(dv.getUint16(h.start + i, ts.le));
          raw[w[0]] = w[1] === 'US' ? v[0] : v;
        } else raw[w[0]] = text(h.start, h.length);
      }
      pos = h.start + h.length;
    }

    const num = k => { const v = parseFloat(raw[k]); return Number.isFinite(v) ? v : null; };
    const nums = (k, n) => {
      const v = String(raw[k] || '').split('\\').map(Number);
      return raw[k] && v.length >= n && v.slice(0, n).every(Number.isFinite) ? v.slice(0, n) : null;
    };
    const { rows, cols } = raw;
    if (!pixel || !rows || !cols) throw new Error('画像データが見つかりません');
    if ((raw.samplesPerPixel || 1) !== 1 || /RGB|YBR|PALETTE/.test(raw.photometric || '')) throw new Error('カラー画像（画面の写しなど）には対応していません');
    const frames = parseInt(raw.numberOfFrames, 10) || 1;
    if (frames > 1) throw new Error('1ファイルに複数枚入った形式（Enhanced MR など・' + frames + '枚）には対応していません。1枚ずつの形式（Classic）で書き出してください');
    const ba = raw.bitsAllocated;
    if (ba !== 16 && ba !== 8) throw new Error('画素のビット数 ' + ba + ' には対応していません（8・16 ビットのみ）');
    const n = rows * cols;
    if (pixel.start + n * ba / 8 > len || pixel.length < n * ba / 8) throw new Error('画素データが足りません（ファイルが途中で切れている可能性）');

    const slopeRaw = num('rescaleSlope');
    if (slopeRaw === 0) throw new Error('RescaleSlope が 0 のため画素値に直せません');
    const slope = slopeRaw === null ? 1 : slopeRaw;
    const intercept = num('rescaleIntercept') || 0;
    // 保存に使うビットだけを取り出す（上の余りのビットに別の情報が入っていることがある）
    const bs = raw.bitsStored || ba;
    const hb = raw.highBit === undefined ? bs - 1 : raw.highBit;
    const up = 32 - (hb + 1), down = 32 - bs, signed = raw.pixelRepresentation === 1;
    const data = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const v = (ba === 16 ? dv.getUint16(pixel.start + i * 2, ts.le) : dv.getUint8(pixel.start + i)) << up;
      data[i] = (signed ? v >> down : v >>> down) * slope + intercept;
    }

    const ps = nums('pixelSpacing', 2);
    return {
      rows, cols, data, slope, intercept,
      pixelSpacing: ps && ps[0] > 0 && ps[1] > 0 ? ps : null, // [行の間隔(縦), 列の間隔(横)] mm
      phaseDirection: /^(ROW|COL)$/.test(raw.phaseDirection || '') ? raw.phaseDirection : null,
      timeSec: acquisitionSeconds(raw),
      date: ((raw.acquisitionDate || raw.acquisitionDateTime || '').match(/^\d{8}/) || [''])[0],
      tr: num('tr'), te: num('te'), flipAngle: num('flipAngle'), averages: num('averages'), pixelBandwidth: num('pixelBandwidth'),
      sliceThickness: num('sliceThickness'), fieldStrength: num('fieldStrength'),
      acquisitionMatrix: raw.acquisitionMatrix || null,
      imagePosition: nums('imagePosition', 3), imageOrientation: nums('imageOrientation', 6),
      scanningSequence: raw.scanningSequence || '', imageType: raw.imageType || '', receiveCoil: raw.receiveCoil || '',
      modality: raw.modality || '', manufacturer: raw.manufacturer || '', model: raw.model || '',
      seriesNumber: num('seriesNumber'), instanceNumber: num('instanceNumber'),
      seriesInstanceUID: raw.seriesInstanceUID || '', sopInstanceUID: raw.sopInstanceUID || '',
    };
  }

  /** 収集の開始時刻（秒）。日付と時刻の両方が読めなければ null（日をまたぐと差を取り違えるため） */
  function acquisitionSeconds(raw) {
    let d = raw.acquisitionDate || '', t = raw.acquisitionTime || '';
    if (!(d && t) && raw.acquisitionDateTime) { d = raw.acquisitionDateTime.slice(0, 8); t = raw.acquisitionDateTime.slice(8).replace(/[+-]\d{4}$/, ''); }
    const dm = d.match(/^(\d{4})(\d\d)(\d\d)$/), tm = t.match(/^(\d\d)(\d\d)(\d\d(?:\.\d+)?)/);
    if (!dm || !tm) return null;
    return Date.UTC(+dm[1], +dm[2] - 1, +dm[3]) / 1000 + +tm[1] * 3600 + +tm[2] * 60 + +tm[3];
  }

  return { parse, WANTED };
});
