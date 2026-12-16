export const asArray = (value) => {
  if (value === undefined || value === null || value === '') return [];
  return Array.isArray(value) ? value.filter(Boolean) : [value];
};

function tagsOf(entry) {
  return entry && entry.tags && typeof entry.tags === 'object' && !Array.isArray(entry.tags)
    ? entry.tags
    : {};
}

export function legacyStages(entry) {
  const tags = tagsOf(entry);
  return [...new Set([...asArray(tags.stage), ...asArray(entry && entry.stage)].map(String))];
}

export function currentStages(entry) {
  const values = asArray(entry && entry.stage_tags);
  return values.length ? [...new Set(values.map(String))] : legacyStages(entry);
}

export function stagesForQuery(entry, requestedStage) {
  const stage = String(requestedStage || '');
  if (/^[bld][1-6]$/.test(stage)) return asArray(entry && entry.stage_tags).map(String);
  if (stage) return legacyStages(entry);
  return [...new Set([...currentStages(entry), ...legacyStages(entry)])];
}

export function clientTypesForQuery(entry, requestedType, aliasGroups) {
  const tags = tagsOf(entry);
  const legacy = [...new Set([...asArray(tags.clientType), ...asArray(entry && entry.clientType)].map(String))];
  // Agent is not a consumer role: keep the authoritative legacy service tags
  // even when the same entry also has new consumer_tags.
  if (String(requestedType || '') === 'agent') return legacy;
  const current = asArray(entry && entry.consumer_tags).map(String);
  const values = current.length ? [...new Set(current)] : legacy;
  if (!Array.isArray(aliasGroups) || !aliasGroups.length) return values;
  const expanded = [...values];
  for (const value of values) {
    for (const group of aliasGroups) {
      if (!Array.isArray(group) || !group.includes(value)) continue;
      for (const alias of group) if (!expanded.includes(alias)) expanded.push(alias);
    }
  }
  return [...new Set(expanded)];
}

export function entryLayer(entry) {
  if (!entry) return '';
  if (entry.layer !== undefined && entry.layer !== null && entry.layer !== '') return entry.layer;
  return tagsOf(entry).layer || '';
}

export function entryDomain(entry) {
  return (entry && (entry.domain || entry.sceneDomain)) || '';
}

export function includesValue(value, expected) {
  return asArray(value).map(String).includes(String(expected));
}
