'use strict';
// Bing：唯一在无 Cookie / 无验证码条件下稳定可用的通用引擎。
// 实测（2026-12）：site: 必须写在查询**末尾**，写在前面会返回 0 条。
const { get } = require('../lib/http');
const cache = require('../lib/cache');

function clean(s) {
  return String(s || '').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

function parse(html) {
  const out = [];
  // 先按结果块切，再在块内找标题与摘要 —— 一条大正则里放可选的 <p> 会被「可选 = 可以不要」吃掉摘要
  const blocks = String(html).split(/<li class="b_algo"/i).slice(1);
  for (const block of blocks) {
    const a = /<h2[^>]*>[\s\S]*?<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    if (!a) continue;
    const title = clean(a[2]);
    if (!title) continue;
    const p = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block);
    out.push({ url: a[1], title, snippet: p ? clean(p[1]) : '' });
  }
  return out;
}

async function bing(q, { limit = 10, site = '' } = {}) {
  const full = site ? `${q} site:${site}` : q;
  const key = 'bing:' + full;
  const hit = cache.get(key);
  if (hit) return hit.slice(0, limit);
  const url = 'https://cn.bing.com/search?q=' + encodeURIComponent(full) + '&setlang=zh-CN&count=' + limit;
  const r = await get(url, { timeout: 15000 });
  if (r.status !== 200) throw new Error('bing ' + r.status);
  const items = parse(r.text);
  cache.put(key, items, 10 * 60 * 1000);
  return items.slice(0, limit);
}

const SCHOOL = '河南工业大学';
const hasSchool = (q) => /河南工业大学|河工大|工大|haut\.edu\.cn/i.test(q);
const REL = /河南工业大学|河工大|工大|haut\.edu\.cn/i;
const BAD_HOST = /(^|\.)(baike\.baidu\.com|wikipedia\.org|gov\.cn|map\.baidu\.com)$/i;
function hostOf(u){try{return new URL(u).hostname}catch{return ""}}
function relevant(it){if(BAD_HOST.test(hostOf(it.url)))return false;if(/haut\.edu\.cn$/i.test(hostOf(it.url)))return true;return REL.test(it.title)||REL.test(it.snippet||"")}

// 通用搜索：默认把校名带上，否则「转专业」会搜出全国各校的通知（实测第一页全是外校）
async function search({ q, limit = 8 }) {
  const query = hasSchool(q) ? q : `${SCHOOL} ${q}`;
  const items = await bing(query, { limit });
  const keep = items.filter(relevant);
  if (!keep.length) {
    // 必应会把「校名 + 关键词」改写成省级实体（返回河南省百科/政府页），这一路就空了。
    // 不抛错（抛错会在界面顶一条红字），改成一张说明卡，用户知道为什么没有、该去哪儿找。
    return [{
      cat: 'engine', source: 'bing', sourceLabel: '必应', kind: 'note',
      title: '必应这一路没取到工大相关结果',
      url: 'https://cn.bing.com/search?q=' + encodeURIComponent(query),
      snippet: '必应把「校名 + 关键词」改写成了省级实体（实测返回河南省百科 / 政府页），站点限定符 site: 也已被忽略；点开是它自己的结果页。',
      date: '',
    }];
  }
  return keep.map((it) => ({
    cat: 'engine', source: 'bing', sourceLabel: '必应',
    title: it.title, url: it.url, snippet: it.snippet, date: '',
  }));
}

module.exports = { search, bing, parse, clean, SCHOOL, hasSchool, relevant };
