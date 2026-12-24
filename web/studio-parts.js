// The canvas's other hands: the words of a game, the seconds things happen at, and the files it is made of.
// Each is the same shape: what the game has, what the person changed, and a way back. The canvas owns the
// draft (c.draft); these draw it and change it, and call c.commit() when a change is finished.

const norm = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();

export function wordsPanel(c) {
  const { h } = c;
  const all = c.texts();
  const seen = c.seen().map(norm);
  const now = (s) => c.draft.tunes[s.id]?.value ?? s.value;
  const shows = (s) => [s.value, now(s)].some((v) => { const n = norm(v); return seen.some((x) => x === n || (n.length > 2 && x.includes(n)) || (x.length > 5 && n.includes(x))); });
  const row = (s) => {
    const box = h('textarea', { rows: 1, value: now(s), spellcheck: true, 'aria-label': `words: ${s.value}` });
    const back = h('button', { class: 'ib text st-back', title: `the game says: ${s.value}`, onclick: () => ((box.value = s.value), put(), c.commit()) }, 'put back');
    const put = () => (c.setTune(s.id, box.value), (back.hidden = !c.draft.tunes[s.id]), grow());
    const grow = () => ((box.style.height = '0'), (box.style.height = `${box.scrollHeight + 2}px`));
    back.hidden = !c.draft.tunes[s.id];
    box.addEventListener('input', put);
    box.addEventListener('change', c.commit);
    requestAnimationFrame(grow);
    const el = h('div', { class: 'st-word', title: `${s.file}, line ${s.line}` }, box, back);
    el.dataset.id = s.id;
    return el;
  };
  const on = all.filter(shows);
  const off = all.filter((s) => !on.includes(s));
  const rest = h('details', { open: !on.length }, h('summary', {}, on.length ? 'words not on screen right now' : 'every word found', h('small', {}, ` ${off.length}`)));
  const fill = () => rest.children.length < 2 && rest.append(h('div', {}, off.map(row)));
  rest.addEventListener('toggle', () => rest.open && fill());
  if (rest.open) fill();
  return [
    on.length ? [h('h3', {}, 'on screen now'), on.map(row)] : null,
    off.length ? h('section', { class: 'st-file' }, rest) : null,
    all.length ? null : h('p', { class: 'dim' }, 'no words found yet. words painted into a picture are part of that picture: change the file instead.'),
  ];
}

// ---------- the files a game is made of ----------

const LOOKS = [
  ['hue', 'color shift', -180, 180, 0],
  ['color', 'how colorful', 0, 200, 100],
  ['light', 'brightness', 20, 200, 100],
  ['contrast', 'contrast', 20, 200, 100],
];
const typeFor = (rel) => (/\.jpe?g$/i.test(rel) ? 'image/jpeg' : /\.webp$/i.test(rel) ? 'image/webp' : 'image/png');

export function filesPanel(c) {
  const { h, icon } = c;
  const list = c.assets();
  if (c.file && list.some((a) => a.file === c.file)) return oneFile(c, list.find((a) => a.file === c.file));
  const groups = [['picture', 'pictures'], ['model', '3d models'], ['sound', 'sounds'], ['video', 'videos']];
  return [
    list.length ? null : h('p', { class: 'dim' }, 'files show up here as the game loads them.'),
    groups.map(([kind, title]) => {
      const some = list.filter((a) => a.kind === kind);
      if (!some.length) return null;
      return [
        h('h3', {}, title),
        h('div', { class: kind === 'picture' ? 'st-files' : 'st-list' }, some.map((a) => {
          const on = Boolean(c.draft.swaps[a.file]);
          const go = () => ((c.file = a.file), c.redraw());
          return kind === 'picture'
            ? h('button', { class: `st-pic${on ? ' has' : ''}`, title: a.file, onclick: go }, h('img', { src: c.assetUrl(a.file, c.draft.swaps[a.file]?.id), alt: a.file, loading: 'lazy' }))
            : h('button', { class: 'st-row1', title: a.file, onclick: go }, icon(kind === 'model' ? '3d' : kind === 'sound' ? 'music' : 'video', 18), h('span', {}, a.file.split('/').pop()), on ? h('i', { class: 'dot' }) : null);
        })),
      ];
    }),
  ];
}

function oneFile(c, a) {
  const { h } = c;
  const rel = a.file;
  const cur = () => c.draft.swaps[rel];
  const say = h('p', { class: 'dim', role: 'status' });
  const tell = (w) => (say.textContent = w || '');
  const url = (which) => c.assetUrl(rel, which);
  const show = h('div', { class: 'st-show' });
  const draw = () => {
    const src = url(cur()?.id);
    show.replaceChildren(a.kind === 'picture' ? h('img', { src, alt: '' }) : a.kind === 'sound' ? h('audio', { src, controls: true }) : a.kind === 'video' ? h('video', { src, controls: true }) : h('p', { class: 'dim' }, cur() ? `now: ${cur().name || 'your model'}` : 'a 3d model. the change shows in the game.'));
  };
  draw();
  const done = (swap) => {
    if (swap) c.draft.swaps[rel] = swap;
    else delete c.draft.swaps[rel];
    c.commit();
    c.again();
    c.redraw();
  };
  const bytesOf = async (which) => {
    const r = await fetch(url(which));
    if (!r.ok) throw new Error('that file could not be read.');
    return r.blob();
  };
  // a picture is put in the box the old one had, so nothing in the game shifts; its look is baked in
  async function bake(blob, look) {
    const own = await createImageBitmap(await bytesOf('own'));
    const pic = await createImageBitmap(blob);
    const el = h('canvas', { width: own.width, height: own.height });
    const x = el.getContext('2d');
    const type = typeFor(rel);
    const k = type === 'image/jpeg' ? Math.max(own.width / pic.width, own.height / pic.height) : Math.min(own.width / pic.width, own.height / pic.height);
    x.filter = `hue-rotate(${look.hue ?? 0}deg) saturate(${look.color ?? 100}%) brightness(${look.light ?? 100}%) contrast(${look.contrast ?? 100}%)`;
    x.translate(own.width / 2, own.height / 2);
    if (look.flip) x.scale(-1, 1);
    x.drawImage(pic, (-pic.width * k) / 2, (-pic.height * k) / 2, pic.width * k, pic.height * k);
    return new Promise((ok) => el.toBlob(ok, type, 0.95));
  }
  async function take(get, name) {
    tell('putting it in…');
    try {
      let blob = await get();
      let base = null;
      if (a.kind === 'picture') {
        const kept = await c.bring(rel, blob, name);
        if (!kept.ok) return tell(kept.error);
        base = kept.id;
        blob = await bake(blob, {});
      }
      const r = await c.bring(rel, blob, name);
      if (!r.ok) return tell(r.error);
      done({ id: r.id, name, ...(base ? { base } : {}) });
    } catch (e) {
      tell(e.name === 'InvalidStateError' ? 'that picture could not be read.' : e.message);
    }
  }
  const pick = h('input', { type: 'file', hidden: true, accept: a.kind === 'picture' ? 'image/*' : `.${rel.split('.').pop()}` });
  pick.addEventListener('change', () => pick.files[0] && take(async () => pick.files[0], pick.files[0].name));
  const takes = h('div', { class: 'st-files' });
  const more = h('button', { class: 'ib text', onclick: async () => {
    more.disabled = true;
    tell('looking through what this project made…');
    const l = (await c.takes(a.kind)).filter((m) => a.kind === 'picture' || m.name.split('.').pop() === rel.split('.').pop());
    more.disabled = false;
    tell(l.length ? '' : 'this project has made none of these yet.');
    takes.replaceChildren(...l.slice(0, 80).map((m) => h('button', { class: 'st-pic', title: m.name, onclick: () => take(async () => { const r = await fetch(m.src); if (!r.ok) throw new Error('that one could not be fetched.'); return r.blob(); }, m.name) }, a.kind === 'picture' ? h('img', { src: m.src, alt: m.name, loading: 'lazy' }) : h('span', {}, m.name))));
  } }, 'pick one you already made');
  let look = { ...(cur()?.look || {}) };
  let busy = null;
  const relook = async () => {
    if (busy) return (busy = 'again');
    busy = 'on';
    try {
      const base = cur()?.base;
      const plain = LOOKS.every(([k, , , , d]) => (look[k] ?? d) === d) && !look.flip;
      if (plain && !base) return done(null);
      const r = await c.bring(rel, await bake(await bytesOf(base || 'own'), look), cur()?.name || '');
      if (!r.ok) return tell(r.error);
      const again = busy === 'again';
      busy = null;
      if (again) return relook();
      done({ id: r.id, name: cur()?.name || 'recolored', look: { ...look }, ...(base ? { base } : {}) });
    } catch (e) {
      tell(e.message);
    } finally {
      busy = null;
    }
  };
  return [
    h('div', { class: 'st-name' }, h('b', {}, rel.split('/').pop().replace(/\.\w+$/, '').replace(/[-_]+/g, ' ')), h('button', { class: 'ib text', onclick: () => ((c.file = null), c.redraw()) }, 'all files')),
    h('small', { class: 'dim' }, rel),
    show,
    h('div', { class: 'st-steps' }, h('button', { class: 'ib text', onclick: () => pick.click() }, 'use one from this pc'), c.canTake ? more : null, cur() ? h('button', { class: 'ib text', onclick: () => done(null) }, 'back to the game’s own') : null, pick),
    say,
    takes,
    a.kind === 'picture'
      ? h('details', { class: 'st-look', open: Boolean(cur()?.look) }, h('summary', {}, 'change its look'),
          LOOKS.map(([k, label, min, max, d]) => {
            const r = h('input', { type: 'range', min, max, step: 1, value: look[k] ?? d, 'aria-label': label });
            r.addEventListener('input', () => {
              look[k] = Number(r.value);
              const img = show.querySelector('img');
              // shown at once; the picture itself is made when the hand lets go
              if (img && !cur()?.look) img.style.filter = `hue-rotate(${look.hue ?? 0}deg) saturate(${look.color ?? 100}%) brightness(${look.light ?? 100}%) contrast(${look.contrast ?? 100}%)`;
            });
            r.addEventListener('change', relook);
            return h('div', { class: 'ctl' }, h('span', { class: 'lab' }, label), r);
          }),
          h('button', { class: 'ib text', onclick: () => ((look.flip = look.flip ? 0 : 1), relook()) }, 'flip left and right'))
      : null,
  ];
}

// ---------- when things happen ----------

const TIGHT = 0.12; // two presses closer than this are refused by playmcp's own rules
const mmss = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

export function mountTimes(c) {
  const { h } = c;
  let which = null; // "file|list"
  let sel = null; // key of the chosen one
  let span = 12; // seconds across
  let left = 0;
  let follow = true;
  let drag = null;
  let snap = c.store.get('stage:snap', true);
  const el = h('canvas', { class: 'st-times', tabIndex: 0, 'aria-label': 'when things happen: drag one to move it' });
  const x = el.getContext('2d');

  const lists = () => c.data().flatMap((d) => d.lists.map((l) => ({ id: `${d.file}|${l.name}`, file: d.file, beats: d.beats, ...l })));
  const beatsOf = () => c.data().map((d) => d.beats).sort((a, b) => b.length - a.length)[0] || [];
  const list = () => {
    const all = lists();
    return all.find((l) => l.id === which) || all.find((l) => l.kind === 'presses') || all[0] || null;
  };
  const opsOf = (id) => c.draft.times[id] || { moved: {}, gone: {}, added: [] };
  function edit(id, fn) {
    const o = JSON.parse(JSON.stringify(opsOf(id)));
    fn(o);
    if (Object.keys(o.moved).length || Object.keys(o.gone).length || o.added.length) c.draft.times[id] = o;
    else delete c.draft.times[id];
    c.stale();
  }
  // the list as it will be: what the file has, with the person's changes on it
  function items(l) {
    const o = opsOf(l.id);
    return [
      ...l.items.filter((i) => o.gone[i.i] === undefined).map((i) => ({ ...i, key: `m${i.i}`, was: i.t, ...(o.moved[i.i] ? { t: o.moved[i.i].t, lane: o.moved[i.i].lane ?? i.lane, ...(i.end === undefined ? {} : { end: i.end + o.moved[i.i].t - i.t }), mine: true } : {}) })),
      ...o.added.map((a, n) => ({ ...l.items[a.like], end: undefined, t: a.t, lane: a.lane ?? l.items[a.like]?.lane, key: `a${n}`, mine: true })),
    ].sort((a, b) => a.t - b.t);
  }
  const chosen = () => { const l = list(); return l && items(l).find((i) => i.key === sel); };
  function place(it, t, lane) {
    const l = list();
    // a chapter stays between its neighbors, and the first one starts the song
    if (l.kind === 'chapters') {
      const all = items(l);
      const at = all.findIndex((i) => i.key === it.key);
      if (!at) return;
      t = Math.max(all[at - 1].t + 0.5, Math.min((all[at + 1]?.t ?? Infinity) - 0.5, t));
    }
    t = Math.round(Math.max(0, t) * 1e4) / 1e4;
    edit(l.id, (o) => {
      if (it.key[0] === 'a') return Object.assign(o.added[Number(it.key.slice(1))], { t }, lane === undefined ? {} : { lane });
      const i = Number(it.key.slice(1));
      const own = l.items.find((z) => z.i === i);
      const to = lane ?? o.moved[i]?.lane;
      if (t === own.t && (to === undefined || to === own.lane)) delete o.moved[i];
      else o.moved[i] = { was: own.t, t, ...(to === undefined || to === own.lane ? {} : { lane: to }) };
    });
  }
  function remove(it) {
    const l = list();
    const all = items(l);
    if (all.length < 2 || (l.kind === 'chapters' && all[0].key === it.key)) return;
    edit(l.id, (o) => {
      if (it.key[0] === 'a') return void o.added.splice(Number(it.key.slice(1)), 1);
      const i = Number(it.key.slice(1));
      delete o.moved[i];
      o.gone[i] = l.items.find((z) => z.i === i).t;
    });
    sel = null;
    c.commit();
    c.redraw();
  }
  function add(t, lane) {
    const l = list();
    const like = l.items.filter((i) => i.end === undefined).reduce((a, b) => (!a || Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a), null) || l.items[0];
    edit(l.id, (o) => o.added.push({ like: like.i, was: like.t, t: Math.round(Math.max(0, t) * 1e4) / 1e4, ...(lane === undefined || like.lane === undefined ? {} : { lane }) }));
    sel = `a${opsOf(l.id).added.length - 1}`;
    c.commit();
    c.redraw();
  }
  const near = (t, free) => {
    if (!snap || free) return t;
    const b = beatsOf();
    let i = b.findIndex((v) => v > t);
    if (i < 1) return t;
    const step = (b[i] - b[i - 1]) / 4;
    return b[i - 1] + Math.round((t - b[i - 1]) / step) * step;
  };

  // ---- drawing ----
  const lanesOf = (l) => [...new Set(l.items.map((i) => i.lane ?? 0))].sort((a, b) => a - b);
  let geo = null;
  function draw() {
    const l = list();
    const w = el.clientWidth;
    const ht = el.clientHeight;
    if (!w || !l) return;
    const r = devicePixelRatio || 1;
    if (el.width !== Math.round(w * r) || el.height !== Math.round(ht * r)) ((el.width = Math.round(w * r)), (el.height = Math.round(ht * r)));
    const css = getComputedStyle(document.documentElement);
    const ink = (n) => css.getPropertyValue(n).trim();
    const t = c.now();
    if (!drag && follow) left = Math.max(0, t - span * 0.25);
    const X = (s) => ((s - left) / span) * w;
    const lanes = lanesOf(l);
    const top = 22;
    const tall = (ht - top - 6) / lanes.length;
    geo = { X, top, tall, lanes, w };
    x.setTransform(r, 0, 0, r, 0, 0);
    x.fillStyle = ink('--bg2');
    x.fillRect(0, 0, w, ht);
    x.fillStyle = ink('--line');
    const b = beatsOf();
    if (span < 40) for (const v of b) if (v >= left && v <= left + span) x.fillRect(X(v), top, 1, ht);
    x.font = `11px ${ink('--num')}`;
    x.fillStyle = ink('--dim');
    const step = [0.5, 1, 2, 5, 10, 20, 30, 60].find((s) => (s / span) * w > 60) || 120;
    for (let s = Math.ceil(left / step) * step; s < left + span; s += step) x.fillText(`${Math.floor(s / 60)}:${String(+(s % 60).toFixed(1)).padStart(2, '0')}`, X(s) + 3, 13);
    const all = items(l);
    all.forEach((i, n) => {
      if (Math.max(i.t, i.end || 0) < left - 1 || i.t > left + span) return;
      const y = top + lanes.indexOf(i.lane ?? 0) * tall;
      const on = i.key === sel;
      x.fillStyle = on ? ink('--red') : i.mine ? ink('--text') : ink('--dim');
      if (l.kind === 'chapters') {
        x.fillRect(X(i.t), top, 2, ht);
        x.fillText(i.label || `part ${n + 1}`, X(i.t) + 7, top + 16);
        return;
      }
      const long = i.end > i.t ? Math.max(6, X(i.end) - X(i.t)) : 6;
      x.beginPath();
      x.roundRect(X(i.t) - 3, y + 4, long, Math.max(6, tall - 8), 2);
      x.fill();
      if (i.mine && !on) (x.fillStyle = ink('--red')), x.fillRect(X(i.t) - 3, y + 1, 6, 2);
    });
    x.fillStyle = ink('--red');
    x.fillRect(X(t), 0, 1.5, ht);
  }
  const hit = (px, py) => {
    const l = list();
    if (!geo || !l) return null;
    let best = null;
    let far = 9;
    for (const i of items(l)) {
      const d = Math.abs(geo.X(i.t) - px);
      const row = geo.top + geo.lanes.indexOf(i.lane ?? 0) * geo.tall;
      if (l.kind !== 'chapters' && (py < row || py > row + geo.tall)) continue;
      if (d < far) ((far = d), (best = i));
    }
    return best;
  };
  const at = (e) => { const b = el.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const secs = (px) => left + (px / geo.w) * span;
  const laneAt = (py) => geo.lanes[Math.max(0, Math.min(geo.lanes.length - 1, Math.floor((py - geo.top) / geo.tall)))];
  el.addEventListener('pointerdown', (e) => {
    if (e.button || !geo) return;
    el.focus({ preventScroll: true });
    el.setPointerCapture(e.pointerId);
    const [px, py] = at(e);
    const it = py > geo.top ? hit(px, py) : null;
    follow = false;
    if (sel !== (it?.key || null)) ((sel = it?.key || null), c.redraw());
    drag = it ? { it, off: secs(px) - it.t, px, moved: false } : { pan: left, px, rule: py <= geo.top };
  });
  el.addEventListener('pointermove', (e) => {
    if (!geo) return;
    const [px, py] = at(e);
    if (!drag) return void (el.style.cursor = py <= geo.top ? 'pointer' : hit(px, py) ? 'ew-resize' : 'grab');
    if (!drag.moved && Math.abs(px - drag.px) < 3 && (!drag.it || laneAt(py) === (drag.it.lane ?? 0))) return;
    drag.moved = true;
    if (drag.it) {
      const lane = geo.lanes.length > 1 ? laneAt(py) : undefined;
      place(drag.it, near(secs(px) - drag.off, e.altKey), lane);
      c.fresh();
    } else if (!drag.rule) left = Math.max(0, drag.pan - ((px - drag.px) / geo.w) * span);
    else c.seek(Math.max(0, secs(px)));
  });
  const up = (e) => {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.it && d.moved) return c.commit(), c.redraw();
    if (d.rule && !d.moved) c.seek(Math.max(0, secs(at(e)[0])));
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('dblclick', (e) => {
    const [px, py] = at(e);
    if (list().kind === 'presses' && py > geo.top && !hit(px, py)) add(near(secs(px), e.altKey), laneAt(py));
  });
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    follow = false;
    const [px] = at(e);
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return void (left = Math.max(0, left + ((e.deltaX || e.deltaY) / 600) * span));
    const s = secs(px);
    span = Math.max(1.5, Math.min(600, span * (e.deltaY > 0 ? 1.2 : 1 / 1.2)));
    left = Math.max(0, s - (px / geo.w) * span);
  }, { passive: false });
  el.addEventListener('keydown', (e) => {
    const it = chosen();
    if (!it) return;
    const by = { ArrowLeft: -0.01, ArrowRight: 0.01 }[e.key];
    if (by) (place(it, it.t + by * (e.shiftKey ? 10 : 1)), c.commit(), c.redraw());
    else if (e.key === 'Delete' || e.key === 'Backspace') remove(it);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  function panel() {
    const all = lists();
    const l = list();
    if (!l) return [h('p', { class: 'dim' }, 'this game keeps its presses and chapters inside its code, so they cannot be moved here yet. ask your ai to keep them in chart.json and song.json, the files playmcp itself uses.')];
    const it = chosen();
    const now = items(l);
    const near2 = l.kind === 'presses' ? now.filter((i, n) => n && i.t - now[n - 1].t > 1e-4 && i.t - now[n - 1].t < TIGHT).length : 0;
    const o = opsOf(l.id);
    const n = Object.keys(o.moved).length + Object.keys(o.gone).length + o.added.length;
    const name = (z) => (z.kind === 'chapters' ? 'chapters' : /^targets?$/.test(z.name) ? 'presses' : z.name || z.file);
    const sw = h('input', { type: 'checkbox', checked: snap, onchange: (e) => ((snap = e.target.checked), c.store.set('stage:snap', snap)) });
    return [
      all.length > 1 ? h('div', { class: 'seg st-which' }, all.map((z) => h('button', { class: z.id === l.id ? 'on' : '', title: z.file, onclick: () => ((which = z.id), (sel = null), c.redraw()) }, name(z)))) : null,
      it
        ? [
            h('div', { class: 'st-name' }, h('b', {}, l.kind === 'chapters' ? it.label || 'chapter' : 'one press'), h('button', { class: 'ib text', onclick: () => ((sel = null), c.redraw()) }, 'let go')),
            c.slide({ label: 'second', min: Math.max(0, it.t - 2), max: it.t + 2, step: 0.01, lo: 0, get: () => chosen()?.t ?? 0, set: (v) => chosen() && place(chosen(), v) }),
            h('div', { class: 'st-steps' },
              h('button', { class: 'ib text', onclick: () => c.seek(Math.max(0, chosen().t - 2)) }, 'hear it'),
              l.kind === 'chapters' && now[0].key === it.key ? null : h('button', { class: 'ib text', onclick: () => remove(chosen()) }, l.kind === 'chapters' ? 'join it to the one before' : 'remove it'),
              it.key[0] === 'm' && o.moved[it.i] ? h('button', { class: 'ib text', onclick: () => (edit(l.id, (q) => delete q.moved[it.i]), c.commit(), c.redraw()) }, 'back to where it was') : null),
          ]
        : h('p', { class: 'dim' }, l.kind === 'chapters' ? 'drag a line under the game to change where a chapter starts.' : 'drag a press under the game to move it. double click an empty spot to add one. scroll to zoom.'),
      l.kind === 'presses' ? h('div', { class: 'st-steps' }, h('button', { class: 'ib text', onclick: () => add(near(c.now()), it?.lane) }, 'add one at the red line')) : null,
      beatsOf().length ? h('label', { class: 'st-check' }, sw, 'stick to the beat (hold alt to move freely)') : null,
      h('p', { class: 'dim' }, `${now.length} ${l.kind === 'chapters' ? 'chapters' : 'presses'}${near2 ? `. ${near2} ${near2 === 1 ? 'is' : 'are'} closer than ${TIGHT * 1000} thousandths of a second to the one before, which playmcp's checks refuse` : ''}.`),
      n ? [h('h3', {}, `changed by you (${n})`), h('button', { class: 'ib text', onclick: () => (delete c.draft.times[l.id], (sel = null), c.stale(), c.commit(), c.redraw()) }, 'put them all back')] : null,
    ];
  }
  const about = () => { const it = chosen(); const l = list(); return it && l ? `${l.kind === 'chapters' ? `the chapter "${it.label || ''}"` : 'the press'} at second ${it.t} (${mmss(it.t)}) in ${l.file}` : null; };
  return { el, draw, panel, about, play: () => (follow = true), any: () => lists().length > 0 };
}
