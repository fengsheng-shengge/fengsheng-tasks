import { prepareDecorStagePrefill } from '/academy/decor-stage-prefill.mjs';
import { consumeDecorReportPrefill } from '/academy/decor-stage-loop.mjs';

prepareDecorStagePrefill();
const prefill = consumeDecorReportPrefill(sessionStorage);
if (prefill) window.__fsDecorStagePrefill = prefill;
await import('../assets/report-drafts.js');
