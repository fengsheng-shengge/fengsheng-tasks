-- ============================================================
--  010: events 去重唯一索引（补 001 缺失的约束）
-- ============================================================
-- 【问题】
--   _worker.js 的 handleEvent 一直用 INSERT OR IGNORE 写 events，
--   但 001 只建了普通索引（uid / event_type / product / ts / created_at），
--   没有 UNIQUE 约束 → OR IGNORE 永远不会忽略任何行。
--   客户端 503 重试 3–4 次、失败事件跨页补发时，同一
--   uid|ts|type|data 会被写成 3–4 行，并让 stats_* 物化层重复累加。
--
-- 【为什么用「部分唯一索引」而不是全表唯一索引】
--   生产 events 已存在大量历史重复行（正是重试放大留下的）。
--   直接 CREATE UNIQUE INDEX 会因 UNIQUE constraint failed 建不出来。
--   本文件只对 CUTOFF_MS 之后的事件建唯一约束，并先清掉该区间内已存在的重复行：
--     · 历史行（CUTOFF_MS 之前）原样保留，不受影响；
--     · CUTOFF_MS 之后的重复行保留每组最早一条，与客户端判重口径一致；
--     · 新写入的重复事件会被 INSERT OR IGNORE 真正忽略（changes=0）；
--     · _worker.js 已按 meta.changes 过滤，重复事件不再累加 stats_* 计数。
--
-- 【授权】涉及 D1 表结构变更，需生哥/主 Agent 授权后执行；
--        本 PR 只提交文件，不执行 migration。
--
-- 部署（生产库名以 d1-stats-rollup.yml 的探测结果为准）：
--   wrangler d1 execute <生产库> --remote \
--     --file=migrations/010_add_events_dedupe_unique_index.sql
--
-- 【幂等】IF NOT EXISTS，可重复执行。
-- ============================================================

-- CUTOFF_MS = 2026-12-17T00:00:00Z（ts 为毫秒）
-- 执行时若距该日期已久，可先把它改成执行时刻（date +%s%3N），
-- 这样只清理「最近一段」的重复行，历史区不动。
--
-- ① 清理 CUTOFF_MS 之后已存在的重复行（每组保留 id 最小的一行）。
--    只扫 ts >= CUTOFF_MS 的区间（走 idx_events_ts），不碰历史数据。
DELETE FROM events
 WHERE ts >= 1797465600000
   AND id NOT IN (
     SELECT MIN(id) FROM events
      WHERE ts >= 1797465600000
      GROUP BY uid, ts, event_type, data
   );

-- ② 建部分唯一索引：只约束 CUTOFF_MS 之后的事件。
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_dedupe
  ON events(uid, ts, event_type, data)
  WHERE ts >= 1797465600000;

-- ------------------------------------------------------------
-- 【可选 · 破坏性 · 需单独授权】历史重复清理 + 全表唯一索引
-- 目标：把历史重试产生的重复行去掉，并让约束覆盖全表。
-- 步骤：
--   1) 备份/确认可接受行数变化（会改变 events 总行数口径）；
--   2) 保留每组最早一行，删除其余重复：
--        DELETE FROM events
--         WHERE id NOT IN (
--           SELECT MIN(id) FROM events GROUP BY uid, ts, event_type, data
--         );
--   3) 用全表唯一索引替换部分索引：
--        DROP INDEX IF EXISTS idx_events_dedupe;
--        CREATE UNIQUE INDEX idx_events_dedupe_all
--          ON events(uid, ts, event_type, data);
--   4) 重算物化层（去掉重复计数）：
--        wrangler d1 execute <生产库> --remote \
--          --file=migrations/005_rebuild_stats_rollup.sql
-- ------------------------------------------------------------
