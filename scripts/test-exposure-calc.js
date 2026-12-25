#!/usr/bin/env node
// 一般撮影条件ツールの mAs 計算・SID 補正の回帰テスト（ページ内の計算部をそのまま実行する）
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '../exposure-reference/index.html'), 'utf8');
const m = html.match(/\/\/ CALC-CORE:START([\s\S]*?)\/\/ CALC-CORE:END/);
if (!m) { console.error('CALC-CORE が見つからない'); process.exit(1); }
const c = new Function(m[1] + 'return { masFromMaMs, msFromMas, masForSid };')();
let pass = 0, fail = 0;
const near = (name, got, want) => {
  const ok = Number.isNaN(want) ? Number.isNaN(got) : Math.abs(got - want) < 1e-9;
  if (ok) pass++; else { fail++; console.error('NG', name, got, want); }
};
near('320 mA × 80 ms', c.masFromMaMs(320, 80), 25.6);
near('200 mA × 1 s', c.masFromMaMs(200, 1000), 200);
near('空欄', c.masFromMaMs(NaN, 80), NaN);
near('mAs→時間', c.msFromMas(25.6, 320), 80);
near('mA 0', c.msFromMas(10, 0), NaN);
near('100→120 cm', c.masForSid(20, 100, 120), 28.8);
near('100→200 cm は4倍', c.masForSid(5, 100, 200), 20);
near('180→100 cm は減る', c.masForSid(3.24, 180, 100), 1);
near('同じ距離', c.masForSid(7, 100, 100), 7);
near('範囲外（1.2 と m で入力）', c.masForSid(20, 100, 1.2), NaN);
console.log(`test-exposure-calc: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
