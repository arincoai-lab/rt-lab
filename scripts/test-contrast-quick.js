#!/usr/bin/env node
/**
 * contrast-quick（造影剤クイック計算）の画面操作の回帰テスト。
 *
 *   node scripts/test-contrast-quick.js
 *
 * ページのスクリプトを最小限の DOM の代わりの上で動かし、利用者と同じ順に操作して表示を読む。
 * 2026-12-23 に見つかった2つの誤りの再発を防ぐ。
 *  - 「ヨード注入速度（最大）」が希釈相の混合比を常に 50% として計算していた
 *  - 身長が空のまま投与量設計の方法を切り替えると、ヨード量が換算されず単位だけが変わった
 *    （体表面積法へ: 86 mL のはずが 2 mL。体重比例法へ: 86 mL のはずが 3,101 mL）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '../contrast-quick/index.html'), 'utf8');
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])
  .find((s) => s.includes('phaseEditor'));
if (!script) { console.error('contrast-quick のスクリプトが見つからない'); process.exit(1); }

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; } else { fail++; console.log('  FAIL: ' + msg); }
}
const near = (a, b, rel) => Math.abs(a - b) <= Math.abs(b) * rel;

class El {
  constructor(attrs) {
    this.value = attrs.value || '';
    this.dataset = {};
    for (const k of Object.keys(attrs)) if (k.startsWith('data-')) this.dataset[k.slice(5)] = attrs[k];
    this.innerHTML = '';
    this.textContent = '';
    this.listeners = {};
    const classes = new Set((attrs.class || '').split(/\s+/));
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
    };
  }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  fire(type, target) { (this.listeners[type] || []).forEach((fn) => fn({ type, target: target || this })); }
}

function openPage() {
  const byId = {}, buttons = [];
  for (const m of html.slice(0, html.indexOf('<script>\n')).matchAll(/<(\w+)((?:\s+[\w-]+(?:="[^"]*")?)+)\s*>/g)) {
    const attrs = {};
    for (const a of m[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attrs[a[1]] = a[2] || '';
    const el = new El(attrs);
    if (attrs.id) byId[attrs.id] = el;
    if (m[1] === 'button') buttons.push(el);
  }
  const having = (key) => buttons.filter((b) => key in b.dataset);
  const groups = {
    '#methodGroup .radio-pill': having('method'),
    '#doseModeGroup .radio-pill': having('dosemode'),
    '#concPresets .preset-btn': having('conc'),
    '[data-preset]': having('preset'),
  };
  const doc = {
    activeElement: null,
    getElementById(id) {
      if (!byId[id]) throw new Error('id がページにない: ' + id);
      return byId[id];
    },
    querySelectorAll(sel) {
      if (!groups[sel]) throw new Error('テストの DOM が知らないセレクタ: ' + sel);
      return groups[sel];
    },
  };
  vm.runInNewContext(script, { document: doc });

  const click = (key, value) => having(key).find((b) => b.dataset[key] === value).fire('click');
  const number = (text) => parseFloat(text.replace(/,/g, ''));
  return {
    method: (v) => click('method', v),
    doseMode: (v) => click('dosemode', v),
    preset: (v) => click('preset', v),
    // 1文字ずつ打つ。打っている途中の表示は eachKey で見る
    type(id, text, eachKey) {
      const el = doc.activeElement = byId[id];
      for (let i = text ? 1 : 0; i <= text.length; i++) {
        el.value = text.slice(0, i);
        el.fire('input');
        if (eachKey) eachKey(el.value);
      }
    },
    // 別のウィンドウに移っただけのときは、blur が出ても欄はフォーカスを持ったまま
    switchWindow(id) { byId[id].fire('blur'); },
    leave(id) { doc.activeElement = null; ['change', 'blur', 'focusout'].forEach((t) => byId[id].fire(t)); },
    fill(id, text) { this.type(id, text); this.leave(id); },
    phase(idx, field, value) {
      byId.phaseEditor.fire('input', { dataset: { idx: String(idx), field }, value: String(value) });
    },
    kind(idx, kind) {
      byId.phaseEditor.fire('change', { dataset: { idx: String(idx), kindsel: '' }, value: kind });
    },
    addPhase: () => byId.addPhaseBtn.fire('click'),
    doses: () => [...byId.phaseEditor.innerHTML.matchAll(/data-field="dose" value="([^"]*)"/g)].map((m) => m[1]),
    iodine: () => number(byId.totIodine.innerHTML),
    volume: () => number(byId.totVol.innerHTML),
    maxRate: () => (byId.detailRow.innerHTML.match(/最大）:<\/strong> ([\d.]+) mgI\/kg\/s/) || [])[1],
  };
}

// 体重60kg・身長165cm・350mgI/mL・500mgI/kg の期待値（ページの式から手計算した値）
//   30,000 mgI、30,000/350 = 85.7 mL、BSA = √(60×165/3600) = 1.6583 m²、30,000/1.6583 = 18,091 mgI/m²
const IODINE = 30000, VOLUME = 86, BSA_DOSE = '18091';
const sameDose = (p) => near(p.iodine(), IODINE, 0.001) && p.volume() === VOLUME;
const shown = (p) => `${p.iodine()} mgI / ${p.volume()} mL / 入力欄 ${p.doses()}`;

// ── 1. ヨード注入速度（最大）は混合比で変わらない（ヨード量と時間だけで決まる）──
for (const mix of [5, 20, 40, 50, 80, 95]) {
  const p = openPage();
  p.preset('cross');                       // 原液 400mgI/kg・24秒、希釈 100mgI/kg・12秒
  p.phase(1, 'mixPct', mix);
  ok(p.maxRate() === '16.7', `混合比${mix}%: 原液の相が最大 400/24 = 16.7（表示 ${p.maxRate()}）`);
  p.phase(0, 'dose', 100);                 // 原液 100/24 = 4.2 になり、希釈の相が最大
  ok(p.maxRate() === '8.3', `混合比${mix}%: 希釈の相が最大 100/12 = 8.3（表示 ${p.maxRate()}）`);
}

// ── 2. 身長があるときの切り替え（もともと正しい。基準）──
{
  const p = openPage();
  ok(sameDose(p), `初期表示は 30,000 mgI・86 mL（${shown(p)}）`);
  p.method('bsa');
  ok(sameDose(p) && p.doses()[0] === BSA_DOSE, `体表面積法に切り替えても同じ投与量（${shown(p)}）`);
  p.fill('height', '180');
  ok(p.doses()[0] === BSA_DOSE && near(p.iodine(), 18091 * Math.sqrt(3), 0.001),
    `体表面積法で身長を変えると mgI/m² を保って投与量が変わる（${shown(p)}）`);
}

{
  const p = openPage();
  p.kind(0, 'saline');
  p.kind(0, 'contrast');
  ok(sameDose(p) && p.doses()[0] === '500', `薬剤を選び直すと標準量 500 mgI/kg が入る（${shown(p)}）`);
}
{
  const p = openPage();
  p.method('bsa');
  p.kind(0, 'pause');
  p.phase(1, 'vol', 0);
  p.addPhase();                            // 造影剤の相がないので造影剤（標準量）が足される
  ok(sameDose(p) && p.doses()[0] === BSA_DOSE, `相を追加すると標準量が m² あたりで入る（${shown(p)}）`);
}

// ── 3. 身長が空のまま切り替えて、後から入れる ──
// 速度指定は切り替え前に 500/30 = 16.7 mgI/kg/s へ丸めた値が元になる。16.7 × 60/1.6583 = 604.2 mgI/m²/s
for (const mode of ['total', 'rate']) {
  const p = openPage();
  p.doseMode(mode);
  p.fill('height', '');
  p.method('bsa');
  ok(Number.isNaN(p.iodine()), `${mode}: 身長が空の間は投与量を出さない（${shown(p)}）`);
  p.type('height', '165', (h) => ok(near(p.iodine(), IODINE, 0.005), `${mode}: 身長を「${h}」まで打った時点でも同じ投与量（${shown(p)}）`));
  p.leave('height');
  ok(near(p.iodine(), IODINE, 0.005) && p.volume() === VOLUME, `${mode}: 後から身長を入れても同じ投与量（${shown(p)}）`);
  ok(p.doses()[0] === (mode === 'total' ? BSA_DOSE : '604.2'), `${mode}: 入力欄が m² あたりの値になる（${shown(p)}）`);
  const dose = p.doses()[0];
  p.fill('height', '180');
  ok(p.doses()[0] === dose && near(p.iodine(), IODINE * Math.sqrt(180 / 165), 0.005),
    `${mode}: 換算が済んだ後は身長を変えても mgI/m² を保つ（${shown(p)}）`);
}
{
  const p = openPage();
  p.fill('height', '');
  p.method('bsa');
  p.type('height', '16');
  p.switchWindow('height');
  p.fill('height', '165');
  ok(sameDose(p), `身長を打つ途中で別のウィンドウに移っても、途中の値で確定しない（${shown(p)}）`);
}
{
  const p = openPage();
  p.fill('weight', '');
  p.method('bsa');
  p.fill('weight', '60');
  ok(sameDose(p), `体重が空のまま切り替えて後から入れても同じ投与量（${shown(p)}）`);
}

// ── 4. 体表面積法のまま身長を消し、体重比例法に戻す ──
{
  const p = openPage();
  p.method('bsa');
  p.fill('height', '');
  p.method('weight');
  ok(Number.isNaN(p.iodine()), `mgI/m² の値を mgI/kg として計算しない（${shown(p)}）`);
  p.fill('height', '165');
  ok(sameDose(p) && p.doses()[0] === '500', `身長を入れると 500 mgI/kg に戻る（${shown(p)}）`);
}
{
  const p = openPage();
  p.fill('height', '');
  p.method('bsa');
  p.method('weight');
  ok(sameDose(p) && p.doses()[0] === '500', `身長が空のまま往復しても 500 mgI/kg のまま（${shown(p)}）`);
}

// ── 5. 身長が空の間にした、ほかの操作 ──
{
  const p = openPage();
  p.fill('height', '');
  p.method('bsa');
  p.preset('split');                       // 250 + 250 mgI/kg
  p.fill('height', '165');
  ok(sameDose(p), `プリセットを選ぶ（${shown(p)}）`);
}
{
  const p = openPage();
  p.fill('height', '');
  p.method('bsa');
  p.doseMode('rate');
  p.fill('height', '165');
  ok(near(p.iodine(), IODINE, 0.005) && p.doses()[0] === '603', `速度指定に変える（${shown(p)}）`);
}
{
  const p = openPage();
  p.fill('height', '');
  p.method('bsa');
  p.kind(0, 'saline');
  p.kind(0, 'contrast');                   // 造影剤の相がないので標準量 500 mgI/kg・30秒
  p.fill('height', '165');
  ok(sameDose(p), `薬剤を選び直す（${shown(p)}）`);
}
{
  const p = openPage();
  p.fill('height', '');
  p.method('bsa');
  p.phase(0, 'dose', 18000);
  p.fill('height', '165');
  ok(near(p.iodine(), 18000 * Math.sqrt(60 * 165 / 3600), 0.001), `自分で打った mgI/m² の値は換算しない（${shown(p)}）`);
}

console.log(`\ncontrast-quick: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
