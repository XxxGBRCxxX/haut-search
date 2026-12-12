'use strict';
// 校园墙：兜圈子 / 狐友 / 匿名墙都没有公开检索接口（狐友 APP 要三套签名 + 登录，见协议 01）。
// 这里走必应索引，并对结果做「必须是校内相关」的过滤 —— 否则「河南工业大学」会带出一堆百科与政府站。
const { bing } = require('./bing');

const QUERIES = [
  { tpl: (q) => `"河南工业大学" 兜圈子 ${q}`, label: '兜圈子（经必应）' },
  { tpl: (q) => `"河南工业大学" 校园墙 ${q}`, label: '校园墙（经必应）' },
  { tpl: (q) => `"河南工业大学" 树洞 ${q}`, label: '树洞 / 表白墙（经必应）' },
];

// 明显不是校园墙的域名：百科、政府、新闻门户首页一类
const BAD_HOST = /(^|\.)(baike\.baidu\.com|wikipedia\.org|gov\.cn|sohu\.com|163\.com|sina\.com\.cn|zhihu\.com)$/i;
// 必须是校内相关：标题或摘要里出现校名/工大，或者域名就是学校的
const REL = /河南工业大学|河工大|工大|haut\.edu\.cn/i;

function hostOf(u) { try { return new URL(u).hostname; } catch { return ''; } }

function relevant(it) {
  if (BAD_HOST.test(hostOf(it.url))) return false;
  if (/haut\.edu\.cn$/i.test(hostOf(it.url))) return true;
  return REL.test(it.title) || REL.test(it.snippet || '');
}

async function search({ q, limit = 9 }) {
  const out = [];
  const seen = new Set();
  for (const one of QUERIES) {
    if (out.length >= limit) break;
    try {
      const items = await bing(one.tpl(q), { limit: 8 });
      for (const it of items) {
        if (seen.has(it.url) || !relevant(it)) continue;
        seen.add(it.url);
        out.push({ cat: 'wall', source: 'wall', sourceLabel: one.label, title: it.title, url: it.url, snippet: it.snippet, date: '' });
      }
    } catch { /* 单路失败不影响其它 */ }
  }
  if (out.length) return out.slice(0, limit);
  // 校园墙只在自家 App / 微信里，没有开放检索 ⇒ 给一条直达，别静默返回空
  return [{
    cat: 'wall', source: 'wall', sourceLabel: '校园墙', kind: 'link',
    title: '去兜圈子 / 微信里搜「' + q + '」',
    url: 'https://www.bing.com/search?q=' + encodeURIComponent('河南工业大学 校园墙 ' + q),
    snippet: '校园墙只在 App 与微信里，没有开放检索；这里给一条网页搜索，或直接在兜圈子 App 内搜。',
    date: '',
  }];
}

module.exports = { search, relevant };
