// 考试/测评等通用页面的家装阶段返回条；无合法上下文时不渲染。
import { getDecorStage, buildStageHref, buildAcademyHref } from '/academy/decor-stage-loop.mjs';

const params = new URLSearchParams(location.search);
const aliases = { DESIGNER: 'DSGN', PM_DECOR: 'MGR', CRAFTSMAN: 'TRADES' };
const requestedPosition = params.get('position') || '';
const stage = params.get('from') === 'home-design'
  ? getDecorStage(aliases[requestedPosition] || requestedPosition, params.get('stage'))
  : null;

if (stage && stage.positionId === requestedPosition) {
  const bar = document.createElement('div');
  bar.className = 'stage-return-link';
  bar.style.cssText = 'position:sticky;top:0;z-index:50;background:#eef4ef;border-bottom:1px solid #cbdccf;color:#1a3d24;padding:9px 20px;font-size:12px;display:flex;gap:14px;align-items:center;justify-content:center;flex-wrap:wrap';
  const home = buildStageHref('/home-design/', stage);
  const profile = buildAcademyHref('/academy/profile/', stage);
  bar.innerHTML = '<span>📍 ' + stage.key.toUpperCase() + ' · ' + stage.name + '</span>' +
    '<a href="' + home + '" style="color:#1a3d24;font-weight:700;text-decoration:none">← 返回工作台本阶段</a>' +
    '<a href="' + profile + '" style="color:#1a3d24;text-decoration:none">学习成长结果 →</a>';
  document.body.prepend(bar);
}
