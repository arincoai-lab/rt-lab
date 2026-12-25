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
 *  - 注入時間が空のまま総量／注入速度の指定を切り替えたときも、同じように単位だけが変わった
 *    （注入速度へ: 86 mL のはずが 2,571 mL）
 * 2026-12-24 に、入力欄の範囲の外の値で計算していた誤りを追加。
 *  - 身長を 16 などと打ち間違えて欄を離れると換算が確定し、165 に直しても 275 mL になった
 *  - 混合比が 100% を超えてもそのまま計算した
 * 2026-12-25 に追加。
 *  - 体重・注入時間の打ち間違いでも換算が確定した（注入時間 3000 → 30 秒で 86 mL のはずが 1 mL）
 *  - 「戻る」で開き直すと、復元された入力欄の値と計算結果が食い違った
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
      contains: (c) => classes.has(c),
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
  const win = new El({});
  vm.runInNewContext(script, { document: doc, window: win });

  // 相の欄の描き直しを数える（入力中に描き直すと、その欄が消えてフォーカスを失う）
  let editorHTML = byId.phaseEditor.innerHTML, renders = 0;
  Object.defineProperty(byId.phaseEditor, 'innerHTML', { get: () => editorHTML, set(v) { renders++; editorHTML = v; } });

  // 相エディタは innerHTML の文字列で持つ。入力欄を探して値を書き換えると、文字列にも反映する
  byId.phaseEditor.querySelector = (sel) => {
    const m = sel.match(/^\[data-idx="(\d+)"\]\[data-field="(\w+)"\]$/);
    if (!m) throw new Error('テストの DOM が知らないセレクタ: ' + sel);
    const re = new RegExp(`(data-idx="${m[1]}" data-field="${m[2]}" value=")([^"]*)`);
    if (!re.test(byId.phaseEditor.innerHTML)) return null;
    return {
      get value() { return byId.phaseEditor.innerHTML.match(re)[2]; },
      set value(v) { editorHTML = editorHTML.replace(re, (all, head) => head + v); },
    };
  };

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
    // 相の欄に1文字ずつ打つ。leavePhase で欄を離れる
    typePhase(idx, field, text, eachKey) {
      const target = { dataset: { idx: String(idx), field }, value: '' };
      doc.activeElement = target;
      for (let i = text ? 1 : 0; i <= text.length; i++) {
        target.value = text.slice(0, i);
        byId.phaseEditor.fire('input', target);
        if (eachKey) eachKey(target.value);
      }
      return target;
    },
    leavePhase(target) {
      doc.activeElement = null;
      ['change', 'focusout'].forEach((t) => byId.phaseEditor.fire(t, target));
    },
    switchWindowInPhase(target) { byId.phaseEditor.fire('focusout', target); },
    fillPhase(idx, field, text) { this.leavePhase(this.typePhase(idx, field, text)); },
    kind(idx, kind) {
      byId.phaseEditor.fire('change', { dataset: { idx: String(idx), kindsel: '' }, value: kind });
    },
    // 矢印キー・スピナー: 1段ごとに input と change が出て、フォーカスは残る
    step(id, from, to) {
      const el = doc.activeElement = byId[id];
      for (let v = from; v <= to; v++) { el.value = String(v); el.fire('input'); el.fire('change'); }
      this.leave(id);
    },
    // 「戻る」: スクリプトが動いた後、input を出さずに欄の値だけが復元される
    restore(values) {
      for (const id of Object.keys(values)) byId[id].value = values[id];
      win.fire('pageshow');
    },
    removePhase(idx) {
      const b = { dataset: { del: String(idx) } };
      byId.phaseEditor.fire('click', { closest: () => b });
    },
    renders: () => renders,
    editor: () => editorHTML,
    activeConc: () => having('conc').filter((b) => b.classList.contains('active')).map((b) => b.dataset.conc).join(),
    addPhase: () => byId.addPhaseBtn.fire('click'),
    doses: () => [...byId.phaseEditor.innerHTML.matchAll(/data-field="dose" value="([^"]*)"/g)].map((m) => m[1]),
    chips: () => byId.condChips.innerHTML,
    message: () => byId.phaseList.innerHTML,
    status: () => byId.allocStatus.textContent,
    totals: () => byId.phaseList.innerHTML + byId.totVol.innerHTML + byId.totIodine.innerHTML,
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

// 投与量も、前の計算の残りも画面に出ていない
const noDose = (p) => Number.isNaN(p.iodine()) && Number.isNaN(p.volume()) && p.maxRate() === undefined && !p.chips();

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
  ok(noDose(p), `${mode}: 身長が空の間は投与量を出さない（${shown(p)}）`);
  p.type('height', '165', (h) => ok(h === '165' ? near(p.iodine(), IODINE, 0.005) : noDose(p), `${mode}: 身長を「${h}」まで打った時点で、誤った投与量を出さない（${shown(p)}）`));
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
  ok(noDose(p), `mgI/m² の値を mgI/kg として計算しない（${shown(p)}）`);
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

// ── 6. 注入時間が空のまま総量／注入速度の指定を切り替えて、後から入れる ──
{
  const p = openPage();
  p.fillPhase(0, 'sec', '');
  p.doseMode('rate');
  ok(noDose(p) && p.doses()[0] === '', `総量 → 速度: 注入時間が空の間は投与量を出さない（${shown(p)}）`);
  const sec = p.typePhase(0, 'sec', '30', (t) => ok(near(p.iodine(), IODINE, 0.005), `総量 → 速度: 注入時間を「${t}」まで打った時点でも同じ投与量（${shown(p)}）`));
  p.leavePhase(sec);
  ok(p.volume() === VOLUME && p.doses()[0] === '16.7', `総量 → 速度: 500/30 = 16.7 mgI/kg/s になる（${shown(p)}）`);
  p.fillPhase(0, 'sec', '20');
  ok(p.doses()[0] === '16.7' && near(p.iodine(), 60 * 16.7 * 20, 0.001), `総量 → 速度: 換算が済んだ後は注入時間を変えても速度を保つ（${shown(p)}）`);
}
{
  const p = openPage();
  p.doseMode('rate');
  p.fillPhase(0, 'sec', '');
  p.doseMode('total');
  ok(noDose(p), `速度 → 総量: 注入時間が空の間は投与量を出さない（${shown(p)}）`);
  p.fillPhase(0, 'sec', '30');
  ok(p.volume() === VOLUME && p.doses()[0] === '501', `速度 → 総量: 16.7 × 30 = 501 mgI/kg になる（${shown(p)}）`);
}
{
  const p = openPage();
  p.fillPhase(0, 'sec', '');
  p.doseMode('rate');
  p.doseMode('total');
  ok(p.doses()[0] === '500', `注入時間が空のまま往復しても 500 mgI/kg のまま（${shown(p)}）`);
  p.fillPhase(0, 'sec', '30');
  ok(sameDose(p), `往復した後に注入時間を入れる（${shown(p)}）`);
}
{
  const p = openPage();
  p.fillPhase(0, 'sec', '');
  p.doseMode('rate');
  p.fillPhase(0, 'dose', '20');
  p.fillPhase(0, 'sec', '30');
  ok(p.doses()[0] !== '16.7' && near(p.iodine(), 60 * 20 * 30, 0.001), `自分で打った mgI/kg/s の値は換算しない（${shown(p)}）`);
}
for (const first of ['height', 'sec']) {
  const p = openPage();
  p.fill('height', '');
  p.fillPhase(0, 'sec', '');
  p.method('bsa');
  p.doseMode('rate');
  const enter = { height: () => p.fill('height', '165'), sec: () => p.fillPhase(0, 'sec', '30') };
  enter[first]();
  ok(noDose(p), `身長と注入時間が空: ${first} だけ入れた間は投与量を出さない（${shown(p)}）`);
  enter[first === 'height' ? 'sec' : 'height']();
  ok(near(p.iodine(), IODINE, 0.005) && p.doses()[0] === '603', `身長と注入時間が空: ${first} から順に両方入れる（${shown(p)}）`);
}

// 切り替えの順番で結果が変わらない。どちらも mgI/m²/s（603）に決まり、体重を変えるとその値を保つ
for (const order of [['doseMode', 'method'], ['method', 'doseMode']]) {
  const p = openPage();
  p.fillPhase(0, 'sec', '');
  order.forEach((op) => p[op](op === 'method' ? 'bsa' : 'rate'));
  p.fill('weight', '80');
  p.fillPhase(0, 'sec', '30');
  ok(p.doses()[0] === '603' && p.volume() === 99, `注入時間が空のまま ${order.join(' → ')} と切り替え、体重を変える（${shown(p)}）`);
}
{
  const p = openPage();
  p.fill('height', '');
  p.method('bsa');
  p.doseMode('rate');
  p.fillPhase(0, 'sec', '20');
  p.fill('height', '165');
  ok(p.doses()[0] === '603' && near(p.iodine(), 20000, 0.005), `身長が空の間に注入時間を変えても、切り替えた時点の速度を保つ（${shown(p)}）`);
}
{
  const p = openPage();
  p.fillPhase(0, 'sec', '');
  p.doseMode('rate');
  const sec = p.typePhase(0, 'sec', '3');
  p.switchWindowInPhase(sec);
  p.fillPhase(0, 'sec', '30');
  ok(p.volume() === VOLUME && p.doses()[0] === '16.7', `注入時間を打つ途中で別のウィンドウに移っても、途中の値で確定しない（${shown(p)}）`);
}

// ── 7. 速度指定のときに入る既定値 ──
{
  const p = openPage();
  p.doseMode('rate');
  p.preset('single');
  ok(p.volume() === VOLUME && p.doses()[0] === '16.7', `速度指定でプリセットを選ぶ（${shown(p)}）`);
  p.kind(0, 'saline');
  p.kind(0, 'contrast');
  ok(p.volume() === VOLUME && p.doses()[0] === '16.7', `速度指定で薬剤を選び直す（${shown(p)}）`);
}

// ── 8. 身長を打ち間違えたまま欄を離れて、後から直す ──
// 16 cm のまま換算が確定すると、165 に直したとき 86 mL のはずが 275 mL になった
for (const wrong of ['1', '16', '29', '251', '1650']) {
  {
    const p = openPage();
    p.fill('height', '');
    p.method('bsa');
    p.fill('height', wrong);
    ok(noDose(p) && p.message().includes('身長'), `身長 ${wrong} cm では投与量を出さず、身長の確認を促す（${shown(p)}）`);
    p.fill('height', '165');
    ok(sameDose(p) && p.doses()[0] === BSA_DOSE, `体表面積法で ${wrong} → 165 に直す（${shown(p)}）`);
  }
  {
    const p = openPage();
    p.fill('height', wrong);
    ok(sameDose(p), `体重比例法は身長 ${wrong} cm でも計算できる（${shown(p)}）`);
    p.method('bsa');
    ok(noDose(p), `身長 ${wrong} cm のまま体表面積法にしても投与量を出さない（${shown(p)}）`);
    p.fill('height', '165');
    ok(sameDose(p) && p.doses()[0] === BSA_DOSE, `切り替えた後に ${wrong} → 165 に直す（${shown(p)}）`);
  }
  {
    const p = openPage();
    p.method('bsa');
    p.fill('height', wrong);
    p.method('weight');
    ok(noDose(p) && p.message().includes('身長'), `身長 ${wrong} cm のまま体重比例法に戻すと、身長の確認を促す（${shown(p)}）`);
    p.fill('height', '165');
    ok(sameDose(p) && p.doses()[0] === '500', `体重比例法に戻した後に ${wrong} → 165 に直す（${shown(p)}）`);
  }
}
// 乳幼児の身長は計算できる（100 cm 未満を弾かない）。範囲の両端も含む
for (const h of [30, 50, 85, 250]) {
  const p = openPage();
  p.fill('weight', '10');
  p.fill('height', String(h));
  p.method('bsa');
  ok(near(p.iodine(), 5000, 0.001), `体重 10 kg・身長 ${h} cm: 500 mgI/kg = 5,000 mgI（${shown(p)}）`);
}

// 空欄で ↑ を押すと欄の min が入る。乳幼児の下限（30）にすると、誤って確定したときのずれが大きくなる
ok(/id="height"[^>]* min="100"/.test(html), '身長の欄の min は 100');

// ── 9. 混合比が範囲（5〜95%）の外 ──
for (const mix of ['0', '0.5', '4', '4.9', '95.1', '96', '120', '200', '']) {
  const p = openPage();
  p.preset('cross');
  p.phase(1, 'mixPct', mix);
  ok(noDose(p) && p.message().includes('混合比'), `混合比「${mix}」% では投与量を出さず、混合比の確認を促す（${shown(p)}）`);
  p.phase(1, 'mixPct', 50);
  ok(sameDose(p), `混合比を「${mix}」から 50% に直す（${shown(p)}）`);
}

// ── 10. 最大ヨード注入速度（希釈の相だけ・速度指定・体表面積法）──
for (const mix of [5, 30, 95]) {
  const p = openPage();
  p.kind(0, 'dilute');
  p.phase(0, 'sec', 30); p.phase(0, 'mixPct', mix); p.phase(0, 'dose', 500);
  ok(p.maxRate() === '16.7', `希釈の相だけ・混合比${mix}%: 500/30 = 16.7（表示 ${p.maxRate()}）`);
  p.doseMode('rate');
  ok(p.maxRate() === '16.7', `速度指定・混合比${mix}%: 16.7（表示 ${p.maxRate()}）`);
}
{
  const p = openPage();
  p.method('bsa');
  ok(p.maxRate() === '16.7', `体表面積法でも最大ヨード注入速度は体重あたり（表示 ${p.maxRate()}）`);
}

// ── 11. 体重・注入時間の打ち間違いと、入力の途中では換算を確定しない ──
for (const wrong of ['0.6', '251', '600']) {
  const p = openPage();
  p.fill('weight', '');
  p.method('bsa');
  p.fill('weight', wrong);
  p.fill('weight', '60');
  ok(sameDose(p) && p.doses()[0] === BSA_DOSE, `体重を ${wrong} → 60 kg に直す（${shown(p)}）`);
}
for (const wrong of ['0.3', '0.9', '301', '3000']) {
  const p = openPage();
  p.fillPhase(0, 'sec', '');
  p.doseMode('rate');
  p.fillPhase(0, 'sec', wrong);
  p.fillPhase(0, 'sec', '30');
  ok(p.volume() === VOLUME && p.doses()[0] === '16.7', `注入時間を ${wrong} → 30 秒に直す（${shown(p)}）`);
}
for (const [sec, next] of [['1', '2'], ['300', '150']]) {
  const p = openPage();                    // 範囲の両端は確定し、以後は速度を保つ
  p.fillPhase(0, 'sec', '');
  p.doseMode('rate');
  p.fillPhase(0, 'sec', sec);
  const total = p.iodine();
  p.fillPhase(0, 'sec', next);
  ok(near(p.iodine(), total * next / sec, 0.001), `注入時間 ${sec} 秒では換算が確定する（${shown(p)}）`);
}
{
  const p = openPage();
  p.fill('weight', '');
  p.method('bsa');
  p.type('weight', '6');
  p.switchWindow('weight');
  p.fill('weight', '60');
  ok(sameDose(p), `体重を打つ途中で別のウィンドウに移っても、途中の値で確定しない（${shown(p)}）`);
}
{
  const p = openPage();
  p.fill('height', '');
  p.method('bsa');
  p.step('height', 100, 165);
  ok(sameDose(p), `身長を矢印キーで 100 → 165 に上げる（${shown(p)}）`);
}
{
  const p = openPage();
  p.fillPhase(0, 'sec', '');
  p.doseMode('rate');
  const before = p.renders();
  for (let v = 1; v <= 30; v++) p.phase(0, 'sec', v);
  ok(p.renders() === before, '注入時間の入力中に相の欄を描き直さない');
  p.leavePhase(p.typePhase(0, 'sec', '30'));
  ok(p.volume() === VOLUME, `注入時間を矢印キーで 30 まで上げる（${shown(p)}）`);
}
{
  const p = openPage();                    // 換算待ちのまま続けて切り替えても、元の値を失わない
  p.fill('height', '16');
  p.method('bsa');
  p.doseMode('rate');
  p.fill('height', '165');
  ok(near(p.iodine(), IODINE, 0.005) && p.doses()[0] === '603', `身長 16 のまま体表面積法・速度指定にし、165 に直す（${shown(p)}）`);
}
{
  const p = openPage();
  p.fill('weight', '600');
  p.method('bsa');
  p.doseMode('rate');
  p.fill('weight', '60');
  ok(near(p.iodine(), IODINE, 0.005) && p.doses()[0] === '603', `体重 600 のまま続けて切り替え、60 に直す（${shown(p)}）`);
}
{
  const p = openPage();                    // 換算待ちの相がなくても、身長が要ることを案内する
  p.method('bsa');
  p.fill('height', '');
  ok(noDose(p) && p.message().includes('30〜250 cm') && !p.totals().includes('NaN'), `体表面積法で身長を消すと、身長の範囲を案内する（${p.message()}）`);
  p.method('weight');
  ok(noDose(p) && p.message().includes('30〜250 cm') && p.status().includes('身長が必要'), `体重比例法に戻すと、結果欄と相の欄の下の両方で身長が要ることを案内する（${p.status()}）`);
}
{
  const p = openPage();                    // 乳幼児でも、確定後は mgI/m² を保つ
  p.fill('weight', '10');
  p.fill('height', '80');
  p.method('bsa');
  const dose = p.doses()[0];
  p.fill('weight', '12');
  ok(p.doses()[0] === dose && near(p.iodine(), 5000 * Math.sqrt(1.2), 0.001), `身長 80 cm で体重を変えても mgI/m² を保つ（${shown(p)}）`);
}
{
  const p = openPage();                    // 注入時間が空の相だけが換算待ちになる
  p.preset('biphasic');                    // 300/15秒 + 200/20秒
  p.fillPhase(1, 'sec', '');
  p.doseMode('rate');
  ok(p.doses().join() === '20,' && p.editor().includes('placeholder="要注入時間"'), `空の相だけ換算待ちと案内する（${shown(p)}）`);
  p.fillPhase(1, 'sec', '20');
  ok(near(p.iodine(), IODINE, 0.001), `二段階注入の片方の注入時間を後から入れる（${shown(p)}）`);
}

// ── 12. 速度指定・体表面積法での既定値と、その確定 ──
for (const method of ['weight', 'bsa']) {
  for (const preset of ['single', 'biphasic', 'split', 'cross']) {
    const p = openPage();
    p.method(method); p.doseMode('rate'); p.preset(preset);
    ok(near(p.iodine(), IODINE, 0.004), `${method}・速度指定でプリセット ${preset}（${shown(p)}）`);
    const before = p.iodine();
    p.fill('height', '180');
    ok(near(p.iodine(), method === 'bsa' ? before * Math.sqrt(180 / 165) : before, 0.001), `${method}: ${preset} の後に身長を変える（${shown(p)}）`);
  }
  const p = openPage();
  p.method(method); p.doseMode('rate');
  p.removePhase(0); p.phase(0, 'rate', 3); p.addPhase();
  ok(near(p.iodine(), IODINE, 0.004), `${method}・速度指定で造影剤の相を追加（${shown(p)}）`);
  p.kind(0, 'contrast');                   // 2つめの造影剤の相は 100 mgI/kg
  ok(near(p.iodine(), IODINE * 1.2, 0.004), `${method}・速度指定で薬剤を造影剤に変える（${shown(p)}）`);
  const before = p.iodine();
  p.fill('height', '180');
  ok(near(p.iodine(), method === 'bsa' ? before * Math.sqrt(180 / 165) : before, 0.001), `${method}: 相の追加の後に身長を変える（${shown(p)}）`);
}

// ── 13. ブラウザの「戻る」──
{
  const p = openPage();                    // 入力欄の復元を止める（相の欄は並び順で復元され、別の相の値が入る）
  p.preset('cross');
  const isField = /<(?:input|select)\b[^>]*>/g;
  const fields = [...html.replace(/<script[\s\S]*?<\/script>/g, '').match(isField), ...p.editor().match(isField)];
  ok(fields.length === 3 + 3 + 7, `入力欄は体重・身長・濃度と、相の薬剤 3・数値 7（${fields.length}）`);
  for (const f of fields) ok(f.includes('autocomplete="off"'), '入力欄に autocomplete="off" がある: ' + f);
}
{
  const p = openPage();                    // それでも復元されたときは計算し直す
  p.restore({ weight: '80', conc: '300' });
  ok(near(p.iodine(), 40000, 0.001) && p.volume() === 133 && p.activeConc() === '300', `復元された体重 80 kg・濃度 300 で計算する（${shown(p)}）`);
}
{
  const p = openPage();
  p.fillPhase(0, 'sec', '');
  p.doseMode('rate');
  p.typePhase(0, 'sec', '3');
  const before = p.renders();
  p.restore({});
  ok(p.renders() === before, '入力中に pageshow が来ても、相の欄を描き直さない');
  p.fillPhase(0, 'sec', '30');
  ok(p.volume() === VOLUME, `入力中に pageshow が来た後、30 まで打つ（${shown(p)}）`);
}
{
  const p = openPage();
  p.fill('conc', '300');
  ok(p.volume() === 100 && p.activeConc() === '300', `濃度 300 を入力する（${shown(p)}）`);
  p.fill('conc', '320');
  ok(p.activeConc() === '', '濃度 320 ではどのボタンも選ばれない');
}

console.log(`\ncontrast-quick: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
