#!/usr/bin/env node
/**
 * dwi-brain-map/dwi-data.js から、可視の「部位と症状の早見表」を生成して記事 blog/dwi-high-signal-symptoms/ に差し込む。
 *
 *   node scripts/generate-dwi-table.js          … 生成して書き戻す
 *   node scripts/generate-dwi-table.js --check  … 差分があれば exit 1
 *
 * 症状の文の正は dwi-data.js だけ。表に手で書くと、片方だけ古くなる。
 */
const fs = require('fs');
const path = require('path');
const D = require('../dwi-brain-map/dwi-data.js');

const PAGE = path.join(__dirname, '..', 'blog/dwi-high-signal-symptoms/index.html');
const START = '<!-- DWI-TABLE:START 自動生成。手で編集しない（scripts/generate-dwi-table.js） -->';
const END = '<!-- DWI-TABLE:END -->';
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const cell = r => typeof r.key === 'string'
  ? esc(D.fillGeneric(r.key))
  : `左の病変：${esc(r.key.L)}<br>右の病変：${esc(r.key.R)}`;

function render() {
  const rows = D.SLICES.map(s => `          <tr><th colspan="3" scope="colgroup">${esc(s.full)}</th></tr>\n` +
    D.REGIONS.filter(r => r.slice === s.id)
      .map(r => `          <tr><th scope="row" style="white-space:normal">${esc(r.name)}</th><td>${cell(r)}</td><td>${esc(r.artery)}</td></tr>`).join('\n')).join('\n');
  return `${START}
        <p>「反対側」「同じ側」は、病変から見た側です。症状は代表的なもので、必ず出るとは限りません。</p>
        <div class="blog-table-wrap"><table>
          <thead><tr><th style="width:27%">場所</th><th>代表的な症状</th><th style="width:25%">代表的な血管</th></tr></thead>
          <tbody>
${rows}
          </tbody>
        </table></div>
${END}`;
}

const html = fs.readFileSync(PAGE, 'utf8');
const a = html.indexOf(START), b = html.indexOf(END);
if (a < 0 || b < 0) { console.error('マーカーが見つからない'); process.exit(1); }
const next = html.slice(0, a) + render() + html.slice(b + END.length);
if (process.argv.includes('--check')) {
  if (next !== html) { console.error('早見表が dwi-data.js と一致しない。node scripts/generate-dwi-table.js を実行する'); process.exit(1); }
  console.log('OK: 早見表は dwi-data.js と一致');
} else {
  fs.writeFileSync(PAGE, next);
  console.log('早見表を生成した');
}
