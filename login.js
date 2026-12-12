'use strict';
// 统一身份认证登录（CAS）：学号 + 密码 → 会话 cookie 落盘，供内网通道复用。
// 凭证只从命令行 / 环境变量读，不写进任何被提交的文件；会话落在 config/.session.json（.gitignore 排除）。
//
//   node login.js --uid 20xxxxxxxxxx --pwd '******'
//   set LH_UID=... & set LH_PWD=... & node login.js
//
// 实测（2026-12-12）：CAS 在 https://mapp.haut.edu.cn/cas/login，POST 带 lt/execution/_eventId=submit
// 成功回 302 → Location: /authentication/login/casLogin?ticket=ST-...，随后 CASTGC 落到 mapp 域。
// ehall（SPA）的服务检索接口没有公开路径，登录态目前只能用于门户/办事大厅的人工浏览。
const fs = require('fs');
const path = require('path');
const https = require('https');

const OUT = path.join(__dirname, 'config', '.session.json');
const CAS = 'https://mapp.haut.edu.cn/cas/login?service=' + encodeURIComponent('https://mapp.haut.edu.cn/authentication/login/casLogin');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : '';
}

function req(url, opts, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const r = https.request({
      hostname: u.hostname, path: u.pathname + u.search, method: opts.method || 'GET',
      headers: Object.assign({ 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131', Accept: 'text/html,application/json' }, opts.headers || {}),
      timeout: 20000,
    }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { buf += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: buf }));
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    if (body) r.write(body);
    r.end();
  });
}

function cookiesFrom(headers, jar) {
  const sc = headers['set-cookie'] || [];
  for (const one of sc) {
    const kv = one.split(';')[0];
    const i = kv.indexOf('=');
    if (i > 0) jar[kv.slice(0, i)] = kv.slice(i + 1);
  }
  return jar;
}

const cookieHeader = (jar) => Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');

(async () => {
  const uid = arg('uid') || process.env.LH_UID || '';
  const pwd = arg('pwd') || process.env.LH_PWD || '';
  if (!uid || !pwd) {
    console.error('用法：node login.js --uid 学号 --pwd 密码（或设 LH_UID / LH_PWD）');
    process.exit(2);
  }

  const jar = {};
  const page = await req(CAS, {});
  cookiesFrom(page.headers, jar);
  const lt = (page.text.match(/name="lt"\s+value="([^"]*)"/) || [])[1] || '';
  const ex = (page.text.match(/name="execution"\s+value="([^"]*)"/) || [])[1] || '';
  if (!lt) { console.error('CAS 页面结构变了：没找到 lt'); process.exit(3); }

  const form = new URLSearchParams({ username: uid, password: pwd, lt, execution: ex, _eventId: 'submit', rememberPsd: 'on' }).toString();
  const post = await req(CAS, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(form), Cookie: cookieHeader(jar) },
  }, form);
  cookiesFrom(post.headers, jar);

  const loc = post.headers.location || '';
  if (post.status !== 302 || !/ticket=ST-/.test(loc)) {
    const msg = (post.text.match(/id="msg"[^>]*>([^<]*)/) || [])[1] || '';
    console.error('登录失败：' + (msg || ('HTTP ' + post.status + '，没有拿到 ST 票据')));
    process.exit(4);
  }
  await req(loc, { headers: { Cookie: cookieHeader(jar) } }).then((r) => cookiesFrom(r.headers, jar)).catch(() => {});

  const info = {
    uid,
    savedAt: new Date().toISOString(),
    cookies: jar,
    casTicket: /ticket=(ST-[^&]+)/.exec(loc) ? RegExp.$1 : '',
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(info, null, 2), { mode: 0o600 });

  const probe = await req('https://mapp.haut.edu.cn/haut/', { headers: { Cookie: cookieHeader(jar) } }).catch(() => null);
  const title = probe ? ((probe.text.match(/<title>([^<]*)/) || [])[1] || '') : '';
  console.log('登录成功：' + info.uid);
  console.log('票据：' + info.casTicket.slice(0, 18) + '…');
  console.log('会话已写入 config/.session.json（不进仓库）');
  console.log('门户探活：' + (probe ? probe.status + ' ' + title : '失败') + (probe && /待办|通知/.test(probe.text) ? '（看到待办/通知区块）' : ''));
})().catch((e) => { console.error('出错：' + e.message); process.exit(1); });
