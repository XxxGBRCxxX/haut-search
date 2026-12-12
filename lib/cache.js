'use strict';
// 进程内 TTL 缓存：搜索结果按 (source, 关键词) 存，列表页按 URL 存
const store = new Map();

function get(key) {
  const e = store.get(key);
  if (!e) return null;
  if (e.exp < Date.now()) { store.delete(key); return null; }
  return e.val;
}

function put(key, val, ttlMs) {
  store.set(key, { val, exp: Date.now() + ttlMs });
  if (store.size > 800) {
    // 简单清掉最早过期的 100 条，避免无界增长
    const arr = [...store.entries()].sort((a, b) => a[1].exp - b[1].exp).slice(0, 100);
    for (const [k] of arr) store.delete(k);
  }
  return val;
}

module.exports = { get, put, size: () => store.size };
