'use strict';
// 校内栏目：抓列表页 → 标题关键词命中 → 命中不足时再抽查正文
// 这是整套里最可靠的一路（学校站不上反爬，只有 GBK / UTF-8 之分）
const { get } = require('../lib/http');
const cache = require('../lib/cache');

// pages 是「每个栏目抓几页列表」，实测一页约 20 条；抓太多对学校站不礼貌，也慢
const CHANNELS = [
  { id: 'haut-tzgg', label: '工大通知公告', base: 'https://www.haut.edu.cn/xwzx/', list: 'tzgg.htm', page: (n) => `tzgg/${n}.htm`, pages: 12 },
  { id: 'jwc', label: '教务处', base: 'https://jwc.haut.edu.cn/', list: '', page: (n) => `index_${n}.htm`, pages: 1 },
  { id: 'lib', label: '图书馆', base: 'https://lib.haut.edu.cn/', list: '', page: (n) => `index_${n}.htm`, pages: 1 },
];

const DATE_RE = /(20\d{2})[-/年.](\d{1,2})[-/月.](\d{1,2})/;

function stripTags(s) {
  return String(s).replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

// 通用锚点抽取：不写死选择器，学校站换模板也不用改代码
function anchors(html, baseUrl) {
  const out = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    const href = (/\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs) || [])[1];
    if (!href || /^(javascript:|#|mailto:)/i.test(href)) continue;
    const titleAttr = (/\btitle\s*=\s*["']([^"']+)["']/i.exec(attrs) || [])[1] || '';
    const text = stripTags(m[2]);
    const title = (titleAttr || text || '').trim();
    if (title.length < 6) continue;
    let url;
    try { url = new URL(href, baseUrl).href; } catch { continue; }
    if (!/\.(htm|html|jsp|php|aspx?)(\?|$)/i.test(url)) continue;
    const near = stripTags(html.slice(m.index, m.index + 600));
    const dm = DATE_RE.exec(near);
    const date = dm ? `${dm[1]}-${String(dm[2]).padStart(2, '0')}-${String(dm[3]).padStart(2, '0')}` : '';
    out.push({ title, url, date });
  }
  return out;
}

async function listOf(ch, maxPages) {
  const items = [];
  for (let n = 1; n <= Math.min(ch.pages, maxPages); n++) {
    const url = n === 1 ? ch.base + ch.list : ch.base + ch.page(n);
    const hit = cache.get('list:' + url);
    if (hit) { items.push(...hit); continue; }
    try {
      const r = await get(url, { timeout: 12000 });
      if (r.status !== 200 || r.bytes < 2000) continue;
      const got = anchors(r.text, url);
      cache.put('list:' + url, got, 15 * 60 * 1000);
      items.push(...got);
    } catch { /* 单页失败不影响其它页 */ }
  }
  // 同一篇文章可能出现在多个栏目，按 URL 去重
  const seen = new Set();
  return items.filter((it) => (seen.has(it.url) ? false : (seen.add(it.url), true)));
}

async function snippetOf(url, kw) {
  const hit = cache.get('page:' + url);
  if (hit !== null && hit !== undefined) return hit;
  try {
    const r = await get(url, { timeout: 15000 });
    const text = stripTags(r.text);
    const i = text.indexOf(kw);
    const s = i >= 0 ? text.slice(Math.max(0, i - 70), i + 150) : text.slice(0, 150);
    return cache.put('page:' + url, s, 30 * 60 * 1000);
  } catch { return ''; }
}

async function search({ q, limit = 10, deep = 1, only = '' }) {
  const kw = String(q).trim();
  if (!kw) return [];
  const out = [];
  for (const ch of CHANNELS.filter((x) => !only || x.id === only)) {
    const items = await listOf(ch, ch.pages);
    const hits = items.filter((it) => it.title.includes(kw));
    for (const it of hits.slice(0, limit)) {
      out.push({
        cat: 'campus', source: ch.id, sourceLabel: ch.label,
        title: it.title, url: it.url, date: it.date,
        snippet: deep ? await snippetOf(it.url, kw) : it.title,
      });
    }
    // 标题没中：抽查正文（最多 12 篇），否则「宿舍」这类词永远搜不到
    if (!hits.length && deep) {
      let used = 0;
      for (const it of items.slice(0, 60)) {
        if (used >= 30 || out.length >= limit) break;
        used++;
        const s = await snippetOf(it.url, kw);
        if (s.includes(kw)) {
          out.push({ cat: 'campus', source: ch.id, sourceLabel: ch.label, title: it.title, url: it.url, date: it.date, snippet: s });
        }
      }
    }
  }
  return out.slice(0, limit * 3);
}

module.exports = { search, CHANNELS, anchors, stripTags };
