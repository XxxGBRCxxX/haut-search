'use strict';
// 站点索引器：把校内公告与各二级站点首页条目抓成一份可离线检索的 JSON。
//   node indexer.js                  # 全量：主站 tzgg 140 页 + 75 个站点首页
//   node indexer.js --pages=10       # 只抓主站前 10 页（调试用）
//   node indexer.js --incremental    # 增量：跳过 state.json 里已见过的 URL
// 产物：data/docs.json（条目）、data/meta.json（统计）、data/state.json（URL 去重表）
const fs = require('fs');
const path = require('path');
const { get } = require('./lib/http');
const campus = require('./sources/campus');

const DATA = path.join(__dirname, 'data');
const PAGES = Number((process.argv.find((a) => a.startsWith('--pages=')) || '').split('=')[1] || 140);
const INCR = process.argv.includes('--incremental');
const SITES_ONLY = (process.argv.find((a) => a.startsWith('--only=')) || '').split('=')[1] || '';
const CONC = 6;

const MAIN = 'https://www.haut.edu.cn/xwzx/tzgg.htm';
const LIST_RE = /(tzgg|通知公告|通知|公告|news|xxdt|xyxw|xwzx|zhxw|list|index\/list)/i;
const TITLE_DATE = /^\s*(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})日?\s*[·\-—]?\s*/;

// 很多站的列表把日期写进标题（「2026-12-11 书香伴研途…」），统一剥掉并回收成日期
function cleanTitle(t, date) {
  let d = date || '';
  const s = String(t || '').trim();
  const m = TITLE_DATE.exec(s);
  if (!m) return { t: s, d };
  if (!d) d = `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  return { t: s.slice(m[0].length).trim(), d };
}
function dateFromUrl(url) {
  const m = /\/(20\d{2})[\/-]?(\d{2})[\/-]?(\d{2})\//.exec(url) || /\/(20\d{2})(\d{2})(\d{2})\//.exec(url);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

function readJson(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } }
function writeJson(p, o) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o), 'utf8'); }

// 并发池
async function pool(items, worker, n = CONC) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      try { out[k] = await worker(items[k], k); } catch { out[k] = null; }
    }
  }));
  return out;
}


// 主站列表：<li> 里一条 = 链接 + 日期（日期常在链接外的 span，anchors 的 600 字窗口抓不到）
function parseMainList(html, baseUrl) {
  const out = [];
  const re = /<li[\s\S]{0,900}?<\/li>/gi;
  let m;
  while ((m = re.exec(html))) {
    const blk = m[0];
    const a = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(blk);
    if (!a) continue;
    const title = campus.stripTags(a[2]).trim();
    if (title.length < 7) continue;
    const dm = /(20\d{2})[-\/年.](\d{1,2})[-\/月.](\d{1,2})/.exec(blk);
    let url;
    try { url = new URL(a[1], baseUrl).href; } catch { continue; }
    out.push({ title, url, date: dm ? `${dm[1]}-${String(dm[2]).padStart(2, '0')}-${String(dm[3]).padStart(2, '0')}` : '' });
  }
  return out;
}

// 主站公告：第 1 页 tzgg.htm，第 n 页 tzgg/n.htm
function pageUrl(n) {
  return n <= 1 ? MAIN : MAIN.replace(/tzgg\.htm$/, `tzgg/${n}.htm`);
}

async function crawlMain() {
  const docs = [];
  for (let n = 1; n <= PAGES; n++) {
    let r;
    try { r = await get(pageUrl(n), { timeout: 15000 }); } catch { break; }
    if (r.status !== 200) break;
    const items = parseMainList(r.text, pageUrl(n));
    if (items.length < 5) items.push(...campus.anchors(r.text, pageUrl(n)));
    if (!items.length) break;
    for (const it of items) {
      const c = cleanTitle(it.title, it.date);
      docs.push({ u: it.url, t: c.t, d: c.d || dateFromUrl(it.url), s: 'haut.edu.cn', ch: '主站公告', w: 10, p: (n === 1 ? 1 : 141 - n) });
    }
    if (n % 10 === 0) process.stdout.write(`  主站 ${n}/${PAGES} 页，累计 ${docs.length}\n`);
  }
  return docs;
}

// 二级站点：首页条目 + 栏目列表页（视觉 SiteBuilder 的 wbtreeid 栏目 / 常见 tzgg、xwdt 路径）
const GUESS = ['/tzgg.htm', '/xwdt.htm', '/xyxw.htm', '/xwzx.htm', '/news.htm', '/index/tzgg.htm', '/tzgg/', '/xwzx/'];


// 附件 / 办事指南：各站的「下载专区」「表格下载」「办事指南」里挂着 .pdf/.doc/.docx/.xls
// 这些文件不进公告流，但正是「请假条模板」「体测标准」这类问题的答案所在。
const DL_GUESS = ['/xzzq.htm', '/bgxz.htm', '/wsxz.htm', '/download.htm', '/zlxz.htm', '/bszn.htm', '/xzzx.htm'];
const FILE_RE = /\.(pdf|doc|docx|xls|xlsx|zip|rar|7z)(\?|$)/i;

function fileNameOf(u, text) {
  if (text && text.length >= 3 && !/^(下载|附件|点击下载|此处|这里|查看)$/.test(text.trim())) return text.trim().slice(0, 90);
  try {
    const n = decodeURIComponent(new URL(u).pathname.split('/').pop() || '');
    return n.replace(FILE_RE, '').replace(/[_]+/g, ' ').slice(0, 90);
  } catch { return ''; }
}

async function crawlFiles(site, home) {
  const out = [];
  const seen = new Set();
  if (!home) { try { home = await get(site.url, { timeout: 10000 }); } catch { home = null; } }
  const grab = (html, base, ch) => {
    const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html))) {
      const href = m[1];
      if (!FILE_RE.test(href)) continue;
      const url = new URL(href, base).href;
      if (seen.has(url)) continue;
      seen.add(url);
      const t = fileNameOf(url, campus.stripTags(m[2]).replace(/\s+/g, ' ').trim());
      if (!t || t.length < 2) continue;
      out.push({ u: url, t: t.slice(0, 120), d: '', s: site.host, ch: ch || site.name + ' · 附件', w: 4, kind: 'file' });
    }
  };
  if (home) grab(home.text, site.url, site.name + ' · 附件');
  for (const g of DL_GUESS) {
    if (out.length > 60) break;
    try {
      const r = await get(site.url.replace(/\/$/, '') + g, { timeout: 9000 });
      if (r.status !== 200 || r.bytes < 500) continue;
      grab(r.text, site.url.replace(/\/$/, '') + g, site.name + ' · 下载专区');
    } catch { /* 单页失败不影响 */ }
  }
  return out;
}


// 只看「可能有附件」的公告：办事流程、表格、标准、办法这类标题，进正文捞附件链接
const NEED_RE = /(请假|销假|申请|表格|模板|办法|规定|细则|指南|流程|标准|要求|材料|证明|审批|下载)/;

async function crawlArticleFiles(site, docs) {
  const out = [];
  const seen = new Set();
  const pool = docs.filter((d) => NEED_RE.test(d.t)).slice(0, 12);
  for (const d of pool) {
    try {
      const r = await get(d.u, { timeout: 9000 });
      if (r.status !== 200) continue;
      const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let m;
      while ((m = re.exec(r.text))) {
        const href = m[1];
        if (!FILE_RE.test(href)) continue;
        const url = new URL(href, d.u).href;
        if (seen.has(url)) continue;
        seen.add(url);
        const label = fileNameOf(url, campus.stripTags(m[2]).replace(/\s+/g, ' ').trim());
        out.push({ u: url, t: (label || d.t).slice(0, 120), d: d.d || '', s: site.host, ch: site.name + ' · 附件', w: 5, kind: 'file', from: d.t.slice(0, 60) });
      }
    } catch { /* 单页失败跳过 */ }
    if (out.length > 40) break;
  }
  return out;
}

async function crawlSite(site) {
  const docs = [];
  let home;
  try { home = await get(site.url, { timeout: 12000 }); } catch { return docs; }
  if (home.status >= 400 || home.bytes < 500) return docs;

  const add = (items, ch) => {
    for (const it of items) {
      if (!it.title || it.title.length < 7) continue;           // 过滤「更多」「首页」这类导航
      if (/^(更多|首页|返回|上一条|下一条|English|登录)$/.test(it.title)) continue;
      if (!/\.(htm|html|shtml|jsp)/.test(it.url)) continue;
      if (/(\/index\.htm|_sitegray|\/system\/)/.test(it.url)) continue;
      const c = cleanTitle(it.title, it.date);
      if (c.t.length < 7) continue;
      docs.push({ u: it.url, t: c.t.slice(0, 120), d: c.d || dateFromUrl(it.url), s: site.host, ch: ch || site.name, w: 6 });
    }
  };
  const anchors = campus.anchors(home.text, site.url);
  add(anchors);

  // 候选列表页：文本像栏目（通知/公告/新闻/动态/要闻）+ wbtreeid 栏目 + 固定猜测
  const byTree = [...new Set((home.text.match(/index\.jsp\?wbtreeid=\d+/g) || []))].slice(0, 3)
    .map((p) => new URL(p, site.url).href);
  const cand = anchors.filter((a) => LIST_RE.test(a.title + a.url) && !/^\/?$/.test(a.title)).slice(0, 2)
    .map((a) => ({ url: a.url, title: a.title }));
  for (const p of byTree) cand.push({ url: p, title: '栏目' });
  for (const g of GUESS) cand.push({ url: site.url.replace(/\/$/, '') + g, title: '列表' });

  const seen = new Set();
  let probed = 0;
  for (const c of cand) {
    if (seen.has(c.url)) continue;
    seen.add(c.url);
    if (probed++ > 6) break;
    try {
      const r = await get(c.url, { timeout: 10000 });
      if (r.status !== 200 || r.bytes < 800) continue;
      const items = campus.anchors(r.text, c.url).filter((x) => /wbtreeid|content\.jsp|\.htm$|\/\d{4}/.test(x.url));
      if (items.length < 3) continue;
      add(items, site.name + (c.title && c.title !== '栏目' && c.title !== '列表' ? ' · ' + c.title.slice(0, 10) : ''));

      // 翻页：数字页（tzgg/2.htm、list_2.htm）、Visual SiteBuilder 的 pageNum、以及 ?page=2
      const nextUrls = [];
      const m = /(\d+)\.htm$/.exec(c.url);
      if (m) {
        const base = Number(m[1]);
        for (let k = 1; k <= 2; k++) nextUrls.push(c.url.replace(/(\d+)\.htm$/, (base + k) + '.htm'));
      }
      // tzgg.htm 这类「文件名即栏目」的站，第二页通常是 tzgg/2.htm
      const fm = /\/([a-z0-9_]+)\.htm$/i.exec(c.url);
      if (fm && !m) {
        for (let k = 2; k <= 4; k++) nextUrls.push(c.url.replace(/\/[a-z0-9_]+\.htm$/i, `/${fm[1]}/${k}.htm`));
      }
      if (/wbtreeid=/.test(c.url)) {
        for (let k = 2; k <= 3; k++) {
          nextUrls.push(c.url.includes('?') ? c.url.replace(/pageNum=\d+/, 'pageNum=' + k) + (/(pageNum=)/.test(c.url) ? '' : '&pageNum=' + k)
            : c.url + '&pageNum=' + k);
        }
      }
      for (const nu of nextUrls.slice(0, 6)) {
        try {
          const r2 = await get(nu, { timeout: 10000 });
          if (r2.status !== 200 || r2.bytes < 800) continue;
          const more = campus.anchors(r2.text, nu).filter((x) => /wbtreeid|content\.jsp|\.htm$|\/\d{4}/.test(x.url));
          if (more.length >= 3) add(more, site.name);
        } catch { /* 单页失败不影响 */ }
      }
    } catch { /* 单页失败不影响本站其它页 */ }
  }
  // 附件（下载专区 / 办事指南 / 正文附件）
  const files = await crawlFiles(site, home);
  for (const f of files) docs.push(f);
  const inline = await crawlArticleFiles(site, docs.filter((d) => d.kind !== 'file'));
  for (const f of inline) if (!docs.some((d) => d.u === f.u)) docs.push(f);

  // 同一站内标题重复（导航在多页重复出现）只留一条
  const uniq = new Map();
  for (const d of docs) if (!uniq.has(d.t)) uniq.set(d.t, d);
  return [...uniq.values()];
}

(async () => {
  const t0 = Date.now();
  const sites = readJson(path.join(__dirname, 'config/sites.json'), []).filter((s) => !SITES_ONLY || s.host.includes(SITES_ONLY));
  const state = INCR ? readJson(path.join(DATA, 'state.json'), { seen: [] }) : { seen: [] };
  const seen = new Set(state.seen);

  console.log(`站点 ${sites.length} 个 · 主站 ${PAGES} 页${INCR ? ' · 增量' : ' · 全量'}`);
  const main = await crawlMain();
  console.log(`主站抓完 ${main.length} 条`);

  let done = 0;
  const siteDocs = await pool(sites, async (s) => {
    const d = await crawlSite(s);
    done++;
    if (done % 15 === 0) process.stdout.write(`  站点 ${done}/${sites.length}，累计 ${d.length} 条\n`);
    return d;
  });

  const svc = await require('./sources/ehall').fetchAll();
  // 线下校订的「校内线上服务」目录（学工/教务/门户/VPN/邮箱…），与办事大厅的 37 项互补：
  // 办事大厅只覆盖流程表单，门户与各业务系统的入口不在这里列全
  const catalogFile = path.join(__dirname, 'config', 'services.json');
  const catalog = (readJson(catalogFile, { items: [] }).items || []).map(function (x) {
    const u = x.url + (x.url.indexOf('?') >= 0 ? '&' : '?') + 'src=catalog&n=' + encodeURIComponent(x.name);
    return { u: u, t: x.name, d: '', s: 'haut.edu.cn', ch: '校内线上服务',
      w: 9, kind: 'service', sys: x.sys || '', k: (x.keywords || []).join(' '),
      needLogin: !!x.needLogin, note: x.note || '', srcUrl: x.url };
  });
  if (catalog.length) console.log(`线上服务目录 ${catalog.length} 条（config/services.json）`);
  const all = main.concat(...siteDocs.filter(Boolean), ...svc, ...catalog);
  // URL 规范化 + 去重（同一篇文章在多站出现时保留权重高的）
  const byUrl = new Map();
  for (const d of all) {
    // 办事大厅的服务地址靠 menuid 区分，不能把查询串剔掉（否则 20 项全塌成 1 项）
    const raw = d.u.replace(/^http:/, 'https:');
    const key = d.kind === 'service' ? raw : raw.replace(/[#?].*$/, '');
    if (INCR && seen.has(key)) continue;
    const prev = byUrl.get(key);
    if (!prev || (d.w || 0) > (prev.w || 0)) byUrl.set(key, { ...d, u: key });
  }
  const docs = [...byUrl.values()].sort((a, b) => (b.d || '').localeCompare(a.d || ''));
  const fresh = docs.filter((d) => !seen.has(d.u));

  const old = INCR ? readJson(path.join(DATA, 'docs.json'), []) : [];
  const merged = INCR ? [...fresh, ...old] : docs;
  const dedup = new Map();
  for (const d of merged) dedup.set(d.u, d);
  const final = [...dedup.values()];

  writeJson(path.join(DATA, 'docs.json'), final);
  writeJson(path.join(DATA, 'state.json'), { seen: final.map((d) => d.u) });
  const bySite = {};
  for (const d of final) bySite[d.s] = (bySite[d.s] || 0) + 1;
  const meta = {
    generatedAt: new Date().toISOString(),
    total: final.length, main: final.filter((d) => d.ch === '主站公告').length,
    sites: Object.keys(bySite).length, fresh: fresh.length,
    bySite: Object.fromEntries(Object.entries(bySite).sort((a, b) => b[1] - a[1])),
    ms: Date.now() - t0,
  };
  writeJson(path.join(DATA, 'meta.json'), meta);
  console.log(`完成：${final.length} 条（本轮新增 ${fresh.length}）· ${Object.keys(bySite).length} 个站点 · ${Math.round(meta.ms / 1000)}s`);
  console.log('产物：data/docs.json（' + (JSON.stringify(final).length / 1048576).toFixed(2) + ' MB）· data/meta.json');
})();
