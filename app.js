const MODE_SIZE = { pair: 2, trio: 3 };
const RESULT_LIMIT = 300;
const TRIO_RESULT_LIMIT = 2000;

const state = {
  mode: 'pair',
  pinned: [],
  required: new Set(),
  threshold: -3,
  sort: 'penalty',
};

let worker = null;
let lastRun = null;

const $ = id => document.getElementById(id);

function h(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createTypeChip(type) {
  const chip = h('span', 'type-chip', type);
  chip.style.background = TYPE_COLORS[type];
  return chip;
}

function createSprite(p) {
  const img = document.createElement('img');
  img.className = 'sprite';
  img.src = BULBA_SPRITE_URL(p.dex, p.slug);
  img.alt = p.name;
  img.referrerPolicy = 'no-referrer';
  img.loading = 'lazy';
  img.draggable = false;
  img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
  return img;
}

function makeEntry(p, ability, label) {
  const fx = ability ? ABILITY_EFFECTS[ability] : null;
  return {
    slug: p.slug,
    dex: p.dex,
    name: p.name,
    label,
    types: p.types,
    ability,
    immune: (fx && fx.immune) || [],
    resist: (fx && fx.resist) || [],
    weak: (fx && fx.weak) || [],
  };
}

function buildPool() {
  const pool = [];
  for (const p of PARTY_POKEMON_DB) {
    const effective = p.abilities.filter(a => ABILITY_EFFECTS[a.name]);
    if (effective.length === 0) {
      pool.push(makeEntry(p, null, p.name));
      continue;
    }
    for (const a of effective) {
      pool.push(makeEntry(p, a.name, `${p.name}(${a.name})`));
    }
    const hasOther = p.abilities.some(a => !ABILITY_EFFECTS[a.name]);
    if (hasOther) {
      pool.push(makeEntry(p, null, `${p.name}(その他の特性)`));
    }
  }
  return pool;
}

function pinLimit() {
  return MODE_SIZE[state.mode] - 1;
}

function createPicker(input, list, getItems, onPick) {
  let current = [];
  let active = 0;

  const markActive = () => {
    [...list.children].forEach((li, i) => li.classList.toggle('active', i === active));
  };

  const close = () => { list.hidden = true; };

  const choose = item => {
    onPick(item);
    input.value = '';
    close();
  };

  const render = () => {
    const matcher = buildSearchMatcher(input.value);
    list.replaceChildren();
    current = matcher ? getItems().filter(it => matcher(it.label)).slice(0, 12) : [];
    if (current.length === 0) { close(); return; }
    active = 0;
    current.forEach(it => {
      const li = h('li');
      li.appendChild(createSprite(it));
      li.appendChild(h('span', 'name', it.label));
      it.types.forEach(t => li.appendChild(createTypeChip(t)));
      li.addEventListener('mousedown', ev => { ev.preventDefault(); choose(it); });
      list.appendChild(li);
    });
    markActive();
    list.hidden = false;
  };

  input.addEventListener('input', render);
  input.addEventListener('focus', render);
  input.addEventListener('blur', close);
  input.addEventListener('keydown', ev => {
    if (ev.isComposing || list.hidden) return;
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      active = Math.min(active + 1, current.length - 1);
      markActive();
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      active = Math.max(active - 1, 0);
      markActive();
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      if (current[active]) choose(current[active]);
    } else if (ev.key === 'Escape') {
      close();
    }
  });
}

function renderTags(container, items, onRemove) {
  container.replaceChildren();
  for (const it of items) {
    const tag = h('span', 'tag');
    const p = PARTY_POKEMON_BY_SLUG[it.slug];
    if (p) tag.appendChild(createSprite(p));
    tag.appendChild(h('span', null, it.label));
    const btn = h('button', 'tag-remove', '×');
    btn.type = 'button';
    btn.setAttribute('aria-label', `${it.label}を外す`);
    btn.addEventListener('click', () => onRemove(it));
    tag.appendChild(btn);
    container.appendChild(tag);
  }
}

function renderPinned() {
  const limit = pinLimit();
  state.pinned = state.pinned.slice(0, limit);
  renderTags($('pinnedTags'), state.pinned, it => {
    state.pinned = state.pinned.filter(x => x !== it);
    renderPinned();
  });
  $('pinnedHint').textContent = `${state.pinned.length} / ${limit}`;
  const input = $('pinnedInput');
  input.disabled = state.pinned.length >= limit;
  input.placeholder = input.disabled ? '上限に達しています' : '名前で検索（ローマ字可）';
}

function renderThreshold() {
  $('thresholdField').hidden = state.mode !== 'trio';
  $('sortField').hidden = state.mode !== 'trio';
  $('thresholdValue').textContent = String(state.threshold);
}

function renderTypeToggles() {
  const box = $('typeToggles');
  box.replaceChildren();
  for (const t of ALL_TYPES) {
    const btn = h('button', 'type-toggle', t);
    btn.type = 'button';
    btn.style.background = TYPE_COLORS[t];
    btn.setAttribute('aria-pressed', 'false');
    btn.addEventListener('click', () => {
      if (state.required.has(t)) state.required.delete(t); else state.required.add(t);
      btn.setAttribute('aria-pressed', String(state.required.has(t)));
    });
    box.appendChild(btn);
  }
}

function createMember(entry) {
  const box = h('div', 'member');
  box.appendChild(createSprite(entry));
  const info = h('div', 'member-info');
  info.appendChild(h('span', 'member-name', entry.name));
  if (entry.ability) info.appendChild(h('span', 'member-ability', `特性: ${entry.ability}`));
  const types = h('div', 'member-types');
  entry.types.forEach(t => types.appendChild(createTypeChip(t)));
  info.appendChild(types);
  box.appendChild(info);
  return box;
}

function createTrioCard(r, rank, pool) {
  const card = h('article', 'result');
  card.appendChild(h('div', 'result-rank', `#${rank}`));

  const members = h('div', 'result-members');
  r.members.forEach(i => members.appendChild(createMember(pool[i])));
  card.appendChild(members);

  const score = h('div', 'result-score');
  const minEl = h('div');
  minEl.append('最低点 ', h('b', null, String(r.minScore)));
  const totalEl = h('div');
  totalEl.append('合計点 ', h('b', null, String(r.totalScore)));
  const penaltyEl = h('div');
  penaltyEl.append('ペナルティ ', h('b', null, String(r.penalty)));
  score.append(minEl, penaltyEl, totalEl);
  card.appendChild(score);

  const details = h('details');
  details.appendChild(h('summary', null, '内訳を見る'));
  const block = h('div', 'detail-block');
  block.appendChild(h('h3', null, 'タイプ別の点数（3匹の合計・低い順）'));
  const row = h('div', 'detail-row');
  [...r.scores].sort((a, b) => a.score - b.score).forEach(sc => {
    const item = h('span', 'hole');
    item.appendChild(createTypeChip(sc.type));
    item.append(`${sc.score > 0 ? '+' : ''}${sc.score}（${sc.per.map(v => (v > 0 ? '+' : '') + v).join(' / ')}）`);
    row.appendChild(item);
  });
  block.appendChild(row);
  details.appendChild(block);
  card.appendChild(details);
  return card;
}

function createResultCard(r, rank, pool) {
  if (r.trio) return createTrioCard(r, rank, pool);
  const card = h('article', 'result');
  card.appendChild(h('div', 'result-rank', `#${rank}`));

  const members = h('div', 'result-members');
  r.members.forEach(i => members.appendChild(createMember(pool[i])));
  card.appendChild(members);

  const score = h('div', 'result-score');
  const weaks = h('div');
  weaks.append('弱点 ', h('b', null, String(r.weakCount)));
  const evens = h('div');
  evens.append('等倍 ', h('b', null, String(r.evenCount)));
  const covers = h('div');
  covers.append('カバー ', h('b', null, String(r.coverCount)));
  score.append(weaks, evens, covers);
  card.appendChild(score);

  const details = h('details');
  details.appendChild(h('summary', null, '内訳を見る'));

  const weakBlock = h('div', 'detail-block');
  weakBlock.appendChild(h('h3', null, '弱点（一方が弱点・他方が等倍になるタイプ）'));
  const weakRow = h('div', 'detail-row');
  if (r.weaks.length === 0) weakRow.textContent = 'なし';
  r.weaks.forEach(n => {
    const item = h('span', 'hole');
    item.appendChild(createTypeChip(n.atk));
    item.append(`→ ${pool[n.victim].label}`);
    weakRow.appendChild(item);
  });
  weakBlock.appendChild(weakRow);
  details.appendChild(weakBlock);

  const evenBlock = h('div', 'detail-block');
  evenBlock.appendChild(h('h3', null, '等倍（全員が等倍で受けるタイプ）'));
  const evenRow = h('div', 'detail-row');
  if (r.evens.length === 0) evenRow.textContent = 'なし';
  r.evens.forEach(t => evenRow.appendChild(createTypeChip(t)));
  evenBlock.appendChild(evenRow);
  details.appendChild(evenBlock);

  const coverBlock = h('div', 'detail-block');
  coverBlock.appendChild(h('h3', null, 'カバーできるタイプ'));
  const coverRow = h('div', 'detail-row');
  if (r.covers.length === 0) coverRow.textContent = 'なし';
  r.covers.forEach(t => coverRow.appendChild(createTypeChip(t)));
  coverBlock.appendChild(coverRow);
  details.appendChild(coverBlock);

  card.appendChild(details);
  return card;
}

function sortTrio(results) {
  const arr = results.slice();
  if (state.sort === 'penalty') {
    arr.sort((x, y) => (y.minScore - x.minScore) || (x.penalty - y.penalty) || (y.totalScore - x.totalScore));
  } else {
    arr.sort((x, y) => (y.minScore - x.minScore) || (y.totalScore - x.totalScore));
  }
  return arr;
}

function renderResults(data, pool) {
  const box = $('results');
  box.replaceChildren();
  if (data.total === 0) {
    $('summary').textContent = '条件を満たす組み合わせはありませんでした';
    return;
  }
  const list = data.results[0].trio ? sortTrio(data.results).slice(0, TRIO_RESULT_LIMIT) : data.results;
  $('summary').textContent = `${data.total.toLocaleString()}通りが条件を満たしました（上位${list.length}件を表示）`;
  const frag = document.createDocumentFragment();
  list.forEach((r, i) => frag.appendChild(createResultCard(r, i + 1, pool)));
  box.appendChild(frag);
}

function setRunning(running) {
  $('runButton').disabled = running;
}

function stopWorker() {
  if (worker) {
    worker.terminate();
    worker = null;
  }
}

function run() {
  const pool = buildPool();
  const size = MODE_SIZE[state.mode];
  const pinned = [];
  for (const pin of state.pinned) {
    let idx = pool.findIndex(e => e.slug === pin.slug && e.ability === pin.ability);
    if (idx < 0) idx = pool.findIndex(e => e.slug === pin.slug);
    if (idx >= 0 && !pinned.includes(idx)) pinned.push(idx);
  }
  if (size === 3 && pinned.length < 2) {
    $('summary').textContent = '3匹モードでは固定ポケモンを2匹選んでください';
    return;
  }
  if (pool.length < size) {
    $('summary').textContent = '候補のポケモンが足りません';
    return;
  }

  stopWorker();
  try {
    worker = new Worker('worker.js');
  } catch (err) {
    $('summary').textContent = 'Workerを起動できませんでした。ローカルサーバー経由で開いてください';
    return;
  }

  setRunning(true);
  lastRun = null;
  $('results').replaceChildren();
  $('summary').textContent = '探索中…';

  worker.onmessage = ev => {
    const msg = ev.data;
    stopWorker();
    setRunning(false);
    lastRun = { data: msg, pool };
    renderResults(msg, pool);
  };
  worker.onerror = () => {
    stopWorker();
    setRunning(false);
    $('summary').textContent = 'Workerの実行中にエラーが発生しました。ローカルサーバー経由で開いてください';
  };

  worker.postMessage({
    size,
    pool,
    pinned,
    required: [...state.required],
    limit: size === 3 ? TRIO_RESULT_LIMIT : RESULT_LIMIT,
    threshold: state.threshold,
  });
}

createPicker(
  $('pinnedInput'),
  $('pinnedSuggest'),
  () => buildPool().filter(e => !state.pinned.some(x => x.slug === e.slug)),
  entry => {
    if (state.pinned.length >= pinLimit()) return;
    state.pinned.push({ slug: entry.slug, ability: entry.ability, label: entry.label });
    renderPinned();
  }
);

document.querySelectorAll('input[name="mode"]').forEach(radio => {
  radio.addEventListener('change', () => {
    state.mode = radio.value;
    renderPinned();
    renderThreshold();
  });
});

$('thresholdSlider').addEventListener('input', ev => {
  state.threshold = Number(ev.target.value);
  renderThreshold();
});

$('runButton').addEventListener('click', run);

document.querySelectorAll('input[name="sort"]').forEach(radio => {
  radio.addEventListener('change', () => {
    state.sort = radio.value;
    if (lastRun && lastRun.data.results.length && lastRun.data.results[0].trio) {
      renderResults(lastRun.data, lastRun.pool);
      $('resultsArea').scrollTop = 0;
      window.scrollTo(0, 0);
    }
  });
});

renderTypeToggles();
renderPinned();
renderThreshold();
