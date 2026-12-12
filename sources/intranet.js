'use strict';
// 内网 / 校内业务系统：这些站点要么在校园网内才通，要么必须登录才有内容。
// 这一路能做的三件事（都不越界、不带任何账号）：
//   1) 探活 —— 到底通不通、回什么标题、是不是登录页；
//   2) 命中 —— 页面匿名可见的部分里有没有关键词（门户 / 教务是 SPA 空壳，通常没有）；
//   3) 直达 —— 给一条到该系统的链接，并标明「需校园网」「需登录」。
const { get } = require('../lib/http');
const cache = require('../lib/cache');

// 实测（2026-12-11，本机网络）：
//   portal 200「河南工业大学」、jwglxt 200「教学管理信息服务平台」、mapp 200「一站式学生服务大厅」、vpn 200
//   172.18.156.126 回 500（端口通、应用报错）—— 校内直连地址，校外一般不通
const SYSTEMS = [
  { id: 'portal', label: '信息门户', url: 'https://portal.haut.edu.cn/portal-pc/index.html', needs: ['校园网', '登录'] },
  { id: 'jwglxt', label: '教学管理（教务）', url: 'http://jwglxt.haut.edu.cn/', needs: ['登录'] },
  { id: 'mapp', label: '一站式学生服务大厅', url: 'https://mapp.haut.edu.cn/haut/', needs: ['登录'] },
  { id: 'lib', label: '图书馆', url: 'https://lib.haut.edu.cn/', needs: [] },
  { id: 'vpn', label: 'WebVPN', url: 'https://vpn.haut.edu.cn/', needs: ['登录'] },
  { id: 'jw-intra', label: '教务内网直连', url: 'http://172.18.156.126/', needs: ['校园网'] },
];

function titleOf(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html || '');
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

function isLogin(html) {
  return /type=["']password["']|name=["']password["']|请登录|统一身份认证|用户登录/i.test(html || '');
}

function probeOne(s, q) {
  return get(s.url, { timeout: 6000 })
    .then((r) => {
      const login = isLogin(r.text) || r.status === 401 || r.status === 403;
      const title = titleOf(r.text) || '(无标题)';
      const hit = q && new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(title);
      const needLogin = login || s.needs.includes('登录');
      const state = r.status >= 400 ? '打不开内容' : (needLogin ? '需要登录' : '匿名可读');
      const tag = s.needs.includes('校园网') ? '需校园网 / VPN' : '';
      return {
        cat: 'intranet', source: 'intranet', sourceLabel: '内网 · ' + s.label, platform: s.label,
        kind: hit ? 'hit' : 'system',
        title: hit ? `${s.label}：${title}` : `${s.label} · ${title}`,
        url: s.url,
        snippet: [`HTTP ${r.status} · ${r.bytes} 字节`, state, tag].filter(Boolean).join(' · '),
        date: '',
      };
    })
    .catch((e) => ({
      cat: 'intranet', source: 'intranet', sourceLabel: '内网 · ' + s.label, platform: s.label,
      kind: 'down',
      title: `${s.label} · 连不上`,
      url: s.url,
      snippet: `${s.needs.includes('校园网') ? '多半是没连校园网 / VPN；' : ''}${e.message}`,
      date: '',
    }));
}

// 探活结果缓存 5 分钟：这六个站点探测一次要 1~2 秒，别每次搜索都重来
async function search({ q }) {
  const key = 'intranet:' + (q || '');
  const hit = cache.get(key);
  if (hit) return hit;
  const items = await Promise.all(SYSTEMS.map((s) => probeOne(s, q)));
  items.sort((a, b) => (a.kind === 'down') - (b.kind === 'down'));
  cache.put(key, items, 5 * 60 * 1000);
  return items;
}

module.exports = { search, SYSTEMS, titleOf, isLogin };
