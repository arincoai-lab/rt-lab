#!/usr/bin/env node
/**
 * 公開ページの「オンページ構造」の回帰テスト。
 *
 *   node scripts/test-onpage.js
 *
 * 目的:
 *  1. sitemap の全URLが実ファイルに解決し、全 index.html が sitemap に載っていること
 *  2. 全ページに title / description / canonical / og:image / h1（1つ）があること
 *  3. sitemap にあるツールが TOOLS / RELATED に登録されていること（登録漏れの検出）
 *  4. 孤立ページが無く、ツールページの被リンク（静的HTML上のaタグ）が閾値以上あること
 *  5. 「関連ツール」ブロックが scripts/generate-related.js の出力と一致し、
 *     ページに1つだけ、<main> の中にあること
 *  6. FAQPage 構造化データの質問と回答がページ上に見えていること（回答は可視の1段落と完全一致、
 *     質問→回答の対応も見る）。生成ページは scripts/generate-faq.js の出力と一致し、1つだけ、正しい位置にあること
 *
 * 2026-10-03の監査で、8ツールの静的リンクの被リンクがトップ1本だけだった。
 * 「ドキュメントに書いても再発する」種類の問題なので、文章ではなくテストで検知する
 * （2026-09-09 の DRL値事故と同じ教訓）。
 *
 * 注意: このテストは CI では実行されない（deploy.yml には載っていない）。
 *       ページを足す・リンクを変える・RELATED を触ったら、コミット前に手で実行すること。
 */
const fs = require('fs');
const path = require('path');
const related = require('./generate-related.js');
const faqGen = require('./generate-faq.js');

const ROOT = path.dirname(__dirname);
const ORIGIN = 'https://rt-ai-lab.com';
const SKIP_DIRS = new Set(['node_modules', 'scripts', 'samples', 'test-data', 'assets']);

// ツールではないページ。これ以外の sitemap URL（/blog/ 配下を除く）は「ツール」とみなす。
// ツール一覧を TOOLS から作ると登録漏れを検出できなくなる（循環する）ため、sitemap から独立に導く。
// /rousui/ は一般向けの人生シミュレーション（別リポジトリで生成する1ファイル）、/chest-xray-master/ と /flight-dose/ は一般向けのゲーム・シミュレーション。業務ツールの関連リンク網には入れない
const NON_TOOL = new Set(['/', '/about/', '/contact/', '/privacy/', '/support/', '/blog/', '/rousui/', '/chest-xray-master/', '/flight-dose/', '/rad-dept-sim/']);
// 外部（動画の説明欄など）からの訪問だけを受ける限定ページ。訪問数をそのまま「外部から来た数」と読むため、
// 検索（noindex・sitemap に載せない）とサイト内リンク（被リンク0本）のどちらからも入れないことを検査する。
const UNLISTED = new Set(['/quest/']);
const MIN_INBOUND = 3;
// 研究公開デモは関連づけられる相手が限られるため、緩めの閾値にしている
const MIN_INBOUND_OVERRIDE = { 'subtraction-demo': 2 };

let pass = 0, fail = 0;
const bad = [];
function check(ok, label) { if (ok) pass++; else { fail++; bad.push(label); } }

// ---- ページ一覧（public な index.html） ----
function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name === 'index.html') out.push(p);
  }
  return out;
}
function urlPath(file) {
  const rel = path.relative(ROOT, path.dirname(file)).split(path.sep).join('/');
  return rel ? '/' + rel + '/' : '/';
}
const pages = walk(ROOT, []).map(f => ({ file: f, url: urlPath(f), html: fs.readFileSync(f, 'utf8') }));
const byUrl = new Map(pages.map(p => [p.url, p]));

function stripNonContent(html) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
}

// 1. sitemap ⇔ ファイル
const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim().replace(ORIGIN, ''));
for (const u of sitemapUrls) check(byUrl.has(u), 'sitemap のURL ' + u + ' に対応する index.html が無い');
for (const p of pages) if (!UNLISTED.has(p.url)) check(sitemapUrls.includes(p.url), p.url + ' が sitemap に載っていない');
check(new Set(sitemapUrls).size === sitemapUrls.length, 'sitemap に重複URLがある');

// 2. 全ページの基本タグ
for (const p of pages) {
  const body = stripNonContent(p.html);
  check(/<title>[^<]+<\/title>/.test(p.html), p.url + ': title が無い');
  check(/<meta\s+name="description"\s+content="[^"]+"/.test(p.html), p.url + ': meta description が無い');
  check(p.html.includes('<link rel="canonical" href="' + ORIGIN + p.url + '">'),
    p.url + ': canonical が自分のURL（' + ORIGIN + p.url + '）になっていない');
  check(/<meta\s+property="og:image"\s+content="[^"]+"/.test(p.html), p.url + ': og:image が無い');
  check((body.match(/<h1\b/gi) || []).length === 1, p.url + ': h1 が1つではない');
}

// 2b. 題名の長さ・パンくず・h1 の中身
// Google の検索結果（PC）は題名を約640px（全角30字ほど）で切り、長い題名は「｜」の後ろ側だけを出すことがある
// （2026-12-31 に確認: 「病院の選び方」「がん検診の効果は…」など題名の主題が消えていた）。末尾の「| RT-Lab」は数えない。
const TITLE_MAX = 640;
// 効果の確認中・別PRで編集中のため、まだ直していないページ。直したら外す。
const TITLE_LONG_OK = new Set(['/blog/rousui-simulation-explained/', '/blog/contrast-dose-guide/', '/blog/contrast-timing-methods/']);
const titleWidth = t => [...t].reduce((w, c) => w + (c.charCodeAt(0) < 256 ? 11.2 : 21.2), 0);
for (const p of pages) {
  const t = decodeEntities((p.html.match(/<title>([^<]*)<\/title>/) || [])[1] || '').replace(/\s*\|\s*RT-Lab( Blog)?$/, '');
  if (!TITLE_LONG_OK.has(p.url)) {
    check(titleWidth(t) <= TITLE_MAX, p.url + ': 題名が長い（概算 ' + Math.round(titleWidth(t)) + 'px、上限 ' + TITLE_MAX + 'px）。h1 は長くてよいので title だけ短くする');
  }
  const h1 = (stripNonContent(p.html).match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '';
  check(h1.replace(/<[^>]+>/g, '').trim().length > 0, p.url + ': h1 が空（スクリプトで入れる場合も、初期の文字を HTML に書く）');
  // /rousui/ は外部の原本から作る生成物、/ は起点なのでパンくずを持たない
  if (p.url !== '/' && p.url !== '/rousui/' && !UNLISTED.has(p.url)) {
    check(/"@type"\s*:\s*"BreadcrumbList"/.test(p.html), p.url + ': パンくず（BreadcrumbList）の構造化データが無い');
  }
}
for (const p of pages) for (const m of p.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
  let ok = true; try { JSON.parse(m[1]); } catch (e) { ok = false; }
  check(ok, p.url + ': 構造化データ（JSON-LD）が JSON として読めない');
}

// 3. ツールの登録漏れ（ツール集合は sitemap から独立に導く）
const toolSlugs = sitemapUrls
  .filter(u => !NON_TOOL.has(u) && !u.startsWith('/blog/'))
  .map(u => u.replace(/^\/|\/$/g, ''));
for (const s of toolSlugs) {
  check(s in related.TOOLS && s in related.RELATED,
    '/' + s + '/: sitemap にあるが TOOLS / RELATED に未登録。ツールなら scripts/generate-related.js に追記して再生成、' +
    'ツールでなければ scripts/test-onpage.js の NON_TOOL に追加すること');
}
for (const s of Object.keys(related.TOOLS)) {
  check(toolSlugs.includes(s), s + ': TOOLS にあるが sitemap のツールに無い（削除済み？ NON_TOOL に入れた？）');
}
for (const p of pages) {
  const slug = p.url.replace(/^\/|\/$/g, '');
  if (p.html.includes(related.START_PREFIX)) {
    check(slug in related.RELATED, p.url + ': 関連ツールのマーカーがあるのに RELATED に無い（古いブロックが残っている）');
  }
}

// 3b. トップの目的別ツール一覧：全ツールのカードが1枚ずつあり、目次のリンク先と件数がグループと合うこと
{
  const top = stripNonContent(byUrl.get('/').html);
  const list = top.slice(top.indexOf('id="tools"'), top.indexOf('id="games"'));
  const groups = [...list.matchAll(/<section class="tool-group" id="([^"]+)"[\s\S]*?<\/section>/g)]
    .map(m => ({ id: m[1], slugs: [...m[0].matchAll(/<a href="\/([a-z0-9-]+)\/" class="tool-link"/g)].map(x => x[1]) }));
  const carded = groups.flatMap(g => g.slugs);
  for (const s of toolSlugs) {
    const n = carded.filter(x => x === s).length;
    check(n === 1, 'トップ: /' + s + '/ のカードが目的別グループの中に ' + n + ' 枚ある（1枚であるべき）');
  }
  const jump = [...list.matchAll(/<a href="#(tools-[a-z]+)">[^<]*<span class="tool-jump-count">(\d+)<\/span>/g)].map(m => m[1] + ':' + m[2]);
  const want = groups.map(g => g.id + ':' + g.slugs.length);
  check(want.length > 0 && jump.join() === want.join(), 'トップ: 目次（.tool-jump）がグループと合わない。目次=' + jump.join() + ' グループ=' + want.join());
}

// 4. 被リンク（静的HTML上の <a href>。site.js が注入する応援帯は数えない）
function normalize(href) {
  let h = href.split('#')[0].split('?')[0].replace(/^https?:\/\/(www\.)?rt-ai-lab\.com/, '');
  if (!h.startsWith('/')) return null;
  h = h.replace(/index\.html$/, '');
  if (!h.endsWith('/') && !/\.[a-z0-9]+$/i.test(h)) h += '/';
  return h;
}
const inbound = new Map(pages.map(p => [p.url, new Set()]));
for (const p of pages) {
  for (const m of stripNonContent(p.html).matchAll(/<a\b[^>]*\shref="([^"]+)"/gi)) {
    const t = normalize(m[1]);
    if (t && t !== p.url && inbound.has(t)) inbound.get(t).add(p.url);
  }
}
for (const p of pages) {
  if (p.url === '/' || UNLISTED.has(p.url)) continue;
  check(inbound.get(p.url).size >= 1, p.url + ': 孤立ページ（どのページからもリンクされていない）');
}
for (const u of UNLISTED) {
  const p = byUrl.get(u);
  check(!!p, u + ': UNLISTED にあるがページが無い');
  if (!p) continue;
  check(/<meta\s+name="robots"\s+content="[^"]*\bnoindex\b[^"]*"/.test(stripNonContent(p.html)), u + ': 限定ページなのに noindex が無い');
  check(!sitemapUrls.includes(u), u + ': 限定ページなのに sitemap に載っている');
  check(inbound.get(u).size === 0, u + ': 限定ページなのにサイト内からリンクされている。from=' + [...inbound.get(u)].join(','));
}
for (const slug of toolSlugs) {
  const url = '/' + slug + '/';
  const min = MIN_INBOUND_OVERRIDE[slug] || MIN_INBOUND;
  const n = byUrl.has(url) ? inbound.get(url).size : 0;
  check(n >= min, url + ': 被リンクが ' + n + ' 本（' + min + ' 本以上必要）。from=' + [...(inbound.get(url) || [])].join(','));
}

// 5. 関連ツールブロック（生成物との一致・個数・位置）
for (const e of related.validate()) check(false, 'RELATED の定義: ' + e);
for (const slug of Object.keys(related.RELATED)) {
  const p = byUrl.get('/' + slug + '/');
  if (!p) continue;
  let expected = null;
  try { expected = related.apply(p.html, slug); } catch (e) { check(false, slug + ': ' + e.message); continue; }
  check(expected === p.html,
    slug + ': 関連ツールブロックが RELATED と一致しない。node scripts/generate-related.js を実行してコミットすること');
  const nStart = related.countOf(p.html, related.START);
  check(nStart === 1, slug + ': 関連ツールブロックが ' + nStart + ' 個ある（1個であるべき）');
  const si = p.html.indexOf(related.START), ei = p.html.indexOf(related.END);
  if (si >= 0 && ei > si) {
    const masked = related.maskNonMarkup(p.html);
    const mainOpen = masked.search(/<main\b/), mainClose = masked.lastIndexOf('</main>');
    check(mainOpen >= 0 && si > mainOpen && ei < mainClose, slug + ': 関連ツールブロックが <main> の中にない');
    const n = (p.html.slice(si, ei).match(/<li><a href="\/[a-z0-9-]+\/">/g) || []).length;
    check(n === related.RELATED[slug].length, slug + ': ブロック内のリンク数 ' + n + ' が RELATED の ' + related.RELATED[slug].length + ' 本と違う');
  } else {
    check(false, slug + ': 関連ツールブロックが無い');
  }
}

// 6. FAQ: FAQPage 構造化データの質問・回答が、ページ上に見えていること
//    （構造化データは可視コンテンツと一致していることが前提）。
//    - 回答: 可視テキストの「1つの段落（ブロック要素）」と、空白を除いて完全一致すること。
//            回答の一部だけ・長い別の段落の一部・<title>・非表示要素・<template> の中では通さない
//            （JSON-LD の末尾を削っただけの回答や、別の質問の回答を載せた場合を検知するため）
//    - 質問: いずれかの段落に含まれること（「Q1.」のようなラベル付きの見出しを許す）
//    - 対応: 回答は、その質問より後ろ・次に現れる「別の質問」より前にあること
//    限界: 表示の可否は hidden 属性とインラインの display:none までしか追わない
//          （クラスや CSS による非表示、空白だけの差は検査しない）。
function decodeEntities(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}
const squash = s => String(s).replace(/\s+/g, '');
const slugOf = url => url.replace(/^\/|\/$/g, '');
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

/** hidden 属性、またはインラインの display:none を持つ要素を、対応する閉じタグまでまとめて除く */
function removeHiddenElements(html) {
  const openRe = /<([a-z][a-z0-9-]*)\b([^>]*)>/gi;
  let out = '', last = 0, m;
  while ((m = openRe.exec(html)) !== null) {
    const tag = m[1].toLowerCase(), attrs = m[2];
    const names = attrs.replace(/"[^"]*"|'[^']*'/g, '""').split(/\s+/).map(a => a.split('=')[0].toLowerCase());
    const hidden = names.includes('hidden') || /style\s*=\s*(["'])[^"']*display\s*:\s*none/i.test(attrs);
    if (!hidden || VOID_TAGS.has(tag) || /\/\s*$/.test(attrs)) continue;
    const re = new RegExp('<(/?)' + tag + '\\b[^>]*>', 'gi');
    re.lastIndex = openRe.lastIndex;
    let depth = 1, n, end = html.length;
    while ((n = re.exec(html)) !== null) {
      depth += n[1] ? -1 : 1;
      if (depth === 0) { end = re.lastIndex; break; }
    }
    out += html.slice(last, m.index);
    last = end;
    openRe.lastIndex = end;
  }
  return out + html.slice(last);
}

/** <body> の可視テキストを、ブロック要素の境目で区切った「段落」の配列にする（空白は除去） */
function visibleParagraphs(html) {
  let b = html.slice(Math.max(0, html.search(/<body\b/i)));
  b = b.replace(/<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<template\b[\s\S]*?<\/template>|<noscript\b[\s\S]*?<\/noscript>|<!--[\s\S]*?-->/gi, ' ');
  b = removeHiddenElements(b);
  b = b.replace(/<\/(?:p|li|div|h[1-6]|summary|details|section|nav|td|th|tr|ul|ol|dl|dd|dt|blockquote|figure|figcaption|article|aside|header|footer|main)>|<br\s*\/?>/gi, '\u0001');
  return decodeEntities(b.replace(/<[^>]+>/g, ' ')).split('\u0001').map(squash).filter(Boolean);
}

function checkFaqVisible(url, slug, html) {
  let pagesWithFaq, faq;
  try {
    pagesWithFaq = faqGen.faqPages(html, url);
    faq = faqGen.extractFaq(html, url);
  } catch (e) { check(false, url + ': ' + e.message); return; }
  check(pagesWithFaq.length === 1, url + ': FAQPage の構造化データが ' + pagesWithFaq.length + ' 個ある（1個であるべき）');
  check(faq.length > 0, url + ': FAQPage の構造化データに質問が無い');
  check(faqGen.PAGES.includes(slug) || faqGen.isHandWritten(slug),
    url + ': FAQPage があるのに scripts/generate-faq.js の PAGES / HAND_WRITTEN に無い（ブログ記事は blog/ 配下なら自動で手書き扱い）');
  const segs = visibleParagraphs(html);
  const qs = faq.map(x => squash(x.q));
  const anchors = i => { const r = []; segs.forEach((sg, k) => { if (sg.includes(qs[i])) r.push(k); }); return r; };
  faq.forEach(({ q, a }, i) => {
    const aq = anchors(i);
    check(aq.length > 0, url + ': FAQ の質問が可視テキストに無い: ' + q.slice(0, 30));
    if (!aq.length) return;
    const aa = squash(a);
    const ok = aq.some(k => {
      let end = segs.length;
      for (let j = 0; j < faq.length; j++) {
        if (j === i) continue;
        const nk = anchors(j).find(x => x > k);
        if (nk !== undefined && nk < end) end = nk;
      }
      return segs.slice(k, end).includes(aa);
    });
    check(ok, url + ': FAQ の回答が「その質問の後・次の別の質問の前」の段落と完全一致しない' +
      '（途中で切れた回答・別の質問の回答・非表示の疑い）: ' + q.slice(0, 20) + '…');
  });
}

for (const p of pages) {
  if (!/FAQPage/.test(p.html)) continue;
  checkFaqVisible(p.url, slugOf(p.url), p.html);
}
for (const slug of faqGen.PAGES) {
  const url = slug ? '/' + slug + '/' : '/';
  const p = byUrl.get(url);
  if (!p) { check(false, url + ': generate-faq.js の PAGES にあるがページが無い'); continue; }
  let expected = null;
  try { expected = faqGen.apply(p.html, slug); } catch (e) { check(false, url + ': ' + e.message); continue; }
  check(expected === p.html, url + ': 可視FAQが FAQPage 構造化データと一致しない。node scripts/generate-faq.js を実行してコミットすること');
  const n = related.countOf(p.html, faqGen.START);
  check(n === 1, url + ': 可視FAQブロックが ' + n + ' 個ある（1個であるべき）');
  const si = p.html.indexOf(faqGen.START), ei = p.html.indexOf(faqGen.END);
  if (si >= 0 && ei > si) {
    if (slug === '') {
      const footer = p.html.indexOf('<!-- ===== Footer ===== -->');
      check(footer > ei, url + ': 可視FAQがフッターより後ろにある');
    } else {
      const masked = related.maskNonMarkup(p.html);
      const mainOpen = masked.search(/<main\b/), mainClose = masked.lastIndexOf('</main>');
      check(mainOpen >= 0 && si > mainOpen && ei < mainClose, url + ': 可視FAQが <main> の中にない');
      const rs = p.html.indexOf(related.START);
      if (rs >= 0) check(ei < rs, url + ': 可視FAQが関連ツールブロックより後ろにある');
    }
  } else {
    check(false, url + ': 可視FAQブロックが無い');
  }
}
for (const p of pages) {
  if (p.html.includes(faqGen.START_PREFIX)) {
    check(faqGen.PAGES.includes(slugOf(p.url)), p.url + ': 可視FAQのマーカーがあるのに generate-faq.js の PAGES に無い（古いブロックが残っている）');
  }
}

// 7. 公開前の仮置き・広告リンク（main に入れば検査結果に関係なく公開されるため、ここで止める）
for (const p of pages) {
  check(!/【★/.test(p.html), p.url + ': 公開前の仮置き（【★…】）が残っている');
  for (const m of p.html.matchAll(/<a\b[^>]*\brel="[^"]*\bsponsored\b[^"]*"[^>]*>/gi)) {
    const href = (m[0].match(/\bhref="([^"]*)"/) || [])[1] || '';
    check(/^https:\/\//.test(href), p.url + ': sponsored リンクの href が未設定（' + (href || '空') + '）');
  }
  // 広告リンクはPR枠の中だけ、PR枠のあるページは冒頭にPR表示を持つ
  const sponsored = (p.html.match(/\brel="[^"]*\bsponsored\b/gi) || []).length;
  if (sponsored) {
    check(/class="blog-pr-disclosure"/.test(p.html), p.url + ': 広告リンクがあるのに冒頭のPR表示（.blog-pr-disclosure）が無い');
    const boxes = [...p.html.matchAll(/<div class="blog-pr-box">([\s\S]*?)\n    <\/div>/g)].map(b => b[1]).join('');
    const inBox = (boxes.match(/\brel="[^"]*\bsponsored\b/gi) || []).length;
    check(inBox === sponsored, p.url + ': 広告リンクがPR枠（.blog-pr-box）の外にある');
  }
}

// 8. サイトの基本部品: favicon・404 ページ・sitemap の日付
// favicon が無いと、ブラウザのタブと Google の検索結果（モバイル）で既定の地球儀アイコンになる。
const ICON_FILES = ['favicon.ico', 'apple-touch-icon.png', 'assets/icon-192.png'];
for (const f of ICON_FILES) {
  const fp = path.join(ROOT, f);
  check(fs.existsSync(fp) && fs.statSync(fp).size > 100, f + ' が無い（python3 scripts/generate-favicon.py で生成）');
}
const ICON_LINKS = [
  '<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">',
  '<link rel="icon" type="image/png" sizes="192x192" href="/assets/icon-192.png">',
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
];
// /rousui/ は外部の原本から作る生成物なので head を手で直さない（ブラウザは /favicon.ico を自動で探す）
const ICON_EXEMPT = ['/rousui/'];
function checkIconLinks(html, label) {
  // コメントアウトされた link を数えないよう、コメントを除いてから見る
  const head = stripNonContent(html.slice(0, html.indexOf('</head>')));
  for (const l of ICON_LINKS) check(head.split(l).length === 2, label + ': head に ' + l + ' が1個ではない');
}
for (const p of pages) if (!ICON_EXEMPT.includes(p.url)) checkIconLinks(p.html, p.url);

// 404.html: GitHub Pages が存在しないURLに返すページ。相対パスだと深い階層のURLで壊れるので、リンクは / 始まりだけ。
const nfPath = path.join(ROOT, '404.html');
check(fs.existsSync(nfPath), '404.html が無い');
if (fs.existsSync(nfPath)) {
  const nf = fs.readFileSync(nfPath, 'utf8');
  const nfBody = stripNonContent(nf);
  check(/<meta\s+name="robots"\s+content="[^"]*\bnoindex\b[^"]*"/.test(nfBody), '404.html: noindex が無い');
  check(!/<link rel="canonical"/.test(nf), '404.html: canonical を持たせない（どのURLでも同じ内容を返すため）');
  check(/<title>[^<]+<\/title>/.test(nf), '404.html: title が無い');
  check((nfBody.match(/<h1\b/gi) || []).length === 1, '404.html: h1 が1つではない');
  checkIconLinks(nf, '404.html');
  const refs = [...nf.matchAll(/\b(?:href|src)="([^"]+)"/g)].map(m => m[1]);
  const internal = refs.filter(r => !/^(https?:|mailto:|#)/.test(r));
  check(internal.length >= 5, '404.html: サイト内へのリンクが少ない（' + internal.length + '本）');
  for (const r of internal) {
    check(r.startsWith('/'), '404.html: 相対パスのリンク ' + r + '（/ 始まりにする）');
    const clean = r.split('#')[0].split('?')[0];
    const target = path.join(ROOT, clean.endsWith('/') ? clean + 'index.html' : clean);
    check(fs.existsSync(target), '404.html: リンク先 ' + r + ' が無い');
    const frag = r.includes('#') ? r.split('#')[1] : '';
    if (frag && fs.existsSync(target)) {
      check(new RegExp('\\bid="' + frag + '"').test(stripNonContent(fs.readFileSync(target, 'utf8'))),
        '404.html: リンク ' + r + ' の飛び先（id="' + frag + '"）が無い');
    }
  }
  for (const u of ['/', '/blog/', '/contact/']) check(internal.includes(u), '404.html: ' + u + ' へのリンクが無い');
  // ツールの一覧は sitemap から導いたものと一致させる（ツールを足したのに 404 に載らない、を防ぐ）
  for (const s of toolSlugs) check(internal.includes('/' + s + '/'), '404.html: ツール /' + s + '/ へのリンクが無い');
}

// sitemap の lastmod: 記事を足すと一覧（/blog/）の中身も変わる。
// 一覧の日付が、一覧のカードに出ている最新の公開日より古ければ更新漏れ。
// （記事ごとの lastmod とは比べない。既存記事の本文だけ直したときは、一覧の中身は変わらないため）
const lastmods = new Map([...sitemap.matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)]
  .map(m => [m[1].trim().replace(ORIGIN, ''), m[2].trim()]));
for (const u of sitemapUrls) check(/^\d{4}-\d{2}-\d{2}$/.test(lastmods.get(u) || ''), 'sitemap: ' + u + ' の lastmod が無いか形式が違う');
// 日本時間の日付で判定する（UTC だと、日本時間の0〜9時に当日の日付を入れたときに「未来」と誤判定する）
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
for (const [u, d] of lastmods) check(d <= today, 'sitemap: ' + u + ' の lastmod（' + d + '）が未来の日付');
const blogIndex = byUrl.get('/blog/');
const cardDates = blogIndex
  ? [...stripNonContent(blogIndex.html).matchAll(/<div class="blog-card-meta">[\s\S]*?<span>(\d{4}-\d{2}-\d{2})<\/span>/g)].map(m => m[1]).sort()
  : [];
check(cardDates.length > 0, '/blog/: カードの公開日（.blog-card-meta の日付）が読めない');
const newestCard = cardDates[cardDates.length - 1] || '';
check((lastmods.get('/blog/') || '') >= newestCard,
  'sitemap: /blog/ の lastmod（' + lastmods.get('/blog/') + '）が、一覧の最新の記事の公開日（' + newestCard + '）より古い');

// 9. ファイル選択で選べる形式は、実際に読める形式だけにする
// nps-calculator は常に parseDicom で読む（DICOM のみ）。accept に画像形式があると、選べるのに必ずエラーになる。
{
  const nps = byUrl.get('/nps-calculator/');
  const acc = nps && (nps.html.match(/<input type="file" id="file-input" accept="([^"]*)"/) || [])[1];
  check(typeof acc === 'string' && acc.length > 0, '/nps-calculator/: ファイル選択の accept が見つからない');
  check(!/image\//.test(acc || ''), '/nps-calculator/: accept に画像形式（' + acc + '）がある。読み込みは DICOM のみ');
}

console.log('\n  pass ' + pass + ' / fail ' + fail);
if (fail) { bad.forEach(b => console.log('  FAIL ' + b)); process.exit(1); }
console.log('  すべてのチェックを通過しました。');
