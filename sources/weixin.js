'use strict';
// 公众号：搜狗微信已不可用（实测 200 但 0 字节），微信没有开放搜索接口。
// 唯一可走的是必应索引 mp.weixin.qq.com 的文章页。
const { bing, SCHOOL } = require('./bing');

const ACCOUNTS = ['工大校园墙', '健康工大', '工大心理健康', '河南工业大学', '河南工业大学宿妈'];
const isMp = (u) => /mp\.weixin\.qq\.com/.test(u);

async function search({ q, limit = 10 }) {
  const out = [];
  const seen = new Set();
  const push = (items, label) => {
    for (const it of items) {
      if (!isMp(it.url) || seen.has(it.url)) continue;
      seen.add(it.url);
      out.push({ cat: 'wechat', source: 'wechat', sourceLabel: label, title: it.title, url: it.url, snippet: it.snippet, date: '' });
    }
  };

  const inQ = /河南工业大学|河工大|工大|haut/i.test(q);
  const base = inQ ? q : `${SCHOOL} ${q}`;

  // 1) 直接限定 mp.weixin.qq.com（site: 放末尾才生效）
  try { push(await bing(base, { limit: 10, site: 'mp.weixin.qq.com' }), '公众号（必应索引）'); } catch {}
  // 2) 再把账号名带上，命中账号的排在前面
  if (out.length < limit) {
    for (const acc of ACCOUNTS) {
      if (out.length >= limit) break;
      try {
        const items = await bing(`${acc} ${q}`, { limit: 4, site: 'mp.weixin.qq.com' });
        const before = out.length;
        push(items, acc);
        if (out.length > before) {
          // 把刚推进来的这几条挪到最前
          const added = out.splice(before);
          out.unshift(...added);
        }
      } catch {}
    }
  }
  if (out.length) return out.slice(0, limit);
  // 必应对 mp.weixin.qq.com 的 site: 查询已失效（实测被改写成省级实体）⇒ 给一张直达卡，别让用户以为"没搜"
  return [{
    cat: 'wechat', source: 'wechat', sourceLabel: '公众号', kind: 'link',
    title: '去微信搜「' + q + '」',
    url: 'https://weixin.sogou.com/weixin?type=2&query=' + encodeURIComponent(q),
    snippet: '公众号没有可用的服务端检索（搜狗微信回 0 字节，必应 site: 查询被改写）。建议直接看的号：' + ACCOUNTS.join('、'),
    date: '',
  }];
}

module.exports = { search, ACCOUNTS };
