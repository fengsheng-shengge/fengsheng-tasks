import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONTENT_PACKS } from '../academy/pack-registry.mjs';
import {
  buildRoleTaskView, packIdByCourse, packMicroProgress, packExamStatus, isDecorDelegated,
} from '../academy/role-tasks.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const dataset = JSON.parse(readFileSync(resolve(root, 'data/academy-v1.4.3.json'), 'utf8'));
const packMap = packIdByCourse(CONTENT_PACKS);

test('岗位任务课视图：课程全部来自字典，不新增课名', () => {
  const dictCourseIds = new Set((dataset.courses || []).map((c) => c.id));
  let checked = 0;
  (dataset.positions || []).forEach((position) => {
    const view = buildRoleTaskView(dataset, {
      domainCode: position.domainCode, positionCode: position.code, packMap,
    });
    assert.ok(view.position, position.code + ' 应能取到岗位');
    view.stages.forEach((stage) => {
      assert.ok(stage.courses.length > 0, position.code + '/' + stage.id + ' 阶段不得渲染空阶段');
      stage.courses.forEach((course) => {
        assert.ok(dictCourseIds.has(course.courseId), '课号必须在字典 courses[] 里：' + course.courseId);
        assert.ok(course.name && course.name.length > 0, '课程名不得为空');
        assert.ok(course.competencyCount > 0, '课程必须至少覆盖 1 条能力项');
        checked += 1;
      });
    });
  });
  assert.ok(checked > 0, '至少要渲染出课程');
});

test('已有学习包才算课件上线，其余一律 pending', () => {
  const view = buildRoleTaskView(dataset, { domainCode: 'TRANSACTION', positionCode: 'BK', packMap });
  const courses = view.stages.flatMap((s) => s.courses);
  assert.equal(view.totals.courseCount, courses.length);
  courses.forEach((course) => {
    assert.equal(course.status, course.packId ? 'ready' : 'pending');
    if (course.status === 'pending') assert.equal(course.packId, '');
  });
  const ready = courses.filter((c) => c.status === 'ready').map((c) => c.courseId).sort();
  assert.deepEqual(ready, ['BK-01', 'BK-02', 'BK-03', 'BK-04', 'BK-07', 'BK-09']);
  assert.equal(view.totals.readyCount + view.totals.pendingCount, view.totals.courseCount);
});

test('未知岗位 / 未知领域返回空结构而不是抛错', () => {
  const view = buildRoleTaskView(dataset, { domainCode: 'TRANSACTION', positionCode: 'NOPE', packMap });
  assert.equal(view.position, null);
  assert.deepEqual(view.stages, []);
  assert.deepEqual(view.totals, { stageCount: 0, courseCount: 0, readyCount: 0, pendingCount: 0 });
});

test('学：micro 进度只认本包小节，不含其他包与脏数据', () => {
  const pack = { microLessons: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }] };
  assert.deepEqual(packMicroProgress('[]', pack), { done: 0, total: 3, completed: false });
  assert.deepEqual(packMicroProgress('["m1","m3","other"]', pack), { done: 2, total: 3, completed: false });
  assert.deepEqual(packMicroProgress('["m1","m2","m3"]', pack), { done: 3, total: 3, completed: true });
  assert.deepEqual(packMicroProgress('not-json', pack), { done: 0, total: 3, completed: false });
  assert.deepEqual(packMicroProgress('["m1"]', { microLessons: [] }), { done: 0, total: null, completed: false });
});

test('考：只认 mode=本包 的记录，取最近与最好', () => {
  const ledger = {
    exams: {
      TRANSACTION: {
        'DIM-2': { attempts: [
          { mode: 'PK-BK-DIM2', pct: 70, ts: '2026-12-01T00:00:00.000Z' },
          { mode: 'PK-BK-03', pct: 90, ts: '2026-12-02T00:00:00.000Z' },
        ] },
        'DIM-5': { attempts: [{ mode: 'PK-BK-DIM2', pct: 80, ts: '2026-12-03T00:00:00.000Z' }] },
      },
    },
  };
  const status = packExamStatus(JSON.stringify(ledger), 'TRANSACTION', 'PK-BK-DIM2');
  assert.equal(status.taken, true);
  assert.equal(status.best, 80);
  assert.equal(status.last, 80);
  assert.equal(packExamStatus(JSON.stringify(ledger), 'TRANSACTION', 'PK-BK-09').taken, false);
  assert.equal(packExamStatus('bad-json', 'TRANSACTION', 'PK-BK-DIM2').taken, false);
});

test('家装走既有岗位任务课入口，不在本页重建第二套课表', () => {
  assert.equal(isDecorDelegated('DECOR'), true);
  assert.equal(isDecorDelegated('TRANSACTION'), false);
  assert.equal(Object.keys(CONTENT_PACKS).some((id) => CONTENT_PACKS[id].domainCode === 'DECOR'), false,
    '家装内容走 decor-catalog 的 entry 课件，不应出现在学习包注册表里');
});
