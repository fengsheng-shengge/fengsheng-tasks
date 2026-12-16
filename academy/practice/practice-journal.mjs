// D6 训练记录：只保存练习行为，不参与七维掌握分。
// 旧 fs_practice_done 仅用于完成数兼容，不被当作正确率或能力证据。

export const PRACTICE_JOURNAL_KEY = 'fs_practice_journal_v1';
// 与练习页/画像开放的 5 个域保持一致；ASSET/AFTER/SPECIAL 复用交易场景，但记录按域隔离，
// 不得静默归并到 TRANSACTION，否则分域画像会丢完成数。
const PRACTICE_DOMAINS = ['TRANSACTION', 'ASSET', 'DECOR', 'AFTER', 'SPECIAL'];

export function normalizePracticeDomain(value) {
  return PRACTICE_DOMAINS.includes(value) ? value : 'TRANSACTION';
}

export function createAttemptCounter() {
  return { choiceCount: 0, goodCount: 0 };
}

export function recordPracticeChoice(counter, feedback) {
  if (!counter || typeof counter !== 'object') throw new TypeError('counter is required');
  counter.choiceCount += 1;
  if (feedback === 'good') counter.goodCount += 1;
  return counter;
}

export function practiceAttemptScore(counter) {
  const total = Number(counter && counter.choiceCount) || 0;
  const good = Number(counter && counter.goodCount) || 0;
  if (total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round(good / total * 100)));
}

function emptyJournal() {
  return { version: 1, domains: {} };
}

export function readPracticeJournal(raw) {
  if (!raw) return emptyJournal();
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || parsed.version !== 1 || !parsed.domains || typeof parsed.domains !== 'object') {
      return emptyJournal();
    }
    return parsed;
  } catch {
    return emptyJournal();
  }
}

export function recordPracticeAttempt(raw, input) {
  const domain = normalizePracticeDomain(input && input.domain);
  const sceneId = input && typeof input.sceneId === 'string' ? input.sceneId.trim() : '';
  const dim = input && (/^DIM-[1-7]$/.test(input.dim) || /^SOFT-[1-5]$/.test(input.dim)) ? input.dim : '';
  const score = Number(input && input.score);
  if (!sceneId) throw new TypeError('sceneId is required');
  if (!Number.isInteger(score) || score < 0 || score > 100) {
    throw new TypeError('score must be an integer between 0 and 100');
  }

  const journal = readPracticeJournal(raw);
  if (!journal.domains[domain] || typeof journal.domains[domain] !== 'object') {
    journal.domains[domain] = {};
  }
  const scenes = journal.domains[domain];
  const previous = scenes[sceneId];
  const attempts = previous && Number.isInteger(previous.attempts) ? previous.attempts : 0;
  const timestamp = input.timestamp || new Date().toISOString();
  const next = {
    dim,
    attempts: attempts + 1,
    lastScore: score,
    bestScore: Math.max(score, previous && Number.isInteger(previous.bestScore) ? previous.bestScore : 0),
    lastPracticedAt: timestamp,
  };

  // 可选阶段来源：仅用于返回原阶段和本阶段训练摘要；不参与全域能力分。
  const position = typeof input.position === 'string' ? input.position.trim() : '';
  const stage = typeof input.stage === 'string' ? input.stage.trim().toLowerCase() : '';
  const contexts = previous && previous.contexts && typeof previous.contexts === 'object'
    ? { ...previous.contexts }
    : {};
  // 五岗位（含工长 FOREMAN / 质检监理 QA_INSPECTOR）与 p/q 阶段都要落库；
  // 只接受 decor-stage-loop 里真实存在的 positionId + stage 组合。
  if (position && /^(DESIGNER|PM_DECOR|CRAFTSMAN|FOREMAN|QA_INSPECTOR)$/.test(position)
      && /^(d[1-6]|m[1-4]|t[0-4]|p[1-6]|q[1-4])$/.test(stage)) {
    const contextKey = position + '__' + stage;
    const previousContext = contexts[contextKey];
    const contextAttempts = previousContext && Number.isInteger(previousContext.attempts) ? previousContext.attempts : 0;
    contexts[contextKey] = {
      attempts: contextAttempts + 1,
      lastScore: score,
      bestScore: Math.max(score, previousContext && Number.isInteger(previousContext.bestScore) ? previousContext.bestScore : 0),
      lastPracticedAt: timestamp,
    };
    if (Array.isArray(input.choices)) {
      contexts[contextKey].lastAttempt = {
        timestamp,
        sceneId,
        score,
        choices: input.choices.slice(0, 20).map(choice => ({
          idx: Number.isInteger(choice && choice.idx) ? choice.idx : null,
          text: choice && typeof choice.text === 'string'
            ? choice.text.slice(0, 1000)
            : (choice && typeof choice.choiceText === 'string' ? choice.choiceText.slice(0, 1000) : ''),
          feedback: choice && choice.feedback === 'good' ? 'good' : 'bad',
          fbText: choice && typeof choice.fbText === 'string'
            ? choice.fbText.slice(0, 2000)
            : (choice && typeof choice.feedbackText === 'string' ? choice.feedbackText.slice(0, 2000) : ''),
        })),
        entryIds: Array.isArray(input.entryIds)
          ? [...new Set(input.entryIds.filter(id => typeof id === 'string'))].slice(0, 10)
          : [],
      };
    }
  }
  if (Object.keys(contexts).length) next.contexts = contexts;

  if (Array.isArray(input.choices)) {
    next.lastAttempt = {
      timestamp,
      position: position || null,
      stage: stage || null,
      score,
      choices: input.choices.slice(0, 20).map(choice => ({
        idx: Number.isInteger(choice && choice.idx) ? choice.idx : null,
        text: choice && typeof choice.text === 'string'
          ? choice.text.slice(0, 1000)
          : (choice && typeof choice.choiceText === 'string' ? choice.choiceText.slice(0, 1000) : ''),
        feedback: choice && choice.feedback === 'good' ? 'good' : 'bad',
        fbText: choice && typeof choice.fbText === 'string'
          ? choice.fbText.slice(0, 2000)
          : (choice && typeof choice.feedbackText === 'string' ? choice.feedbackText.slice(0, 2000) : ''),
      })),
      entryIds: Array.isArray(input.entryIds)
        ? [...new Set(input.entryIds.filter(id => typeof id === 'string'))].slice(0, 10)
        : [],
    };
  }

  scenes[sceneId] = next;
  return journal;
}

export function practiceDomainSummary(raw, domain, sceneIds) {
  const normalizedDomain = normalizePracticeDomain(domain);
  const journal = readPracticeJournal(raw);
  const scenes = journal.domains[normalizedDomain] || {};
  const uniqueIds = [...new Set(Array.isArray(sceneIds) ? sceneIds : [])];
  const records = uniqueIds.filter(id => scenes[id]).map(id => ({ sceneId: id, ...scenes[id] }));
  const scores = records.map(r => r.bestScore).filter(n => Number.isInteger(n));
  return {
    domain: normalizedDomain,
    total: uniqueIds.length,
    completed: records.length,
    attempts: records.reduce((sum, r) => sum + (Number.isInteger(r.attempts) ? r.attempts : 0), 0),
    averageBestScore: scores.length
      ? Math.round(scores.reduce((sum, n) => sum + n, 0) / scores.length)
      : null,
    records,
  };
}

// 历史完成标记的域归属：显式 domain 优先；无域信息时只按场景 id 前缀判定，
// 不再把同一条历史记录广播到多个域（交易场景 → TRANSACTION，家装场景 → DECOR）。
export function legacyPracticeDoneDomain(sceneId, record) {
  const explicit = record && (record.domain || record.sceneDomain || record.scene_domain);
  if (typeof explicit === 'string' && explicit.trim()) {
    return normalizePracticeDomain(explicit.trim().toUpperCase());
  }
  return /^decor-/.test(String(sceneId || '')) ? 'DECOR' : 'TRANSACTION';
}

export function mergeLegacyPracticeDone(rawJournal, legacyDone, domain, sceneIds) {
  const journal = readPracticeJournal(rawJournal);
  const normalizedDomain = normalizePracticeDomain(domain);
  let done = legacyDone;
  if (typeof done === 'string') {
    try { done = JSON.parse(done); } catch { done = null; }
  }
  if (!done || typeof done !== 'object' || Array.isArray(done)) return journal;
  if (!journal.domains[normalizedDomain]) journal.domains[normalizedDomain] = {};
  const scenes = journal.domains[normalizedDomain];
  const fallbackTimestamp = new Date(0).toISOString();
  for (const id of sceneIds) {
    if (!done[id] || scenes[id]) continue;
    if (legacyPracticeDoneDomain(id, done[id]) !== normalizedDomain) continue;
    scenes[id] = {
      dim: '',
      attempts: 0,
      lastScore: null,
      bestScore: null,
      lastPracticedAt: done[id] && done[id].timestamp ? done[id].timestamp : fallbackTimestamp,
      legacyDone: true,
    };
  }
  return journal;
}
