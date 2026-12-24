// The canvas: your game, running, with its things movable by hand and its numbers on sliders.
// The game sits in a frame at its own address (src/stage.mjs serves it); stage-edit.js inside the
// frame answers this screen's questions. Nothing reaches the game's files until "save" is said yes to.

import { wordsPanel, filesPanel, mountTimes } from '/studio-parts.js';
import { mountPoser } from '/studio-pose.js';

export function mountStage(root, side, { h, icon, api, store, games, signedIn, hosted, stopSong, sendFile, assetUrl, takes }) {
  let alive = true;
  let info = null; // the open game, as the program describes it
  let frame = null;
  let cover = null;
  let origin = '';
  let mode = store.get('stage:mode', 'arrange');
  let shape = store.get('gameshape', 'desktop');
  let tab = store.get('stage:tab', 'things');
  let state = {}; // what the running game last said about itself
  let places = {};
  let tunes = {}; // id -> { value, was }
  let swaps = {}; // file of the game -> the file the person put there
  let times = {}; // "file|list" -> what was moved, taken out and added
  let data = []; // the lists of moments the game has loaded
  let assets = []; // the pictures, sounds and models it has loaded
  let seen = []; // words on its screen
  let locks = {};
  let drift = []; // what was set by hand, and is not that way in the game any more
  let newer = true; // does the program on this pc know words, times, files and locks?
  let files = [];
  let packed = [];
  let missing = [];
  let touched = null; // a file somebody changed since the running game read it
  let frozen = false;
  let heard = 0; // when the game last said anything
  let resume = null; // { t, play }: where to go on after the game was started over
  let asking = false; // the save question is up: it stays until it is answered
  let maybe = false; // a number inside a function was changed: it shows the next time that code runs
  let settings = new Map(); // id -> setting
  let picked = null;
  let pile = []; // everything under the last click, front first
  let things = null; // not asked yet
  let find = '';
  let bot = false;
  let stale = false; // a number was changed that the running game has already used
  let trouble = '';
  const past = [];
  const ahead = [];
  const timers = [];
  const waiting = new Map();
  let asked = 0;

  const el = (s) => root.querySelector(s);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const later = (fn, ms) => timers.push(setInterval(fn, ms));

  // ---------- talking with the game in the frame ----------
  const send = (m) => frame?.contentWindow?.postMessage({ stage: 1, ...m }, origin);
  const cmd = (m) => frame?.contentWindow?.postMessage({ playmcp: 1, ...m }, origin);
  function ask(m) {
    const id = ++asked;
    return new Promise((ok) => {
      const t = setTimeout(() => (waiting.delete(id), ok(null)), 4000);
      waiting.set(id, (r) => (clearTimeout(t), waiting.delete(id), ok(r)));
      send({ ...m, id });
    });
  }
  function hear(e) {
    if (!frame || e.source !== frame.contentWindow || e.origin !== origin || !e.data) return;
    const d = e.data;
    if (d.stage !== 1) return;
    heard = performance.now();
    if (frozen) ((frozen = false), drawHint());
    if (d.re) return waiting.get(d.re)?.(d);
    if (d.is === 'hello') {
      send({ do: 'places', places });
      if (picked) send({ do: 'watch', key: picked.key });
      poser?.again();
      if (bot) setTimeout(() => cmd({ cmd: 'bot', on: true }), 600);
      setTimeout(readTunes, 700);
    } else if (d.is === 'pose') poser?.hear(d);
    else if (d.is === 'box') drawBox(d.key === picked?.key ? d.quad : null);
    else if (d.is === 'state') {
      const was = state;
      state = d;
      goOn();
      drawClock();
      if (was.tunes !== d.tunes) readTunes();
      if (!was.pictures !== !d.pictures || !was.solid !== !d.solid) drawHint();
    } else if (d.is === 'error') {
      trouble = `the game reported a problem: ${d.text}${d.file ? ` (${d.file}, line ${d.line})` : ''}`;
      drawHint();
    }
  }
  addEventListener('message', hear);

  // ---------- changes, and stepping back through them ----------
  let shot = { places: {}, tunes: {}, swaps: {}, times: {} };
  function commit() {
    const now = clone({ places, tunes, swaps, times });
    if (same(now, shot)) return;
    past.push(shot);
    if (past.length > 200) past.shift();
    ahead.length = 0;
    shot = now;
    said = '';
    asking = false;
    keep();
    drawFoot();
    drawLists();
  }
  // one at a time, and always the newest: a draft is on the disk before the hand is off the mouse for long
  let keeping = null;
  let again = false;
  function keep() {
    if (keeping) return (again = true), keeping;
    return (keeping = (async () => {
      let r;
      do {
        again = false;
        r = await api('/api/stage/draft', { open: info.openId, seen: info.draftRev, places, tunes, swaps, times });
        if (r.ok) info.draftRev = r.draftRev;
      } while (again && r.ok);
      keeping = null;
      if (!r.ok && alive) refused(r);
      return r;
    })());
  }
  // another window has this game, or another one
  function refused(r) {
    if (r.newer) {
      return stopped('this game is open in another window too, and it was changed there. here you can go on from what that window did.', 'go on from there', async () => (take(await api('/api/stage')), show()));
    }
    if (r.other) {
      const what = info.kind === 'folder' ? { dir: info.dir } : { siteId: info.siteId, projectId: info.projectId, title: info.title };
      return stopped(`another window opened ${r.other.toLowerCase()} on the canvas, and only one game can be open at a time. your changes to ${info.title.toLowerCase()} are kept.`, 'open it here again', async () => {
        const o = await api('/api/stage/open', what);
        o.ok ? (take(o), show()) : drawOpener();
      });
    }
    trouble = r.error;
    drawHint();
  }
  function stopped(words, button, go) {
    side.hidden = true;
    side.replaceChildren();
    frame = cover = null;
    root.replaceChildren(h('div', { class: 'blank' }, icon('move', 80), h('p', {}, words), h('button', { class: 'go small', onclick: go }, button)));
  }
  function step(from, to) {
    if (hand) return;
    clearTimeout(keys.t);
    commit(); // a nudge still waiting to be counted is a step of its own
    if (!from.length) return;
    said = '';
    asking = false;
    to.push(shot);
    const was = shot;
    shot = from.pop();
    places = clone(shot.places);
    const old = was.tunes;
    tunes = clone(shot.tunes);
    if (!same(was.swaps, shot.swaps) || !same(was.times, shot.times)) stale = true;
    swaps = clone(shot.swaps);
    times = clone(shot.times);
    send({ do: 'places', places });
    for (const id of new Set([...Object.keys(old), ...Object.keys(tunes)])) if (old[id]?.value !== tunes[id]?.value) push(id, tunes[id]?.value ?? settings.get(id)?.value);
    keep();
    if (picked) picked.place = places[picked.key] || null;
    drawSide();
  }
  let poser = null; // the hands on a character's limbs, while one is being posed
  async function push(id, value) {
    if (value === undefined) return;
    const s = settings.get(id);
    const r = await ask({ do: 'tune', key: id, value, ...(s?.slot === undefined ? {} : { slot: s.slot, hex: /^0x/i.test(s.raw) }) });
    if (!r || !alive) return;
    if (!r.live) stale = true;
    if (r.live === 'maybe') maybe = true;
    drawHint();
  }
  function setTune(id, value) {
    const s = settings.get(id);
    if (value === s.value) delete tunes[id];
    else tunes[id] = { value, was: s.raw };
    push(id, value);
  }
  function setPlace(key, p) {
    if (p) places[key] = p;
    else delete places[key];
    if (picked?.key === key) picked.place = p || null;
    send({ do: 'place', key, place: p || null });
  }

  async function readTunes() {
    if (!frame) return;
    const r = await api(`/api/stage/tunes?open=${info.openId}`);
    if (!alive || !frame) return;
    if (r.other) return refused(r);
    if (!r.ok) return;
    if (touched !== r.touched) ((touched = r.touched), touched && seeLocks(), drawHint());
    if (newer && (!same(data, r.data) || !same(assets, r.assets))) ((data = r.data), (assets = r.assets), /timing|files/.test(tab) && !busy() && !hand && drawSide());
    if (!same(missing, r.missing)) ((missing = r.missing), (info.borrow = r.borrow), drawHint());
    const key = JSON.stringify(r.files.map((f) => [f.file, f.settings.map((s) => [s.id, s.raw])]));
    if (key === readTunes.key && same(packed, r.packed)) return;
    // not under a hand that is on it: the next look, two seconds on, brings it
    if (tab === 'numbers' && files.length && busy()) return;
    readTunes.key = key;
    hasNumbers(r);
    if (tab === 'numbers') numbersAgain ? numbersAgain() : drawSide();
    else if (tab === 'words' && !busy()) drawSide();
    drawHint();
  }

  function hasNumbers(r) {
    files = r.files.map((f) => ({ file: f.file, settings: f.settings.map((s) => ({ ...s, file: f.file })) }));
    packed = r.packed;
    settings = new Map(files.flatMap((f) => f.settings.map((s) => [s.id, s])));
  }
  const busy = () => side.matches(':active') || (side.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName) && document.activeElement.id !== 'st-find');

  // ---------- the frame ----------
  const startOver = async () => (await keep(), load(resume?.t ?? state.t ?? 0, state.playing));
  function load(at, play) {
    if (!frame) return; // the screen was left, or another window took the game, while this was on its way
    drawBox(null);
    stale = maybe = frozen = false;
    touched = null;
    missing = [];
    heard = performance.now();
    resume = at > 0.05 || play ? { t: at || 0, play, since: performance.now(), tried: 0 } : null;
    trouble = '';
    state = {};
    const q = new URLSearchParams({ stagehost: location.origin });
    if (at > 0.05) q.set('seek', at.toFixed(2));
    frame.src = `${info.url}?${q}`;
    drawHint();
    seeLocks();
  }
  // after a start over: on from the same second, playing if it was playing
  function goOn() {
    if (!resume) return;
    const past = performance.now() - resume.since;
    if (state.playing || (state.t || 0) > 0.05 || past > 15000) return void (resume = null);
    if (resume.play && state.ready && past - resume.tried > 700) ((resume.tried = past), cmd({ cmd: 'play' }));
  }
  // a game that froze keeps its address busy: the next try gets a fresh one
  let fresher = 0;
  function thaw() {
    step(past, ahead);
    const u = new URL(info.url);
    u.hostname = `g${++fresher % 1000}.localhost`;
    info.url = u.href;
    origin = u.origin;
    show();
  }
  later(() => {
    if (!frame || document.hidden || frozen || performance.now() - heard < 5000) return;
    frozen = true;
    drawHint();
  }, 1000);
  const point = (e) => {
    const b = cover.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };
  let hand = null;
  function drawBox(q) {
    const svg = cover?.querySelector('svg');
    if (!svg) return;
    if (poser?.key) q = null; // the dots say enough
    svg.classList.toggle('none', !q);
    if (!q) return;
    svg.querySelector('polygon').setAttribute('points', q.map((p) => p.join(',')).join(' '));
    const g = svg.querySelector('circle');
    g.setAttribute('cx', q[2][0]);
    g.setAttribute('cy', q[2][1]);
    cover.box = q;
  }
  const pickKey = async (thing, at, stay) => {
    if (poser?.key && thing?.key !== poser.key) poser.stop();
    picked = thing;
    send({ do: 'watch', key: thing?.key || null, at, keep: stay });
    if (!thing) drawBox(null);
    if (thing && mode !== 'arrange') setMode('arrange');
    if (thing || tab !== 'timing') tab = 'things';
    drawSide();
    drawHint();
  };
  async function press(e) {
    if (e.button || !e.isPrimary) return;
    clearTimeout(keys.t);
    commit();
    cover.focus({ preventScroll: true });
    cover.setPointerCapture(e.pointerId);
    const [x, y] = point(e);
    if (e.target.tagName === 'circle' && picked) {
      const q = cover.box;
      const c = [(q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2];
      hand = { size: true, c, far: Math.hypot(x - c[0], y - c[1]) || 1, s: places[picked.key]?.s || 1, x, y, key: picked.key, was: places[picked.key] && clone(places[picked.key]) };
      return;
    }
    const me = (hand = { x, y, dx: 0, dy: 0, ready: false });
    const r = await ask({ do: 'pick', x, y });
    if (hand !== me && !me.up) return;
    pile = r?.things || [];
    // words in front of everything: straight to where they are typed
    const spoken = r?.words && newer && !e.shiftKey ? textFor(r.words) : null;
    if (spoken && !(picked && pile.some((t) => t.key === picked.key && !t.back))) { // a picked backdrop lies under everything, words too
      me.dead = true;
      hand = null;
      picked = null;
      send({ do: 'watch', key: null });
      drawBox(null);
      return showWords(spoken);
    }
    // pressing on the thing already picked keeps it, so a drag moves it; a plain click there goes one deeper
    const mine = pile.findIndex((t) => t.key === picked?.key || t.part === picked?.key || (picked?.kind === '2d' && t.whole === picked.key) || (picked?.kind === '3d' && (t.leaf || '').startsWith(`${picked.key}/`)));
    me.mine = mine;
    if (mine < 0 || !picked) {
      if (!pile.length) return pickKey(null);
      await pickKey(pile[0], [x, y]);
      me.fresh = true;
      // the backdrop is easy to hit by missing something else: it has to be picked first, and moves on the next drag
      if (pile[0].back) return drawHint();
    }
    if (me.up || me.dead) return;
    me.key = picked.key;
    me.was = places[picked.key] && clone(places[picked.key]);
    me.ready = Boolean((await ask({ do: 'grab', key: picked.key }))?.ok);
    if (me.ready && !me.up) pull(me);
  }
  let pulling = false;
  async function pull(me) {
    if (pulling || !me.ready || !(me.dx || me.dy) || !picked) return;
    pulling = true;
    const { dx, dy } = me;
    const key = picked.key;
    const r = await ask({ do: 'drag', dx, dy, away: me.away });
    pulling = false;
    if (me.dead) return;
    if (r?.place) {
      r.place = { ...blank(picked?.key === key ? picked : { kind: key[0] + 'd' }), ...r.place };
      places[key] = r.place;
      if (picked?.key === key) ((picked.place = r.place), fresh());
    }
    if (me.dx !== dx || me.dy !== dy) return pull(me);
    if (me.up) commit();
  }
  function move(e) {
    if (!hand) return;
    const [x, y] = point(e);
    if (hand.size) {
      const p = { ...blank(picked), ...places[picked.key] };
      p.s = Math.max(0.05, Math.min(100, Math.round((hand.s * Math.hypot(x - hand.c[0], y - hand.c[1])) / hand.far * 100) / 100));
      setPlace(picked.key, p);
      return fresh();
    }
    if (!hand.moved && Math.hypot(x - hand.x, y - hand.y) < 4) return;
    hand.moved = true;
    hand.dx = x - hand.x;
    hand.dy = y - hand.y;
    hand.away = e.shiftKey && picked?.kind === '3d';
    pull(hand);
  }
  function release() {
    const me = hand;
    hand = null;
    if (!me) return;
    me.up = true;
    if (me.size) return commit();
    if (me.moved) return pulling || commit();
    // clicking again on the same spot: what lies behind
    if (!me.fresh && pile.length > 1 && me.mine >= 0) pickKey(pile[(me.mine + 1) % pile.length], [me.x, me.y]);
  }
  // escape in the middle of a drag: as if it never started
  function letBe() {
    const me = hand;
    hand = null;
    me.dead = true;
    if (me.key) setPlace(me.key, me.was || null);
    fresh();
  }
  const blank = (t) => (t.kind === '2d' ? { x: 0, y: 0, s: 1, r: 0 } : { p: [0, 0, 0], s: 1, r: 0 });

  function keys(e) {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !/^(range|color|checkbox)$/.test(document.activeElement.type);
    if (!info?.open || !frame || typing) return;
    const k = e.key;
    const eat = () => (e.preventDefault(), e.stopImmediatePropagation());
    if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(k)) return eat(), k.toLowerCase() === 'y' || e.shiftKey ? step(ahead, past) : step(past, ahead);
    if (k === ' ' && !/BUTTON/.test(document.activeElement?.tagName)) return eat(), playPause();
    if (k === 'Escape' && hand) return eat(), letBe();
    if (poser?.key && mode === 'arrange' && (k === 'Escape' || poser.has(document.activeElement))) return k === 'Escape' ? (eat(), poser.stop(), drawSide()) : undefined; // the keys are for the part in hand
    if (line && document.activeElement === line.el) return; // the keys are for the press that is chosen there
    if (!picked || mode !== 'arrange') return;
    if (k === 'Escape') return eat(), pickKey(null), cover.focus({ preventScroll: true });
    if (k === 'Delete' || k === 'Backspace') return eat(), hide();
    if (document.activeElement?.type === 'range') return; // the arrows are the slider's
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
    if (!d) return;
    eat();
    const p = { ...blank(picked), ...clone(places[picked.key] || {}) };
    const by = e.shiftKey ? 0.1 : 0.01;
    if (picked.kind === '2d') ((p.x = tidy(p.x + d[0] * by)), (p.y = tidy(p.y + d[1] * by)));
    else ((p.p[0] = tidy(p.p[0] + d[0] * by * 5)), (p.p[1] = tidy(p.p[1] - d[1] * by * 5)));
    setPlace(picked.key, p);
    fresh();
    clearTimeout(keys.t);
    keys.t = setTimeout(commit, 400);
  }
  document.addEventListener('keydown', keys, true);
  const tidy = (n) => Math.round(n * 1e4) / 1e4;

  const playPause = () => (line?.play(), cmd({ cmd: state.playing ? 'pause' : 'play' }));
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  let scrubbing = false;
  function drawClock() {
    const b = el('.st-play');
    if (!b) return;
    const has = state.t != null;
    if (b.dataset.on !== String(state.playing)) {
      b.dataset.on = String(state.playing);
      b.title = state.playing ? 'pause the game' : 'play the game';
      b.replaceChildren(icon(state.playing ? 'pause' : 'play', 18));
    }
    b.disabled = !has;
    const r = el('.st-scrub');
    r.disabled = !has || !state.duration;
    if (state.duration) r.max = state.duration;
    const t = resume && !(state.t > 0.05) ? resume.t : state.t || 0;
    if (!scrubbing) r.value = t;
    el('.st-time').textContent = has ? `${mmss(scrubbing ? Number(r.value) : t)}${state.duration ? ` / ${mmss(state.duration)}` : ''}` : '';
  }

  function drawHint() {
    const n = el('.st-hint');
    if (!n) return;
    const lost = state.w && !state.pictures && !state.solid;
    const over = () => h('button', { class: 'ib text', onclick: startOver }, 'start it over from here');
    const others = !picked && missing.length && info.kind === 'folder' && !info.borrow ? games().filter((g) => g.siteId) : null;
    const kids = drift.length && !frozen
      ? [h('span', {}, `${drift.length === 1 ? `${named1(drift[0])} is` : `${drift.length} things you set by hand are`} not the way you left ${drift.length === 1 ? 'it' : 'them'}. something else changed the game. `), drift.some((d) => d.back) ? h('button', { class: 'ib text', onclick: () => settle({ back: drift.filter((d) => d.back).map((d) => d.id) }) }, 'put mine back') : null, h('button', { class: 'ib text', onclick: () => ((tab = 'locks'), drawSide()) }, 'show me')].filter(Boolean)
      : frozen
      ? [h('span', { class: 'bad' }, 'the game stopped answering. '), past.length ? h('button', { class: 'ib text', onclick: thaw }, 'undo the last change and start it over') : h('button', { class: 'ib text', onclick: thaw }, 'start it over')]
      : trouble && !missing.length // what is missing explains more than the error it caused
      ? [h('span', { class: 'bad' }, trouble), over()]
      : touched
      ? [h('span', {}, `${touched} was changed outside the canvas. `), over()]
      : stale
        ? [h('span', {}, 'the game read that number when it started. '), over()]
        : maybe
          ? [h('span', {}, 'no change on screen? the game may only read that number at the start of a scene. '), over()]
      : others
      ? [
          h('span', {}, `${missing.length} file${missing.length > 1 ? 's' : ''} of this game ${missing.length > 1 ? 'are' : 'is'} not in its folder (${missing[0].split('/').pop()}${missing.length > 1 ? '…' : ''}). `),
          others.length
            ? h('select', { class: 'st-lend', title: 'only for looking: nothing is copied into the folder', onchange: async (e) => (await api('/api/stage/borrow', { open: info.openId, siteId: e.target.value }), (info.borrow = e.target.value), (missing = []), load(0)) }, h('option', { value: '' }, 'take them from its build on playmcp…'), others.map((g) => h('option', { value: g.siteId }, g.title.toLowerCase())))
            : h('span', {}, signedIn ? '' : 'sign in, and they can come from the build on playmcp.'),
        ]
        : lost && !picked
          ? [h('span', {}, 'nothing on screen here can be picked up right now: the canvas can move pictures and three.js objects. play on a little, or change its numbers on the right.')]
          : mode === 'arrange'
            ? [h('span', {}, poser?.key ? 'drag a dot to move that part, or the ring around it to turn it. esc when you are done.' : picked ? (picked.back && !places[picked.key] ? 'this is the backdrop. drag it again to move it, or click something in front of it.' : picked.kind === '3d' ? 'drag to move it, hold shift to push it away or pull it closer. click again for what is behind.' : 'drag to move it, drag its corner to resize. click again for what is behind.') : 'click a thing in the game to pick it up.')]
            : [h('span', {}, 'the game has your keys and mouse now.')];
    n.replaceChildren(...kids);
  }

  // ---------- the right side ----------
  let live = []; // what to refresh while a thing is being dragged
  const fresh = () => live.forEach((f) => f());

  function slide({ label, min, max, step: by, get, set: put, title, lo = -Infinity, hi = Infinity }) {
    const set = (v) => put(Math.min(hi, Math.max(lo, v)));
    const num = h('input', { type: 'number', class: 'num', step: by });
    const rng = h('input', { type: 'range', min, max, step: by, 'aria-label': label });
    const show = () => {
      const v = get();
      if (document.activeElement !== num || show.now) num.value = Number(Number(v).toFixed(6));
      rng.value = v;
    };
    rng.addEventListener('input', () => (set(Number(rng.value)), (num.value = rng.value)));
    rng.addEventListener('change', commit);
    num.addEventListener('input', () => num.value !== '' && Number.isFinite(Number(num.value)) && (set(Number(num.value)), (rng.value = num.value)));
    num.addEventListener('change', () => ((show.now = true), show(), (show.now = false), commit()));
    show();
    live.push(show);
    return h('div', { class: 'ctl', title: title || '' }, h('span', { class: 'lab' }, label), h('div', { class: 'range' }, rng, num));
  }

  function hide() {
    const p = { ...blank(picked), ...clone(places[picked.key] || {}) };
    if (p.hide) delete p.hide;
    else p.hide = true;
    setPlace(picked.key, p);
    commit();
    drawSide();
    cover?.focus({ preventScroll: true });
  }

  function thingPanel() {
    const t = picked;
    if (poser?.key === t.key) return poser.panel(t);
    const cur = () => ({ ...blank(t), ...clone(places[t.key] || {}) });
    const put = (fn) => (v) => {
      const p = cur();
      fn(p, v);
      setPlace(t.key, p);
      mark();
    };
    const go = async (key) => {
      const r = await ask({ do: 'look', key });
      // the same one of many alike stays picked, and the piece stays the piece that was clicked
      if (r?.thing) pickKey(t.kind === '2d' ? { ...r.thing, part: t.part, whole: t.whole } : r.thing, null, true);
    };
    const backB = h('button', { class: 'ib text', onclick: () => (setPlace(t.key, null), commit(), drawSide()) }, 'back to how the game had it');
    const mark = () => (backB.hidden = !places[t.key]);
    mark();
    live.push(mark);
    const flat = t.kind === '2d';
    const reach = Math.max(5, ...(places[t.key]?.p || [0]).map((n) => Math.abs(n) * 2));
    const xyz = ['left and right', 'up and down', 'near and far'];
    return [
      h('div', { class: 'st-name' }, h('b', {}, t.label), h('button', { class: 'ib text', onclick: () => pickKey(null) }, 'let go')),
      h('small', { class: 'dim' }, flat ? `${(t.whole || t.key).slice(3)}${t.uses > 1 ? ` · drawn ${t.uses} times here, and they all change together` : ''}` : t.fixed ? 'the game places this one by itself: it can be moved, not turned or resized.' : 'a 3d object. if the game animates it, it keeps moving from its new place.'),
      flat && t.part
        ? h(
            'div',
            { class: 'seg' },
            h('button', { class: t.key === t.whole ? 'on' : '', onclick: () => go(t.whole) }, 'the whole picture file'),
            h('button', { class: t.key === t.part ? 'on' : '', title: 'only this cut-out of the picture file', onclick: () => go(t.part) }, 'only this piece'),
          )
        : null,
      !flat && (t.up || (t.leaf && t.leaf !== t.key))
        ? h('div', { class: 'st-steps' }, t.up ? h('button', { class: 'ib text', onclick: () => go(t.up) }, 'the group it is in') : null, t.leaf && t.leaf !== t.key ? h('button', { class: 'ib text', onclick: () => go(t.leaf) }, 'only the part i clicked') : null)
        : null,
      flat && newer && assets.some((a) => a.file === (t.whole || t.key).slice(3)) ? h('div', { class: 'st-steps' }, h('button', { class: 'ib text', onclick: () => ((parts.file = (t.whole || t.key).slice(3)), (tab = 'files'), drawSide()) }, 'change the picture itself')) : null,
      !flat && info.moves && (t.poses || t.someone)
        ? h('div', { class: 'st-steps' }, h('button', { class: 'go small', onclick: async () => {
            if (!t.poses) { const r = await ask({ do: 'look', key: t.someone }); if (!r?.thing) return; await pickKey(r.thing, null, true); }
            poser.start(picked);
            drawSide();
            drawHint();
          } }, places[t.key]?.body ? 'change its pose' : 'pose it'))
        : null,
      flat
        ? [
            slide({ label: 'left and right', title: 'in heights of the thing itself, so it lands the same on a phone and a desktop', min: -4, max: 4, lo: -1e4, hi: 1e4, step: 0.01, get: () => cur().x, set: put((p, v) => (p.x = v)) }),
            slide({ label: 'up and down', title: 'in heights of the thing itself', min: -4, max: 4, lo: -1e4, hi: 1e4, step: 0.01, get: () => cur().y, set: put((p, v) => (p.y = v)) }),
          ]
        : xyz.map((label, i) => slide({ label, min: -reach, max: reach, lo: -1e6, hi: 1e6, step: 0.01, get: () => cur().p[i], set: put((p, v) => (p.p[i] = v)) })),
      t.fixed
        ? null
        : [
            slide({ label: 'size', min: 0.1, max: 4, lo: 0.01, hi: 100, step: 0.01, get: () => cur().s, set: put((p, v) => (p.s = v || 0.01)) }),
            slide({ label: 'turn', min: -180, max: 180, lo: -3600, hi: 3600, step: 1, get: () => cur().r, set: put((p, v) => (p.r = v)) }),
          ],
      h('div', { class: 'st-steps' }, h('button', { class: 'ib text', onclick: hide }, places[t.key]?.hide ? 'show it again' : 'hide it'), backB),
    ];
  }

  const words = (key) => (key[0] === '2' ? key.slice(3).split('#')[0].split('/').pop() : key.split('/').slice(1).map((s) => decodeURIComponent(s.replace(/~\d+$/, ''))).pop());
  const inGame = (k) => same(places[k], info.saved?.[k]);
  const listBox = h('div', {});
  // the lists alone, so that a slider or a question in use is never swept away
  function drawLists() {
    if (tab === 'things') listBox.replaceChildren(...listsPanel().flat(3).filter(Boolean));
    const text = (id) => /\|words>/.test(id);
    const has = { things: [...new Set([...Object.keys(places), ...Object.keys(info.saved || {})])].some((k) => !inGame(k)), words: Object.keys(tunes).some(text), timing: Object.keys(times).length, files: Object.keys(swaps).length, numbers: Object.keys(tunes).some((id) => !text(id)) };
    side.querySelectorAll('.st-tabs button').forEach((b) => b.classList.toggle('has', Boolean(has[b.dataset.tab])));
    side.querySelectorAll('.st-file details').forEach((d) => d.classList.toggle('has', Object.keys(tunes).some((id) => d.ids?.has(id))));
  }
  function thingsPanel() {
    return [picked ? thingPanel() : null, listBox];
  }
  function listsPanel() {
    const all = [...new Set([...Object.keys(places), ...Object.keys(info.saved || {})])];
    const news = all.filter((k) => !inGame(k));
    const olds = Object.keys(places).filter(inGame);
    const line = (k, word, to) => h('div', { class: 'st-row1' }, icon(k[0] === '3' ? '3d' : 'art', 18), h('span', {}, `${words(k)}${places[k]?.hide ? ' · hidden' : ''}`), h('button', { class: 'ib text', onclick: () => (setPlace(k, to ? clone(to) : null), commit(), drawSide()) }, word));
    const row = (t) => h('button', { class: 'st-row1', onclick: () => (pickKey(t), cover?.focus({ preventScroll: true })) }, icon(t.kind === '3d' ? '3d' : 'art', 18), h('span', {}, t.label), places[t.key] ? h('i', { class: 'dot', title: 'changed' }) : null);
    return [
      h('h3', {}, 'on screen now'),
      h('div', { class: 'st-list' }, things?.length ? things.map(row) : h('p', { class: 'dim' }, things ? 'no pictures or 3d objects on screen right now.' : 'looking…')),
      news.length ? [h('h3', {}, `moved, not saved yet (${news.length})`), h('div', { class: 'st-list' }, news.map((k) => line(k, 'undo this', info.saved?.[k])))] : null,
      olds.length ? [h('h3', {}, `already saved in the game (${olds.length})`), h('div', { class: 'st-list' }, olds.map((k) => line(k, 'take it back out', null)))] : null,
    ];
  }

  // a sensible stretch for a slider when all that is known is the number itself
  function stretch(v, raw) {
    const dec = Math.min(6, (/\.(\d+)/.exec(raw)?.[1] || '').length);
    const whole = !dec && Math.abs(v) >= 1;
    const a = Math.abs(v);
    const max = a === 0 ? 1 : whole ? Math.max(4, a * 3) : a <= 1 ? Math.max(a * 3, Math.min(1, a * 10)) : a * 3;
    return { min: v < 0 ? -max : 0, max, step: whole ? 1 : v === 0 ? 0.01 : 10 ** -Math.min(6, Math.max(dec, a < 0.1 ? 3 : 2)) };
  }
  const named = (s) => (s.slot !== undefined ? s.name : s.name.startsWith(`${s.home}.`) ? s.name.slice(s.home.length + 1) : s.name.slice(s.home.length) || s.name).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  function tuneRow(s) {
    const now = () => tunes[s.id]?.value ?? s.value;
    const label = named(s);
    const back = h('button', { class: 'ib text st-back', title: `the game has ${s.raw}`, onclick: () => (setTune(s.id, s.value), commit(), drawSide()) }, 'put back');
    const mark = () => (back.hidden = !tunes[s.id]);
    const set = (v) => (setTune(s.id, v), mark());
    mark();
    let body;
    if (s.kind === 'number') body = slide({ label, title: s.say, ...stretch(s.value, s.raw), get: now, set });
    else if (s.kind === 'color') {
      const c = h('input', { type: 'color', value: now(), 'aria-label': label });
      c.addEventListener('input', () => set(c.value));
      c.addEventListener('change', commit);
      body = h('div', { class: 'ctl inline' }, h('span', { class: 'lab' }, label), c);
    } else {
      const seg = h('div', { class: 'seg' });
      const draw = () => seg.replaceChildren(...[[true, 'on'], [false, 'off']].map(([v, w]) => h('button', { class: now() === v ? 'on' : '', onclick: () => (set(v), commit(), draw()) }, w)));
      draw();
      body = h('div', { class: 'ctl inline' }, h('span', { class: 'lab' }, label), seg);
    }
    body.classList.add('st-tune');
    body.querySelector('.lab').append(back);
    if (s.say) body.append(h('small', { class: 'dim' }, s.say));
    body.title = `${s.file}, line ${s.line}`;
    return body;
  }
  let numbersAgain = null;
  function numbersPanel() {
    const all = () => [...settings.values()].filter((s) => s.kind !== 'text');
    const box = h('input', { type: 'text', id: 'st-find', 'aria-label': 'find a number', value: find, spellcheck: false });
    const foot = h('p', { class: 'dim' });
    const list = h('div', {});
    const draw = () => {
      const w = find.trim().toLowerCase();
      live = [];
      box.hidden = !all().length;
      box.placeholder = `find one of ${all().length} (speed, gap, color…)`;
      foot.textContent = packed.length ? `${packed.join(', ')} ${packed.length > 1 ? 'were' : 'was'} built into one big file with its libraries, so the numbers inside cannot be told apart. things can still be moved. to get the numbers too, open the folder the game was built from, if its page runs without a build.` : '';
      const hit = (s) => !w || `${named(s)} ${s.name} ${s.say} ${s.file} ${s.kind === 'color' ? 'color colour' : s.kind === 'switch' ? 'switch on off' : ''}`.toLowerCase().includes(w);
      const opened = store.get('stage:opened', {});
      list.replaceChildren(
        ...files
          .map((f) => {
            const homes = new Map();
            for (const s of f.settings.filter((x) => x.kind !== 'text' && hit(x))) homes.set(s.home, [...(homes.get(s.home) || []), s]);
            if (!homes.size) return null;
            // lone numbers of a file sit together; a group of settings gets its own fold
            const lone = [...homes].filter(([, l]) => l.length === 1 && l[0].name === l[0].home).map(([, l]) => l[0]);
            const groups = [...homes].filter(([, l]) => !(l.length === 1 && l[0].name === l[0].home));
            const fold = (key, title, l) => {
              const inside = h('div', {});
              const d = h('details', { open: Boolean(w) || (opened[key] ?? all().length < 30) }, h('summary', {}, title, h('small', {}, ` ${l.length}`)), inside);
              d.ids = new Set(l.map((s) => s.id));
              const fill = () => !inside.children.length && inside.append(...l.map(tuneRow));
              if (d.open) fill();
              d.addEventListener('toggle', () => (d.open && fill(), w || store.set('stage:opened', { ...store.get('stage:opened', {}), [key]: d.open })));
              return d;
            };
            return h('section', { class: 'st-file' }, h('h3', {}, f.file), lone.length ? fold(`${f.file}|`, 'single values', lone) : null, groups.map(([k, l]) => fold(`${f.file}|${k}`, k, l)));
          })
          .filter(Boolean),
      );
      if (!list.children.length) list.append(h('p', { class: 'dim' }, all().length ? 'nothing by that name.' : packed.length ? '' : 'no settings found yet. they show up as the game loads its code.'));
      drawLists();
    };
    numbersAgain = draw;
    box.addEventListener('input', () => ((find = box.value), draw()));
    draw();
    return [
      box,
      list,
      foot,
    ];
  }

  let sideKey = '';
  function drawSide() {
    if (!info?.open) return drawOpener();
    side.hidden = false;
    live = [];
    numbersAgain = null;
    const wasFoot = asking && side.querySelector('.st-foot');
    const old = side.querySelector('.side-body');
    const top = old && sideKey === tab ? old.scrollTop : 0;
    sideKey = tab;
    const body = h('div', { class: 'side-body' }, ({ things: thingsPanel, words: () => wordsPanel(parts), files: () => filesPanel(parts), timing: () => line.panel(), locks: locksPanel }[tab] || numbersPanel)().flat(4).filter(Boolean));
    side.replaceChildren(
      h('header', { class: 'side-head' }, h('div', { class: 'st-title' }, h('h2', {}, info.title.toLowerCase()), h('small', {}, info.kind === 'folder' ? info.dir : 'the build on playmcp')), newer ? h('button', { class: `ib st-lock${tab === 'locks' ? ' on' : ''}${drift.length ? ' warn' : ''}`, title: 'what is locked: set by you, and left alone by your ai', onclick: () => ((tab = tab === 'locks' ? 'things' : 'locks'), drawSide()) }, icon('lock', 18), Object.keys(locks).length ? h('small', {}, String(Object.keys(locks).length)) : null) : null, h('button', { class: 'ib text', onclick: async () => (await keeping, (info = { ...info, open: false }), drawOpener()) }, 'another')),
      h('div', { class: 'seg st-tabs' }, (newer ? ['things', 'words', 'timing', 'files', 'numbers'] : ['things', 'numbers']).map((id) => [id, id]).map(([id, w]) => h('button', { class: tab === id ? 'on' : '', 'data-tab': id, onclick: () => ((tab = id), store.set('stage:tab', id), drawSide()) }, w))),
      body,
      wasFoot || h('footer', { class: 'side-foot st-foot' }),
    );
    if (line) line.el.hidden = tab !== 'timing' || !line.any();
    drawLists();
    body.scrollTop = top;
    drawFoot();
    drawHint();
  }

  const timed = () => Object.values(times).reduce((n, o) => n + Object.keys(o.moved).length + Object.keys(o.gone).length + o.added.length, 0);
  const count = () => Object.keys(tunes).length + Object.keys(swaps).length + timed() + [...new Set([...Object.keys(places), ...Object.keys(info.saved || {})])].filter((k) => !same(places[k], info.saved?.[k])).length;
  let said = '';
  const tell = (words) => ((said = words), (asking = false), drawFoot());
  function drawFoot() {
    const f = side.querySelector('.st-foot');
    if (!f || asking) return;
    const n = count();
    f.replaceChildren(
      h('p', { class: 'status' }, said || (n ? `${n} change${n > 1 ? 's' : ''}, kept as a draft on this pc.` : 'no changes yet.')),
      h('button', { class: 'go', disabled: !n, onclick: askSave }, 'save into the game'),
      h(
        'div',
        { class: 'side-more' },
        h('button', { class: 'ib', title: 'undo (ctrl z)', disabled: !past.length, onclick: () => step(past, ahead) }, icon('undo', 18)),
        h('button', { class: 'ib', title: 'redo (ctrl y)', disabled: !ahead.length, onclick: () => step(ahead, past) }, icon('redo', 18)),
        h('button', { class: 'ib text', title: 'ask for a change to just this one thing', onclick: askAi }, 'ask my ai'),
        info.canPutBack ? h('button', { class: 'ib text', title: 'take the last save back out of the game', onclick: askBack }, 'undo last save') : null,
      ),
    );
  }
  function sure(lines, yes, go) {
    asking = true;
    const f = side.querySelector('.st-foot');
    f.replaceChildren(
      ...lines.map((l) => h('p', { class: 'st-sure' }, l)),
      h('button', { class: 'go', onclick: async (e) => ((e.target.disabled = true), (e.target.textContent = 'working…'), go()) }, yes),
      h('button', { class: 'ib text', onclick: () => tell('') }, 'not now'),
    );
  }
  const names = (l) => (l.length > 4 ? `${l.slice(0, 4).join(', ')} and ${l.length - 4} more` : l.join(', '));
  async function askSave() {
    const k = await keep();
    if (!k.ok) return;
    const r = await api('/api/stage/preview', { open: info.openId });
    if (r.other) return refused(r);
    if (!r.ok) return tell(r.error);
    const gone = r.missing.map((id) => (/\.json\|/.test(id) ? `the timing in ${id.split('|')[0]}` : id.split('|').pop().replace(/^.*\(\)>/, '').replace(/^words>/, '')));
    const drop = () => (r.missing.forEach((id) => (delete tunes[id], delete times[id], delete swaps[id.split('|')[0]])), commit(), tell('let go. the game runs with its own numbers there.'), startOver());
    if (!r.files.length)
      return r.missing.length
        ? sure([`${names(gone)} ${gone.length > 1 ? 'were' : 'was'} changed in the code since you set ${gone.length > 1 ? 'them' : 'it'} here, so there is nothing left to save. let go of your value, and the game's new one counts.`], 'let go of mine', drop)
        : tell('the game already has these changes.');
    const miss = r.missing.length ? [`${names(gone)} changed in the code since you set ${gone.length > 1 ? 'them' : 'it'} here, and will be left as the code has ${gone.length > 1 ? 'them' : 'it'}.`] : [];
    if (info.kind === 'folder') return sure([`this writes ${names(r.files)} in your game’s folder. the old copy is kept, so you can undo it.`, ...miss], 'yes, save it', doSave);
    if (!signedIn) return tell('sign in first (top right).');
    sure([`this sends ${names(r.files)} to playmcp for about 2 credits. if the game is published, players get the change right away; someone who played in the last hour may see the old one for up to an hour.`, 'if an ai builds this game from a folder on your pc, open that folder here instead, or its next upload will write over this.', ...miss], 'yes, update the game', doSave);
  }
  const doSave = () => finish('/api/stage/save', (r) => `saved into ${names(r.files)}.`);
  const askBack = () => sure([info.kind === 'folder' ? 'this puts the files back as they were before the last save. changes you have not saved go too.' : 'this puts the game on playmcp back as it was before the last save, for about 2 credits. changes you have not saved go too.'], 'yes, undo that save', () => finish('/api/stage/put-back', () => 'the last save was undone.'));
  async function finish(path, words) {
    const r = await api(path, { confirm: true, open: info.openId });
    if (!alive) return;
    if (r.other) return refused(r);
    if (!r.ok) return tell(r.error);
    const at = state.t || 0;
    const kept = picked;
    const play = state.playing;
    const url = info.url;
    take(await api('/api/stage'));
    info.url = url;
    origin = new URL(url).origin;
    if (kept) picked = { ...kept, place: places[kept.key] || null };
    asking = false;
    readTunes.key = '';
    past.length = ahead.length = 0;
    said = words(r);
    load(at, play);
    drawSide();
  }
  function changesInWords() {
    const lines = ['These changes were made by hand on the canvas of playmcp station, and are not saved into the game yet:', ''];
    for (const [id, t] of Object.entries(tunes)) lines.push(`- ${id.replace('|', ': ')} from ${t.was} to ${t.value}`);
    for (const [k, p] of Object.entries(places)) {
      const parts = p.hide ? ['hide it'] : [k[0] === '2' ? (p.x || p.y) && `move by ${p.x} right and ${p.y} down, measured in its own drawn height` : p.p.some(Boolean) && `add [${p.p.join(', ')}] to its position (x, y, z)`, p.s && p.s !== 1 && `scale by ${p.s}`, p.r && `rotate by ${p.r} degrees`, p.body?.move ? `make this character do the move "${p.body.move}"` : p.body && `hold this character in the pose ${JSON.stringify(p.body.pose)}`].filter(Boolean);
      lines.push(`- ${k[0] === '2' ? `the picture ${k.slice(3)}` : `the three.js object at ${k.slice(3)}`}: ${parts.join(', ')}`);
    }
    for (const [f, s] of Object.entries(swaps)) lines.push(`- the file ${f} is replaced by one the person chose${s.name ? ` (${s.name})` : ''}`);
    for (const [id, o] of Object.entries(times)) lines.push(`- ${id.replace('|', ', list ')}: ${[...Object.values(o.moved).map((m) => `${m.was} moved to ${m.t}`), ...Object.values(o.gone).map((t) => `${t} removed`), ...o.added.map((a) => `one added at ${a.t}`)].slice(0, 40).join('; ')}`);
    return lines.join('\n');
  }

  // ---------- asking an ai about one thing ----------
  // Names the exact piece, so the ai reads that and not the whole game.
  function aboutNow() {
    const s = document.activeElement?.closest?.('.st-word')?.dataset.id || askAi.word;
    if (tab === 'timing' && line?.about()) return line.about();
    if (tab === 'files' && parts.file) return `the file ${parts.file}`;
    if (tab === 'words' && settings.get(s)) return `the words "${settings.get(s).value}" (${settings.get(s).file}, line ${settings.get(s).line})`;
    if (picked) return `${picked.kind === '2d' ? `the picture ${(picked.whole || picked.key).slice(3)}` : `the three.js object at ${picked.key.slice(3)}`}${places[picked.key] ? `, which the person moved by hand (${JSON.stringify(places[picked.key])})` : ''}`;
    return null;
  }
  function askAi() {
    asking = true;
    const what = aboutNow();
    const f = side.querySelector('.st-foot');
    const box = h('textarea', { rows: 3, placeholder: what ? 'what should change about it?' : 'what should change?', 'aria-label': 'what to ask' });
    const text = () => [
      `${info.kind === 'folder' ? `The game in ${info.dir}` : `The game "${info.title}"${info.siteId ? ` (siteId ${info.siteId})` : ''}`}, opened in playmcp station at second ${(state.t || 0).toFixed(1)}.`,
      what ? `This is only about ${what}. Read and change what that needs, and leave the rest of the game alone.` : '',
      `What the person wants: ${box.value.trim() || '(they will tell you)'}`,
      Object.keys(locks).length ? `station-locks.json${info.kind === 'folder' ? ' in the game folder' : ''} lists what the person set by hand. Keep it as it is, and ask them before changing any of it.` : '',
      count() ? changesInWords() : '',
    ].filter(Boolean).join('\n\n');
    f.replaceChildren(
      h('p', { class: 'st-sure' }, what ? `about ${what.length > 90 ? `${what.slice(0, 90)}…` : what}` : 'about the whole game. pick a thing, a word or a press first to ask about just that.'),
      box,
      h('div', { class: 'side-more' },
        h('button', { class: 'ib text', onclick: () => navigator.clipboard.writeText(text()).then(() => tell('copied. paste it to your ai.'), () => tell('this browser did not allow copying.')) }, 'copy it for my ai'),
        h('button', { class: 'ib text', title: 'for claude code or codex, when they are in the room', onclick: async () => { const r = await api('/api/room/say', { text: text() }); tell(r.ok === false || r.error ? r.error || 'the room did not take it.' : 'said in the room.'); } }, 'say it in the room'),
        h('button', { class: 'ib text', onclick: () => tell('') }, 'not now')),
    );
    box.focus();
  }

  // ---------- locks ----------
  const named1 = (d) => (d.kind === 'words' ? `“${d.label}”` : d.label);
  async function seeLocks() {
    if (!newer || !info?.open) return;
    const r = await api('/api/stage/locks', { open: info.openId });
    if (!alive || !r.ok) return;
    const was = drift.length;
    locks = r.locks;
    drift = r.drift;
    if (was || drift.length) drawHint();
    const b = side.querySelector('.st-lock');
    if (b) b.classList.toggle('warn', drift.length > 0);
    if (tab === 'locks') drawSide();
  }
  async function settle(what) {
    await keep();
    const r = await api('/api/stage/locks', { open: info.openId, ...what });
    if (!r.ok) return r.other ? refused(r) : tell(r.error);
    locks = r.locks;
    drift = what.back ? r.drift.filter((d) => !what.back.includes(d.id)) : r.drift;
    info.draftRev = r.draftRev;
    ({ places, tunes, swaps, times } = clone(r.draft));
    if (what.back) {
      past.push(shot);
      ahead.length = 0;
      shot = clone({ places, tunes, swaps, times });
      startOver();
      said = 'yours are back on the canvas. save to put them in the game.';
    }
    drawSide();
  }
  function locksPanel() {
    const word = (l) => (l.kind === 'place' ? words(l.key) : l.kind === 'words' ? `“${l.mine}”` : l.kind === 'number' ? `${l.name} = ${l.mine}` : l.kind === 'times' ? `${l.set.length + l.gone.length} times in ${l.file.split('/').pop()}` : l.file.split('/').pop());
    const pic = { place: 'move', words: 'note', number: 'speed', times: 'music', file: 'art' };
    const off = new Map(drift.map((d) => [d.id, d]));
    const all = Object.entries(locks);
    return [
      h('p', { class: 'dim' }, all.length ? `what you saved by hand is locked${info.kind === 'folder' ? '. your ai finds the list in station-locks.json' : ''}, and if anything changes one of these, you see it here.` : 'nothing yet. whatever you change here and save is locked by itself, so your ai leaves it alone.'),
      drift.length
        ? [h('h3', {}, `not the way you left it (${drift.length})`), h('div', {}, drift.map((d) => h('div', { class: 'st-drift' }, h('span', {}, named1(d), h('small', { class: 'dim' }, d.mine === undefined ? ` ${d.now}` : ` yours: ${String(d.mine).slice(0, 40)}. now: ${String(d.now).slice(0, 40)}`)), d.back ? h('button', { class: 'ib text', onclick: () => settle({ back: [d.id] }) }, 'put mine back') : null, h('button', { class: 'ib text', onclick: () => settle({ free: [d.id] }) }, 'keep this one'))))]
        : null,
      all.length > off.size ? [h('h3', {}, 'locked'), h('div', { class: 'st-list' }, all.filter(([id]) => !off.has(id)).map(([id, l]) => h('div', { class: 'st-row1', title: l.file || l.key }, icon(pic[l.kind], 18), h('span', {}, word(l)), h('button', { class: 'ib text', onclick: () => settle({ free: [id] }) }, 'unlock'))))] : null,
    ];
  }

  // ---------- words, times and files ----------
  const parts = {
    h, icon, store, slide: (o) => slide(o), commit: () => commit(), redraw: () => drawSide(), fresh: () => fresh(),
    get draft() { return { tunes, swaps, times }; },
    setTune: (id, v) => setTune(id, v),
    texts: () => [...settings.values()].filter((s) => s.kind === 'text'),
    seen: () => seen,
    data: () => data,
    assets: () => assets,
    file: null,
    canTake: Boolean(signedIn),
    takes: (kind) => takes(kind, info.projectId),
    assetUrl: (file, which) => assetUrl(info.openId, file, which),
    bring: (file, blob, name) => sendFile(`/api/stage/bring?open=${encodeURIComponent(info.openId)}&path=${encodeURIComponent(file)}&name=${encodeURIComponent(name || '')}`, blob),
    again: () => startOver(),
    now: () => (resume && !(state.t > 0.05) ? resume.t : state.t || 0),
    seek: (t) => cmd({ cmd: 'seek', t }),
    stale: () => ((stale = true), drawHint()),
  };
  let line = null;
  const flatly = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const textFor = (w) => parts.texts().find((s) => flatly(tunes[s.id]?.value ?? s.value) === flatly(w)) || parts.texts().find((s) => s.value.length > 2 && flatly(w).includes(flatly(tunes[s.id]?.value ?? s.value)));
  async function lookAtWords() {
    const r = await ask({ do: 'words' });
    if (!alive || !r) return;
    const was = JSON.stringify(seen);
    seen = r.words || [];
    if (tab === 'words' && was !== JSON.stringify(seen) && !busy()) drawSide();
  }
  async function showWords(s) {
    tab = 'words';
    askAi.word = s.id;
    await lookAtWords();
    drawSide();
    const row = [...side.querySelectorAll('.st-word')].find((e) => e.dataset.id === s.id);
    row?.scrollIntoView({ block: 'center' });
    row?.querySelector('textarea').select();
  }

  // ---------- choosing a game ----------
  async function drawOpener() {
    side.hidden = true;
    side.replaceChildren();
    frame = cover = null;
    const say = h('p', { class: 'status' });
    const open = async (what) => {
      say.className = 'status';
      say.textContent = 'opening…';
      const r = await api('/api/stage/open', what);
      if (!alive) return;
      if (!r.ok) return (say.textContent = r.status === 404 && !r.error?.length ? 'this needs the newer program.' : r.error), say.classList.add('bad');
      take(r);
      show();
    };
    const box = h('input', { type: 'text', placeholder: 'the folder your game is in', spellcheck: false });
    box.addEventListener('keydown', (e) => e.key === 'Enter' && open({ dir: box.value }));
    const picker = h('div', { class: 'st-pick', hidden: true });
    const look = async (dir) => {
      say.className = 'status';
      say.textContent = '';
      const r = await api('/api/stage/browse', { dir });
      if (!r.ok) return ((say.textContent = r.error), say.classList.add('bad'));
      picker.hidden = false;
      box.value = r.at;
      picker.replaceChildren(
        h('div', { class: 'st-at' }, r.up ? h('button', { class: 'ib text', onclick: () => look(r.up) }, '↑ up') : null, h('span', {}, r.at), r.game ? h('button', { class: 'go small', onclick: () => open({ dir: r.at }) }, 'open this game') : null),
        h('div', { class: 'st-list' }, r.dirs.map((d) => h('button', { class: 'st-row1', onclick: () => (d.game ? open({ dir: d.dir }) : look(d.dir)) }, icon(d.game ? 'game' : 'file', 18), h('span', {}, d.name), d.game ? h('small', {}, 'has a game in it') : null))),
      );
    };
    const about = await api('/api/stage');
    if (!alive) return;
    if (!about.ok)
      return root.replaceChildren(h('div', { class: 'blank' }, icon('move', 80), h('p', {}, about.status === 404 ? 'the canvas needs the newer program' : about.error), about.status === 404 ? h('small', {}, hosted ? ['the program on this pc is older than this site. ', h('a', { href: '/playmcp-station.zip', download: '' }, 'download it again'), ', unpack it, run npm install once, and start it.'] : 'restart the program.') : null));
    const mine = games().filter((g) => g.siteId);
    root.replaceChildren(
      h(
        'div',
        { class: 'st-open' },
        h('header', {}, h('h1', {}, 'canvas'), h('p', {}, 'open a game and change it by hand: move its things, type its words, shift its presses, swap its files, turn its numbers while it plays. nothing changes in the game until you save, and what you save is locked, so your ai leaves it alone.')),
        h(
          'section',
          {},
          h('h2', {}, 'a game in a folder on this pc'),
          h('p', { class: 'dim' }, 'best when you or your ai build the game here: saving writes straight into its files.'),
          h('div', { class: 'st-path' }, box, h('button', { class: 'ib text', onclick: () => look(box.value || '') }, 'look for it'), h('button', { class: 'go small', onclick: () => open({ dir: box.value }) }, 'open')),
          picker,
          (about.recent || []).length ? h('div', { class: 'st-list' }, about.recent.map((r) => h('button', { class: 'st-row1', onclick: () => open({ dir: r.dir }) }, icon('game', 18), h('span', {}, r.title), h('small', {}, r.dir)))) : null,
        ),
        h(
          'section',
          {},
          h('h2', {}, 'one of your games on playmcp'),
          mine.length ? h('div', { class: 'st-list' }, mine.map((g) => h('button', { class: 'st-row1', onclick: () => open({ siteId: g.siteId, projectId: g.projectId, title: g.title }) }, icon('game', 18), h('span', {}, g.title.toLowerCase()), h('small', {}, `${g.status} · ${g.plays} plays`)))) : h('p', { class: 'dim' }, signedIn ? 'you have no published games yet.' : 'sign in to see your games.'),
        ),
        say,
      ),
    );
  }
  function take(r) {
    info = r;
    origin = new URL(r.url).origin;
    places = clone(r.draft.places);
    tunes = clone(r.draft.tunes);
    newer = Boolean(r.locks);
    swaps = clone(r.draft.swaps || {});
    times = clone(r.draft.times || {});
    data = r.data || [];
    assets = r.assets || [];
    locks = r.locks || {};
    drift = [];
    seen = [];
    parts.file = null;
    if (!newer && !/things|numbers/.test(tab)) tab = 'things';
    shot = clone({ places, tunes, swaps, times });
    past.length = ahead.length = 0;
    hasNumbers(r);
    missing = [];
    asking = false;
    readTunes.key = '';
    picked = null;
    things = null;
  }

  // ---------- the game on screen ----------
  let setMode = (m) => (mode = m);
  function show() {
    stopSong();
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'none');
    for (const [tag, at] of [['polygon', {}], ['circle', { r: 7 }]]) {
      const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(at)) n.setAttribute(k, v);
      svg.append(n);
    }
    cover = h('div', { class: 'st-cover', tabIndex: 0, 'aria-label': 'the game: click a thing to pick it up', onpointerdown: press, onpointermove: move, onpointerup: release, onpointercancel: release }, svg);
    frame = h('iframe', { allow: 'autoplay; fullscreen; gamepad; loopback-network; local-network-access', sandbox: 'allow-scripts allow-same-origin allow-pointer-lock', title: info.title });
    const screen = h('div', { class: `screen ${shape}` }, h('div', { class: 'st-hold' }, frame, cover));
    const seg = (opts, get, set) => {
      const s = h('div', { class: 'seg' });
      const draw = () => s.replaceChildren(...opts.map(([v, w, t]) => h('button', { class: get() === v ? 'on' : '', title: t, onclick: () => (set(v), draw()) }, w)));
      draw();
      s.redraw = draw;
      return s;
    };
    line = mountTimes(parts);
    const scrub = h('input', { type: 'range', class: 'st-scrub', min: 0, max: 100, step: 0.1, value: 0, 'aria-label': 'where in the song' });
    scrub.addEventListener('input', () => ((scrubbing = true), drawClock()));
    scrub.addEventListener('change', () => (cmd({ cmd: 'seek', t: Number(scrub.value) }), setTimeout(() => (scrubbing = false), 400)));
    const botB = h('button', { class: `ib text${bot ? ' on' : ''}`, title: 'the game plays itself, so you can keep your hands on the canvas', onclick: () => ((bot = !bot), botB.classList.toggle('on', bot), cmd({ cmd: 'bot', on: bot })) }, 'plays itself');
    const modes = seg([['arrange', 'arrange', 'pick things up and move them'], ['play', 'play it', 'the game gets your keys and mouse']], () => mode, (m) => setMode(m));
    setMode = (m) => {
      mode = m;
      store.set('stage:mode', m);
      cover.hidden = poser.layer.hidden = m !== 'arrange';
      modes.redraw();
      if (m === 'play') frame.focus();
      drawHint();
    };
    poser?.stop();
    poser = mountPoser({ h, slide: (o) => slide(o), send, ask, moves: () => info.moves || [], places: () => places, set: (key, p) => { if (p) places[key] = p; else delete places[key]; if (picked?.key === key) picked.place = p || null; fresh(); }, commit, redraw: () => (drawSide(), drawHint()) });
    screen.firstChild.append(poser.layer);
    root.replaceChildren(
      h(
        'div',
        { class: 'chan' },
        h('div', { class: 'stagewrap' }, screen),
        line.el,
        h('p', { class: 'st-hint' }),
        h(
          'div',
          { class: 'chanbar' },
          modes,
          h('button', { class: 'ib st-play', onclick: playPause }, icon('play', 18)),
          scrub,
          h('span', { class: 'st-time' }),
          botB,
          h('button', { class: 'ib', title: 'start the game over from here', onclick: startOver }, icon('reset', 18)),
          seg([['desktop', icon('desktop', 18), 'desktop size'], ['phone', icon('phone', 18), 'phone size']], () => shape, (v) => ((shape = v), store.set('gameshape', v), (screen.className = `screen ${v}`))),
        ),
      ),
    );
    setMode(mode);
    load(0);
    drawSide();
  }

  // files arrive while the game loads, and more when a new scene starts
  later(() => frame && !hand && !document.hidden && readTunes(), 2000);
  later(() => tab === 'words' && frame && !document.hidden && lookAtWords(), 1500);
  (function tick() {
    if (!alive) return;
    if (tab === 'timing' && line && !line.el.hidden) line.draw();
    requestAnimationFrame(tick);
  })();
  later(async () => {
    if (!frame || tab !== 'things' || hand || document.hidden) return;
    const r = await ask({ do: 'list' });
    if (!alive || !r || hand) return;
    const key = (l) => l.map((t) => t.key).join();
    if (things && key(r.things) === key(things)) return;
    things = r.things;
    if (!side.matches(':active')) drawLists();
    else things = null;
  }, 1200);

  (async () => {
    root.replaceChildren(h('p', { class: 'dim pad' }, 'looking for the last game you had open…'));
    const r = await api('/api/stage');
    if (!alive) return;
    // the station site is newer than the program somebody downloaded a while ago
    if (hosted && r.status === 404)
      return root.replaceChildren(
        h('div', { class: 'blank' }, icon('move', 80),
          h('p', {}, 'the canvas is new, and the program on this pc is an older copy.'),
          h('small', {}, 'stop the old one, unpack the new one, then run npm install and npm start in its folder. your sign-in stays.'),
          h('a', { class: 'go small', href: '/playmcp-station.zip', download: '' }, 'download the new one')),
      );
    if (r.ok && r.open) return take(r), show();
    drawOpener();
  })();

  return () => {
    alive = false;
    timers.forEach(clearInterval);
    removeEventListener('message', hear);
    document.removeEventListener('keydown', keys, true);
  };
}
