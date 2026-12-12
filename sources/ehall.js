'use strict';
// 办事大厅（ehall）服务事项 → 索引条目。
// 只打两个**公开**接口（游客态可访问、无需登录）：
//   /portalApi/api/open/service/showPublicService  游客可见事项
//   /portalApi/api/open/service/showHotService     热门事项（含「请假记录」等）
// 138 项全量列表没有公开端点（试过 showAllService / servicePage / getServicePage 等 10 个猜测，全 404），
// 所以这里只收公开可见的那些；serviceUrl 指向 OA 办事大厅，需要登录才能真正办理。
const { get } = require('../lib/http');

const fs = require('fs');
const path = require('path');

const BASE = 'https://portal-service.haut.edu.cn/portalApi/api/open/service/';
const ROOT = 'https://portal-service.haut.edu.cn';
const TOKEN_FILE = path.join(__dirname, '..', 'config', '.ehall.json');

function readToken() {
  try {
    const j = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
    if (j.token && (!j.exp || j.exp * 1000 > Date.now())) return j;
  } catch (e) { }
  return null;
}

function norm(x) {
  const title = String(x.serviceName || '').trim();
  const url = String(x.serviceUrl || '').trim();
  if (!title || !url) return null;
  const dept = String(x.serviceDepartmentName || '').trim();
  const desc = String(x.serviceDesc || '').trim();
  return {
    t: title,
    u: url,
    d: '',
    s: '办事大厅',
    ch: '办事大厅',
    w: 9,
    kind: 'service',
    needLogin: x.publicAccess === false || x.publicAccess === 0 ? true : undefined,
    sys: '办事大厅',
    snip: (dept && dept !== title ? dept + ' · ' : '') + (desc && desc !== title ? desc : '在线办理'),
  };
}

async function fetchAll() {
  const out = [];
  for (const ep of ['showPublicService', 'showHotService']) {
    try {
      const r = await get(BASE + ep, { timeout: 20000 });
      const j = JSON.parse(r.text);
      const list = Array.isArray(j.data) ? j.data : [];
      for (const x of list) { const n = norm(x); if (n) out.push(n); }
      console.log(`  ehall/${ep}: ${list.length} 项`);
    } catch (e) {
      console.log(`  ehall/${ep}: 失败 ${e.message}`);
    }
  }
  // 登录态：showAll 要 X-Id-Token，能拿到学生可见的 17 项（学生请假、离返校、校外住宿…）
  const sess = readToken();
  if (sess) {
    try {
      const r = await get(ROOT + '/v2/service/showAll?type=1,2,3,4&showPublic=false', {
        timeout: 20000, headers: { 'X-Id-Token': sess.token, Origin: 'https://ehall.haut.edu.cn', Referer: 'https://ehall.haut.edu.cn/' },
      });
      const list = (JSON.parse(r.text).data) || [];
      for (const x of list) { const n = norm(x); if (n) out.push({ ...n, snip: (n.snip || '') + '（登录可见）' }); }
      console.log(`  ehall/登录态: ${list.length} 项`);
    } catch (e) {
      console.log(`  ehall/登录态: 失败 ${e.message}（token 过期就跑 node ehall-login.js）`);
    }
  } else {
    console.log('  ehall/登录态: 跳过（没有 config/.ehall.json，跑 node ehall-login.js 可解锁学生专属事项）');
  }
  return out;
}

module.exports = { fetchAll };
