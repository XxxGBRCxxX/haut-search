'use strict';
// 打分：标题/来源命中（idf）+ 时间衰减 + 来源权重；带**口语化归一**与**同义词扩展**，
// 让「哪里的食堂好吃」「校园跑」「请假」这类问句也能命中公告标题。
// 同一份公式给 Node（服务端）与浏览器（静态页）共用 —— 没有 module 时挂到 globalThis.Rank。
(function (root) {
  const DAY = 86400000;
  const HALF_LIFE = 240;
  const FLOOR = 0.18;
  const TITLE_BOOST = 3;
  const SRC_BOOST = 1.2;
  const KEY_BOOST = 2.2;      // 校订目录的 keywords 命中：比来源名可信，比标题弱一档
  const SERVICE_BOOST = 1.15; // 线上服务条目是常青的，不该被时间衰减压死
  const BIGRAM_BOOST = 0.8;   // 整词没中、但两个字的片段中了

  // 问句里的语气词与空词：去掉不影响命中，留着只会让「哪里的食堂好吃」整串匹配失败
  const STOP = [
    '哪里', '哪儿', '哪个', '怎么样', '怎么', '如何', '能不能', '可不可以', '可以吗', '有没有',
    '有什么', '好吃', '好玩', '好吗', '是不', '是不是', '请问', '我想', '想了解', '想知道', '求问',
    '一下', '关于', '相关', '哪些', '什么', '多少', '几点', '在哪', '位置',
    '的', '了', '吗', '呢', '呀', '啊', '吧', '哦', '嘛'
  ];

  // 同义词：只放「在标题里真会出现」的说法，不硬编不存在的词
  const SYN = {
    '校园跑': ['校园跑', '阳光跑', '步道乐跑', '闪动', '跑操', '马拉松'],
    '跑步': ['跑步', '校园跑', '阳光跑', '闪动', '体测'],
    '乐跑': ['乐跑', '步道乐跑', '校园跑', '阳光跑'],
    '四六级': ['四六级', 'cet', '四级', '六级', '英语等级', '大学英语'],
    '四级': ['四级', 'cet4', 'cet', '四六级', '大学英语'],
    '六级': ['六级', 'cet6', 'cet', '四六级', '大学英语'],
    '请假': ['请假', '请假条', '请假手续', '请假制度', '销假'],
    '销假': ['销假', '请假', '返校'],
    '食堂': ['食堂', '餐厅', '餐饮', '饮食', '后勤', '饭菜'],
    '吃饭': ['吃饭', '食堂', '餐厅', '餐饮'],
    '好吃': ['好吃', '食堂', '餐厅', '美食'],
    '放假': ['放假', '假期', '节假日', '寒假', '暑假', '国庆', '元旦', '清明', '中秋'],
    '假期': ['假期', '放假', '节假日', '寒假', '暑假'],
    '考试': ['考试', '考务', '期末考试', '补考', '缓考'],
    '挂科': ['挂科', '补考', '重修', '成绩'],
    '奖学金': ['奖学金', '助学金', '评奖', '公示'],
    '宿舍': ['宿舍', '公寓', '住宿', '后勤'],
    '报修': ['报修', '维修', '后勤', '水电'],
    '图书馆': ['图书馆', '借阅', '开馆', '数据库'],
    '课表': ['课表', '课程表', '选课', '教务'],
    '成绩': ['成绩', '查询', '教务'],
    // 校内线上服务：这些词在公告标题里几乎不出现，只在校订目录的 keywords 里，
    // 没有它们时用户搜「学工」「学生服务」会一条都搜不到
    '学工': ['学工', '学生工作', '学工系统', '学生服务', '学生工作平台'],
    '学生服务': ['学生服务', '学工', '学生工作', '办事大厅', '线上服务'],
    '线上服务': ['线上服务', '办事大厅', '学工', '门户', '一网通办'],
    '教务': ['教务', '选课', '成绩', '考试', '课表', '培养方案'],
    '邮箱': ['邮箱', '邮件', 'edu 邮箱', '学生邮箱'],
    '一卡通': ['一卡通', '校园卡', '消费', '充值', '食堂刷卡'],
    '校园卡': ['校园卡', '一卡通', '充值', '消费', '食堂'],
    '档案': ['档案', '派遣', '三方', '就业', '户口'],
    '报修': ['报修', '维修', '后勤', '水电', '宿舍维修'],
    '证明': ['证明', '开具', '盖章', '在读证明', '成绩单'],
    '评奖': ['评奖', '评优', '奖学金', '荣誉称号', '综测']
  };

  const norm = (s) => String(s == null ? '' : s).toLowerCase()
    .replace(/[\s\u3000]+/g, ' ').replace(/[，。！？、；：“”‘’（）()《》【】,.!?;:"']/g, ' ')
    .trim();

  // 去语气词 + 切词；单字词丢掉（「的」「了」这种）
  function terms(q) {
    let s = norm(q);
    for (const w of STOP) s = s.split(w).join(' ');
    return s.split(/[\s,，、;；]+/).map((x) => x.trim()).filter((x) => x.length >= 2);
  }

  function expandOne(t) {
    const k = Object.keys(SYN).find((key) => t.includes(key));
    if (!k) return [t];
    const out = new Set([t]);
    for (const v of SYN[k]) out.add(v);
    return [...out];
  }

  function bigrams(t) {
    if (t.length < 3) return [];
    const out = [];
    for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
    return [...new Set(out)];
  }

  function decay(dateStr, now) {
    const t = Date.parse(dateStr || '');
    if (!t) return FLOOR;
    const days = Math.max(0, (now - t) / DAY);
    return Math.max(FLOOR, Math.pow(0.5, days / HALF_LIFE));
  }

  // 查询计划：原始词 + 同义词（同义词降权 0.75）+ 两字片段
  function plan(q) {
    const ts = terms(q);
    const out = [];
    const seen = new Set();
    for (const t of ts) {
      for (const v of expandOne(t)) {
        if (seen.has(v)) continue;
        seen.add(v);
        out.push({ w: v === t ? 1 : 0.75, v, bg: v === t ? bigrams(v) : [] });
      }
    }
    return out;
  }

  // docs: [{u,t,d,s,ch,w,p}] → 命中项
  function rank(docs, q, opts) {
    const o = opts || {};
    const now = o.now || Date.now();
    const limit = o.limit || 30;
    const termsRaw = terms(q);
    if (!termsRaw.length) {
      return docs.slice(0, limit).map((d) => Object.assign({ score: 0, hot: decay(d.d, now) }, d));
    }
    const P = plan(q);
    const N = docs.length || 1;
    const hay = new Map();
    const hayOf = (d) => {
      if (!hay.has(d)) hay.set(d, norm(d.t) + ' ' + norm(d.ch) + ' ' + norm(d.s) + ' ' + norm(d.k || '') + ' ' + norm(d.note || ''));
      return hay.get(d);
    };

    // idf：按「原始词」算（同义词不参与 df，避免虚高压分）
    const df = new Map();
    for (const t of termsRaw) {
      let n = 0;
      for (const d of docs) if (hayOf(d).includes(t)) n++;
      df.set(t, n);
    }
    const idf = (t) => Math.log(1 + N / Math.max(1, df.get(t) || 1));

    const hits = [];
    for (const d of docs) {
      const title = norm(d.t);
      const keys = norm(d.k || '');
      const src = norm(d.ch) + ' ' + norm(d.s);
      const h = hayOf(d);
      let score = 0, covered = 0, groups = termsRaw.length;
      for (const t of termsRaw) {
        let s = 0;
        if (title.includes(t)) s = TITLE_BOOST;
        else if (keys.includes(t)) s = KEY_BOOST;
        else if (src.includes(t)) s = SRC_BOOST;
        if (!s) {
          // 片段兜底：只在标题里找两字片段（「请假」变成「请假条」这种）
          const bgs = bigrams(t);
          if (bgs.length) {
            const got = bgs.filter((b) => title.includes(b)).length;
            if (got) s = (BIGRAM_BOOST * got) / bgs.length;
          }
        }
        if (s) { if (s >= 1) covered++; else s *= 0.35; score += s * idf(t); continue; }
        // 原始词没中，看它的同义词
        for (const it of P) {
          if (it.v === t) continue;
          if (!expandOne(t).includes(it.v)) continue;
          // 同义词只在标题里认：来源名（「后勤服务中心」）太宽，认了会把整站都算命中
          if (title.includes(it.v)) { score += TITLE_BOOST * 0.4 * it.w * idf(t); covered += 0.5; break; }
        }
      }
      if (!covered) continue;
      const cover = covered === groups ? 1.35 : covered / groups;
      const w = Math.min(10, Math.max(1, d.w || 5));
      // 校内线上服务（kind=service）没有发布日期，时间衰减会把它们压到地板以下；
      // 这类条目是「常青入口」，衰减固定按 1 算，再给小一档加成
      const isSvc = d.kind === 'service';
      const fresh = isSvc ? 1 : decay(d.d, now);
      score *= cover * (0.6 + 0.4 * fresh) * (0.7 + 0.3 * (w / 10));
      if (isSvc) score *= SERVICE_BOOST;
      hits.push(Object.assign({}, d, { score: Math.round(score * 1000) / 1000, hot: isSvc ? 1 : decay(d.d, now) }));
    }
    hits.sort((a, b) => b.score - a.score
      || ((a.p || 9999) - (b.p || 9999))
      || (b.d || '').localeCompare(a.d || ''));
    return hits.slice(0, limit);
  }

  const api = { rank, decay, terms, plan, norm, expandOne, HALF_LIFE, FLOOR };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Rank = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
