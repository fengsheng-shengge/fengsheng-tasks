// D6 练习进度读取口径：journal（分域）+ 旧 fs_practice_done 合并。
// 供 academy 六环「练」标记与画像复核轨迹等读取方复用，避免各自只认某一种存储。
import { PRACTICE_SCENE_CATALOG } from './practice-scene-catalog.mjs';
import {
  PRACTICE_JOURNAL_KEY,
  mergeLegacyPracticeDone,
  practiceDomainSummary,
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
