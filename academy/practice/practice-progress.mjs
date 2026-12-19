// D6 练习进度读取口径：journal（分域）+ 旧 fs_practice_done 合并。
// 供 academy 六环「练」标记与画像复核轨迹等读取方复用，避免各自只认某一种存储。
import { PRACTICE_SCENE_CATALOG } from './practice-scene-catalog.mjs';
import {
  PRACTICE_JOURNAL_KEY,
  legacyPracticeDoneDomain,
  mergeLegacyPracticeDone,
  normalizePracticeDomain,
  practiceDomainSummary,
  readPracticeJournal,
} from './practice-journal.mjs';

export { PRACTICE_JOURNAL_KEY, PRACTICE_SCENE_CATALOG };

// 与场景目录同源的域清单（含 ASSET/AFTER/SPECIAL 交易场景复用域）
export const PRACTICE_DOMAINS = Object.keys(PRACTICE_SCENE_CATALOG);

export function practiceDomainRecords(journalRaw, legacyDone, domain) {
  const rows = PRACTICE_SCENE_CATALOG[domain] || [];
  const ids = rows.map(row => row[0]);
  if (!ids.length) {
    return { domain, total: 0, completed: 0, attempts: 0, averageBestScore: null, records: [] };
  }
  const merged = mergeLegacyPracticeDone(journalRaw, legacyDone, domain, ids);
  return practiceDomainSummary(merged, domain, ids);
}

// 任意域有完成记录即为 true（六环「练」标记用）
export function hasAnyPracticeProgress(journalRaw, legacyDone) {
  return PRACTICE_DOMAINS.some(domain => practiceDomainRecords(journalRaw, legacyDone, domain).completed > 0);
}

// 练习次数（画像等级面板 / 学习记录栏共用口径）：
// journal 的每轮 attempts + 旧 fs_practice_records 的逐次明细 + 旧完成标记兜底 1 次。
// 旧键与 journal 属于不同时间段写入，相加不重复；同一场景只有旧完成标记、没有逐次明细时才补 1 次。
export function practiceAttemptTotal(journalRaw, legacyDone, legacyAttempts, domain) {
  const normalizedDomain = normalizePracticeDomain(domain);
  const journal = readPracticeJournal(journalRaw);
  const scenes = journal.domains[normalizedDomain] || {};

  let total = Object.keys(scenes).reduce((sum, sceneId) => {
    const attempts = scenes[sceneId] && Number.isInteger(scenes[sceneId].attempts) ? scenes[sceneId].attempts : 0;
    return sum + attempts;
  }, 0);

  let done = legacyDone;
  if (typeof done === 'string') {
    try { done = JSON.parse(done); } catch { done = null; }
  }
  const doneMap = done && typeof done === 'object' && !Array.isArray(done) ? done : {};

  let index = legacyAttempts;
  if (typeof index === 'string') {
    try { index = JSON.parse(index); } catch { index = null; }
  }
  const rowsByScene = index && typeof index === 'object' && !Array.isArray(index) ? index : {};

  for (const sceneId of Object.keys(rowsByScene)) {
    const rows = Array.isArray(rowsByScene[sceneId]) ? rowsByScene[sceneId] : [];
    rows.forEach(row => {
      if (!row || row.completed === false) return;
      const rowDomain = row.domain ? String(row.domain).toUpperCase() : 'TRANSACTION';
      if (rowDomain === normalizedDomain) total += 1;
    });
  }

  for (const sceneId of Object.keys(doneMap)) {
    if (legacyPracticeDoneDomain(sceneId, doneMap[sceneId]) !== normalizedDomain) continue;
    const journalAttempts = scenes[sceneId] && Number.isInteger(scenes[sceneId].attempts) ? scenes[sceneId].attempts : 0;
    if (journalAttempts > 0) continue;
    const rows = Array.isArray(rowsByScene[sceneId]) ? rowsByScene[sceneId] : [];
    const hasLegacyRows = rows.some(row => row && row.completed !== false
      && (row.domain ? String(row.domain).toUpperCase() : 'TRANSACTION') === normalizedDomain);
    if (hasLegacyRows) continue;
    total += 1;
  }

  return total;
}

// 复核轨迹用的练习条目：保留场景、时间、成绩与训练次数
export function practiceTimelineItems(summary) {
  const records = summary && Array.isArray(summary.records) ? summary.records : [];
  return records.map((record) => {
    const score = Number.isInteger(record.bestScore)
      ? record.bestScore
      : (Number.isInteger(record.lastScore) ? record.lastScore : null);
    return {
      sceneId: record.sceneId,
      time: record.lastPracticedAt || null,
      score,
      attempts: Number.isInteger(record.attempts) ? record.attempts : 0,
    };
  });
}
