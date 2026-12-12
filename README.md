# 河工大站内检索（haut-search）

![检索页](docs/screenshots/01-检索学工.png)

> 5,725 条标题 / 70 个站点 / 排序在浏览器里跑，查询不上传；办事大厅 37 项服务与 17 条校内入口也在索引里，支持用自己的账号看自己那 17 项。


把河南工业大学**主站公告 + 教务处、图书馆、各学院站点**的标题抓成一份离线索引，浏览器里打分排序、不需要登录。

- 在线检索：<https://XxxGBRCxxX.github.io/hs/>（纯静态：`docs.json` 与 `lib/rank.js` 都在浏览器里跑，查询不上传）
- 项目详情页：<https://XxxGBRCxxX.github.io/p/haut-search.html>
- 本地服务：`node server.js` → `http://127.0.0.1:8791`

## 组成

| 文件 | 作用 |
|---|---|
| `indexer.js` | 抓取器。主站 `xwzx/tzgg.htm` 共 140 页；二级站点抓首页 + 栏目列表页（含 Visual SiteBuilder 的 `wbtreeid` 栏目与 `tzgg/xwdt` 常见路径） |
| `lib/rank.js` | 打分：标题/来源命中（idf）+ 时间衰减（半衰期 240 天）+ 来源权重；Node 与浏览器共用同一份 |
| `lib/http.js` | 抓取与解码（GBK / UTF-8 自动认） |
| `sources/*` | 各通道解析：campus（校内站）、bili、platform、intranet、wall、weixin |
| `data/` | `docs.json`（条目）、`meta.json`（统计）、`state.json`（URL 去重表） |
| `run-daily.bat` | 每日增量：`indexer.js --incremental` → 同步到 `site/data/hs` |

## 用法

```bash
node indexer.js                 # 全量：75 个站点 + 140 页公告（约 30 秒）
node indexer.js --incremental   # 增量：只补新 URL
node indexer.js --pages=10      # 只抓前 10 页（调试）
node indexer.js --only=lib      # 只抓某个站
node server.js                  # 本地检索服务（8791）
```

## 现状（2026-12-12）

- 条目 **5,725 条**，覆盖 **70 个站点**（主站 1,880 条 + 各学院/处室 3,845 条）。
- 有日期的 1,009 条；**主站列表本身不给日期**，这些条目在排序里按最低新鲜度算，不编造日期，同分时用列表页序号决胜。
- 只索引标题，不抓正文：正文要正文时点进原站。要全文检索得在服务端跑（`server.js` 的 live 通道）。

## 换学校

1. 改 `config/sites.json`（`[{host,name,url}]`，可以从目标学校的「学院设置」页自动抽）。
2. 改 `indexer.js` 顶部的 `MAIN`（公告列表首页）。
3. 重跑 `node indexer.js`。

## 边界

- 只抓公开可访问的列表页；遇到登录墙直接跳过，不做绕过。
- 频率：并发 6、每页单次请求；对学校站保持礼貌。
- 数据是快照，不是实时；页面会写明生成时间。

## 办事大厅（ehall）公开事项

`node indexer.js --incremental` 会顺带抓两个**无需登录**的公开接口：

- `https://portal-service.haut.edu.cn/portalApi/api/open/service/showPublicService`（游客可见 2 项）
- `https://portal-service.haut.edu.cn/portalApi/api/open/service/showHotService`（热门 20 项，含「请假记录」）

条目 `kind:'service'`、`ch:'办事大厅'`、权重 9，点开是 `oa.haut.edu.cn` 的 OA 办理入口（要登录才能真正办）。
138 项全量列表**没有公开端点**：`showAllService / servicePage / showServicePage / getAllService / queryService / showServiceList / allService` 全部 404，
真实检索是门户 SPA 内的接口，需要登录后抓一次 XHR 才拿得到。

## 统一认证登录

`node login.js --uid 学号 --pwd 密码`（或环境变量 `LH_UID/LH_PWD`）→ CAS 拿 ST 票据，会话写 `config/.session.json`（mode 600、已 gitignore）。
实测 2026-12-12 成功：门户回 200「一站式学生服务大厅」，能看到待办/通知区块。


## 校内线上服务目录（config/services.json）

办事大厅只覆盖流程表单（37 项），门户、学工、教务、VPN、邮箱这些入口它不列。校订目录把 17 条写进 `config/services.json`，
每条含 `name / sys / url / needLogin / keywords / note`，索引时并进同一份 docs（`kind='service'`、频道「校内线上服务」、权重 9）。
**只写实测能打开的入口**：2026-12-12 逐个探测过 —— 活着的是 `ehall / xgxt / oa / portal / vpn / mail / lib / app / mycas`；
`jwgl`（教务）DNS 只在内网解析，`job / ykt / ecard / pay / sports / xinli` 都不解析，所以目录里不写它们的假地址。

排序（`lib/rank.js`）为这类条目加了两条规则：

- `KEY_BOOST=2.2`：关键词命中排在「来源名命中」之上（搜「学工」「学生服务」时标题里根本没有这些字）；
- 服务条目 `hot` 恒为 1、再乘 `SERVICE_BOOST=1.15`：它们没有发布日期，不这样会被时间衰减压到地板（四年前的《校园邮箱使用说明》压过「校园邮箱」入口）。

## 用我自己的账号查（前端直连，不经过服务器）

办事大厅的 CORS 预检实测放行自定义头：

```
OPTIONS https://portal-service.haut.edu.cn/v2/service/showAll
  Access-Control-Allow-Origin: *
  Access-Control-Allow-Headers: x-id-token
  Access-Control-Max-Age: 1800
```

所以页面可以拿用户自己的 `X-Id-Token` 直接请求 —— 不需要本机桥，也不需要我们的服务器。流程：

1. 点「登录统一认证」，在 mycas 登录（service 指到 ehall）；
2. 回地址栏复制 `ticket=` 后面那串（就是 JWT，两三个点）；
3. 粘进页面 → 前端解 JWT 拿姓名/学号/过期时间 → 用这个 token 请求 `showAll`，把 17 项渲染成卡片并并进检索池（频道「我的服务」）。

票据只写 localStorage（`hs-token` / `hs-mine`），点「清除」即删；页面没有任何上报。
过期时间到了会直接提示「这张票已过期」，不会拿旧票硬试。

<!-- kit:limits:begin -->

## 已知限制

- 索引是标题级（抓标题 + 摘要），不是全文检索，正文里的词搜不到。
- 办事大厅的服务列表需要本机跑登录桥（`ehall-login.js`）才能取到，网页端不带凭据。
- 各站点结构不同，靠规则解析，站点改版后需要更新 `sources/`。

<!-- kit:limits:end -->

<!-- kit:footer -->

---

## 许可证

本仓库以 **MIT** 许可发布，见 [LICENSE](LICENSE)。转载、二次开发请保留版权声明。

## 反馈

- 问题与建议：本仓库 Issues
- 交流群：QQ 群 **1131347924**（[一键加群](https://qm.qq.com/q/6AIIn87Luo)）
