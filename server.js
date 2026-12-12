'use strict';
// 河南工业大学信息聚合检索 —— 零依赖本地服务
//   node server.js [--port=8790]
// 路由：/api/search  /api/sources  /api/probe  + public/ 静态页
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const campus = require('./sources/campus');
const bing = require('./sources/bing');
const weixin = require('./sources/weixin');
const wall = require('./sources/wall');
const web = require('./sources/web');
const bili = require('./sources/bili');
const platform = require('./sources/platform');
const intranet = require('./sources/intranet');

const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '').split('=')[1] || process.env.PORT || 8790);
const PUB = path.join(__dirname, 'public');

// 七个源：三个"真检索"，两个"平台直连"，一个"内网探活"，一个"通用引擎"
// kind: search = 返回条目；link = 返回一张去站内搜的卡；system = 返回系统状态卡
const SOURCES = {
  campus: { label: '校内公告', cat: 'campus', kind: 'search', run: (o) => campus.search(o) },
  jwc: { label: '教务通知', cat: 'campus', kind: 'search', run: (o) => campus.search({ ...o, only: 'jwc' }) },
  bing: { label: '必应', cat: 'engine', kind: 'search', run: (o) => bing.search(o) },
  weixin: { label: '公众号', cat: 'wechat', kind: 'search', run: (o) => weixin.search(o) },
  wall: { label: '校园墙', cat: 'wall', kind: 'search', run: (o) => wall.search(o) },
  bili: { label: 'B 站', cat: 'social', kind: 'search', run: (o) => bili.search(o) },
  platform: { label: '抖音 / 微博 / 视频号 / 贴吧', cat: 'social', kind: 'link', run: (o) => platform.cards(o) },
  intranet: { label: '内网 / 业务系统', cat: 'intranet', kind: 'system', run: (o) => intranet.search(o) },
};

const CAT_ORDER = { campus: 0, intranet: 1, wechat: 2, wall: 3, social: 4, engine: 5 };

function send(res, code, body, type = 'application/json; charset=utf-8') {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  res.writeHead(code, { 'content-type': type, 'content-length': buf.length, 'cache-control': 'no-store' });
  res.end(buf);
}
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function dayOf(s) {
  const m = /(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/.exec(String(s || ''));
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}

function within(item, days) {
  if (!days) return true;
  const d = dayOf(item.date);
  if (!d) return true; // 没有日期的（社交平台、系统卡）不因时间筛选被丢掉
  return Date.now() - new Date(d + 'T00:00:00+08:00').getTime() <= days * 86400000;
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');

  if (u.pathname === '/api/sources') {
    return send(res, 200, JSON.stringify({
      ok: true,
      sources: Object.entries(SOURCES).map(([id, v]) => ({ id, label: v.label, cat: v.cat, kind: v.kind })),
      platforms: platform.DEEP.map((d) => ({ id: d.id, label: d.label })),
      systems: intranet.SYSTEMS.map((s) => ({ id: s.id, label: s.label, url: s.url, needs: s.needs })),
      accounts: weixin.ACCOUNTS,
    }));
  }

  if (u.pathname === '/api/search') {
    const q = norm(u.searchParams.get('q'));
    if (!q) return send(res, 400, JSON.stringify({ ok: false, error: '缺少 q' }));
    const want = (u.searchParams.get('sources') || Object.keys(SOURCES).join(',')).split(',').filter((s) => SOURCES[s]);
    const limit = Math.min(30, Math.max(3, Number(u.searchParams.get('limit') || 8)));
    const deep = u.searchParams.get('deep') !== '0';
    const days = Number(u.searchParams.get('since') || 0);
    const sort = u.searchParams.get('sort') === 'time' ? 'time' : 'rel';
    const t0 = Date.now();

    const results = await Promise.all(want.map(async (id) => {
      try {
        const items = await SOURCES[id].run({ q, limit, deep });
        return {
          id, label: SOURCES[id].label, cat: SOURCES[id].cat, kind: SOURCES[id].kind,
          items: items.map((x) => ({
            cat: x.cat || SOURCES[id].cat,
            source: x.source || id,
            sourceLabel: x.sourceLabel || SOURCES[id].label,
            kind: x.kind || 'item',
            title: x.title, url: x.url,
            snippet: x.snippet || '', date: x.date || '', meta: x.meta || '',
          })),
          error: '',
        };
      } catch (e) {
        return { id, label: SOURCES[id].label, cat: SOURCES[id].cat, kind: SOURCES[id].kind, items: [], error: String((e && e.message) || e) };
      }
    }));

    // 去重（同 URL 只留第一次出现），顺序按类别：校内 > 内网 > 公众号 > 校园墙 > 社交 > 引擎
    const seen = new Set();
    const merged = [];
    for (const r of results.slice().sort((a, b) => (CAT_ORDER[a.cat] ?? 9) - (CAT_ORDER[b.cat] ?? 9))) {
      for (const it of r.items) {
        if (!within(it, days)) continue;
        const key = String(it.url).replace(/[#?].*$/, '');
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(it);
      }
    }
    merged.forEach((it, i) => { it._i = i; });
    if (sort === 'time') {
      merged.sort((a, b) => (dayOf(b.date) || '0000').localeCompare(dayOf(a.date) || '0000') || a._i - b._i);
    } else {
      merged.sort((a, b) => {
        const ka = a.title.includes(q) ? 0 : 1, kb = b.title.includes(q) ? 0 : 1;
        if (ka !== kb) return ka - kb;
        return a._i - b._i;
      });
    }
    merged.forEach((it) => delete it._i);

    return send(res, 200, JSON.stringify({
      ok: true, q, ms: Date.now() - t0, deep, days, sort,
      groups: results.map((r) => ({ id: r.id, label: r.label, cat: r.cat, kind: r.kind, count: r.items.length, total: r.items.length, error: r.error })),
      items: merged,
      blocked: results.filter((r) => r.error).map((r) => ({ id: r.id, label: r.label, error: r.error })),
    }));
  }

  // 内网（需登录）：读 login.js 落下的会话，去门户确认身份与待办。
  // 返回给静态页用：页面在 https 下 fetch http://127.0.0.1:8791/api/intranet，
  // 拿到 loggedIn 才显示「已登录：某某」；没登录就只说「未登录」，不假装。
  if (u.pathname === '/api/intranet') {
    const fs2 = require('fs');
    const p2 = require('path');
    const file = p2.join(__dirname, 'config', '.session.json');
    const out = { ok: true, loggedIn: false, user: '', todo: null, notices: [], note: '' };
    let sess = null;
    try { sess = JSON.parse(fs2.readFileSync(file, 'utf8')); } catch (e) { out.note = '本机还没有登录会话：先在终端跑 node login.js --uid 学号 --pwd 密码'; }
    if (sess && sess.cookies) {
      const cookie = Object.entries(sess.cookies).map(([k, v]) => k + '=' + v).join('; ');
      try {
        const r = await require('./lib/http').get('https://mapp.haut.edu.cn/haut/', { headers: { Cookie: cookie }, timeout: 15000 });
        const html = r.text || '';
        const name = (html.match(/([\u4e00-\u9fa5]{2,4})同学/) || [])[1] || '';
        const todo = (html.match(/(\d+)\s*项?待办/) || [])[1];
        out.loggedIn = r.status === 200 && /待办|通知|一站式/.test(html);
        out.user = name;
        out.todo = todo ? Number(todo) : null;
        out.notices = [...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([^<]{6,40})<\/a>/g)].slice(0, 8).map((m) => ({ title: m[2].trim(), url: m[1] }));
        out.note = out.loggedIn ? '会话有效（' + (sess.savedAt || '').slice(0, 19) + '）' : '会话已失效，重新跑 node login.js';
      } catch (e) {
        out.note = '门户没连上：' + String(e.message || e);
      }
    }
    return send(res, 200, JSON.stringify(out));
  }

  if (u.pathname === '/api/probe') {
    const out = { campus: {}, engines: {}, weixin: {}, platforms: {}, intranet: [] };
    for (const ch of campus.CHANNELS) {
      try {
        const r = await require('./lib/http').get(ch.base + (ch.list || ''), { timeout: 12000 });
        out.campus[ch.id] = { ok: r.status === 200 && r.bytes > 2000, status: r.status, bytes: r.bytes };
      } catch (e) { out.campus[ch.id] = { ok: false, error: String(e.message || e) }; }
    }
    for (const eng of ['baidu', 'sogou', 'so360']) {
      try { out.engines[eng] = await web.probe(eng); } catch (e) { out.engines[eng] = { ok: false, error: String(e.message || e) }; }
    }
    try {
      const items = await bing.bing('河南工业大学', { limit: 5 });
      out.engines.bing = { ok: items.length > 0, items: items.length };
    } catch (e) { out.engines.bing = { ok: false, error: String(e.message || e) }; }
    try {
      const v = await bili.search({ q: '河南工业大学', limit: 3 });
      out.platforms.bili = { ok: v.length > 0, items: v.length, native: true };
    } catch (e) { out.platforms.bili = { ok: false, error: String(e.message || e) }; }
    out.platforms.douyin = { ok: false, native: false, why: '需要 X-Bogus 签名' };
    out.platforms.weibo = { ok: false, native: false, why: '搜索接口要登录态（ok:-100）' };
    out.platforms.tieba = { ok: false, native: false, why: '服务端直连 403 安全验证' };
    out.platforms.shipinhao = { ok: false, native: false, why: '无公开检索接口' };
    out.intranet = await intranet.search({ q: '' });
    out.weixin.accounts = weixin.ACCOUNTS;
    return send(res, 200, JSON.stringify({ ok: true, ...out }, null, 2));
  }

  const file = u.pathname === '/' ? 'index.html' : u.pathname.replace(/^\/+/, '');
  const abs = path.join(PUB, file);
  if (!abs.startsWith(PUB) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
  const ext = path.extname(abs).toLowerCase();
  const type = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.css' ? 'text/css; charset=utf-8' : ext === '.js' ? 'application/javascript; charset=utf-8' : 'application/octet-stream';
  return send(res, 200, fs.readFileSync(abs), type);
}).listen(PORT, '127.0.0.1', () => {
  console.log(`河南工业大学信息聚合检索 → http://127.0.0.1:${PORT}/`);
  console.log('探针：curl http://127.0.0.1:' + PORT + '/api/probe');
});
