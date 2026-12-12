'use strict';
// 平台站内检索（抖音 / 微博 / 视频号 / 贴吧）
// 实测（2026-12）从本机网络：
//   抖音 aweme/v1/web/general/search 需要 X-Bogus 签名 → 抓不到；
//   微博 m.weibo.cn 搜索接口回 ok:-100（跳 passport 登录）；
//   贴吧 /f/search/res 与 /mo/q/m 都回 403「百度安全验证」；
//   视频号没有公开检索接口。
// 所以这一层不假装能搜，只给一张「站内搜索」卡：把关键词拼进各家自己的搜索地址，
// 让用户在已登录的浏览器 / 微信里完成检索。卡片上如实写明原因。
const DEEP = [
  {
    id: 'douyin', label: '抖音', cat: 'social',
    url: (q) => 'https://www.douyin.com/search/' + encodeURIComponent(q) + '?type=general',
    why: '抖音搜索需要 X-Bogus 签名，服务端抓不到；点开在你自己的浏览器里搜',
  },
  {
    id: 'weibo', label: '微博', cat: 'social',
    url: (q) => 'https://s.weibo.com/weibo?q=' + encodeURIComponent(q),
    why: '微博搜索接口要登录态（回 ok:-100），点开用你的账号搜',
  },
  {
    id: 'shipinhao', label: '视频号', cat: 'social',
    url: () => 'https://channels.weixin.qq.com/',
    why: '视频号没有网页检索接口，只能在微信里搜；这里给的是视频号网页版入口',
  },
  {
    id: 'tieba', label: '贴吧', cat: 'social',
    url: (q) => 'https://tieba.baidu.com/f/search/res?ie=utf-8&qw=' + encodeURIComponent(q),
    why: '贴吧对服务端直接回 403 安全验证，点开在你浏览器里搜（通常弹一次验证就过）',
  },
  {
    id: 'kuaishou', label: '快手', cat: 'social',
    url: (q) => 'https://www.kuaishou.com/search/video?searchKey=' + encodeURIComponent(q),
    why: '快手搜索要登录态与签名，服务端抓不到；点开在你浏览器里搜',
  },
  {
    id: 'baidu', label: '百度', cat: 'web',
    url: (q) => 'https://www.baidu.com/s?wd=' + encodeURIComponent(q + ' 河南工业大学'),
    why: '百度对服务端回安全验证，点开在你浏览器里搜（不带校名会搜到全国）',
  },
  {
    id: 'huyou', label: '狐友', cat: 'wall',
    url: (q) => 'https://huyou.sohu.com/search?keyword=' + encodeURIComponent(q),
    why: '狐友要三套签名 + 登录态才能检索（见协议 01），网页版只给关键词入口',
  },
  {
    id: 'douquanzi', label: '兜圈子', cat: 'wall',
    url: (q) => 'https://www.douquanzi.com/search?keyword=' + encodeURIComponent(q),
    why: '兜圈子是校园墙 App，没有公开网页检索；这条是它的网页入口，搜不到就在 App 内搜',
  },
];

function cards({ q, platforms }) {
  return DEEP.filter((d) => !platforms || platforms.includes(d.id)).map((d) => ({
    cat: 'social', source: d.id, sourceLabel: d.label, platform: d.label,
    kind: 'link',
    title: `去${d.label}搜「${q}」`,
    url: d.url(q),
    snippet: d.why,
    date: '',
  }));
}

module.exports = { cards, DEEP };
