'use strict';
// 办事大厅登录态（自己登录后抓内网）：
//   node ehall-login.js --uid 学号 --pwd 密码     # 也可用 LH_UID / LH_PWD
// 做法：无头 Edge 打开 mycas → 填表 → 回 ehall，从页面请求里取 `X-Id-Token`（JWT，约 30 天），
// 存 config/.ehall.json（600、已 gitignore）。之后 `node indexer.js` 会用它拉「登录后可见」的服务事项。
// 为什么要这么绕：ehall 的接口全要 X-Id-Token，而这个头只在登录跳转后才出现，纯 HTTP 拿不到。
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const PORT = 9399;
const OUT = path.join(__dirname, 'config', '.ehall.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : ''; };

(async () => {
  const uid = arg('uid') || process.env.LH_UID || '';
  const pwd = arg('pwd') || process.env.LH_PWD || '';
  if (!uid || !pwd) { console.error('用法：node ehall-login.js --uid 学号 --pwd 密码（或 LH_UID/LH_PWD）'); process.exit(2); }
  if (!EDGE) { console.error('找不到 msedge.exe'); process.exit(3); }

  const child = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + path.join(os.tmpdir(), 'ehall-login-prof'), '--no-first-run', 'about:blank'], { detached: true, stdio: 'ignore' });
  child.unref();

  let ver;
  for (let i = 0; i < 40 && !ver; i++) { await sleep(300); try { ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); } catch { } }
  if (!ver) { console.error('无头浏览器没起来'); process.exit(4); }

  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = new Map(); let token = '';
  ws.onmessage = (m) => {
    const x = JSON.parse(m.data);
    if (x.id && pend.has(x.id)) { pend.get(x.id)(x); pend.delete(x.id); return; }
    if (x.method === 'Network.requestWillBeSent') {
      const h = x.params.request.headers || {};
      const t = h['X-Id-Token'] || h['x-id-token'];
      if (t && t.split('.').length === 3) token = t;
    }
  };
  const send = (m, p, sid) => new Promise((res) => { const mid = ++id; pend.set(mid, res); ws.send(JSON.stringify({ id: mid, method: m, params: p, sessionId: sid })); });
  const { result: { targetInfos } } = await send('Target.getTargets');
  const { result: { sessionId } } = await send('Target.attachToTarget', { targetId: targetInfos.find((t) => t.type === 'page').targetId, flatten: true });
  const s = (m, p) => send(m, p, sessionId);
  const ev = async (e) => { try { return (await s('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.result.value; } catch { return ''; } };

  await s('Page.enable'); await s('Runtime.enable'); await s('Network.enable');
  const svc = encodeURIComponent('https://ehall.haut.edu.cn/main.html#/Index');
  await s('Page.navigate', { url: 'https://mycas.haut.edu.cn/cas/login?service=' + svc });
  await sleep(5000);
  const filled = await ev(`(() => {
    const u = document.querySelector('#username,input[name=username]'), p = document.querySelector('#password,input[name=password]');
    if (!u || !p) return 'no-form';
    u.value = ${JSON.stringify(uid)}; u.dispatchEvent(new Event('input', { bubbles: true }));
    p.value = ${JSON.stringify(pwd)}; p.dispatchEvent(new Event('input', { bubbles: true }));
    const b = document.querySelector('#login_button,#index_login_btn,button[type=submit]');
    if (b) { b.click(); return 'click'; }
    u.form && u.form.submit(); return 'form';
  })()`);
  if (filled === 'no-form') { console.error('CAS 表单结构变了，没找到账号/密码框'); process.exit(5); }
  await sleep(9000);

  const where = await ev('location.href');
  const hello = await ev('document.body.innerText.slice(0,60)');
  await sleep(4000);
  if (!token) {
    console.error('没抓到 X-Id-Token（落地：' + where + '）');
    console.error('页面：' + String(hello).replace(/\s+/g, ' '));
    process.exit(6);
  }
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString('utf8'));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ uid, token, savedAt: new Date().toISOString(), exp: payload.exp, name: payload.ATTR_name || '' }, null, 2), { mode: 0o600 });
  console.log('登录成功：' + (payload.ATTR_name || uid) + '（' + (payload.ATTR_organizationName || '') + '）');
  console.log('token 有效期到 ' + new Date(payload.exp * 1000).toLocaleString('zh-CN'));
  console.log('已写入 config/.ehall.json（不进仓库）；下次 node indexer.js 会带上它');
  process.exit(0);
})().catch((e) => { console.error('失败：' + e.message); process.exit(1); });
