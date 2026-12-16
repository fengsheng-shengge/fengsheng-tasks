import { prepareDecorStagePrefill } from '/academy/decor-stage-prefill.mjs';
import { consumeDecorReportPrefill } from '/academy/decor-stage-loop.mjs';
import { renderDecorStageReturn } from '/academy/decor-stage-return.mjs';

prepareDecorStagePrefill();
renderDecorStageReturn();
const prefill = consumeDecorReportPrefill(sessionStorage);
if (prefill) {
  window.__fsDecorStagePrefill = prefill;
  const summary = document.getElementById('fs-stage-report-summary');
  const body = document.getElementById('fs-stage-report-summary-body');
  if (summary && body && prefill.data.facts) {
    body.textContent = prefill.data.facts + '\n\n' + (prefill.data.risks || '');
    summary.hidden = false;
  }
}
await import('../assets/report-drafts.js');
