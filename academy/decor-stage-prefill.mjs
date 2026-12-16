// 从工作台/练习页进入报告编辑器时，生成一次性、未保存的训练记录预填。
import {
  getDecorStage,
  readJson,
  readStrictDecorExams,
  stageLearningStatus,
  stageReportPrefill,
  REPORT_PREFILL_KEY,
} from '/academy/decor-stage-loop.mjs';

export function prepareDecorStagePrefill() {
  const params = new URLSearchParams(location.search);
  if (params.get('new') !== 'decor-stage') return null;
  const aliases = { DESIGNER: 'DSGN', PM_DECOR: 'MGR', CRAFTSMAN: 'TRADES' };
  const requestedPosition = params.get('position') || '';
  const stage = getDecorStage(aliases[requestedPosition] || requestedPosition, params.get('stage'));
  if (!stage || stage.positionId !== requestedPosition) return null;
  try {
    const store = localStorage;
    const readsByStage = readJson(store, 'fs_decor_stage_reads_v1', {});
    const stageReads = readsByStage && readsByStage[stage.positionId + '__' + stage.key];
    const status = stageLearningStatus({
      stage,
      courseProgress: readJson(store, 'fs_course_progress', {}),
      chapterCount: 5,
      exams: readStrictDecorExams(store),
      care: readJson(store, 'fs_care_profile', null),
      practiceRaw: store.getItem('fs_practice_journal_v1'),
      readEntryIds: Array.isArray(stageReads) ? stageReads : [],
    });
    const data = stageReportPrefill({
      stage,
      practiceSummary: status.practice,
      exam: status.exam,
      care: status.care,
      course: status.course,
      knowledge: status.knowledge,
    });
    sessionStorage.setItem(REPORT_PREFILL_KEY, JSON.stringify({ type: 'generic', data }));
    return data;
  } catch {
    // 存储不可用时仍打开空白通用报告，不阻断人工记录。
    return null;
  }
}
