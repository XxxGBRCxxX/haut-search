'use strict';
// 离线自测：解析器 + 去重规则 + 分页拼接，不联网也能跑
const assert = require('assert');
const bing = require('./sources/bing');
const campus = require('./sources/campus');

let n = 0, fail = 0;
function t(name, fn) {
  n++;
  try { fn(); console.log('  ok   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' → ' + e.message); }
}

// 1) 必应结果页解析
t('必应解析出标题/链接/摘要', () => {
  const html = `
  <ol id="b_results">
  <li class="b_algo"><h2><a target="_blank" href="https://jwc.haut.edu.cn/info/1.htm">关于2026年转专业工作的通知</a></h2>
    <div class="b_caption"><p>各学院：现将转专业工作安排通知如下……</p></div></li>
  <li class="b_algo"><h2><a href="https://www.haut.edu.cn/x.htm">河南工业大学首页</a></h2></li>
  </ol>`;
  const items = bing.parse(html);
  assert.strictEqual(items.length, 2);
  assert.ok(items[0].title.includes('转专业'));
  assert.strictEqual(items[0].url, 'https://jwc.haut.edu.cn/info/1.htm');
  assert.ok(items[0].snippet.includes('学院'));
});

// 2) 校内列表页锚点抽取（含相对路径与日期）
t('校内锚点抽相对路径并补全、带日期', () => {
  const html = `
  <ul><li><a href="../info/1065/582691.htm" title="关于开放2025级新生智慧迎新系统的通知">x</a>
    <div class="date">2025-09-01</div></li>
  <li><a href="javascript:void(0)">无效链接不要</a></li>
  <li><a href="/a/1.htm">太短</a></li></ul>`;
  const items = campus.anchors(html, 'https://www.haut.edu.cn/xwzx/tzgg.htm');
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].url, 'https://www.haut.edu.cn/info/1065/582691.htm');
  assert.strictEqual(items[0].date, '2025-09-01');
  assert.ok(items[0].title.includes('迎新'));
});

// 3) 关键词过滤逻辑（与 sources/campus 内一致的行为）
t('标题命中才算命中，日期精度补零', () => {
  const items = campus.anchors('<a href="/i/1.htm" title="转专业名单公示">x</a><i>2026-1-5</i>', 'https://jwc.haut.edu.cn/');
  assert.strictEqual(items[0].date, '2026-01-05');
  assert.ok(items[0].title.includes('转专业'));
});

// 4) 转义/高亮在前端做，这里验 strip：脚本与样式不该混进摘要
t('stripTags 去掉脚本与样式', () => {
  const s = campus.stripTags('<style>a{}</style><p>正文<b>内容</b></p><script>alert(1)</script>');
  assert.ok(!/alert|a\{\}/.test(s));
  assert.ok(s.includes('正文'));
});

// 5) B 站搜索接口解析：标题里的 <em> 高亮要去掉，http 换 https，时间戳转日期
t('B 站解析：去高亮、补 https、时间戳转日期', () => {
  const bili = require('./sources/bili');
  const json = { data: { result: [
    { arcurl: 'http://www.bilibili.com/video/av1', title: '【<em class="keyword">河南工业大学</em>】食堂测评',
      description: '六个餐厅', pubdate: 1700000000, author: '某UP', play: 1234 },
    { arcurl: '', title: '无链接应丢弃' },
  ] } };
  const items = bili.parse(json);
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].title, '【河南工业大学】食堂测评');
  assert.ok(items[0].url.startsWith('https://'));
  assert.strictEqual(items[0].date, '2023-11-15');
  assert.ok(items[0].meta.includes('1234'));
});

// 6) 平台直达卡：四家带深链的平台各生成一条，链接里带得住关键词
t('平台直达卡拼对站内搜索地址', () => {
  const platform = require('./sources/platform');
  const cards = platform.cards({ q: '宿舍 报修' });
  assert.strictEqual(cards.length, 8);
  assert.ok(cards.every((c) => c.kind === 'link' && /^https:\/\//.test(c.url)));
  assert.ok(cards.filter((c) => c.snippet).length >= 6, '说明为什么只能直达的平台卡片不足');
  const douyin = cards.find((c) => c.source === 'douyin');
  assert.ok(douyin.url.startsWith('https://www.douyin.com/search/'));
  assert.ok(decodeURIComponent(douyin.url).includes('宿舍 报修'));
});

// 7) 内网：标题抽取与登录页识别
t('内网：抽标题、认登录页', () => {
  const intra = require('./sources/intranet');
  assert.strictEqual(intra.titleOf('<html><head><title> 教学管理信息服务平台 </title></head><body></body></html>'), '教学管理信息服务平台');
  assert.ok(intra.isLogin('<form><input type="password" name="pwd"></form>'));
  assert.ok(!intra.isLogin('<h1>河南工业大学图书馆</h1>'));
});

// 8) 线上服务目录：字段完整、入口是 https、只写实测存活的域名
t('线上服务目录：字段完整且入口可信', () => {
  const cat = require('./config/services.json').items;
  assert.ok(cat.length >= 12, '目录条目太少：' + cat.length);
  for (const x of cat) {
    assert.ok(x.name && x.sys && /^https:\/\//.test(x.url), '字段缺失：' + JSON.stringify(x));
    assert.strictEqual(typeof x.needLogin, 'boolean');
    assert.ok(Array.isArray(x.keywords) && x.keywords.length >= 3, '关键词太少：' + x.name);
  }
  const hosts = new Set(cat.map((x) => x.url.replace(/^https:\/\/([^/]+).*$/, '$1')));
  assert.ok(hosts.has('ehall.haut.edu.cn') && hosts.has('xgxt.haut.edu.cn'), '缺少办事大厅/学工入口');
});

// 9) 排序：keywords 命中（学工/学生服务在标题里根本不出现）
t('排序：关键词命中让「学工」「学生服务」搜得到目录条目', () => {
  const Rank = require('./lib/rank');
  const docs = [
    { u: 'a', t: '关于做好2026年暑假学生工作的通知', ch: '学工部', s: 'xgb.haut.edu.cn', w: 6, d: '2026-07-01' },
    { u: 'b', t: '学生工作平台（学工系统）', ch: '学工 · 线上服务', s: 'haut.edu.cn', w: 9, kind: 'service', k: '学工 学生工作 学生服务 综测 评奖评优 请假' }
  ];
  const r1 = Rank.rank(docs, '学工', { limit: 10 });
  assert.strictEqual(r1[0].u, 'b', '服务条目应排在通知前面：' + JSON.stringify(r1.map((x) => x.u)));
  const r2 = Rank.rank(docs, '学生服务', { limit: 10 });
  assert.ok(r2.some((x) => x.u === 'b'), '同义词「学生服务」没命中目录');
});

// 10) 排序：服务条目不吃时间衰减（没有发布日期也不能被压到地板）
t('排序：无日期的服务条目不被时间衰减压死', () => {
  const Rank = require('./lib/rank');
  const docs = [
    { u: 'svc', t: '校园邮箱', ch: '网络 · 线上服务', s: 'haut.edu.cn', w: 9, kind: 'service', k: '邮箱 邮件 学生邮箱' },
    { u: 'old', t: '校园邮箱使用说明', ch: '网络中心', s: 'wlzx.haut.edu.cn', w: 6, d: '2019-03-04' }
  ];
  const r = Rank.rank(docs, '邮箱', { limit: 10 });
  assert.ok(r.length === 2);
  assert.ok(r.find((x) => x.u === 'svc').hot === 1, '服务条目的 hot 应为 1');
  assert.strictEqual(r[0].u, 'svc', '常青入口应压过四年前的说明：' + JSON.stringify(r.map((x) => [x.u, x.score])));
});

console.log(`\n${n - fail}/${n} 通过`);
process.exit(fail ? 1 : 0);
