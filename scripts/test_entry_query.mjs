import test from 'node:test';
import assert from 'node:assert/strict';
import { clientTypesForQuery, currentStages, entryDomain, entryLayer, legacyStages, stagesForQuery } from '../lib/knowledge/entry-query.mjs';

test('new stage query only uses stage_tags and never expands legacy pre/mid/post', () => {
  const entry = { stage_tags: ['b3'], tags: { stage: 'pre' } };
  assert.deepEqual(stagesForQuery(entry, 'b3'), ['b3']);
  assert.deepEqual(stagesForQuery(entry, 'pre'), ['pre']);
  assert.equal(stagesForQuery(entry, 'pre').includes('b3'), false);
});

test('missing stage_tags falls back to legacy stage', () => {
  assert.deepEqual(currentStages({ tags: { stage: 'post' } }), ['post']);
  assert.deepEqual(stagesForQuery({ tags: { stage: ['pre', 'mid'] } }, 'pre'), ['pre', 'mid']);
});

test('consumer_tags take precedence only when present; all is never expanded', () => {
  const entry = { consumer_tags: ['buyer'], tags: { clientType: 'tenant' } };
  assert.deepEqual(clientTypesForQuery(entry, 'buyer'), ['buyer']);
  assert.deepEqual(clientTypesForQuery({ consumer_tags: ['all'], tags: { clientType: 'buyer' } }, 'buyer'), ['all']);
  assert.deepEqual(clientTypesForQuery({ tags: { clientType: 'tenant' } }, 'renter'), ['tenant']);
  assert.deepEqual(clientTypesForQuery({ consumer_tags: ['buyer'], tags: { clientType: ['agent', 'buyer'] } }, 'agent'), ['agent', 'buyer']);
});

test('layer and domain use explicit current fields then legacy fields', () => {
  assert.equal(entryLayer({ layer: 'shu', tags: { layer: 'qi' } }), 'shu');
  assert.equal(entryLayer({ tags: { layer: 'fa' }, ability_layer: 'shu' }), 'fa');
  assert.equal(entryDomain({ domain: '购房', sceneDomain: '旧域' }), '购房');
  assert.equal(entryDomain({ sceneDomain: '旧域' }), '旧域');
});

test('malformed tags do not throw', () => {
  const entry = { tags: ['bad'], stage_tags: null };
  assert.deepEqual(legacyStages(entry), []);
  assert.deepEqual(clientTypesForQuery(entry, 'buyer'), []);
});
