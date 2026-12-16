/**
 * 岗位综合卷抽题纯逻辑（D3）
 * 权重来源：data/v3/dimensions_multi.json 的 positions[].dimensions[].weight
 * 本模块不依赖 DOM / localStorage，便于 Node 测试；页面通过 <script type="module"> 引用。
 */

function clampCount(value) {
  const n = Math.floor(Number(value) || 0);
  return n > 0 ? n : 0;
}

function shuffleCopy(list, random) {
  const arr = list.slice();
  const rnd = typeof random === 'function' ? random : Math.random;
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * 权重配额分配：
 * 1) 题量足够时，每个有题的正权重维度先保 1 题；
 * 2) 其余名额用 D'Hondt 最大均值法：每轮给 weight/(已分配+1) 最大的维度；
 * 3) 题库不足的维度封顶，不再参与后续分配，因此剩余名额自然流向其他维度。
 *
 * 该方法在 20 题时得到 PM_DECOR：2/3/4/1/6/3/1，与权重×20 完全一致；
 * 10 题时为 1/1/2/1/3/1/1。
 */
export function allocateQuota(weights, total, available) {
  const dims = Object.keys(weights || {})
    .filter((dim) => Number(weights[dim]) > 0)
    .sort((a, b) => Number(weights[b]) - Number(weights[a]) || a.localeCompare(b));
  const quota = {};
  const caps = {};
  dims.forEach((dim) => {
    quota[dim] = 0;
    caps[dim] = clampCount(available && available[dim]);
  });

  let remaining = Math.max(0, Math.floor(Number(total) || 0));

  // 保底覆盖：按权重从高到低，每维先给 1 题（题量不足时优先高权重）
  for (const dim of dims) {
    if (remaining <= 0) break;
    if (caps[dim] > 0) {
      quota[dim] = 1;
      remaining -= 1;
    }
  }

  while (remaining > 0) {
    let best = null;
    let bestScore = -1;
    for (const dim of dims) {
      if (quota[dim] >= caps[dim]) continue;
      const score = Number(weights[dim]) / (quota[dim] + 1);
      if (score > bestScore + 1e-12) {
        best = dim;
        bestScore = score;
      }
    }
    if (!best) break; // 全库容量耗尽
    quota[best] += 1;
    remaining -= 1;
  }

  return quota;
}

export function resolveExamDimension(value, available) {
  if (typeof value !== 'string') return '';
  const dim = value.trim().toUpperCase();
  if (!/^(?:DIM|SOFT)-\d+$/.test(dim)) return '';
  if (!available || !Object.prototype.hasOwnProperty.call(available, dim)) return '';
  const pool = available[dim];
  if (!pool || !Array.isArray(pool.questions) || pool.questions.length === 0) return '';
  return dim;
}

/**
 * 按配额从各维度题库随机抽题，并给每题附加 _dim，供计分分维回写。
 * @param {Record<string, number>} weights
 * @param {number} total
 * @param {Record<string, Array>} pools
 * @param {() => number} [random]
 */
export function buildRolePaper(weights, total, pools, random = Math.random) {
  const available = {};
  Object.keys(weights || {}).forEach((dim) => {
    available[dim] = pools && Array.isArray(pools[dim]) ? pools[dim].length : 0;
  });
  const quota = allocateQuota(weights, total, available);
  const questions = [];

  Object.keys(quota).sort().forEach((dim) => {
    const picked = shuffleCopy(pools[dim] || [], random).slice(0, quota[dim]);
    picked.forEach((q) => {
      questions.push({ ...q, _dim: q._dim || dim });
    });
  });

  return { quota, questions };
}
