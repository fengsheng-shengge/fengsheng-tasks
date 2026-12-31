#!/usr/bin/env python3
"""005 ①.5 剪枝的执行计划回归：禁止退化成「每条 probe 扫整个产品」。

背景（2026-12-31 D1 额度事故）
  005 的 ①.5 原本把剪枝写成对 events 的逐行相关子查询：
      DELETE FROM stats_uid_prod
       WHERE NOT EXISTS (SELECT 1 FROM events e
                          WHERE e.uid = stats_uid_prod.uid AND e.product = stats_uid_prod.product);
  events 只有单列索引（idx_events_uid / idx_events_product），没有 (uid, product) 复合索引。
  缺 sqlite_stat1 时优化器认为两个单列索引一样便宜，选中 idx_events_product，
  于是每条 probe 都把该产品的**全部事件**扫一遍 → 单次重建 ≈ 1.44 亿 row visits，
  是 D1 免费额度（500 万/天）的 29 倍。补 ANALYZE 后同一 SQL 935ms → 3ms，
  但那只是「碰巧选中了高基数列」，统计信息过期就退化。

本用例（纯本地 sqlite，不连生产、不耗额度）
  1) 造 fixture：events 表用真实分布形状（37 个产品 / 高基数 uid / 产品内事件多）
  2) 「改前基线」：把上面那段旧写法在本 fixture 上跑一遍
     → 断言执行计划是「单列索引 probe」（必然随产品内事件数线性膨胀）
     → 记录耗时与理论行访问量
  3) 「改后现状」：从 migrations/005 里抽出 ①.5 的四条 DELETE 逐条 EXPLAIN
     → 断言每条 probe 都是 staging 主键 seek（PASS：不再出现 SCAN events）
     → 断言 ANALYZE 出现在剪枝之前、staging 预聚合出现在剪枝之前
  4) 语义等价 + 幂等：跑真实 005 两遍，stats_* 必须逐行等于 events 真值且两次快照一致

行访问量的口径
  SQL 层的 EXPLAIN QUERY PLAN 只说「用哪个索引」，不报行数；这里用执行计划反推：
    · 旧：每条 probe 走 idx_events_product(product=?) → 访问该产品的全部事件，
          总访问量 = Σ(每条待剪枝行的产品事件数)，用等价 SQL 精确算出来；
    · 新：每条 probe 走 staging 主键 (uid, product) → 每次 1 行，
          总访问量 = stats_* 行数。

运行：python3 scripts/test_stats_prune_query_plan.py
退出码：0 = 通过；1 = 计划退化 / 语义不一致 / 幂等失败
"""
import pathlib
import random
import re
import sqlite3
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
MIGRATIONS = ROOT / "migrations"

# fixture 规模：足够让「逐行 probe 扫全产品」明显变慢，又能在 CI 里几秒跑完
N_EVENTS = 30_000
N_UID = 1_200
PRODUCTS = [f"p{i:02d}" for i in range(37)]
EVENT_TYPES = (["pageview"] * 70) + (["click"] * 20) + (["chat"] * 7) + (["reply_submit"] * 3)

# 改前基线：2026-12-17 版 ①.5 的四条剪枝（逐行相关子查询，对 events 直接 probe）
OLD_PRUNES = [
    ("stats_uid_prod",
     "DELETE FROM stats_uid_prod WHERE NOT EXISTS (SELECT 1 FROM events e "
     "WHERE e.uid = stats_uid_prod.uid AND e.product = stats_uid_prod.product)"),
    ("stats_uid_prod_pv",
     "DELETE FROM stats_uid_prod_pv WHERE NOT EXISTS (SELECT 1 FROM events e "
     "WHERE e.uid = stats_uid_prod_pv.uid AND e.product = stats_uid_prod_pv.product "
     "AND e.event_type = 'pageview')"),
    ("stats_uid",
     "DELETE FROM stats_uid WHERE NOT EXISTS (SELECT 1 FROM events e "
     "WHERE e.uid = stats_uid.uid)"),
    ("stats_product",
     "DELETE FROM stats_product WHERE NOT EXISTS (SELECT 1 FROM events e "
     "WHERE e.product = stats_product.product)"),
]


def read(name):
    return (MIGRATIONS / name).read_text(encoding="utf-8")


def statements(name):
    """按 ';' 切成分句，去掉整行注释。只用于定位/EXPLAIN，不用于执行整文件。"""
    body = "\n".join(
        ln for ln in read(name).splitlines() if not ln.strip().startswith("--")
    )
    return [" ".join(chunk.split()) for chunk in body.split(";") if chunk.strip()]


def apply(conn, name):
    conn.executescript(read(name))


def plan(conn, sql):
    return [row[3] for row in conn.execute("EXPLAIN QUERY PLAN " + sql)]


# ---------------------------------------------------------------- fixture
def build_fixture(conn, seed=7):
    rng = random.Random(seed)
    apply(conn, "001_create_events.sql")
    apply(conn, "004_create_stats_rollup.sql")

    rows = []
    for i in range(N_EVENTS):
        # 产品按 Zipf 倾斜（贴近真实：头部产品事件多），uid 高基数
        product = PRODUCTS[min(int(rng.paretovariate(1.15)) - 1, len(PRODUCTS) - 1)]
        uid = f"u{rng.randrange(N_UID):05d}"
        rows.append((uid, rng.choice(EVENT_TYPES), product, f"/{product}",
                     1_700_000_000_000 + i, 1_700_000_000_000 + i))
    conn.executemany(
        "INSERT INTO events (uid,event_type,product,page,ts,created_at) VALUES (?,?,?,?,?,?)",
        rows)

    # 物化层先灌成「上一轮重建的结果」：真实键 + 1 条已消失的僵尸行
    conn.execute("INSERT OR IGNORE INTO stats_uid_prod (uid, product) "
                 "SELECT DISTINCT uid, product FROM events WHERE product IS NOT NULL")
    conn.execute("INSERT OR IGNORE INTO stats_uid_prod_pv (uid, product) "
                 "SELECT DISTINCT uid, product FROM events "
                 "WHERE event_type = 'pageview' AND product IS NOT NULL")
    conn.execute("INSERT OR IGNORE INTO stats_uid (uid) SELECT DISTINCT uid FROM events")
    conn.execute("INSERT OR IGNORE INTO stats_product (product) SELECT DISTINCT product FROM events")
    conn.execute("INSERT INTO stats_uid_prod (uid, product) VALUES ('ghost','p98')")
    conn.execute("INSERT INTO stats_uid_prod_pv (uid, product) VALUES ('ghost','p98')")
    conn.execute("INSERT INTO stats_uid (uid) VALUES ('ghost')")
    conn.execute("INSERT INTO stats_product (product) VALUES ('p98')")
    conn.commit()

    def q(sql):
        return conn.execute(sql).fetchone()[0]

    return {
        "events": q("SELECT COUNT(*) FROM events"),
        "pairs": q("SELECT COUNT(*) FROM stats_uid_prod"),
        "products": q("SELECT COUNT(DISTINCT product) FROM events"),
        "avg_events_per_product": round(q("SELECT COUNT(*) FROM events") / len(PRODUCTS), 1),
    }


def fixture_db(analyze=False):
    conn = sqlite3.connect(":memory:")
    info = build_fixture(conn)
    if analyze:
        conn.execute("ANALYZE")
        conn.commit()
    return conn, info


# ------------------------------------------------- 「行访问量」的等价估算
def probe_visits_by_product(conn):
    """旧计划的行访问量：每条 probe 用单列索引扫「该产品 / 该 uid 的全部事件」。"""
    by_product = ("SELECT COALESCE(SUM(g.cnt), 0) FROM {t} s "
                  "JOIN (SELECT product, COUNT(*) AS cnt FROM events GROUP BY product) g "
                  "  ON g.product = s.product")
    by_uid = ("SELECT COALESCE(SUM(g.cnt), 0) FROM {t} s "
              "JOIN (SELECT uid, COUNT(*) AS cnt FROM events GROUP BY uid) g "
              "  ON g.uid = s.uid")
    return sum(conn.execute(q.format(t=t)).fetchone()[0] for t, q in (
        ("stats_uid_prod", by_product),
        ("stats_uid_prod_pv", by_product),
        ("stats_uid", by_uid),
        ("stats_product", by_product),
    ))


def timed(conn, sql):
    t0 = time.perf_counter()
    conn.execute(sql)
    conn.commit()
    return (time.perf_counter() - t0) * 1000


# ------------------------------------------------------------------ 检查
def check_baseline():
    """改前基线必须能复现「每条 probe 扫全产品」。"""
    conn, info = fixture_db()
    print(f"  fixture: events={info['events']} 产品={info['products']} "
          f"stats_uid_prod 行={info['pairs']} 每产品平均事件={info['avg_events_per_product']}")

    visits = probe_visits_by_product(conn)
    total_ms = 0.0
    plans = []
    for table, sql in OLD_PRUNES:
        p = plan(conn, sql)
        plans.append((table, p))
        total_ms += timed(conn, sql)
        print(f"    改前 · {table:<20} plan={p[-1]}")

    flat = " | ".join(line for _, p in plans for line in p)
    ok_full_product = ("idx_events_product (product=?)" in flat
                       or "idx_events_uid (uid=?)" in flat)
    ok_no_pk = "PRIMARY KEY" not in flat
    ratio = visits / max(info["pairs"], 1)
    print(f"    改前 · 行访问量 ≈ {visits:,} 行（≈ 每条 probe 扫 {ratio:.0f} 行），"
          f"四条剪枝合计 {total_ms:.0f} ms")
    if not ok_full_product:
        print("    ❌ FAIL：改前基线没能复现「单列索引 probe」，用例失真（fixture 或计划已变）")
        return None
    if not ok_no_pk:
        print("    ❌ FAIL：改前基线不该出现主键 seek，用例失真")
        return None
    print("    ✅ 改前复现成功：probe 走单列索引，访问量随产品内事件数线性膨胀")
    return {"visits": visits, "ms": total_ms, "pairs": info["pairs"]}


def check_analyze_only(info):
    """说明「只补 ANALYZE」为什么不够：它只是换个索引碰运气，不是结构性修复。"""
    conn, _ = fixture_db(analyze=True)
    ms = 0.0
    for _, sql in OLD_PRUNES:
        ms += timed(conn, sql)
    print(f"    参考 · 旧写法 + ANALYZE 后 {ms:.0f} ms（计划改走 idx_events_uid；"
          f"依赖统计信息，采样偏差或过期即退化）")
    return ms


def check_migration_plans():
    """改后的四条剪枝：必须全部是 staging 主键 seek。"""
    stmts = statements("005_rebuild_stats_rollup.sql")
    prunes = [s for s in stmts if s.lower().startswith("delete from stats_")]
    analyze_at = next((i for i, s in enumerate(stmts) if s.upper() == "ANALYZE"), None)
    staging_at = next((i for i, s in enumerate(stmts)
                       if s.lower().startswith("insert into _live_uid_prod")), None)
    first_prune_at = stmts.index(prunes[0]) if prunes else None

    fails = []
    if len(prunes) != 4:
        fails.append(f"①.5 应有 4 条剪枝，实际 {len(prunes)} 条")
        return {"visits": 0, "ms": 0.0, "fails": fails}
    if analyze_at is None or analyze_at > first_prune_at:
        fails.append("ANALYZE 必须出现在剪枝之前（重活前先取统计信息）")
    if staging_at is None or staging_at > first_prune_at:
        fails.append("staging 预聚合（INSERT INTO _live_uid_prod）必须出现在剪枝之前")

    conn, info = fixture_db()
    # 让 staging 就绪（只回放剪枝之前的建表/预聚合，别把 ⑤.5 的 DROP 也带上）
    pre = [s for s in stmts[:first_prune_at]
           if s.lower().startswith(("drop table if exists _live", "create table _live",
                                    "insert into _live"))]
    for s in pre:
        conn.execute(s)
    conn.commit()

    flat = ""
    total_ms = 0.0
    for sql in prunes:
        table = re.search(r"DELETE FROM (\w+)", sql, re.I).group(1)
        try:
            p = plan(conn, sql)
            total_ms += timed(conn, sql)
        except sqlite3.Error as exc:  # staging 没建出来 / SQL 写坏
            fails.append(f"{table} 的剪枝无法执行：{exc}")
            print(f"    改后 · {table:<20} ❌ {exc}")
            continue
        print(f"    改后 · {table:<20} plan={p}")
        flat += " | " + " | ".join(p)

    if "SCAN events" in flat:
        fails.append("剪枝执行计划仍出现 SCAN events（会退化成全表扫）")
    if "idx_events_product (product=?)" in flat or "idx_events_uid (uid=?)" in flat:
        fails.append("剪枝仍在 probe events 单列索引（每条 probe 扫一个产品/一个用户）")
    if flat.count("USING PRIMARY KEY") != 4:
        fails.append(f"四条剪枝应各走一次 staging 主键 seek，实际 {flat.count('USING PRIMARY KEY')} 条")
    for sql in prunes:
        if "_live_" not in sql:
            fails.append(f"剪枝应针对 staging 表而不是 events：{sql[:60]}...")

    visits = sum(conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
                 for t in ("stats_uid_prod", "stats_uid_prod_pv", "stats_uid", "stats_product"))
    print(f"    改后 · 行访问量 ≈ {visits:,} 行（每条 probe 1 次主键 seek），"
          f"四条剪枝合计 {total_ms:.1f} ms")
    return {"visits": visits, "ms": total_ms, "fails": fails}


def truth_rows(conn):
    """events 真值（006 的同一口径）：表名 → (键列, 期望键集合)。"""
    return {
        "stats_uid_prod": (
            "uid, product",
            "SELECT DISTINCT uid, product FROM events WHERE product IS NOT NULL"),
        "stats_uid_prod_pv": (
            "uid, product",
            "SELECT DISTINCT uid, product FROM events "
            "WHERE event_type = 'pageview' AND product IS NOT NULL"),
        "stats_uid": ("uid", "SELECT DISTINCT uid FROM events"),
        "stats_product": ("product", "SELECT DISTINCT product FROM events"),
    }


def check_semantics_and_idempotency():
    """真跑两遍 005：物化表逐行等于 events 真值，且两次快照一致。"""
    conn = sqlite3.connect(":memory:")
    build_fixture(conn)

    fails = []
    snapshots = []
    for run in (1, 2):
        t0 = time.perf_counter()
        apply(conn, "005_rebuild_stats_rollup.sql")
        ms = (time.perf_counter() - t0) * 1000
        for table, (keys, truth_sql) in truth_rows(conn).items():
            expected = set(map(tuple, conn.execute(truth_sql).fetchall()))
            actual = set(map(tuple, conn.execute(f"SELECT {keys} FROM {table}").fetchall()))
            if expected ^ actual:
                fails.append(f"第{run}次重建后 {table} 与 events 真值不一致（{len(expected ^ actual)} 行差异）")
        snapshots.append({
            t: sorted(map(tuple, conn.execute(f"SELECT * FROM {t}").fetchall()))
            for t in ("stats_uid_prod", "stats_uid_prod_pv", "stats_uid",
                      "stats_product", "stats_totals")
        })
        if conn.execute("SELECT value FROM stats_meta WHERE key='rollup_ready'").fetchone() is None:
            fails.append(f"第{run}次重建后缺 rollup_ready 就绪标记")
        total_events = conn.execute("SELECT events FROM stats_totals WHERE id=1").fetchone()[0]
        if total_events != conn.execute("SELECT COUNT(*) FROM events").fetchone()[0]:
            fails.append(f"第{run}次重建后 stats_totals.events 与 events 行数不一致")
        if run == 1:
            zombies = conn.execute(
                "SELECT COUNT(*) FROM stats_uid_prod WHERE uid='ghost' OR product='p98'").fetchone()[0]
            if zombies:
                fails.append("①.5 没有剪掉僵尸行（ghost / p98）")
        print(f"    第{run}次 005 重建：{ms:.0f} ms（fixture {N_EVENTS} 条事件）")

    if snapshots[0] != snapshots[1]:
        fails.append("两次重建快照不一致（不幂等）")
    else:
        print("    ✅ 两次重建快照逐表一致（幂等，可重跑）")
    return fails


def main():
    print("[1/4] 改前基线：复现「每条 probe 扫整个产品」")
    base = check_baseline()
    if base is None:
        return 1

    print("[2/4] 参考：只补 ANALYZE 并不解决结构问题")
    check_analyze_only(base)

    print("[3/4] 改后现状：①.5 四条剪枝必须全部走 staging 主键 seek")
    after = check_migration_plans()
    fails = list(after["fails"])
    if after["visits"] * 20 > base["visits"]:
        fails.append(
            f"改后行访问量 {after['visits']:,} 未显著小于改前 {base['visits']:,}（应 ≥20 倍）")

    print("[4/4] 语义等价 + 幂等：真跑两遍 005，物化表必须逐行等于 events 真值")
    fails += check_semantics_and_idempotency()

    print("")
    if fails:
        print("❌ FAIL：")
        for f in fails:
            print("   - " + f)
        return 1

    print(f"✅ PASS：行访问量 {base['visits']:,} → {after['visits']:,} "
          f"（{base['visits'] / max(after['visits'], 1):.0f}×），"
          f"耗时 {base['ms']:.0f}ms → {after['ms']:.1f}ms；剪枝已与「产品内事件数」解耦")
    return 0


if __name__ == "__main__":
    sys.exit(main())
