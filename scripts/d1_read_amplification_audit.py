#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
D1 读/写放大本地审计（P0-1 · 2026-12-20）
================================================================
用途：在没有 Cloudflare 凭据的环境里，用 migrations 建一个与生产同构的
      SQLite 库，实测「每条路径扫多少行 / 写多少行」，为 D1 免费额度
      （500 万 rows read / 天）的读放大清单提供可复现证据。

四件事：
  ① 逐端点跑 _worker.js 里的同一条 SQL（原文拷贝），打印执行计划与扫描行数
  ② 对本次补丁加了 INDEXED BY 的端点，打印「改前 / 改后」两套计划与行数
  ③ 跑一次埋点写入（events INSERT + 物化层 upsert），打印写行数与索引数
  ④ 验证 migration/010 的「部分唯一索引 + INSERT OR IGNORE」是否真的
     把重复事件忽略掉（changes=0）—— 只验机制，不代表生产已执行

不联网、不读生产、不写仓库内文件（默认建在临时目录）。
SQL 与 _worker.js 保持一致；改 worker 里的查询后请同步本文件（行号见注释）。

用法：
  python3 scripts/d1_read_amplification_audit.py            # 32,000 事件 / 107 天
  python3 scripts/d1_read_amplification_audit.py --json     # 机器可读
  python3 scripts/d1_read_amplification_audit.py --db /tmp/x.db --events 10000
"""

import argparse
import json
import os
import random
import shutil
import sqlite3
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIGRATIONS = [
    '001_create_events.sql',
    '004_create_stats_rollup.sql',
    '007_add_events_query_indexes.sql',
]
MIGRATION_010 = '010_add_events_dedupe_unique_index.sql'

# ---------------------------------------------------------------
# 端点查询（与 origin/main 的 _worker.js 原文一致）
# ---------------------------------------------------------------
SQL_SUMMARY = "SELECT COUNT(*) AS total_users FROM stats_uid"
SQL_STATS = "SELECT SUM(pv) AS uv, SUM(chat) AS chat_users FROM stats_uid"
SQL_CHATS = "SELECT SUM(chat) AS chat_users FROM stats_uid"
SQL_PAGES = """SELECT page,
        COUNT(CASE WHEN event_type='pageview' THEN 1 END) AS pageviews,
        COUNT(DISTINCT CASE WHEN event_type='pageview' THEN uid END) AS uv,
        COUNT(CASE WHEN event_type='click' THEN 1 END) AS clicks
        FROM events
        WHERE created_at >= unixepoch('now', ?) AND page != ''
        GROUP BY page ORDER BY pageviews DESC, page ASC"""
SQL_EVENTS = """SELECT event_type, COUNT(*) AS count
        FROM events
        WHERE created_at >= unixepoch('now', ?)
        GROUP BY event_type ORDER BY count DESC, event_type ASC"""
SQL_DAILY = """SELECT date(created_at, 'unixepoch') as date, COUNT(DISTINCT uid) as unique_uids,
  COUNT(CASE WHEN event_type='pageview' THEN 1 END) as pageviews,
  COUNT(CASE WHEN event_type='click' THEN 1 END) as clicks,
  COUNT(CASE WHEN event_type='reply_submit' THEN 1 END) as feedbacks
  FROM events WHERE created_at >= unixepoch('now', ?)
  AND date(created_at, 'unixepoch') IS NOT NULL
  GROUP BY date(created_at, 'unixepoch') ORDER BY date"""
SQL_SOURCES = """SELECT uid, event_type, product, referrer, utm_source, utm_medium, utm_campaign, ref, source, data
       FROM events
       WHERE created_at >= ? AND event_type IN ('pageview', 'click', 'scroll_depth')"""
SQL_HEALTH = "SELECT COUNT(*) as cnt FROM events WHERE created_at >= unixepoch('now', '-1 days')"

# 补丁后的同一条查询（只加 INDEXED BY，不改语义）
SQL_PAGES_HINT = SQL_PAGES.replace('FROM events', 'FROM events INDEXED BY idx_events_created_at')
SQL_EVENTS_HINT = SQL_EVENTS.replace('FROM events', 'FROM events INDEXED BY idx_events_created_at')
SQL_SOURCES_HINT = SQL_SOURCES.replace('FROM events', 'FROM events INDEXED BY idx_events_created_at')

ENDPOINTS = [
    {
        'name': '/api/stats/summary（物化路径）', 'worker_line': 'handleStatsSummary',
        'sql': SQL_SUMMARY, 'predicate': 'SELECT COUNT(*) FROM stats_uid',
        'ttl_before': 900, 'ttl_after': 900,
        'note': 'stats_uid 全量聚合，行数 = 用户数，随用户增长线性涨',
    },
    {
        'name': '/api/stats（物化路径）', 'worker_line': 'handleStats',
        'sql': SQL_STATS, 'predicate': 'SELECT COUNT(*) FROM stats_uid',
        'ttl_before': 900, 'ttl_after': 900,
        'note': '同上；另有 stats_totals 1 行 + 当日范围扫描',
    },
    {
        'name': '/api/chats（物化路径）', 'worker_line': 'handleChats',
        'sql': SQL_CHATS, 'predicate': 'SELECT COUNT(*) FROM stats_uid',
        'ttl_before': 900, 'ttl_after': 900,
        'note': '同上；另有 recent 10 行 + 当日 chat 计数',
    },
    {
        'name': '/api/stats/pages?days=7', 'worker_line': 'handleStatsPages',
        'sql': SQL_PAGES, 'params': ['-7 days'],
        'predicate': "SELECT COUNT(*) FROM events WHERE created_at >= unixepoch('now','-7 days')",
        'sql_after': SQL_PAGES_HINT,
        'ttl_before': 900, 'ttl_after': 3600,
        'note': '改前走 idx_events_page_created 全索引扫描（与 days 无关）',
    },
    {
        'name': '/api/stats/pages?days=30', 'worker_line': 'handleStatsPages',
        'sql': SQL_PAGES, 'params': ['-30 days'],
        'predicate': "SELECT COUNT(*) FROM events WHERE created_at >= unixepoch('now','-30 days')",
        'sql_after': SQL_PAGES_HINT,
        'ttl_before': 900, 'ttl_after': 3600,
        'note': '窗口放大 4 倍，但改前成本不变（全索引扫描）',
    },
    {
        'name': '/api/stats/events?days=30', 'worker_line': 'handleStatsEvents',
        'sql': SQL_EVENTS, 'params': ['-30 days'],
        'predicate': "SELECT COUNT(*) FROM events WHERE created_at >= unixepoch('now','-30 days')",
        'sql_after': SQL_EVENTS_HINT,
        'ttl_before': 900, 'ttl_after': 3600,
        'note': '改前走 idx_events_event_type 全索引扫描 + 回表取 created_at',
    },
    {
        'name': '/api/stats/daily?days=30', 'worker_line': 'handleStatsDaily',
        'sql': SQL_DAILY, 'params': ['-30 days'],
        'predicate': "SELECT COUNT(*) FROM events WHERE created_at >= unixepoch('now','-30 days')",
        'ttl_before': 900, 'ttl_after': 3600,
        'note': '已走 created_at 范围索引；回表取 uid/event_type',
    },
    {
        'name': '/api/stats/sources?days=30', 'worker_line': 'handleStatsSources',
        'sql': SQL_SOURCES, 'params': [int(time.time()) - 30 * 86400],
        'predicate': "SELECT COUNT(*) FROM events WHERE created_at >= ?",
        'predicate_params': [int(time.time()) - 30 * 86400],
        # 改前计划走 event_type 索引：命中的是「全部时间的 pageview/click/scroll」，
        # 30 天过滤在回表之后才生效 —— 这正是它比 created_at 范围扫更贵的原因。
        'predicate_before': "SELECT COUNT(*) FROM events WHERE event_type IN ('pageview','click','scroll_depth')",
        'sql_after': SQL_SOURCES_HINT,
        'ttl_before': 900, 'ttl_after': 21600,
        'note': '改前走 event_type 索引（命中约 9 成行）+ 回表取 created_at',
    },
    {
        'name': '/api/stats/health（24h）', 'worker_line': 'handleStatsHealth',
        'sql': SQL_HEALTH,
        'predicate': "SELECT COUNT(*) FROM events WHERE created_at >= unixepoch('now','-1 days')",
        'ttl_before': 900, 'ttl_after': 900,
        'note': '固定 24h 窗口（覆盖索引）',
    },
]

# ---------------------------------------------------------------
# 埋点写入（handleEvent + buildRollupStatements）
# ---------------------------------------------------------------
EVENT_INSERT = (
    'INSERT OR IGNORE INTO events (uid, event_type, url, page, product, title, referrer, '
    'utm_source, utm_medium, utm_campaign, ref, source, ua, screen, vp, locale, data, ts, created_at) '
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
)
ROLLUP_STATEMENTS = [
    ("stats_totals upsert",
     "INSERT INTO stats_totals (id, pv, chats, feedback, clicks, events) VALUES (1, 1, 0, 0, 0, 1) "
     "ON CONFLICT(id) DO UPDATE SET pv = stats_totals.pv + excluded.pv, events = stats_totals.events + excluded.events"),
    ("stats_product upsert",
     "INSERT INTO stats_product (product, users, pv_users, pv, chats, feedback, clicks, events) VALUES ('home', 0, 0, 1, 0, 0, 0, 1) "
     "ON CONFLICT(product) DO UPDATE SET pv = stats_product.pv + excluded.pv, events = stats_product.events + excluded.events"),
    ("stats_uid upsert",
     "INSERT INTO stats_uid (uid, pv, chat) VALUES ('u-audit', 1, 0) "
     "ON CONFLICT(uid) DO UPDATE SET pv = MAX(stats_uid.pv, excluded.pv), chat = MAX(stats_uid.chat, excluded.chat)"),
    ("stats_uid_prod insert(+trigger)",
     "INSERT OR IGNORE INTO stats_uid_prod (uid, product) VALUES ('u-audit', 'home')"),
    ("stats_uid_prod_pv insert(+trigger)",
     "INSERT OR IGNORE INTO stats_uid_prod_pv (uid, product) VALUES ('u-audit', 'home')"),
]


def apply_sql_file(con, name):
    with open(os.path.join(ROOT, 'migrations', name), 'r', encoding='utf-8') as fh:
        con.executescript(fh.read())
    con.commit()


def build_schema(con, with_010):
    for name in MIGRATIONS:
        apply_sql_file(con, name)
    if with_010:
        apply_sql_file(con, MIGRATION_010)


def seed(con, total, days):
    """确定性种子：事件类型/页面/时间分布接近生产（pageview 55% / click 25% / scroll 12%）。"""
    rnd = random.Random(20261220)
    pages = ['/home', '/knowledge', '/wotu', '/academy', '/assessment', '/dashboard', '/clients', '/dictionary']
    types = (['pageview'] * 55 + ['click'] * 25 + ['scroll_depth'] * 12
             + ['chat'] * 3 + ['reply_submit'] * 2 + ['coze_chat_open'] * 3)
    now_ms = int(time.time() * 1000)
    day_ms = 86400 * 1000
    uids = ['u%05d' % i for i in range(2800)]
    rows = []
    for _ in range(total):
        d = rnd.randint(0, days - 1)
        ts = now_ms - d * day_ms - rnd.randint(0, day_ms - 1)
        et = rnd.choice(types)
        page = rnd.choice(pages)
        product = page.strip('/').split('/')[0] or 'home'
        data = '{}'
        if et == 'scroll_depth':
            data = json.dumps({'depth': rnd.choice([25, 50, 75, 100])})
        elif et == 'click':
            data = json.dumps({'label': 'cta', 'role': 'a'})
        rows.append((rnd.choice(uids), et, page, product, data, ts, ts // 1000))
    con.executemany(
        'INSERT INTO events (uid, event_type, page, product, data, ts, created_at) VALUES (?,?,?,?,?,?,?)',
        rows,
    )
    con.executemany('INSERT OR IGNORE INTO stats_uid (uid, pv, chat) VALUES (?,1,0)', [(u,) for u in uids])
    con.execute('INSERT INTO stats_totals (id, pv, chats, feedback, clicks, events) VALUES (1, ?, 0, 0, 0, ?)',
                (int(total * 0.6), total))
    con.execute("INSERT INTO stats_meta (key, value) VALUES ('rollup_ready','1')")
    con.commit()


def query_plan(con, sql, params=None):
    rows = con.execute('EXPLAIN QUERY PLAN ' + sql, params or []).fetchall()
    return ' | '.join(str(r[-1]) for r in rows)


def index_rows(con, plan, predicate, predicate_params=None, table_rows=0):
    """执行计划里实际的索引访问量：SCAN = 整表；SEARCH = 谓词命中行数。"""
    if 'SCAN events' in plan:
        return table_rows
    return con.execute(predicate, predicate_params or []).fetchone()[0]


def cost(con, sql, params, predicate, predicate_params, table_rows):
    plan = query_plan(con, sql, params)
    rows = index_rows(con, plan, predicate, predicate_params, table_rows)
    lookups = 0
    if 'events' in plan and 'COVERING INDEX' not in plan and ('USING INDEX' in plan or 'SCAN events' in plan):
        lookups = rows  # 范围/索引扫描后再回表，各算一轮
    return {
        'plan': plan,
        'index_rows': rows,
        'table_lookups': lookups,
        'rows_read_est': rows + lookups,
    }


def measure_endpoints(con, table_rows):
    out = []
    for ep in ENDPOINTS:
        params = ep.get('params', [])
        predicate_params = ep.get('predicate_params')
        before = cost(con, ep['sql'], params, ep['predicate'], predicate_params, table_rows)
        after = None
        if ep.get('sql_after'):
            after = cost(con, ep['sql_after'], params, ep['predicate'], predicate_params, table_rows)
        daily_before = 86400 // ep['ttl_before']
        daily_after = 86400 // ep['ttl_after']
        out.append({
            'endpoint': ep['name'],
            'worker_line': ep['worker_line'],
            'note': ep['note'],
            'ttl_before': ep['ttl_before'],
            'ttl_after': ep['ttl_after'],
            'before': before,
            'after': after or before,
            'calls_per_day_before': daily_before,
            'calls_per_day_after': daily_after,
            'rows_per_day_before': before['rows_read_est'] * daily_before,
            'rows_per_day_after': (after or before)['rows_read_est'] * daily_after,
        })
    return out


def measure_write(con):
    before = con.total_changes
    ts = int(time.time() * 1000)
    con.execute(EVENT_INSERT, ('u-audit', 'pageview', '/home', '/home', 'home', 't', '', '', '', '', '',
                               '{}', 'ua', '1440x900', '1440x900', 'zh-CN', '{}', ts, ts // 1000))
    per_stmt = [{'statement': 'events INSERT OR IGNORE', 'rows_written': con.total_changes - before}]
    for label, sql in ROLLUP_STATEMENTS:
        b = con.total_changes
        con.execute(sql)
        per_stmt.append({'statement': label, 'rows_written': con.total_changes - b})
    con.commit()
    idx = con.execute(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND tbl_name='events' AND name NOT LIKE 'sqlite_%'"
    ).fetchone()[0]
    return {
        'rows_written_total': con.total_changes - before,
        'statements': per_stmt,
        'events_indexes': idx,
        'note': 'events 每行写入要维护 events_indexes 个索引；物化层另有 5 条 upsert。',
    }


def verify_dedupe(con):
    """010 机制验证：同一 (uid,ts,type,data) 第二次写入是否被忽略。"""
    ts = int(time.time() * 1000)  # 高于 010 的 CUTOFF_MS（2026-12-17）
    args = ('u-dedupe', 'pageview', '/home', '/home', 'home', 't', '', '', '', '', '',
            '{}', 'ua', '', '', '', '{}', ts, ts // 1000)
    con.execute(EVENT_INSERT, args)
    first = con.total_changes
    con.execute(EVENT_INSERT, args)
    second = con.total_changes - first
    con.commit()
    total = con.execute('SELECT COUNT(*) FROM events WHERE uid=? AND ts=?', ('u-dedupe', ts)).fetchone()[0]
    has_index = con.execute(
        "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_events_dedupe'").fetchone()
    return {
        'index_present': bool(has_index),
        'first_insert_changes': first,
        'second_insert_changes': second,
        'rows_for_fingerprint': total,
        'verdict': 'PASS' if (has_index and second == 0 and total == 1) else 'FAIL',
        'expectation': '有 010 时应 PASS；无 010 时 changes=1、行数=2（OR IGNORE 不生效）',
    }


def table_count(db_path, sql):
    con = sqlite3.connect(db_path)
    try:
        return con.execute(sql).fetchone()[0]
    finally:
        con.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--db', default='')
    ap.add_argument('--events', type=int, default=32000)
    ap.add_argument('--days', type=int, default=107)
    ap.add_argument('--json', action='store_true')
    ap.add_argument('--keep', action='store_true', help='保留临时库便于手工复查')
    args = ap.parse_args()

    tmpdir = tempfile.mkdtemp(prefix='d1-audit-')
    db_path = args.db or os.path.join(tmpdir, 'audit.db')
    if os.path.exists(db_path) and not args.db:
        os.remove(db_path)

    con = sqlite3.connect(db_path)
    try:
        build_schema(con, with_010=False)
        seed(con, args.events, args.days)
        table_rows = con.execute('SELECT COUNT(*) FROM events').fetchone()[0]
        endpoints = measure_endpoints(con, table_rows)
        write_cost = measure_write(con)
        dedupe_before = verify_dedupe(con)  # 无 010 → 应写出 2 行
    finally:
        con.close()

    # 第二份库：带 010，验证机制真的生效
    db2 = os.path.join(tmpdir, 'audit-010.db')
    con2 = sqlite3.connect(db2)
    try:
        build_schema(con2, with_010=True)
        seed(con2, min(args.events, 3000), args.days)
        dedupe_after = verify_dedupe(con2)
        write_cost_010 = measure_write(con2)
    finally:
        con2.close()

    total_before = sum(e['rows_per_day_before'] for e in endpoints)
    total_after = sum(e['rows_per_day_after'] for e in endpoints)
    report = {
        'generated_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'scope': '本地 SQLite 复现（migrations 001/004/007）；生产实测需 Cloudflare analytics，未取得凭据 → UNVERIFIED',
        'seed': {
            'events': table_for(db_path),
            'days': args.days,
            'users': table_count(db_path, 'SELECT COUNT(DISTINCT uid) FROM events'),
        },
        'read_amplification': endpoints,
        'projection': {
            'assumption': '每个端点每天只有 1 个查询变体（days 固定）；多 isolate 并发时实际命中次数更高',
            'rows_per_day_before': total_before,
            'rows_per_day_after': total_after,
            'free_tier_limit': 5_000_000,
            'daily_budget_guard': 4_000_000,
        },
        'write_cost': write_cost,
        'write_cost_with_010': write_cost_010,
        'migration_010_mechanism': {'without_010': dedupe_before, 'with_010': dedupe_after},
    }

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print('D1 读/写放大审计（本地复现，非生产实测）')
        print('库：%s' % db_path)
        print('种子：%s 条 events / %s 天 / %s 个 uid' % (
            report['seed']['events'], report['seed']['days'], report['seed']['users']))
        print('')
        print('%-30s %8s %8s %8s %8s  %s' % ('端点', '改前行/次', '改后行/次', '改前次/天', '改后次/天', '说明'))
        for e in endpoints:
            print('%-30s %8d %8d %8d %8d  %s' % (
                e['endpoint'], e['before']['rows_read_est'], e['after']['rows_read_est'],
                e['calls_per_day_before'], e['calls_per_day_after'], e['note']))
        print('')
        print('执行计划（改前 → 改后）')
        for e in endpoints:
            if e['before']['plan'] != e['after']['plan']:
                print('  · %s\n      改前: %s\n      改后: %s' % (e['endpoint'], e['before']['plan'], e['after']['plan']))
        print('')
        print('单变体估算（%s）：%s → %s 行/天（免费额度 500 万，预算闸门 400 万）' % (
            report['projection']['assumption'], format(total_before, ','), format(total_after, ',')))
        print('')
        print('埋点写入：%s 条语句，写 %s 行；events 索引数 %s' % (
            len(write_cost['statements']), write_cost['rows_written_total'], write_cost['events_indexes']))
        for s in write_cost['statements']:
            print('  · %-30s +%s 行' % (s['statement'], s['rows_written']))
        print('')
        print('010 机制验证（本地）')
        print('  无 010：第二次同指纹写入 changes=%s，指纹总行数=%s → %s' % (
            dedupe_before['second_insert_changes'], dedupe_before['rows_for_fingerprint'], dedupe_before['verdict']))
        print('  有 010：第二次同指纹写入 changes=%s，指纹总行数=%s → %s' % (
            dedupe_after['second_insert_changes'], dedupe_after['rows_for_fingerprint'], dedupe_after['verdict']))
        print('  注：只证明「索引建好后 OR IGNORE 会生效」，不代表生产已执行 010。')
    if not args.keep and not args.db:
        shutil.rmtree(tmpdir, ignore_errors=True)
    return 0


def table_for(db_path):
    return table_count(db_path, 'SELECT COUNT(*) FROM events')


if __name__ == '__main__':
    sys.exit(main())
