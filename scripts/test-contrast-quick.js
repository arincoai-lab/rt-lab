#!/usr/bin/env node
// contrast-quick（造影剤クイック計算）の計算と表示の回帰テスト。依存なし。
// ページのスクリプトをそのまま、最小限の DOM の代用品の上で動かし、利用者の操作（入力・ボタン）を再現する。
// 2026-12-24 まで次の4つの誤りがあった:
//   1. 「ヨード注入速度（最大）」が、希釈相の混合比を 50% と決め打ちして計算されていた
//   2. 身長が空のまま方法（体重比例法／体表面積法）を切り替えると、数値を換算せずに単位だけ変えていた
//   3. 注入時間が空のまま指定モード（総量／注入速度）を切り替えたときも、同じく単位だけ変えていた
//   4. ブラウザの「戻る」で開き直すと、復元された入力欄の値が計算に反映されていなかった
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'contrast-quick/index.html'), 'utf8');
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('phaseEditor'));
if (!script) { console.log('FAIL: ページの計算スクリプトが見つからない'); process.exit(1); }

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.log('  FAIL: ' + msg); } }
function near(actual, expected, tol, msg) {
  ok(Math.abs(actual - expected) <= tol, `${msg}（期待 ${expected}・実際 ${actual}）`);
}

// ── 最小限の DOM とページの操作 ──
function openPage() {
  function el(dataset, value) {
    const handlers = {}, classes = new Set();
    return {
      dataset: dataset || {}, value: value === undefined ? '' : value, innerHTML: '', textContent: '', min: '', max: '',
      classList: {
        add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
        toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
      },
      addEventListener(type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
      fire(type, target) { (handlers[type] || []).forEach((fn) => fn({ target: target || this })); },
    };
  }
  const byId = {};
  for (const m of html.matchAll(/<[a-z0-9]+\b[^>]*\sid="([^"]+)"[^>]*>/g)) {
    const attr = (name) => (new RegExp(`\\s${name}="([^"]*)"`).exec(m[0]) || [])[1];
    byId[m[1]] = Object.assign(el({}, attr('value')), { min: attr('min') || '', max: attr('max') || '' });
  }
  const buttons = (attr) => [...html.matchAll(new RegExp(`<button[^>]*\\sdata-${attr}="([^"]+)"`, 'g'))].map((m) => el({ [attr]: m[1] }));
  const groups = {
    '#methodGroup .radio-pill': buttons('method'),
    '#doseModeGroup .radio-pill': buttons('dosemode'),
    '#concPresets .preset-btn': buttons('conc'),
    '[data-preset]': buttons('preset'),
  };
  const doc = {
      activeElement: null,
      getElementById: (id) => { if (!byId[id]) throw new Error('id が無い: ' + id); return byId[id]; },
      querySelectorAll: (s) => { if (!groups[s]) throw new Error('未対応のセレクタ: ' + s); return groups[s]; },
  };
  const win = el();
  vm.runInNewContext(script, { document: doc, window: win });

  // 相の欄は innerHTML の文字列で持つので、value の書き換えも文字列に反映する
  byId.phaseEditor.querySelector = (sel) => {
    const [, idx, field] = /^\[data-idx="(\d+)"\]\[data-field="(\w+)"\]$/.exec(sel);
    return { set value(v) {
      const re = new RegExp(`(data-idx="${idx}" data-field="${field}" value=")[^"]*`);
      if (!re.test(byId.phaseEditor.innerHTML)) throw new Error('欄が無い: ' + sel);
      editorHTML = editorHTML.replace(re, (_, head) => head + v);
    } };
  };

  const press = (selector, key, v) => {
    const b = groups[selector].find((x) => x.dataset[key] === v);
    if (!b) throw new Error('ボタンが無い: ' + v);
    b.fire('click');
  };
  // 相の欄の描き直しを数える（入力中に描き直すとフォーカスが失われる）
  let renders = 0, editorHTML = byId.phaseEditor.innerHTML;
  Object.defineProperty(byId.phaseEditor, 'innerHTML', { get: () => editorHTML, set: (v) => { renders++; editorHTML = v; } });
  const num = (s) => (s === undefined ? NaN : parseFloat(s.replace(/,/g, '')));
  const page = {
    // 1文字ずつ打つ（input は打鍵ごと。change と blur は欄を離れたとき）
    type(id, text) {
      if (text === '') { byId[id].value = ''; byId[id].fire('input'); }
      for (let i = 1; i <= text.length; i++) { byId[id].value = text.slice(0, i); byId[id].fire('input'); }
    },
    enter(id, text) { page.type(id, text); byId[id].fire('change'); byId[id].fire('blur'); },
    // 矢印キー・スピナー: 1段ごとに input と change の両方が出る。blur は欄を離れたときだけ
    step(id, from, to) {
      for (let v = from; v <= to; v++) { byId[id].value = String(v); byId[id].fire('input'); byId[id].fire('change'); }
      byId[id].fire('blur');
    },
    remove: (idx) => { const b = { dataset: { del: String(idx) } }; byId.phaseEditor.fire('click', { closest: () => b }); },
    method: (v) => press('#methodGroup .radio-pill', 'method', v),
    mode: (v) => press('#doseModeGroup .radio-pill', 'dosemode', v),
    preset: (v) => press('[data-preset]', 'preset', v),
    field: (idx, field, v) => byId.phaseEditor.fire('input', { dataset: { idx: String(idx), field }, value: String(v) }),
    // 相の欄に1文字ずつ打って離れる
    enterField(idx, field, text) {
      if (text === '') page.field(idx, field, '');
      for (let i = 1; i <= text.length; i++) page.field(idx, field, text.slice(0, i));
      page.leaveField(idx, field);
    },
    // ブラウザの「戻る」: スクリプトが最初から動いた後、input を出さずに欄の値だけが復元される
    restore(values) {
      Object.keys(values).forEach((id) => { byId[id].value = values[id]; });
      win.fire('pageshow');
    },
    editor: () => editorHTML,
    concActive: () => groups['#concPresets .preset-btn'].filter((b) => b.classList.contains('active')).map((b) => b.dataset.conc).join(),
    volume: () => num((/^([\d,.]+)/.exec(byId.totVol.innerHTML) || [])[1]),
    // 別のタブに移る: blur / focusout は出るが、欄は activeElement のまま
    switchTab(id) { doc.activeElement = byId[id]; byId[id].fire('blur'); doc.activeElement = null; },
    switchTabInField(idx, field) {
      const t = { dataset: { idx: String(idx), field } };
      doc.activeElement = t; byId.phaseEditor.fire('focusout', t); doc.activeElement = null;
    },
    leaveField: (idx, field) => byId.phaseEditor.fire('focusout', { dataset: { idx: String(idx), field } }),
    renders: () => renders,
    kind: (idx, v) => byId.phaseEditor.fire('change', { dataset: { idx: String(idx), kindsel: '' }, value: v }),
    addPhase: () => byId.addPhaseBtn.fire('click'),
    iodine: () => num((/^([\d,.]+)/.exec(byId.totIodine.innerHTML) || [])[1]),
    maxRate: () => num((/ヨード注入速度（最大）:<\/strong> ([\d,.]+)/.exec(byId.detailRow.innerHTML) || [])[1]),
    dose: (idx) => num((new RegExp(`data-idx="${idx}" data-field="dose" value="([^"]*)"`).exec(byId.phaseEditor.innerHTML) || [])[1]),
    message: () => byId.phaseList.innerHTML,
  };
  return page;
}
const BSA = (w, h) => Math.sqrt(w * h / 3600);

// ── 0. 初期表示（60 kg・500 mgI/kg・30 秒）──
{
  const p = openPage();
  near(p.iodine(), 30000, 0, '初期表示の総ヨード量');
  near(p.maxRate(), 16.7, 0.05, '初期表示の最大ヨード注入速度');
}

// ── 1. 最大ヨード注入速度は混合比によらない（相のヨード量 ÷ 注入時間 ÷ 体重）──
for (const mix of [5, 20, 30, 50, 70, 80, 95]) {
  const p = openPage();
  p.kind(0, 'dilute');              // 希釈相だけ: 500 mgI/kg を 30 秒
  p.field(0, 'sec', 30);
  p.field(0, 'mixPct', mix);
  const dose = 500;
  p.field(0, 'dose', dose);
  near(p.maxRate(), dose / 30, 0.05, `希釈相だけ・造影剤 ${mix}% の最大ヨード注入速度`);
  p.mode('rate');
  near(p.maxRate(), 16.7, 0.05, `速度モード・造影剤 ${mix}% の最大ヨード注入速度`);

  const q = openPage();
  q.preset('cross');                // 原液 400/24 秒 = 16.7、希釈 100/12 秒 = 8.3
  q.field(1, 'mixPct', mix);
  near(q.maxRate(), 400 / 24, 0.05, `クロス注入・造影剤 ${mix}% では原液の相が最大`);
  q.field(1, 'dose', 300);          // 希釈 300/12 秒 = 25.0
  near(q.maxRate(), 25, 0.05, `クロス注入・造影剤 ${mix}% では希釈相が最大`);
}

// ── 2. 身長があるときの切り替え（もともと正しい動き）──
{
  const p = openPage();
  p.method('bsa');
  near(p.dose(0), Math.round(500 * 60 / BSA(60, 165)), 0, '身長ありで体表面積法へ: mgI/m²');
  near(p.iodine(), 30000, 5, '身長ありで体表面積法へ: 総ヨード量は同じ');
  p.enter('height', '180');         // 確定後の mgI/m² は、身長を変えても固定
  near(p.dose(0), Math.round(500 * 60 / BSA(60, 165)), 0, '体表面積法で身長を変えても mgI/m² は変わらない');
  near(p.iodine(), 30000 * BSA(60, 180) / BSA(60, 165), 10, '体表面積法では身長に応じて総ヨード量が変わる');
}

// ── 3. 身長が空のまま体表面積法へ → 後から身長を入れる ──
for (const h of ['165', '150', '180.5', '80']) {
  const p = openPage();
  p.enter('height', '');
  p.method('bsa');
  ok(isNaN(p.iodine()), '身長が空なら投与量を出さない');
  ok(isNaN(p.dose(0)), '換算できない間は mgI/kg の数値を mgI/m² の欄に出さない');
  p.type('height', h);              // 1文字ずつ。確定前から正しい
  near(p.iodine(), 30000, 10, `身長 ${h} を打った時点の総ヨード量`);
  p.enter('height', h);
  near(p.iodine(), 30000, 10, `身長 ${h} を後から入れた総ヨード量`);
  near(p.dose(0), Math.round(500 * 60 / BSA(60, +h)), 0, `身長 ${h} を後から入れた mgI/m²`);
}
{
  const p = openPage();             // 確定したあとは普通の体表面積法に戻る
  p.enter('height', ''); p.method('bsa'); p.enter('height', '165');
  p.enter('weight', '80');
  near(p.iodine(), 30000 * BSA(80, 165) / BSA(60, 165), 10, '身長を入れたあと体重を変えると BSA に比例');
}
for (const typo of ['1.65', '16', '1655']) {
  const p = openPage();             // 打ち間違いを確定してから直す
  p.enter('height', ''); p.method('bsa'); p.enter('height', typo); p.enter('height', '165');
  near(p.iodine(), 30000, 10, `身長を ${typo} と打ち間違えて 165 に直した総ヨード量`);
}
{
  const p = openPage();             // 矢印キーで 100 → 165（途中の 100 cm で確定しない）
  p.enter('height', ''); p.method('bsa'); p.step('height', 100, 165);
  near(p.iodine(), 30000, 10, '身長を矢印キーで 165 まで上げた総ヨード量');
}
{
  const p = openPage();             // 身長 100 cm 未満の小児でも、換算後の mgI/m² は固定
  p.enter('weight', '10'); p.enter('height', '80'); p.method('bsa');
  const d = p.dose(0);
  near(d, Math.round(500 * 10 / BSA(10, 80)), 0, '小児（10 kg・80 cm）の mgI/m²');
  p.enter('weight', '12');
  near(p.dose(0), d, 0, '小児で体重を変えても mgI/m² は変わらない');
}
{
  const p = openPage();             // 体重が空のとき（「6」→「60」の途中で確定しない）
  p.enter('weight', ''); p.method('bsa'); p.enter('weight', '60');
  near(p.iodine(), 30000, 10, '体重が空のまま切り替え、後から体重 60');
}

// ── 4. 同じ原因の、ほかの入り口 ──
{
  const p = openPage();             // 体表面積法で身長を消して体重比例法へ（18,091 mgI/m² が mgI/kg になっていた）
  p.method('bsa');
  p.enter('height', '');
  p.method('weight');
  ok(isNaN(p.iodine()), '換算できない間は投与量を出さない（体表面積法→体重比例法）');
  ok(p.message().includes('身長'), '身長が要ることを表示する');
  p.enter('height', '165');
  near(p.iodine(), 30000, 60, '身長を入れると換算される（体表面積法→体重比例法）');
}
{
  const p = openPage();             // 往復で値が変わらない
  p.enter('height', ''); p.method('bsa'); p.method('weight');
  near(p.dose(0), 500, 0, '身長が空のまま往復しても 500 mgI/kg のまま');
  near(p.iodine(), 30000, 0, '身長が空のまま往復しても総ヨード量は同じ');
}
for (const preset of ['single', 'biphasic', 'split', 'cross']) {
  const p = openPage();             // 身長が空の体表面積法でプリセットを押す
  p.enter('height', ''); p.method('bsa'); p.preset(preset); p.enter('height', '165');
  near(p.iodine(), 30000, 10, `身長が空のままプリセット ${preset}`);
}
{
  const p = openPage();             // 身長が空の体表面積法で相の薬剤を変える（追加の相の既定は 100 mgI/kg）
  p.enter('height', ''); p.method('bsa'); p.addPhase(); p.kind(2, 'contrast'); p.enter('height', '165');
  near(p.iodine(), 36000, 10, '身長が空のまま造影剤の相を追加');
}
{
  const p = openPage();             // 換算待ちの間に指定モードを切り替える
  p.enter('height', ''); p.method('bsa'); p.mode('rate'); p.enter('height', '165');
  near(p.dose(0), 500 / 30 * 60 / BSA(60, 165), 0.06, '換算待ちの間に速度モードへ: mgI/m²/s');
  near(p.iodine(), 30000, 10, '換算待ちの間に速度モードへ: 総ヨード量');
}
{
  const p = openPage();             // 換算待ちの間に自分で入れた値は mgI/m² として扱い、上書きしない
  p.enter('height', ''); p.method('bsa'); p.field(0, 'dose', 18000); p.enter('height', '165');
  near(p.iodine(), 18000 * BSA(60, 165), 1, '換算待ちの間に入力した mgI/m²');
}

// ── 5. 速度モードでのプリセット・薬剤の変更・相の追加（既定値は mgI/kg の総量で定義されている）──
for (const method of ['weight', 'bsa']) {
  for (const preset of ['single', 'biphasic', 'split', 'cross']) {
    const p = openPage();
    p.method(method); p.mode('rate'); p.preset(preset);
    near(p.iodine(), 30000, 100, `速度モード（${method}）でプリセット ${preset}`);
    if (method === 'bsa') {         // 確定済みなので、身長を変えれば BSA に比例して変わる
      p.enter('height', '180');
      near(p.iodine(), 30000 * BSA(60, 180) / BSA(60, 165), 100, `プリセット ${preset} の後に身長を変更`);
    }
  }
  const q = openPage();             // 造影剤の相が無い状態から追加（既定は 500 mgI/kg・30 秒）
  q.method(method); q.mode('rate'); q.remove(0); q.field(0, 'rate', 3); q.addPhase();
  near(q.iodine(), 30000, 100, `速度モード（${method}）で造影剤の相を追加`);
  q.kind(0, 'contrast');            // 生食 → 造影剤（既定は 100 mgI/kg・10 秒）
  near(q.iodine(), 36000, 100, `速度モード（${method}）で薬剤を造影剤に変更`);
  if (method === 'bsa') {
    q.enter('height', '180');
    near(q.iodine(), 36000 * BSA(60, 180) / BSA(60, 165), 100, '薬剤の変更の後に身長を変更');
  }
}

// ── 6. 注入時間が空のまま指定モード（総量⇔注入速度）を切り替える ──
for (const method of ['weight', 'bsa']) {
  const perKg = method === 'bsa' ? 60 / BSA(60, 165) : 1;
  {
    const p = openPage();           // 総量 → 速度（500 mgI/kg が 500 mgI/kg/s になり、900,000 mgI と出ていた）
    p.method(method); p.enterField(0, 'sec', ''); p.mode('rate');
    ok(isNaN(p.dose(0)), `${method}: 注入時間が空の間は、総量の数値を速度の欄に出さない`);
    ok(isNaN(p.iodine()), `${method}: 注入時間が空の間は投与量を出さない`);
    p.enterField(0, 'sec', '30');   // 「3」の時点で確定しない
    near(p.dose(0), 500 / 30 * perKg, 0.06, `${method}: 注入時間を後から入れた速度`);
    near(p.iodine(), 30000, 100, `${method}: 総量→速度の後に注入時間を入れた総ヨード量`);
    p.enterField(0, 'sec', '15');   // 確定後は速度が固定で、総量は時間に比例
    near(p.dose(0), 500 / 30 * perKg, 0.06, `${method}: 確定後は注入時間を変えても速度は変わらない`);
    near(p.iodine(), 15000, 60, `${method}: 確定後の総ヨード量は注入時間に比例`);
  }
  {
    const p = openPage();           // 速度 → 総量
    p.method(method); p.mode('rate'); p.enterField(0, 'sec', ''); p.mode('total');
    ok(isNaN(p.dose(0)), `${method}: 注入時間が空の間は、速度の数値を総量の欄に出さない`);
    p.enterField(0, 'sec', '30');
    near(p.iodine(), 30000, 100, `${method}: 速度→総量の後に注入時間を入れた総ヨード量`);
    p.enterField(0, 'sec', '15');   // 確定後は総量が固定
    near(p.iodine(), 30000, 100, `${method}: 総量は注入時間を変えても変わらない`);
  }
  {
    const p = openPage();           // 空のまま往復
    p.method(method); const d = p.dose(0);
    p.enterField(0, 'sec', ''); p.mode('rate'); p.mode('total');
    near(p.dose(0), d, 0, `${method}: 注入時間が空のまま往復しても値は同じ`);
  }
}
{
  const p = openPage();             // 矢印キー・スピナー: 1段ずつ上げても途中で確定しない・描き直さない
  p.enterField(0, 'sec', ''); p.mode('rate');
  const before = p.renders();
  for (let v = 1; v <= 30; v++) p.field(0, 'sec', v);
  ok(p.renders() === before, '注入時間の入力中に相の欄を描き直さない');
  p.leaveField(0, 'sec');
  near(p.iodine(), 30000, 100, '注入時間を矢印キーで 30 まで上げた総ヨード量');
}
{
  const p = openPage();             // 空の相だけ換算待ち。ほかの相は今までどおり換算する
  p.preset('biphasic'); p.enterField(1, 'sec', ''); p.mode('rate');
  near(p.dose(0), 20, 0, '注入時間のある相は換算される');
  ok(isNaN(p.dose(1)), '注入時間が空の相だけ換算待ち');
  p.enterField(1, 'sec', '20');
  near(p.iodine(), 30000, 100, '二段階注入で片方の注入時間が空');
}
{
  const p = openPage();             // 換算待ちの間に自分で入れた速度は上書きしない
  p.enterField(0, 'sec', ''); p.mode('rate'); p.field(0, 'dose', 20); p.enterField(0, 'sec', '30');
  near(p.iodine(), 20 * 30 * 60, 1, '換算待ちの間に入力した速度');
}
for (const order of ['height', 'sec']) {
  const p = openPage();             // 身長と注入時間の両方が空。どちらを先に入れても同じ
  p.enter('height', ''); p.enterField(0, 'sec', ''); p.method('bsa'); p.mode('rate');
  if (order === 'height') { p.enter('height', '165'); p.enterField(0, 'sec', '30'); }
  else { p.enterField(0, 'sec', '30'); p.enter('height', '165'); }
  near(p.dose(0), 500 / 30 * 60 / BSA(60, 165), 0.06, `両方空・${order} を先に入れた mgI/m²/s`);
  near(p.iodine(), 30000, 100, `両方空・${order} を先に入れた総ヨード量`);
}
{
  const p = openPage();             // 身長待ちの間に注入時間を変える: 確定済みの速度のほうを保つ
  p.enter('height', ''); p.method('bsa'); p.mode('rate'); p.enterField(0, 'sec', '15'); p.enter('height', '165');
  near(p.iodine(), 15000, 60, '速度モードで身長待ちの間に注入時間を 15 秒に変更');
}

// ── 7. 入力の途中で別のタブに移っても、途中の値で確定しない ──
{
  const p = openPage();
  p.enterField(0, 'sec', ''); p.mode('rate');
  p.field(0, 'sec', '3'); p.switchTabInField(0, 'sec'); p.enterField(0, 'sec', '30');
  near(p.iodine(), 30000, 100, '注入時間「3」でタブを切り替え、戻って 30');
}
{
  const p = openPage();
  p.enter('weight', ''); p.method('bsa');
  p.type('weight', '6'); p.switchTab('weight'); p.enter('weight', '60');
  near(p.iodine(), 30000, 10, '体重「6」でタブを切り替え、戻って 60');
}

// ── 8. ありえない値では確定しない・確定の順序 ──
for (const typo of ['3000', '301', '0.9', '0.3']) {
  const p = openPage();
  p.enterField(0, 'sec', ''); p.mode('rate'); p.enterField(0, 'sec', typo); p.enterField(0, 'sec', '30');
  near(p.iodine(), 30000, 100, `注入時間を ${typo} と打ち間違えて 30 に直した総ヨード量`);
}
for (const [sec, next] of [['1', '2'], ['300', '150']]) {
  const p = openPage();             // 範囲の両端では確定し、以後は速度が固定
  p.enterField(0, 'sec', ''); p.mode('rate'); p.enterField(0, 'sec', sec);
  const total = p.iodine();
  p.enterField(0, 'sec', next);
  near(p.iodine(), total * next / sec, 1, `注入時間 ${sec} 秒では換算が確定する`);
}
for (const typo of ['0.6', '600']) {
  const p = openPage();
  p.enter('weight', ''); p.method('bsa'); p.enter('weight', typo); p.enter('weight', '60');
  near(p.iodine(), 30000, 10, `体重を ${typo} と打ち間違えて 60 に直した総ヨード量`);
}
{
  const p = openPage();             // 換算待ちのまま続けて切り替えても、元の値を失わない
  p.enter('height', '16'); p.method('bsa'); p.mode('rate'); p.enter('height', '165');
  near(p.iodine(), 30000, 100, '身長 16 のまま体表面積法・速度モードへ、後から 165');
}
{
  const p = openPage();             // 注入時間待ちの間も、体格の換算は切り替え時に確定している
  p.enterField(0, 'sec', ''); p.mode('rate'); p.method('bsa');
  p.enter('weight', '80'); p.enterField(0, 'sec', '30');
  near(p.iodine(), 30000 * BSA(80, 165) / BSA(60, 165), 100, '注入時間待ちの間に体重を変えると BSA に比例');
}
{
  const p = openPage();             // 追加した相は、その場で確定する
  p.method('bsa'); p.remove(0); p.field(0, 'rate', 3); p.addPhase(); p.enter('height', '180');
  near(p.iodine(), 30000 * BSA(60, 180) / BSA(60, 165), 10, '相を追加した後に身長を変更');
}
{
  const p = openPage();
  p.method('bsa');
  near(p.maxRate(), 16.7, 0.05, '体表面積法でも最大ヨード注入速度は体重あたり');
}

// ── 9. ブラウザの「戻る」で復元された値が、計算と表示に反映される ──
{
  const p = openPage();
  p.restore({ weight: '80' });
  near(p.iodine(), 40000, 0, '戻る: 復元された体重 80 kg の総ヨード量');
}
{
  const p = openPage();
  p.restore({ height: '180', conc: '300' });
  near(p.volume(), 100, 0, '戻る: 復元された濃度 300 の造影剤量');
  ok(p.concActive() === '300', '戻る: 濃度のボタンも 300 が選ばれている');
}
{
  const p = openPage();             // 復元そのものを止める（相の欄は並び順で復元され、別の相の値が入るため）
  p.preset('cross');
  const fields = [...html.replace(/<script[\s\S]*?<\/script>/g, '').matchAll(/<(?:input|select)\b[^>]*>/g), ...p.editor().matchAll(/<(?:input|select)\b[^>]*>/g)].map((m) => m[0]);
  ok(fields.length >= 3 + 10, `入力欄を数えられている（${fields.length}）`);
  for (const f of fields) ok(f.includes('autocomplete="off"'), '入力欄に autocomplete="off" がある: ' + f);
}
{
  const p = openPage();             // 入力中に pageshow が来ても、相の欄を描き直さない（欄が消えて途中の値で確定する）
  p.enterField(0, 'sec', ''); p.mode('rate'); p.field(0, 'sec', '3');
  const before = p.renders();
  p.restore({});
  ok(p.renders() === before, 'pageshow で相の欄を描き直さない');
  p.enterField(0, 'sec', '30');
  near(p.iodine(), 30000, 100, '注入時間「3」で pageshow が来て、続けて 30');
}
{
  const p = openPage();             // 濃度の入力欄とボタンの連動（もともと正しい動き）
  p.enter('conc', '370'); ok(p.concActive() === '370', '濃度 370 を入力すると 370 のボタンが選ばれる');
  p.enter('conc', '300'); near(p.volume(), 100, 0, '濃度 300 を入力すると造影剤量が変わる');
  p.enter('conc', '320'); ok(p.concActive() === '', '濃度 320 ではどのボタンも選ばれない');
}

console.log(`\ncontrast-quick: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
