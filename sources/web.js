'use strict';
// 其它通用引擎：百度 / 搜狗 / 360
// 实测（2026-12）：百度 302 到「安全验证码」、搜狗返回 0 字节、360 需 JavaScript。
// 因此默认关闭；打开后如果检测到验证码页，会明确回「被拦」而不是假装没结果。
const { get } = require('../lib/http');

const BLOCK_MARK = /(安全验证|请输入验证码|wappass|访问异常|antispider|captcha)/i;

async function probe(engine) {
  const cfg = {
    baidu: 'https://www.baidu.com/s?wd=',
    sogou: 'https://www.sogou.com/web?query=',
    so360: 'https://www.so.com/s?q=',
  }[engine];
  if (!cfg) throw new Error('unknown engine ' + engine);
  const r = await get(cfg + encodeURIComponent('河南工业大学'), { timeout: 12000 });
  const blocked = r.status !== 200 || r.bytes < 5000 || BLOCK_MARK.test(r.text);
  return { engine, ok: !blocked, status: r.status, bytes: r.bytes, reason: blocked ? '验证码 / 反爬拦截' : '' };
}

async function search({ engine, q }) {
  const p = await probe(engine);
  if (!p.ok) return { items: [], blocked: true, reason: `${engine} ${p.reason}` };
  // 真的能拿到结果页时再解析（这里只保留最松的通用解析，命中率不保证）
  const cfg = { baidu: 'https://www.baidu.com/s?wd=', sogou: 'https://www.sogou.com/web?query=' }[engine];
  const r = await get(cfg + encodeURIComponent(q), { timeout: 15000 });
  const items = [];
  const re = /<h3[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(r.text)) && items.length < 10) {
    items.push({ cat: 'engine', source: engine, sourceLabel: engine, title: m[2].replace(/<[^>]+>/g, '').trim(), url: m[1], snippet: '', date: '' });
  }
  return { items, blocked: false, reason: '' };
}

module.exports = { search, probe };
