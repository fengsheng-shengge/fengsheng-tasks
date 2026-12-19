#!/usr/bin/env node
/**
 * migration/010（events 去重唯一索引）生产执行状态核验 —— 只读
 * ------------------------------------------------------------
 * 事实基线（据执行会话回报，未独立复核）：010 于 2026-12-17 01:42Z 在生产 D1 执行（run 49952753663）
 *   · d1-migrate.yml run 49952753663 success
 *   · migration_file = 010_add_events_dedupe_unique_index.sql
 *   · bookmark 00001e0b-…，rows_read 90699 / rows_written 139
 *   · 执行后 4 次同 payload 连投：stored:1/duplicates:0 → 后三次 stored:0/duplicates:1
 *   · 索引清单已出现 idx_events_dedupe
 * 本脚本的角色是「可复核」：按 idx_events_dedupe 是否存在输出 PASS/FAIL，
 * 并用 wrangler d1 migrations list 做旁证（本仓历史迁移多为人工 execute，
 * wrangler 迁移台账可能为空，此时以索引为准，不据此判 FAIL）。
 *
 * 只读：仅执行 SELECT 与 migrations list，不写库、不执行迁移、不改 workflow。
 * 取不到凭据/工具时输出 UNVERIFIED 并写明原因（不等于已生效，也不等于未执行）。
 *
 * 用法：
 *   node scripts/verify_migration_010.mjs [--db fengsheng-events] [--json]
 * 退出码：0 = PASS（索引存在）；1 = FAIL（查询成功但索引不存在）；2 = 脚本异常；3 = UNVERIFIED（无法复核）
 */

import { spawnSync } from 'node:child_process';

const CANDIDATES = ['fengsheng-db', 'fengsheng-events', 'fengsheng-db-prod'];
const INDEX_QUERY = "SELECT name, sql FROM sqlite_master WHERE type='index' AND name='idx_events_dedupe';";

function parseArgs(argv) {
  const out = { db: '', json: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--db') out.db = argv[++i];
    else if (argv[i] === '--json') out.json = true;
  }
  return out;
}

function hasWrangler() {
  const probe = spawnSync('wrangler', ['--version'], { encoding: 'utf8' });
  return probe.status === 0;
}

function runWrangler(args) {
  const res = spawnSync('wrangler', args, { encoding: 'utf8', timeout: 120000 });
  return {
    status: res.status,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
    error: res.error ? String(res.error.message || res.error) : '',
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const missingEnv = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'].filter(k => !process.env[k]);
  if (missingEnv.length) {
    const reason = `缺少 ${missingEnv.join(', ')}（未取到 Cloudflare 凭据），无法访问生产 D1`;
    console.log(`UNVERIFIED: ${reason}`);
    console.log('基线（据执行会话回报，未独立复核）：2026-12-17 01:42Z 执行（run 49952753663）。本结论不代表索引不存在。');
    return 3;
  }
  if (!hasWrangler()) {
    const reason = '未找到 wrangler（可 npx wrangler@latest），无法访问生产 D1';
    console.log(`UNVERIFIED: ${reason}`);
    console.log('基线（据执行会话回报，未独立复核）：2026-12-17 01:42Z 执行（run 49952753663）。本结论不代表索引不存在。');
    return 3;
  }

  const dbs = args.db ? [args.db] : CANDIDATES;
  const report = [];
  for (const db of dbs) {
    const q = runWrangler(['d1', 'execute', db, '--remote', '--command', INDEX_QUERY, '--json']);
    const indexFound = q.status === 0 && /idx_events_dedupe/.test(q.stdout);
    const migrations = runWrangler(['d1', 'migrations', 'list', db, '--remote']);
    const ledgerMentions010 = /010/i.test(migrations.stdout);
    const entry = {
      db,
      index_found: indexFound,
      query_status: q.status,
      query_error: q.error || q.stderr.slice(0, 500) || null,
      query_stdout: q.stdout.slice(0, 2000) || null,
      migrations_status: migrations.status,
      ledger_mentions_010: ledgerMentions010,
      migrations_stdout: migrations.stdout.slice(0, 2000) || null,
      migrations_error: migrations.error || migrations.stderr.slice(0, 500) || null,
    };
    report.push(entry);
    if (indexFound) break;
  }

  const hit = report.find(r => r.index_found);
  const queriedOk = report.some(r => r.query_status === 0);
  const verdict = hit ? 'PASS' : (queriedOk ? 'FAIL' : 'UNVERIFIED');

  if (args.json) {
    console.log(JSON.stringify({
      verdict,
      db: hit ? hit.db : null,
      baseline: { executed_at: '2026-12-17T01:42:00Z', run_id: '49952753663', index: 'idx_events_dedupe' },
      report,
    }, null, 2));
  } else {
    for (const r of report) {
      console.log(`\n== ${r.db} ==`);
      console.log(`idx_events_dedupe 存在: ${r.index_found ? 'YES' : (r.query_status === 0 ? 'NO' : '查询失败')}`);
      console.log(`查询退出码: ${r.query_status}${r.query_error ? ' | ' + r.query_error : ''}`);
      if (r.query_stdout) console.log(`查询输出: ${r.query_stdout}`);
      console.log(`migrations list 退出码: ${r.migrations_status}，台账含 010: ${r.ledger_mentions_010 ? 'YES' : '未检出'}`);
      if (r.migrations_stdout) console.log(`migrations list 输出:\n${r.migrations_stdout}`);
      if (!r.ledger_mentions_010) {
        console.log('注：本仓历史迁移以人工 execute 为主，wrangler 迁移台账可能为空；以索引存在与否为准。');
      }
    }
    if (verdict === 'PASS') {
      console.log(`\n结论 PASS：${hit.db} 上 idx_events_dedupe 存在（与 2026-12-17 01:42Z / run 49952753663 记录一致）`);
    } else if (verdict === 'FAIL') {
      console.log('\n结论 FAIL：查询成功但未发现 idx_events_dedupe —— 与 01:42Z 的历史记录不一致，需排查是否被重建/回滚');
    } else {
      console.log('\nUNVERIFIED: 所有候选库的查询都未成功（凭据或网络问题），原因见上方查询退出码/错误。');
      console.log('基线（据执行会话回报，未独立复核）：2026-12-17 01:42Z 执行（run 49952753663）。本结论不代表索引不存在。');
    }
  }

  if (verdict === 'PASS') return 0;
  if (verdict === 'FAIL') return 1;
  return 3;
}

process.exit(main());
