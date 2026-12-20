/**
 * 本地 D1 计数桩（P0-1 读/写放大实测与回归用）
 *
 * 口径说明（重要）：
 *   · rows_written 按 Cloudflare D1 计费规则模拟：写 1 行表数据 + 每个被命中的索引各 1 行。
 *     索引数从 sqlite_master 实读，不写死。
 *   · rows_read 按「SQL 实际执行时扫描到的行数」统计：先用 EXPLAIN QUERY PLAN 取执行计划，
 *     SCAN 计整表行数，SEARCH 用同一 WHERE 条件 COUNT 出真正命中的行数。
 *   · 这不是 Cloudflare 账单。它只用于「同一请求样本、同一数据集」的改前/改后相对比较：
 *     差值是真实的，绝对值只对本地这份数据集成立。
 */
import { DatabaseSync } from 'node:sqlite';

const SCAN_TAIL_RE = /\b(GROUP BY|ORDER BY|LIMIT|WINDOW)\b/i;
const READ_ACTION = 20; // SQLITE_READ

function firstMatch(text, re) {
  const m = text.match(re);
  return m ? m[1] : null;
}

export function createCountingD1({ schemaSql = [], events = [] } = {}) {
  const db = new DatabaseSync(':memory:');
  for (const sql of schemaSql) db.exec(sql);

  const counters = { rows_read: 0, rows_written: 0, statements: 0 };
  const tableCache = new Map();
  const indexCache = new Map();

  function invalidate() { tableCache.clear(); }

  function tableRows(table) {
    if (tableCache.has(table)) return tableCache.get(table);
    let n = 0;
    try { n = Number(db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c) || 0; } catch { n = 0; }
    tableCache.set(table, n);
    return n;
  }

  function indexCount(table) {
    if (indexCache.has(table)) return indexCache.get(table);
    let n = 0;
    try {
      n = Number(db.prepare(
        "SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'index' AND tbl_name = ?"
      ).get(table).c) || 0;
    } catch { n = 0; }
    indexCache.set(table, n);
    return n;
  }

  function planLines(sql) {
    try {
      return db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map(r => String(r.detail || ''));
    } catch { return []; }
  }

  // SEARCH（走索引）时用同一 WHERE 条件算真实命中行数
  function matchedRows(sql, params) {
    const from = sql.match(/\bFROM\s+([A-Za-z_][\w]*)([\s\S]*)$/i);
    if (!from) return null;
    const table = from[1];
    const tail = from[2];
    if (/\bJOIN\b/i.test(tail)) return null;
    const whereMatch = tail.match(/\bWHERE\b([\s\S]*)$/i);
    if (!whereMatch) return tableRows(table);
    let where = whereMatch[1];
    const stop = where.search(SCAN_TAIL_RE);
    if (stop >= 0) where = where.slice(0, stop);
    const need = (where.match(/\?/g) || []).length;
    try {
      const row = db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE ${where}`)
        .get(...params.slice(0, need));
      return Number(row.c) || 0;
    } catch { return null; }
  }

  function readRowsFor(sql, params) {
    let total = 0;
    // ORDER BY 索引列 + LIMIT n：计划显示 SCAN USING INDEX，但实际只读 n 行
    const limitMatch = sql.match(/\bORDER\s+BY\b[\s\S]*?\bLIMIT\s+(\d+)/i);
    const limitRows = limitMatch ? Number(limitMatch[1]) : null;
    for (const line of planLines(sql)) {
      const m = line.match(/^(SCAN|SEARCH)\s+([A-Za-z_][\w]*)/i);
      if (!m) continue;
      const kind = m[1].toUpperCase();
      const table = m[2];
      if (table === 'sqlite_master') { total += 1; continue; }
      const usesIndex = /\([^)]*[=<>]/.test(line) || /USING\s+\S*INDEX/i.test(line);
      if (limitRows != null && /USING\s+\S*INDEX/i.test(line)) {
        total += limitRows;
      } else if (kind === 'SEARCH' && usesIndex) {
        const n = matchedRows(sql, params);
        total += n == null ? tableRows(table) : n;
      } else {
        total += tableRows(table);
      }
    }
    return total;
  }

  function run(sql, params = []) {
    const text = String(sql || '');
    const isWrite = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(text);
    counters.statements += 1;
    if (isWrite) {
      const before = { ...counters };
      if (/^\s*DELETE\b/i.test(text)) counters.rows_read += readRowsFor(text, params);
      const res = db.prepare(text).run(...params);
      invalidate();
      const changes = Number(res.changes) || 0;
      const target = firstMatch(text, /^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE|DELETE\s+FROM)\s+([A-Za-z_][\w]*)/i);
      counters.rows_written += changes * (1 + (target ? indexCount(target) : 0));
      void before;
      return { changes };
    }
    counters.rows_read += readRowsFor(text, params);
    return { changes: 0 };
  }

  class Stmt {
    constructor(sql, params) {
      this.sql = sql;
      this.params = params || [];
    }
    bind(...params) { return new Stmt(this.sql, params); }
    async first() {
      run(this.sql, this.params);
      const row = db.prepare(this.sql).get(...this.params);
      return row === undefined ? null : row;
    }
    async all() {
      run(this.sql, this.params);
      return { results: db.prepare(this.sql).all(...this.params) };
    }
    async run() {
      const { changes } = run(this.sql, this.params);
      return { success: true, meta: { changes } };
    }
  }

  const DB = {
    prepare(sql) { return new Stmt(sql); },
    async batch(list) {
      return list.map(s => {
        const { changes } = run(s.sql, s.params || []);
        return { success: true, meta: { changes } };
      });
    },
  };

  function seedEvents(rows) {
    if (!rows.length) return;
    const ins = db.prepare(
      'INSERT INTO events (uid, event_type, url, page, product, title, referrer, utm_source, utm_medium, utm_campaign, ref, source, ua, screen, vp, locale, data, ts, created_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    db.exec('BEGIN');
    for (const r of rows) {
      ins.run(r.uid, r.event_type, r.url || '', r.page || '', r.product || '', r.title || '',
        r.referrer || '', r.utm_source || '', r.utm_medium || '', r.utm_campaign || '',
        r.ref || '', r.source || '{}', r.ua || '', r.screen || '', r.vp || '', r.locale || '',
        r.data || '{}', r.ts, r.created_at);
    }
    db.exec('COMMIT');
    invalidate();
  }

  if (events.length) seedEvents(events);

  /**
   * 执行多语句迁移脚本（005 这类），不计入请求级计数器 ——
   * 迁移脚本的扫描行数由 scripts/measure_rollup_rows.py 用 SQLite authorizer 逐行实测。
   */
  function execScript(sqlText) {
    const saved = { ...counters };
    db.exec(sqlText); // node:sqlite exec 支持多语句（含 CREATE TRIGGER ... BEGIN ... END）
    invalidate();
    counters.rows_read = saved.rows_read;
    counters.rows_written = saved.rows_written;
    counters.statements = saved.statements;
    return { ok: true };
  }

  return {
    DB,
    raw: db,
    counters,
    reset() { counters.rows_read = 0; counters.rows_written = 0; counters.statements = 0; },
    snapshot() { return { ...counters }; },
    exec(sql) { db.exec(sql); invalidate(); },
    tableRows,
    indexCount,
    execScript,
  };
}

/** 内存版 KV / caches（让缓存命中是真的命中） */
export function createCacheStubs() {
  const cacheStore = new Map();
  const kvStore = new Map();
  const stats = { cache_hit: 0, cache_put: 0, kv_get: 0, kv_put: 0 };
  const caches = {
    default: {
      async match(req) {
        const hit = cacheStore.get(req.url);
        if (hit) { stats.cache_hit += 1; return hit.clone(); }
        return undefined;
      },
      async put(req, res) {
        stats.cache_put += 1;
        cacheStore.set(req.url, res.clone());
      },
      async delete(req) { return cacheStore.delete(req.url); },
    },
  };
  const KV = {
    async get(key) { stats.kv_get += 1; return kvStore.has(key) ? kvStore.get(key) : null; },
    async put(key, value) { stats.kv_put += 1; kvStore.set(key, value); },
    async delete(key) { kvStore.delete(key); },
  };
  return { caches, KV, stats, cacheStore, kvStore };
}
