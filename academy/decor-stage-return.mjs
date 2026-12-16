// 考试/测评/报告等通用页面的家装阶段返回条；无合法上下文时不渲染。
import { getDecorStage, buildStageHref, buildAcademyHref } from '/academy/decor-stage-loop.mjs';

export function renderDecorStageReturn() {
  const params = new URLSearchParams(location.search);
  const aliases = { DESIGNER: 'DSGN', PM_DECOR: 'MGR', CRAFTSMAN: 'TRADES' };
  const requestedPosition = params.get('position') || '';
  const stage = params.get('from') === 'home-design'
    ? getDecorStage(aliases[requestedPosition] || requestedPosition, params.get('stage'))
    : null;
  if (!stage || stage.positionId !== requestedPosition) return null;

  const existing = document.querySelector('.stage-return-link[data-stage-return="' + stage.positionId + '__' + stage.key + '"]');
  if (existing) return existing;
  const bar = document.createElement('div');
  bar.className = 'stage-return-link fs-stage-context';
  bar.dataset.stageReturn = stage.positionId + '__' + stage.key;
  bar.style.cssText = 'position:relative;z-index:50;margin:12px auto;max-width:880px';
  const home = buildStageHref('/home-design/', stage);
  const profile = buildAcademyHref('/academy/profile/', stage);
  bar.innerHTML = '<a href="' + home + '">← 返回工作台本阶段</a>' +
    '<span class="fs-stage-context-main">' + stage.key.toUpperCase() + ' · ' + stage.name + '</span>' +
    '<span class="fs-stage-context-dim">' + stage.dim + ' · ' + stage.dimName + '</span>' +
    '<a href="' + profile + '">学习成长结果 →</a>';
  document.body.prepend(bar);
  return bar;
}

renderDecorStageReturn();
