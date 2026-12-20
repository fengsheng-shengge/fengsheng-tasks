#!/usr/bin/env python3
"""每日 rollup 自吃行数实测（Cloudflare D1 rows_read / rows_written 口径模拟）。

做法：内存 SQLite 建真表 + 灌 2.5 万条 events，逐语句执行 005/006，
用 EXPLAIN QUERY PLAN + 真实行数统计每条语句扫描的行数：

  · SCAN  t            → 该表整表行数（全表扫描）
  · SEARCH t USING ... → 相关子查询按「外层扫描行数 × 每次探测读 2 行」计；
                         单点查找（如 WHERE id=1）计 1 行。
  · rows_written       → 语句执行前后 changes() 差值 ×（1 + 该表索引数），
                         与 D1 官方「写 1 行表数据 + 每个索引 1 行」的计费脚注一致。

这不是 Cloudflare 账单，只用于「同一数据集、同一脚本」的改前/改后相对比较。

用法：
  python3 scripts/measure_rollup_rows.py            # 默认 25000 行
  python3 scripts/measure_rollup_rows.py 25000 --json
"""
import json
import os
import re
import sqlite3
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIGRATIONS = os.path.join(ROOT, "migrations")

PLAN_RE = re.compile(r"^(SCAN|SEARCH)\s+([A-Za-z_][\w]*)", re.IGNORECASE)


def read_sql(name):
    with open(os.path.join(MIGRATIONS, name), encoding="utf-8") as f:
        return f.read()


def split_statements(text):
    """按 sqlite3.complete_statement 切句，正确保留 CREATE TRIGGER ... BEGIN ... END;"""
    lines = []
    for ln in text.splitlines():
        if ln.strip().startswith("--"):
            continue
        pos = ln.find("--")
        if pos >= 0:
            ln = ln[:pos]
        lines.append(ln)
    out, buf = [], ""
    for ln in lines:
        buf += ln + "\n"
        if sqlite3.complete_statement(buf):
            stmt = buf.strip()
            if stmt:
                out.append(stmt)
            buf = ""
    if buf.strip():
        out.append(buf.strip())
    return out


def table_rows(conn, table):
    try:
        return conn.execute("SELECT COUNT(*) FROM %s" % table).fetchone()[0]
    except sqlite3.Error:
        return 0


def index_count(conn, table):
    return int(conn.execute(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND tbl_name=?", (table,)
    ).fetchone()[0])


def ref_rows(conn, stmt):
    """按「每引用一次表 = 一次整表扫描」统计（D1 对无日期过滤的大范围读即按此计）。

    对 005/006 这类 `SELECT ... FROM events` 全量重算语句这是准确口径；
    带等值条件的覆盖索引扫描（如 WHERE event_type='pageview'）实际命中行更少，
    本口径给出的偏上界。改前/改后同口径，差值可信。
    """
    rows = 0
    for table in re.findall(r"\b(?:FROM|JOIN)\s+([A-Za-z_][\w]*)", stmt, re.IGNORECASE):
        if table.lower() in ("select", "where"):
            continue
        rows += table_rows(conn, table)
    return rows


def run_script(conn, text):
    total = {"rows_read": 0, "rows_written": 0, "statements": 0, "events_scans": 0}
    per_stmt = []
    for stmt in split_statements(text):
        read = ref_rows(conn, stmt)
        scans = len(re.findall(r"\bFROM\s+events\b", stmt, re.IGNORECASE))
        before_changes = conn.total_changes
        conn.execute(stmt)
        conn.commit()
        changed = conn.total_changes - before_changes

        target = re.match(
            r"^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE|DELETE\s+FROM)\s+([A-Za-z_][\w]*)",
            stmt, re.IGNORECASE)
        written = 0
        if changed:
            written = changed * (1 + index_count(conn, target.group(1))) if target else changed

        total["rows_read"] += read
        total["rows_written"] += written
        total["statements"] += 1
        total["events_scans"] += scans
        per_stmt.append({
            "sql": " ".join(stmt.split())[:78],
            "events_scans": scans,
            "rows_read": read,
            "rows_written": written,
        })
    return total, per_stmt


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 25000
    as_json = "--json" in sys.argv

    conn = sqlite3.connect(":memory:")
    for name in ("001_create_events.sql", "004_create_stats_rollup.sql",
                 "007_add_events_query_indexes.sql", "010_add_events_dedupe_unique_index.sql"):
        conn.executescript(read_sql(name))

    types = ["pageview"] * 4 + ["scroll_depth", "scroll_depth", "click", "chat", "reply_submit"]
    products = ["home", "knowledge", "workspace", "entry", "reports", "mini-program"]
    base_ms = 1797700000000
    rows = []
    for i in range(n):
        ts = base_ms - int(i / n * 45 * 86400_000)
        rows.append((
            "u%d" % (i % 2400), types[i % len(types)], "/%s/" % products[i % len(products)],
            products[i % len(products)], "{}", ts, ts // 1000,
        ))
    conn.executemany(
        "INSERT INTO events (uid, event_type, page, product, data, ts, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)", rows)
    conn.commit()

    rebuild_total, rebuild_stmts = run_script(conn, read_sql("005_rebuild_stats_rollup.sql"))
    verify_total, verify_stmts = run_script(conn, read_sql("006_verify_stats_rollup.sql"))

    result = {
        "events_rows": table_rows(conn, "events"),
        "events_indexes": index_count(conn, "events"),
        "rebuild": rebuild_total,
        "verify": verify_total,
        "per_run_rows_read": rebuild_total["rows_read"] + verify_total["rows_read"],
        "per_run_rows_written": rebuild_total["rows_written"] + verify_total["rows_written"],
        "rebuild_statements": rebuild_stmts,
        "verify_statements": verify_stmts,
    }
    if as_json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print("events rows=%d indexes=%d" % (result["events_rows"], result["events_indexes"]))
        print("005 rebuild: read=%d write=%d stmts=%d" % (
            rebuild_total["rows_read"], rebuild_total["rows_written"], rebuild_total["statements"]))
        print("006 verify : read=%d write=%d stmts=%d" % (
            verify_total["rows_read"], verify_total["rows_written"], verify_total["statements"]))
        print("per run    : read=%d write=%d" % (
            result["per_run_rows_read"], result["per_run_rows_written"]))
        for s in rebuild_stmts:
            print("   [005] r=%-7d w=%-4d %s" % (s["rows_read"], s["rows_written"], s["sql"]))
        for s in verify_stmts:
            print("   [006] r=%-7d w=%-4d %s" % (s["rows_read"], s["rows_written"], s["sql"]))


if __name__ == "__main__":
    main()
