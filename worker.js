importScripts('typechart.js');

const T = ALL_TYPES.length;

function scoreOf(e) {
  if (e > 2) return -3;
  if (e > 1) return -2;
  if (e === 1) return 0;
  if (e > 0.25) return 2;
  return 3;
}

self.onmessage = e => {
  const { size, pool, pinned, required, limit, threshold = 0 } = e.data;
  const n = pool.length;

  const eff = new Float32Array(n * T);
  const pts = new Int8Array(n * T);
  for (let i = 0; i < n; i++) {
    for (let t = 0; t < T; t++) {
      const v = getEffectiveness(ALL_TYPES[t], pool[i].types, pool[i].immune, pool[i].resist, pool[i].weak);
      eff[i * T + t] = v;
      pts[i * T + t] = scoreOf(v);
    }
  }
  const dex = pool.map(p => p.dex);

  const reqIdx = required.map(t => ALL_TYPES.indexOf(t));
  const reqFull = (1 << reqIdx.length) - 1;
  const mask = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < reqIdx.length; k++) {
      if (eff[i * T + reqIdx[k]] < 1) mask[i] |= 1 << k;
    }
  }

  const pinSet = new Set(pinned);
  const free = [];
  for (let i = 0; i < n; i++) if (!pinSet.has(i)) free.push(i);
  const m = free.length;

  if (size === 3) {
    if (pinned.length !== 2) {
      self.postMessage({ type: 'done', total: 0, results: [] });
      return;
    }
    const [p0, p1] = pinned;
    const passed = [];
    for (let i = 0; i < m; i++) {
      const c = free[i];
      if (dex[p0] === dex[p1] || dex[p0] === dex[c] || dex[p1] === dex[c]) continue;
      if ((mask[p0] | mask[p1] | mask[c]) !== reqFull) continue;
      let min = Infinity, total = 0, penalty = 0, ok = true;
      for (let t = 0; t < T; t++) {
        const s = pts[p0 * T + t] + pts[p1 * T + t] + pts[c * T + t];
        if (s < threshold) { ok = false; break; }
        if (s < min) min = s;
        total += s;
        if (s <= 0) penalty += 1 - s;
      }
      if (ok) passed.push({ members: [p0, p1, c], min, total, penalty });
    }

    const results = passed.map(r => {
      const scores = [];
      for (let t = 0; t < T; t++) {
        const per = r.members.map(x => pts[x * T + t]);
        scores.push({ type: ALL_TYPES[t], score: per[0] + per[1] + per[2], per });
      }
      return { trio: true, members: r.members, minScore: r.min, totalScore: r.total, penalty: r.penalty, scores };
    });
    self.postMessage({ type: 'done', total: passed.length, results });
    return;
  }

  const buckets = new Map();
  let total = 0;
  const need = size - pinned.length;

  function consider(a, b) {
    if (dex[a] === dex[b]) return;
    if ((mask[a] | mask[b]) !== reqFull) return;

    const oa = a * T, ob = b * T;
    let weak = 0, even = 0, cover = 0;
    for (let t = 0; t < T; t++) {
      const e1 = eff[oa + t], e2 = eff[ob + t];
      if (e1 > 1) {
        if (e2 > 1) return;
        if (e2 === 1) weak++; else cover++;
      } else if (e2 > 1) {
        if (e1 === 1) weak++; else cover++;
      } else if (e1 === 1 && e2 === 1) {
        even++;
      }
    }

    total++;
    const key = weak * 1024 + even * 32 + cover;
    let bucket = buckets.get(key);
    if (!bucket) { bucket = []; buckets.set(key, bucket); }
    if (bucket.length < limit * 2) bucket.push(a, b);
  }

  const [p0] = pinned;
  if (need === 2) {
    for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) consider(free[i], free[j]);
  } else {
    for (let i = 0; i < m; i++) consider(p0, free[i]);
  }

  function detail(a, b) {
    const members = [a, b];
    const weaks = [], evens = [], covers = [];
    for (let t = 0; t < T; t++) {
      const es = members.map(x => eff[x * T + t]);
      const s = es.filter(x => x > 1).length;
      const nNeutral = es.filter(x => x === 1).length;
      if (s === 1) {
        if (nNeutral >= 1) weaks.push({ atk: ALL_TYPES[t], victim: members[es.findIndex(x => x > 1)] });
        else covers.push(ALL_TYPES[t]);
      } else if (s === 0 && nNeutral === members.length) {
        evens.push(ALL_TYPES[t]);
      }
    }
    return {
      members,
      weakCount: weaks.length, evenCount: evens.length, coverCount: covers.length,
      weaks, evens, covers,
    };
  }

  const keys = [...buckets.keys()].sort((x, y) => x - y);
  const results = [];
  outer: for (const key of keys) {
    const arr = buckets.get(key);
    for (let i = 0; i < arr.length; i += 2) {
      results.push(detail(arr[i], arr[i + 1]));
      if (results.length >= limit) break outer;
    }
  }

  self.postMessage({ type: 'done', total, results });
};
