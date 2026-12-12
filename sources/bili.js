'use strict';
// B 站：唯一在无登录条件下可用的平台原生检索接口。
// 实测（2026-12）：调用 api.bilibili.com/x/web-interface/search/type 必须带 Cookie，
// 只带 UA + Referer 会回 HTML 反爬页；带一枚自造的 buvid3 即回 {"code":0,...}。
const { getJson } = require('../lib/http');
const cache = require('../lib/cache');

function buvid() {
  const h = () => Math.floor(Math.random() * 0xffff).toString(16).toUpperCase().padStart(4, '0');
  return `${h()}${h()}-${h()}-4${h().slice(1)}-9${h().slice(1)}-${h()}${h()}${h()}%7Dinfoc`;
}

function clean(s) {
  return String(s || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
}

function stamp(ts) {
  const n = Number(ts);
  if (!n) return '';
  const d = new Date(n * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 解析搜索接口的 data.result（视频）
function parse(json) {
  const list = (json && json.data && json.data.result) || [];
  return list
    .filter((v) => v && v.arcurl)
    .map((v) => ({
      cat: 'social', source: 'bili', sourceLabel: 'B 站', platform: 'B 站',
      title: clean(v.title),
      url: v.arcurl.replace(/^http:/, 'https:'),
      snippet: clean(v.description || '').slice(0, 120),
      date: stamp(v.pubdate),
      meta: `${clean(v.author)} · ${Number(v.play) || 0} 播放`,
    }));
}

async function search({ q, limit = 6 }) {
  const kw = /河南工业大学|河工大|haut/i.test(q) ? q : '河南工业大学 ' + q;
  const key = 'bili:' + kw;
  const hit = cache.get(key);
  if (hit) return hit.slice(0, limit);
  const url = 'https://api.bilibili.com/x/web-interface/search/type?search_type=video&page=1&keyword=' + encodeURIComponent(kw);
  const json = await getJson(url, {
    timeout: 15000,
    headers: {
      Referer: 'https://search.bilibili.com/',
      Cookie: 'buvid3=' + buvid() + '; b_nut=1700000000',
    },
  });
  if (!json || json.code !== 0) throw new Error('bili ' + ((json && json.code) || 'bad'));
  const items = parse(json).filter((x) => /河南工业大学|河工大|haut/i.test(x.title + x.snippet));
  cache.put(key, items, 10 * 60 * 1000);
  return items.slice(0, limit);
}

module.exports = { search, parse, clean, stamp };
