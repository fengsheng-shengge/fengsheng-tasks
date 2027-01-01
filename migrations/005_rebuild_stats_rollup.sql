-- 风声 · 统计物化层全量重建（D1 免费额度根治 · 回填 + 自愈）
-- 用途：从 events 全量重算物化表并置就绪标记
-- 何时跑：
--   ① 首次上线（建表之后）—— 把历史 events 全量灌进物化层
--   ② 每天一次（定时任务 d1-stats-rollup.yml，北京时间 08:02 = UTC 00:02，
--      选在 D1 免费额度 UTC 00:00 恢复之后 2 分钟）—— 自愈任何增量漂移
-- 幂等：每次都是「按 events 绝对重算」，跑多少次结果都一样。
-- 读取量：events 全表扫 4 遍（①.4 预聚合 + ③ + ④ + ⑤），
--        另加 ①.5 剪枝的索引探针（≈ stats_* 行数 × 1 次主键 seek）。
--
-- 部署：wrangler d1 execute fengsheng-events --remote --file=migrations/005_rebuild_stats_rollup.sql
--
-- 【2026-12-31 额度事故：①.5 的四条 DELETE 曾是 O(产品数 × 事件数)】
--   旧写法把剪枝写成逐行相关子查询：
--       DELETE FROM stats_uid_prod
--        WHERE NOT EXISTS (SELECT 1 FROM events e
--                           WHERE e.uid = stats_uid_prod.uid AND e.product = stats_uid_prod.product);
--   events 上只有单列索引（idx_events_uid / idx_events_product），没有 (uid, product) 复合索引；
--   缺 sqlite_stat1 时优化器按「每个索引同样便宜」估代价，选中 idx_events_product，
--   于是每条 probe 都要把该产品的**全部事件**扫一遍（实测执行计划：
--       SCAN stats_uid_prod / CORRELATED SCALAR SUBQUERY / SEARCH e USING INDEX idx_events_product (product=?)
--   ）。单次重建 row visits ≈ 1.44 亿，是当日免费额度（500 万）的 29 倍，
--   直接把额度打穿、统计接口全量降级。
--   补 ANALYZE 能把它压到 935ms → 3ms（优化器改走 idx_events_uid），但那是「靠统计信息
--   碰运气选到高基数列」——统计信息一旦过期或采样偏差，立刻退化回全产品扫描。
--
-- 【本版修法：先聚合一次，再集合式 anti-join】
--   ①.4 用一遍 events 扫出真实键集合，落进 staging 表 _live_uid_prod(uid, product, pv)，
--       主键 (uid, product) WITHOUT ROWID；
--   ①.5 的四条剪枝改为对 staging 做 anti-join：每条 probe 都是「主键 seek」，
--       代价 O(log 键数)，与「某个产品下有多少事件」彻底解耦，不再随数据分布退化；
--   ② 的去重集合插入也改成从 staging 读，省掉 2 遍 events 全表扫。
--   此外在重活之前先跑 ANALYZE（用 analysis_limit 限采样行数，避免为统计信息再全表扫索引），
--   让 ③/⑤ 的 GROUP BY 也能拿到真实基数。
--   本地复现 + 回归：python3 scripts/test_stats_prune_query_plan.py
--
-- 【为什么不再用 DELETE + INSERT】
--   旧写法先 DELETE 再 INSERT，中间有几十毫秒的「表是空的」窗口；
--   撞上一个请求就会把 0 缓存 15 分钟，看板直接白屏半小时。
--   现在改成：先按 events 剪掉已消失的分组（①.5，见该段说明），
--   再 INSERT OR IGNORE 补齐去重集合、INSERT OR REPLACE 逐行原子替换计数表，
--   全程表不空 → 读者永远看到的是「略旧但完整」的状态。
--   触发器（users / pv_users 累加）在重算期间先摘掉，避免与绝对重算叠加；
--   文件末尾会重新装回，workflow 也会在建表步骤里再兜底一次。
--   注：①.5 用 anti-join 而不是 TRUNCATE + 全量重灌，是因为前者只写「真正消失的行」，
--   写放大更小；两张 stats_uid_prod* 只是写入侧辅助表，没有任何读接口直接读它们。

-- ① 重建期间先摘掉两个累加触发器（它们与绝对重算会重复计）
DROP TRIGGER IF EXISTS trg_stats_users;
DROP TRIGGER IF EXISTS trg_stats_pv_users;

-- ①.1 统计信息：让优化器知道每张表/索引的真实基数，避免「按默认猜测选错索引」
--   analysis_limit 限制每个索引的采样行数（未知 PRAGMA 在旧版本 SQLite 上是无害 no-op），
--   避免 ANALYZE 自己把 events 的所有索引全扫一遍反而吃额度。
PRAGMA analysis_limit = 1000;
ANALYZE;

-- ①.4 预聚合：一遍 events 扫出「当前真实存在的键集合」
--   pv 列 = 该 (uid, product) 是否出现过 pageview，供 pv 去重集合与剪枝共用
--   过滤 product IS NULL：stats_uid_prod.product 是 NOT NULL，
--   旧写法靠 INSERT OR IGNORE 静默丢弃这类行，这里保持同一口径（显式过滤）。
--   staging 用普通表而不是 TEMP：D1 的 bulk import 不保证 TEMP 表跨语句存活，
--   普通表在文件头 DROP IF EXISTS、文件尾 DROP，失败重跑也不会残留脏数据。
DROP TABLE IF EXISTS _live_uid_prod;
CREATE TABLE _live_uid_prod (
  uid     TEXT NOT NULL,
  product TEXT NOT NULL,
  pv      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (uid, product)
) WITHOUT ROWID;

INSERT INTO _live_uid_prod (uid, product, pv)
SELECT uid,
       product,
       MAX(CASE WHEN event_type = 'pageview' THEN 1 ELSE 0 END)
FROM events
WHERE product IS NOT NULL
GROUP BY uid, product;

-- 产品维度的存活集合（stats_product 的主键是 product，不在 staging 主键前缀上，
-- 单独落一张小表，让 stats_product 的剪枝同样走主键 seek 而不是全扫 staging）
DROP TABLE IF EXISTS _live_product;
CREATE TABLE _live_product (
  product TEXT PRIMARY KEY
) WITHOUT ROWID;

INSERT INTO _live_product (product)
SELECT product FROM _live_uid_prod GROUP BY product;

-- ①.5 缩容安全：先按 events 真值剪掉「已消失」的分组
--   2026-12-17 修复：②的 INSERT OR IGNORE 只增不减，③④⑤的 INSERT OR REPLACE
--   只能覆盖「还存在于 events 的分组」，两者都不会删除「已消失」的行。
--   于是只要 events 发生过减少（测试数据清理、误采回滚、合规删除），
--   stats_uid / stats_uid_prod / stats_uid_prod_pv / stats_product 就会留下僵尸行：
--   006 的 COUNT(stats_uid)=COUNT(DISTINCT uid)、COUNT(stats_uid_prod)=COUNT(DISTINCT uid,product)
--   与 SUM(users) 立刻变红，看板 total_users / per_product 也会长期虚高（不可自愈）。
--   这里先剪枝、再重算，使重建真正做到「按 events 绝对重算」。
--   2026-12-31：四条剪枝从「对 events 逐行相关子查询」改为「对 staging 主键 anti-join」，
--   执行计划由 SEARCH e USING INDEX idx_events_product(product=?)（每次扫整个产品）
--   变为 SEARCH l USING PRIMARY KEY (uid=? AND product=?)（每次 1 次 seek）。
--   验证用例（构造「删除事件后重建」，要求 006 保持绿）：
--     python3 scripts/test_stats_rebuild_shrink_safe.py
--   计划/耗时回归（禁止退化回全产品扫描）：
--     python3 scripts/test_stats_prune_query_plan.py
DELETE FROM stats_uid_prod
 WHERE NOT EXISTS (SELECT 1 FROM _live_uid_prod l
                    WHERE l.uid = stats_uid_prod.uid AND l.product = stats_uid_prod.product);
DELETE FROM stats_uid_prod_pv
 WHERE NOT EXISTS (SELECT 1 FROM _live_uid_prod l
                    WHERE l.uid = stats_uid_prod_pv.uid AND l.product = stats_uid_prod_pv.product
                      AND l.pv = 1);
DELETE FROM stats_uid
 WHERE NOT EXISTS (SELECT 1 FROM _live_uid_prod l WHERE l.uid = stats_uid.uid);
DELETE FROM stats_product
 WHERE NOT EXISTS (SELECT 1 FROM _live_product l WHERE l.product = stats_product.product);

-- ② 去重集合：只增不减（仅针对「新增」；已消失的分组已在 ①.5 剪掉）
--   从 staging 读，省掉 2 遍 events 全表扫（staging 已按 (uid, product) 去重并带 pv 标记）
INSERT OR IGNORE INTO stats_uid_prod (uid, product)
  SELECT uid, product FROM _live_uid_prod;
INSERT OR IGNORE INTO stats_uid_prod_pv (uid, product)
  SELECT uid, product FROM _live_uid_prod WHERE pv = 1;

-- ③ 按 events 绝对重算分产品计数（含 users / pv_users 去重用户数）
INSERT OR REPLACE INTO stats_product (product, users, pv_users, pv, chats, feedback, clicks, events)
SELECT product,
       COUNT(DISTINCT uid),
       COUNT(DISTINCT CASE WHEN event_type = 'pageview' THEN uid END),
       COALESCE(SUM(CASE WHEN event_type = 'pageview' THEN 1 ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN event_type IN ('chat','mentor_chat','coze_chat_open') THEN 1 ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN event_type = 'reply_submit' THEN 1 ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END), 0),
       COUNT(*)
FROM events GROUP BY product;

-- ④ 全局计数
INSERT OR REPLACE INTO stats_totals (id, pv, chats, feedback, clicks, events)
SELECT 1,
       COALESCE(SUM(CASE WHEN event_type = 'pageview' THEN 1 ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN event_type IN ('chat','mentor_chat','coze_chat_open') THEN 1 ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN event_type = 'reply_submit' THEN 1 ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END), 0),
       COUNT(*)
FROM events;

-- ⑤ 全局去重用户
INSERT OR REPLACE INTO stats_uid (uid, pv, chat)
SELECT uid,
       MAX(CASE WHEN event_type = 'pageview' THEN 1 ELSE 0 END),
       MAX(CASE WHEN event_type IN ('chat','mentor_chat','coze_chat_open') THEN 1 ELSE 0 END)
FROM events GROUP BY uid;

-- ⑤.5 清理 staging（不在生产库留辅助表；中途失败也能靠下一轮的 DROP IF EXISTS 收口）
DROP TABLE IF EXISTS _live_uid_prod;
DROP TABLE IF EXISTS _live_product;

-- ⑥ 装回触发器（此后新事件的 users / pv_users 继续自动累加）
CREATE TRIGGER IF NOT EXISTS trg_stats_users AFTER INSERT ON stats_uid_prod
BEGIN
  UPDATE stats_product SET users = users + 1 WHERE product = NEW.product;
END;

CREATE TRIGGER IF NOT EXISTS trg_stats_pv_users AFTER INSERT ON stats_uid_prod_pv
BEGIN
  UPDATE stats_product SET pv_users = pv_users + 1 WHERE product = NEW.product;
END;

-- ⑦ 置就绪标记：只有走到这一步，统计接口才会切到物化路径
INSERT OR REPLACE INTO stats_meta (key, value) VALUES ('rollup_ready', datetime('now'));
