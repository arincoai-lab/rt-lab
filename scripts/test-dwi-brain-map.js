#!/usr/bin/env node
/* dwi-brain-map のデータ・模式図・照合表・クイズの検査: node scripts/test-dwi-brain-map.js */
const D = require('../dwi-brain-map/dwi-data.js');
const S = require('../dwi-brain-map/dwi-shapes.js');
const P = require('./dwi-brain-map-provenance.json');

let n = 0, ng = 0;
const ok = (c, m) => { n++; if (!c) { ng++; console.error('NG ' + m); } };
const ids = D.REGIONS.map(r => r.id);
ok(new Set(ids).size === ids.length, '部位の id が重複');

// 模式図とデータの対応
for (const s of D.SLICES) {
  const a = S[s.id].regions.map(r => r[0]).sort().join(), b = D.REGIONS.filter(r => r.slice === s.id).map(r => r.id).sort().join();
  ok(a === b, `${s.id}: 図の部位とデータの部位が違う`);
}

// 根拠: 使った鍵が REFS と照合表にあり、照合表にあるものはどこかで使われている
const used = new Set();
for (const r of D.REGIONS) {
  const items = r.sx.concat(D.pitfallsOf(r)).concat(r.tip ? [{ s: r.tip, r: r.tipr }] : []);
  for (const x of items) {
    ok(Array.isArray(x.r) && x.r.length > 0, `${r.id}: 根拠の無い文「${x.s}」`);
    for (const k of x.r || []) { used.add(k); ok(D.REFS[k], `${r.id}: REFS に無い鍵 ${k}`); }
  }
  ok(r.name && r.artery && r.find && r.key && r.grp.length, `${r.id}: 欠けた項目`);
  ok(D.symptomsOf(r, 'L').length && D.symptomsOf(r, 'R').length, `${r.id}: 症状が空の側がある`);
  for (const side of ['L', 'R']) ok(!/[{}]|undefined/.test([D.keyOf(r, side), D.fill(r.tip || '', side), ...D.symptomsOf(r, side).map(x => x.s)].join()), `${r.id}: 記号が残っている`);
  // 言葉の障害は左、無視は右の病変だけに出す
  for (const x of r.sx) {
    if (/失語|言葉の障害/.test(x.s) && !['hippo'].includes(r.id)) ok(x.only, `${r.id}: 失語の文に左右の指定が無い「${x.s}」`);
    if (/無視/.test(x.s)) ok(x.only === 'R', `${r.id}: 無視の文が右の病変に限られていない`);
  }
}
for (const k of Object.keys(D.REFS)) if (k !== 'G') {
  ok(P.refs[k], `照合表に無い根拠 ${k}`);
  ok(used.has(k) || ['alkhiri', 'dwiNeg'].includes(k), `使われていない根拠 ${k}`);
  ok(P.refs[k] && (P.refs[k].excerpts.length || P.refs[k].note), `${k}: 抜粋も注記も無い`);
}

// 画面のタイル（tags）: 詳しい文に同じ症状と同じ側があること、側の決まりに合うこと
const LIMB = ['m-arm', 'm-hand', 'm-leg', 's-limb', 'hemianopia', 'neglect'], SAME = ['ataxia', 'eye', 'ptosis', 'hearing'];
for (const r of D.REGIONS) {
  for (const t of r.tags) {
    const T = D.TAGS[t.id], m = `${r.id}/${t.id}`;
    ok(T, `${m}: TAGS に無い`); if (!T) continue;
    const src = r.sx.filter(x => T.re.test(x.s) && (!x.only || x.only === t.only));
    ok(src.length, `${m}: 詳しい文に無い症状`);
    if (t.rel) ok(src.some(x => x.s.includes(`{${t.rel}}`)) || r.noside, `${m}: 詳しい文に側の指定が無い`);
    ok(!t.rel || D.sidedTag(T.as || t.id), `${m}: 側の無い症状に側がある`);
    if (LIMB.includes(t.id) && t.rel) ok(t.rel === 'c', `${m}: 手足・視野の症状が病変と同じ側`);
    if (SAME.includes(t.id) && t.rel) ok(t.rel === 'i', `${m}: 失調・目・耳の症状が病変と反対側`);
  }
  // 膨大部だけの小さな病変は症状が出ないことも多いので「主な症状」を置かない
  for (const side of ['L', 'R']) ok(D.tagsOf(r, side).some(t => t.lv === 1 || r.id === 'splenium'), `${r.id}/${side}: 主な症状が空`);
}
const side = (id, tag, lesion) => (D.tagsOf(D.byId(id), lesion).find(t => t.id === tag) || {}).side;
ok(side('medMed', 'tongue', 'L') === 'L' && side('medMed', 'm-arm', 'L') === 'R', '延髄内側は舌が同じ側、手足が反対側');
ok(side('genu', 'tongue', 'L') === 'R', '内包膝部の舌は反対側');

// 逆引き: 部位の症状を全部選べば、その部位が「全部当てはまる」に入る。余計な部位は入らない
for (const r of D.REGIONS) for (const s of ['L', 'R']) {
  const picks = D.tagsOf(r, s).map(t => ({ id: D.TAGS[t.id].as || t.id, side: t.side }));
  const res = D.reverse(picks), me = res.find(c => c.id === r.id && (r.noside || c.side === s));
  ok(me && me.all, `${r.id}/${s}: 自分の症状で逆引きできない`);
  for (const c of res) {
    const has = p => D.tagsOf(D.byId(c.id), c.side).some(t => (D.TAGS[t.id].as || t.id) === p.id && (!p.side || !t.side || t.side === p.side));
    ok(c.all === picks.every(has), `${r.id}/${s}: ${c.id} の「全部当てはまる」が違う`);
  }
}
const names = (...p) => D.reverse(p.map(([id, side]) => ({ id, side }))).filter(c => c.all).map(c => c.id + c.side).join();
ok(names(['s-face', 'L'], ['s-limb', 'R']) === 'medLatL', '左の顔と右の手足の感覚は左の延髄外側');
ok(D.reverse([]).length === 0, '何も選ばなければ候補なし');

// 逆引きと画面に、疾患名の候補・確率・順位を出さない（教育用の線引き）
const page = require('fs').readFileSync(require('path').join(__dirname, '../dwi-brain-map/index.html'), 'utf8');
ok(/学習用です。診断には使えません/.test(page) && /症状だけで場所は決められません/.test(page), '学習用の断り書きが無い');
ok(!/type="file"|FileReader|確率[0-9]/.test(page), '画像の読み込みや確率の表示がある');

const key = (id, s) => D.keyOf(D.byId(id), s);
ok(key('plic', 'L').startsWith('右の顔'), '左の内包後脚は右のまひ');
ok(key('occip', 'R') === '両目とも左半分が見えない', '右の後頭葉は左の視野');
ok(key('medLat', 'L').startsWith('左の顔と右の体'), '延髄外側は交代性');
ok(key('mcp', 'R').includes('右の耳'), '中小脳脚は同じ側の耳');

// クイズ: 4択・正解1つ・似た症候の部位が混ざらない・文が重複しない
let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let i = 0; i < 40; i++) for (const r of D.REGIONS) for (const side of ['L', 'R']) for (const kind of ['sx', 'loc']) {
  const q = D.makeQuestion(r, side, kind, rnd), o = q.options, m = `${r.id}/${side}/${kind}`;
  ok(o.length === 4 && o.filter(x => x.ok).length === 1, `${m}: 4択・正解1つでない`);
  ok(new Set(o.map(x => x.text)).size === 4, `${m}: 同じ文の選択肢`);
  ok(o.every(x => x.id === r.id || !D.conflict(D.byId(x.id), r)), `${m}: 似た症候の部位が混ざった`);
}
const z = D.makeQuiz(10, rnd);
ok(z.length === 10 && new Set(z.map(q => q.id)).size === 10, '10問で部位が重複');

console.log(`${n - ng}/${n} 件 OK`);
process.exit(ng ? 1 : 0);
