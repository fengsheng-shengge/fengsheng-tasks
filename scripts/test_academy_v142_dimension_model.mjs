// v1.4.3 维度模型测试：跑法 node scripts/test_academy_v142_dimension_model.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DOMAIN_CODES, getDimensionSet, getDomainPositions, getPosition,
  positionDimensionCards, softDrawableView, countLabel, caveatText,
  assessmentAliasMap, assessmentTypeOf, validateDataset,
  legacyPositionCode, legacyDecorLearnRoleCode, UNMAPPED_LEGACY_POSITIONS,
} from '../academy/dimension-model.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(fs.readFileSync(path.join(here, '../data/academy-v1.4.3.json'), 'utf8'));

assert.equal(data.version, '1.4.3');
assert.deepEqual(validateDataset(data), []);
assert.equal(getDimensionSet(data, 'TRANSACTION').prefix, 'DIM');
assert.equal(getDimensionSet(data, 'ASSET').prefix, 'DIM');
assert.equal(getDimensionSet(data, 'DECOR').prefix, 'CRF');
assert.equal(getDimensionSet(data, 'AFTER').prefix, 'AFT');
assert.equal(getDimensionSet(data, 'SPECIAL').prefix, 'SPC');

let totalCards = 0;
for (const domain of DOMAIN_CODES) {
  const positions = getDomainPositions(data, domain);
  assert.ok(positions.length > 0, domain + ' 有岗位');
  for (const p of positions) {
    const cards = positionDimensionCards(data, p);
    totalCards += cards.length;
    assert.equal(cards.length, p.dimensionProfile.activeCount, p.code + ' 卡片数 = activeCount');
    assert.deepEqual([...new Set(cards.map((c) => c.code))].sort(), [...p.dimensionProfile.active].sort());
    for (let i = 1; i < cards.length; i += 1) assert.ok(cards[i - 1].count >= cards[i].count, p.code + ' 按 count 降序');
    for (const c of cards) {
      assert.equal(c.label, `已收录 ${c.count} 条做法`);
      assert.equal(c.count, p.dimensionProfile.counts[c.code]);
      assert.ok(c.count > 0, p.code + ' 不展示 0 条维度');
      assert.ok(!c.label.includes('权重') && !c.label.includes('内容量'));
    }
    for (const m of p.dimensionProfile.missing) assert.ok(!cards.some((c) => c.code === m), p.code + ' missing 不上网格');
  }
}
assert.ok(totalCards > 0);
const dcDs = getPosition(data, 'DECOR', 'DC-DS');
assert.equal(positionDimensionCards(data, dcDs).length, 5);
assert.ok(!positionDimensionCards(data, dcDs).some((c) => c.code === 'CRF-2'));
assert.ok(dcDs.dimensionProfile.missing.includes('CRF-2'));

const soft = softDrawableView(data);
assert.equal(soft.drawable.length, 4);
assert.equal(soft.pending.length, 1);
assert.equal(soft.pending[0].code, 'SOFT-2');
assert.ok(soft.drawable.every((d) => d.drawable === true && d.count >= 3));

assert.equal(countLabel(data, 12), '已收录 12 条做法');
assert.equal(caveatText(data), '条数不等于重要度');

const aliases = assessmentAliasMap(data);
assert.equal(assessmentTypeOf(data, '情景判断题：xx', aliases).code, '情景题');
assert.equal(assessmentTypeOf(data, '红线判断题：xx', aliases).code, '判断题');
assert.equal(assessmentTypeOf(data, '实操题：xx', aliases).code, '实操题');
assert.equal(assessmentTypeOf(data, '不存在的题型：xx', aliases), null);
// 旧 position_id 兼容表：14 个能一一映射，CRAFTSMAN 显式不上映射。
assert.equal(legacyPositionCode('TRANSACTION', 'BROKER'), 'BK');
assert.equal(legacyPositionCode('TRANSACTION', 'NEW_HOME'), 'NH');
assert.equal(legacyPositionCode('ASSET', 'LANDLORD'), 'AL');
assert.equal(legacyPositionCode('DECOR', 'DESIGNER'), 'DC-DS');
assert.equal(legacyPositionCode('AFTER', 'REPAIR'), 'RP');
assert.equal(legacyPositionCode('SPECIAL', 'COMMERCIAL'), 'CM');
assert.equal(legacyPositionCode('DECOR', 'CRAFTSMAN'), '');
assert.ok(UNMAPPED_LEGACY_POSITIONS.DECOR.includes('CRAFTSMAN'));
assert.equal(legacyDecorLearnRoleCode('ELECTRICIAN'), 'DC-E');
assert.equal(legacyDecorLearnRoleCode('WATERPROOF'), 'DC-W');
console.log('academy v1.4.3 dimension model: all assertions passed');
