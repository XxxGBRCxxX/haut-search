'use strict';
// 抓取与解码：学校站有的是 GBK、有的是 UTF-8；Node 自带 TextDecoder 能认 GBK（ICU 版）
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function decode(buf, contentType) {
  const head = Buffer.from(buf.slice(0, 2048)).toString('latin1');
  const m = /charset=["']?([\w-]+)/i.exec(head) || /charset=["']?([\w-]+)/i.exec(contentType || '');
  let cs = (m && m[1] || '').toLowerCase();
  if (!cs) {
    // 没有声明就看字节：能按 UTF-8 解出替换符说明不是 UTF-8
    const s = buf.toString('utf8');
    cs = s.includes('\uFFFD') ? 'gbk' : 'utf-8';
  }
  if (cs === 'gb2312' || cs === 'gbk' || cs === 'gb18030') cs = 'gbk';
  try { return new TextDecoder(cs).decode(buf); } catch { return buf.toString('utf8'); }
}

async function get(url, { timeout = 12000, headers = {} } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeout);
  try {
    const r = await fetch(url, {
      signal: ac.signal,
      redirect: 'follow',
      headers: { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9', ...headers },
    });
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, url: r.url || url, text: decode(buf, r.headers.get('content-type')), bytes: buf.length };
  } finally { clearTimeout(t); }
}

// JSON 接口：失败返回 null 而不是抛，调用方自己判 code
async function getJson(url, { timeout = 12000, headers = {} } = {}) {
  const r = await get(url, { timeout, headers: { accept: 'application/json', ...headers } });
  if (r.status !== 200) return null;
  try { return JSON.parse(r.text); } catch { return null; }
}

module.exports = { get, getJson, decode, UA };
