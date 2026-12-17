#!/usr/bin/env python3
"""005 重建「缩容安全」回归用例：删除事件后重建，006 校验必须保持绿。

背景
  2026-12-17 生产事故：清理 21 条测试事件后跑 005+006，006 红。
  根因是 005 的物化表只增不减（INSERT OR IGNORE / INSERT OR REPLACE），
  events 变少后 stats_* 留下僵尸行。修复是在 ①.5 先按 events 剪枝再重算。

本用例用内存 SQLite 复刻 D1 的 SQL 行为，不连生产、不耗额度：
  1) 建 004 表 → 灌 fixture → 005 重建 → 006 校验（应绿）
  2) 删除一个 product 的全部事件（模拟缩容）→ 再次 005 重建 → 006 校验（应绿）
  3) 断言物化表已无僵尸行

运行：python3 scripts/test_stats_rebuild_shrink_safe.py
退出码：0 = 通过；1 = 失败（修复前会在第 2) 步抛 CHECK constraint failed）
"""
import pathlib
import sqlite3
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
MIGRATIONS = ROOT / "migrations"

FIXTURE = """
INSERT INTO events (uid, event_type, product, page, data, ts, created_at) VALUES
  ('uA', 'pageview', '',   '/home',    '{}', 1000, 1000),
  ('uA', 'pageview', '',   '/home',    '{}', 1001, 1001),
  ('uA', 'click',    'p1', '/p1',      '{}', 1002, 1002),
  ('uB', 'pageview', 'p1', '/p1',      '{}', 1003, 1003),
  ('uB', 'pageview', 'p2', '/p2',      '{}', 1004, 1004),
  ('uB', 'chat',     'p2', '/p2/chat', '{}', 1005, 1005);
"""


def read(name):
    return (MIGRATIONS / name).read_text(encoding="utf-8")


def apply(conn, name):
    conn.executescript(read(name))


def snapshot(conn):
    q = lambda sql: conn.execute(sql).fetchone()[0]
    return {
        "events": q("SELECT COUNT(*) FROM events"),
        "pv": q("SELECT COUNT(*) FROM events WHERE event_type='pageview'"),
        "uid_rows": q("SELECT COUNT(*) FROM stats_uid"),
        "uid_prod_rows": q("SELECT COUNT(*) FROM stats_uid_prod"),
        "product_rows": q("SELECT COUNT(*) FROM stats_product"),
        "users_sum": q("SELECT COALESCE(SUM(users),0) FROM stats_product"),
        "events_total": q("SELECT events FROM stats_totals WHERE id=1"),
    }


def main():
    conn = sqlite3.connect(":memory:")
    conn.execute("PRAGMA foreign_keys=OFF")

    print("[1/3] 建表（001+004）+ 灌 fixture + 重建（005）+ 校验（006）")
    apply(conn, "001_create_events.sql")
    apply(conn, "004_create_stats_rollup.sql")
    conn.executescript(FIXTURE)
    apply(conn, "005_rebuild_stats_rollup.sql")
    apply(conn, "006_verify_stats_rollup.sql")
    before = snapshot(conn)
    print("      初始快照:", before)
    assert before["uid_rows"] == 2, before
    assert before["product_rows"] == 3, before

    print("[2/3] 缩容：删除 product='p2' 的全部事件 → 重建 → 校验")
    conn.execute("DELETE FROM events WHERE product='p2'")
    apply(conn, "005_rebuild_stats_rollup.sql")
    try:
        apply(conn, "006_verify_stats_rollup.sql")
    except sqlite3.IntegrityError as exc:  # CHECK constraint failed: ok = 1
        print(f"      ❌ FAIL：缩容后 006 变红（{exc}）—— 005 幂等剪枝缺失")
        return 1
    after = snapshot(conn)
    print("      缩容后快照:", after)

    print("[3/3] 断言无僵尸行")
    checks = [
        ("stats_product 不含已消失的 p2",
         conn.execute("SELECT COUNT(*) FROM stats_product WHERE product='p2'").fetchone()[0] == 0),
        ("stats_uid_prod 不含 (uB,p2)",
         conn.execute("SELECT COUNT(*) FROM stats_uid_prod WHERE product='p2'").fetchone()[0] == 0),
        ("stats_uid_prod_pv 不含 (uB,p2)",
         conn.execute("SELECT COUNT(*) FROM stats_uid_prod_pv WHERE product='p2'").fetchone()[0] == 0),
        ("stats_totals.events 与 events 行数一致", after["events_total"] == after["events"]),
        ("SUM(users) 与去重 (uid,product) 数一致",
         after["users_sum"] == conn.execute(
             "SELECT COUNT(*) FROM (SELECT DISTINCT uid, product FROM events)").fetchone()[0]),
    ]
    bad = [name for name, ok in checks if not ok]
    for name, ok in checks:
        print(f"      {'✅' if ok else '❌'} {name}")
    if bad:
        print(f"❌ FAIL：{len(bad)} 项不满足")
        return 1

    print("✅ PASS：删除事件后重建 + 006 校验保持绿，物化层无僵尸行")
    return 0


if __name__ == "__main__":
    sys.exit(main())
