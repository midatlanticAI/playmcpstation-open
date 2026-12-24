// The studio: one fixed screen. The thing you are working on fills the middle,
// its settings sit on the right, the tools are pictures down the left, and the
// song's play controls stay along the bottom. Every PlayMCP tool is reachable:
// the tool list is read from the server, so nothing it offers is left out.
import { createPlayer, mountEditor, mountTransport, songFromAnalysis } from '/studio-music.js';
import { mountChat } from '/studio-chat.js';
import { mountRoom } from '/studio-room.js';
import { mountStage } from '/studio-stage.js';
import { mountChallenges, mountCreators } from '/studio-people.js';
import { mountChecks, readable, words } from '/studio-checks.js';
import { icon } from '/studio-icons.js';

const BLOCKROCK = 'https://blockrock.pages.dev';
const TOKEN = document.querySelector('meta[name=page-token]').content;
const $ = (s) => document.querySelector(s);
const store = {
  get: (k, d) => {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? d;
    } catch {
      return d;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  },
};

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(3).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}

const BACKEND = window.PLAYMCP_BACKEND || null; // set on the hosted site, where the browser does what the local program does
async function api(path, body) {
  if (BACKEND) return BACKEND.api(path, body);
  const r = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-page-token': TOKEN, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data;
  try {
    data = await r.json();
  } catch {
    data = { ok: false, error: `the local app answered ${r.status}.` };
  }
  return { status: r.status, ...data };
}

// A tool call through the local app. Returns { ok, data, text, inner, error, needs }.
async function call(name, args = {}, extra = {}) {
  const r = await api('/api/call', { name, args, ...extra });
  if (!r.ok) return { ok: false, error: r.error || 'that did not work.', needs: r.needs, signIn: r.signIn };
  const parts = (r.result?.content || []).filter((c) => c.type === 'text').map((c) => c.text);
  const text = parts.join('\n');
  let data = null;
  // a few tools (my_games) answer with several pieces of data one after the other: the first is the answer
  for (const t of [text, ...parts, ...parts.map((p) => p.split(/\n\n(?=[{[])/)[0])]) {
    try {
      data = JSON.parse(t);
      break;
    } catch {}
  }
  // some answers (home) say it in words, and carry the data beside them
  const beside = r.result?.structuredContent;
  if (!data || typeof data !== 'object') data = beside || data;
  if (r.result?.isError || data?.ok === false) return { ok: false, error: data?.message || data?.error?.message || data?.error || text || 'the server refused that.', data };
  const pics = (r.result?.content || []).filter((c) => c.type === 'image' && c.data).map((c) => `data:${c.mimeType || 'image/jpeg'};base64,${c.data}`);
  return { ok: true, data, text, beside, pics, inner: data && typeof data === 'object' && 'result' in data ? data.result : data };
}

// ---------- state ----------

let S = null;
let byName = new Map();
let projects = [];
let project = store.get('project', '');
let view = store.get('view', 'home');
let player = null; // the loaded song
let unEditor = null;
let unTransport = null;
let un3d = null; // the 3D model on screen, if any
const jobCache = new Map();
let games = new Map(); // projectId -> its published game
let allGames = []; // every game, also when one project has several
let showAll = store.get('showall', false); // reviewers can see every tool the server offers
const shown = (t) => showAll || t.tier === 'everyone';
// a project the server named after its challenge is called by its game when it has one
const nameOf = (p) => (games.get(p.projectId)?.title || p.title.replace(/\s*\(open challenge\)\s*$/i, '')).toLowerCase();
const underOf = (p) => {
  const g = games.get(p.projectId);
  const ch = g?.challenge || (/\(open challenge\)/i.test(p.title) ? p.title.replace(/\s*\(open challenge\)\s*$/i, '') : '');
  return [ch ? `for #${ch.toLowerCase()}` : '', g ? `${g.status} · ${g.plays} plays` : `${p.jobs} made`].filter(Boolean).join(' · ');
};

const pretty = (name) => name.replace(/_/g, ' ');
const WORDS_RE = /verbatim|own words|word for word|their words|exact words/i;
const STAGE_ICON = { music: 'other', art: 'art', story: 'story', '3d': '3d', build: 'build', publish: 'publish', players: 'players' };
const PLACES = {
  home: { title: 'your projects', pic: 'home' },
  song: { title: 'the song', pic: 'song' },
  game: { title: 'game screen', pic: 'game' },
  stage: { title: 'canvas', pic: 'move' },
  video: { title: 'video screen', pic: 'video' },
  helpers: { title: 'ai chat', pic: 'chat' },
  room: { title: 'the room', pic: 'players' },
  checks: { title: 'checks', pic: 'tick' },
  blockrock: { title: 'blockrock', pic: 'keys' },
  news: { title: 'what is new', pic: 'more' },
  challenges: { title: 'challenges', pic: 'flag' },
  creators: { title: 'creators', pic: 'share' },
};

// a file a job made, served from this pc so the link never goes stale
const media = (job, file) => (BACKEND ? BACKEND.media(job, file) : `/api/media?job=${encodeURIComponent(job)}&file=${encodeURIComponent(file)}`);
const KIND = [
  ['image', /\.(png|jpe?g|webp|gif)$/i],
  ['audio', /\.(wav|mp3|ogg|flac|m4a)$/i],
  ['video', /\.(mp4|webm|mov)$/i],
  ['model', /\.(glb|gltf|obj|fbx|usdz)$/i],
];
function kindOf(name, url) {
  let path = '';
  try {
    path = new URL(url).pathname;
  } catch {}
  for (const [kind, re] of KIND) if (re.test(name || '') || re.test(path)) return kind;
  return 'file';
}
function findMedia(v, out = [], depth = 0) {
  if (depth > 7 || v == null) return out;
  if (Array.isArray(v)) v.forEach((x) => findMedia(x, out, depth + 1));
  else if (typeof v === 'object') {
    const url = [v.url, v.downloadUrl, v.href, v.signedUrl].find((u) => typeof u === 'string' && /^https:\/\//.test(u));
    if (url) {
      const name = [v.file, v.name, v.filename, v.path].find((n) => typeof n === 'string') || '';
      out.push({ url, name, kind: kindOf(name, url) });
    }
    for (const x of Object.values(v)) if (typeof x === 'object') findMedia(x, out, depth + 1);
  }
  return out;
}
const srcOf = (m) => (m.job ? media(m.job, m.name) : m.url);

// a file sent as its plain bytes to the program on this pc
async function sendFile(path, blob) {
  if (BACKEND) return BACKEND.sendFile(path, blob);
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'x-page-token': TOKEN, 'content-type': 'application/octet-stream' }, body: blob });
    return await r.json();
  } catch {
    return { ok: false, error: 'the file could not be sent.' };
  }
}
// one file of the game open on the canvas; which: 'own' (the game's), or one the person brought
const assetUrl = (open, file, which) => {
  const q = `/api/stage/asset?open=${encodeURIComponent(open)}&file=${encodeURIComponent(file)}${which ? `&which=${encodeURIComponent(which)}` : ''}`;
  return BACKEND ? BACKEND.address(q) : q;
};
// what the game's project (or the one that is picked) has made of one kind
async function takesOf(kind, pid) {
  const want = { picture: 'image', sound: 'audio', model: 'model', video: 'video' }[kind];
  const jobs = await jobsOf(pid || project);
  return jobs.filter((j) => j.status === 'done').flatMap(outputsOf).filter((m) => m.kind === want).map((m) => ({ name: m.name.split('/').pop(), src: srcOf(m) }));
}
function jobsOf(pid, again) {
  if (!pid || !S.signedIn) return Promise.resolve([]);
  if (again || !jobCache.has(pid)) jobCache.set(pid, call('list_jobs', { projectId: pid, limit: 100 }).then((r) => (r.ok && Array.isArray(r.inner) ? r.inner : [])));
  return jobCache.get(pid);
}
// The song's analysis for a project. PlayMCP lists only a project's newest 100 jobs, so in a busy
// project the analysis drops off that list: it is remembered here once seen, and failing that the
// project's own record is asked, which names it.
async function analysisOf(pid) {
  const jobs = await jobsOf(pid);
  const seen = jobs.find((j) => j.kind === 'analyze_music' && j.status === 'done');
  if (seen) {
    store.set(`ajob:${pid}`, seen.jobId);
    return seen.jobId;
  }
  const kept = store.get(`ajob:${pid}`, '');
  if (kept) return kept;
  if (jobs.length < 100) return null; // the whole list was seen, and there is no analysis in it
  const r = await call('get_project', { projectId: pid });
  let found = null;
  JSON.stringify(r.inner ?? r.data ?? null, (k, v) => {
    if (!found && k === 'analysisJobId' && typeof v === 'string' && /^j_[\w-]+$/.test(v)) found = v;
    return v;
  });
  if (found) store.set(`ajob:${pid}`, found);
  return found;
}
const outputsOf = (j) => (j.outputs || []).map((o) => ({ name: o.file, kind: kindOf(o.file), job: j.jobId })).filter((m) => m.kind !== 'file');

const toolPic = (name, size, big) => {
  const img = h('img', { class: 'tpic', width: size, height: size, alt: '', src: `https://playmcp.io/tour/${name}${big ? '.png' : '-s.jpg'}` });
  img.addEventListener('error', () => {
    const l = h('span', { class: 'tpic letter' }, name.split('_').map((w) => w[0]).join('').slice(0, 2));
    l.style.width = l.style.height = `${size}px`;
    l.style.fontSize = `${Math.round(size * 0.42)}px`;
    img.replaceWith(l);
  });
  return img;
};

// one sound at a time for the small play buttons
const one = new Audio();
let oneBtn = null;
one.addEventListener('ended', () => oneBtn?.classList.remove('on'));
function soundRow(m) {
  const btn = h('button', { class: 'snd', title: m.name }, icon('play', 16), h('span', {}, m.name.split('/').pop()));
  btn.onclick = () => {
    const mine = oneBtn === btn && !one.paused;
    oneBtn?.classList.remove('on');
    one.pause();
    if (mine) return;
    player?.stop();
    one.src = srcOf(m);
    one.play();
    oneBtn = btn;
    btn.classList.add('on');
  };
  return btn;
}

// ---------- settings drawn as controls ----------

function gateLevel(tool, args) {
  const effects = tool.effects || 'unknown';
  if (effects === 'read-only') return 'free';
  if (tool.inputSchema?.properties?.dryRun && args.dryRun === true) return 'free';
  if (effects === 'publishes/posts publicly' || effects === 'unknown') return 'typed';
  return 'confirm';
}

function choice(options, value, onPick) {
  const wrap = h('div', { class: 'seg' });
  const draw = () =>
    wrap.replaceChildren(
      ...options.map(([v, label]) =>
        h('button', { type: 'button', class: v === value ? 'on' : '', onclick: () => ((value = v === value ? undefined : v), onPick(value), draw()) }, label),
      ),
    );
  draw();
  return wrap;
}

function control(key, schema, args, required) {
  const s = schema || {};
  const set = (v) => {
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) delete args[key];
    else args[key] = v;
  };
  const label = h('span', { class: 'lab' }, pretty(key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()), required ? h('i', { title: 'needed' }, '•') : null);
  const row = (body, cls = '') => h('div', { class: `ctl ${cls}`, title: s.description || '' }, label, body);
  const type = Array.isArray(s.type) ? s.type.find((t) => t !== 'null') : s.type;

  if (Array.isArray(s.enum)) {
    if (s.enum.length <= 8) return row(choice(s.enum.map((v) => [v, String(v)]), args[key], set));
    return row(h('select', { onchange: (e) => set(e.target.value) }, h('option', { value: '' }, 'not set'), s.enum.map((v) => h('option', { value: v, selected: args[key] === v }, String(v)))));
  }
  if (type === 'boolean') return row(choice([[true, 'on'], [false, 'off']], args[key], set), 'inline');
  if (type === 'integer' || type === 'number') {
    const step = type === 'integer' ? 1 : 'any';
    const num = h('input', { type: 'number', class: 'num', step, min: s.minimum, max: s.maximum, value: args[key] ?? '', placeholder: 'auto' });
    if (typeof s.minimum === 'number' && typeof s.maximum === 'number') {
      const span = s.maximum - s.minimum;
      const rng = h('input', { type: 'range', min: s.minimum, max: s.maximum, step: type === 'integer' ? Math.max(1, Math.round(span / 200)) : span / 200, value: args[key] ?? s.minimum });
      rng.addEventListener('input', () => ((num.value = rng.value), set(Number(rng.value))));
      num.addEventListener('input', () => {
        if (num.value !== '') rng.value = num.value;
        set(num.value === '' ? undefined : Number(num.value));
      });
      return row(h('div', { class: 'range' }, rng, num));
    }
    num.addEventListener('input', () => set(num.value === '' ? undefined : Number(num.value)));
    return row(num, 'inline');
  }
  if (type === 'array' && Array.isArray(s.items?.enum)) {
    const picked = new Set(args[key] || []);
    const wrap = h('div', { class: 'seg' });
    const draw = () =>
      wrap.replaceChildren(...s.items.enum.map((v) => h('button', { type: 'button', class: picked.has(v) ? 'on' : '', onclick: () => ((picked.has(v) ? picked.delete(v) : picked.add(v)), set([...picked]), draw()) }, String(v))));
    draw();
    return row(wrap);
  }
  if (type === 'array' && (s.items?.type === 'string' || s.items?.type === 'number' || s.items?.type === 'integer')) {
    const numeric = s.items.type !== 'string';
    const ta = h('textarea', { rows: 2, placeholder: 'one per line', value: (args[key] || []).join('\n') });
    ta.addEventListener('input', () => set(ta.value.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => (numeric ? Number(x) : x))));
    return row(ta);
  }
  if (type === 'string' || type === undefined) {
    const long = /prompt|text|brief|words|descri|note|message|story|lyric|summary|body|feedback|reason/i.test(key);
    const el = long ? h('textarea', { rows: 4, value: args[key] ?? '' }) : h('input', { type: 'text', value: args[key] ?? '', spellcheck: false });
    el.addEventListener('input', () => set(el.value));
    return row(el);
  }
  // anything richer (lists of objects, nested settings): typed as text, checked before it is sent
  const ta = h('textarea', { rows: 3, class: 'code', placeholder: type === 'array' ? '[ ]' : '{ }', value: args[key] === undefined ? '' : JSON.stringify(args[key], null, 1) });
  ta.addEventListener('input', () => {
    ta.classList.remove('bad');
    if (!ta.value.trim()) return set(undefined);
    try {
      set(JSON.parse(ta.value));
    } catch {
      ta.classList.add('bad');
    }
  });
  return row(ta);
}

// ---------- a tool: what it made in the middle, its settings on the right ----------

const loosePics = new Map(); // pictures that came inside an answer, kept while the page is open
const parsed = (t) => {
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};
async function toolView(root, side, kind, opt = {}) {
  const tool = byName.get(kind);
  const looseKey = `takes:${project || '-'}:${kind}`;
  let takes = [];
  let at = -1;
  let pick = opt.file || null;
  const stage = h('div', { class: 'stage' });
  const strip = h('div', { class: 'film' });
  root.replaceChildren(h('div', { class: 'toolv' }, stage, strip));

  async function load(again) {
    const jobs = await jobsOf(project, again);
    const made = jobs
      .filter((j) => j.kind === kind && j.status === 'done')
      .map((j) => ({ jobId: j.jobId, at: Date.parse(j.finishedAt || j.createdAt), media: outputsOf(j), files: j.outputs || [], args: store.get(`targs:${j.jobId}`, null) }))
      .filter((t) => t.files.length);
    takes = [...made, ...store.get(looseKey, [])].sort((a, b) => a.at - b.at);
  }
  const keeps = () => store.get('keeps', {});

  function show() {
    if (view !== `tool:${kind}`) return;
    const t = takes[at];
    strip.replaceChildren(
      ...takes.map((x, i) => {
        const m = x.media?.find((y) => y.kind === 'image');
        const k = x.media?.[0]?.kind;
        return h(
          'button',
          { class: `frame${i === at ? ' on' : ''}${keeps()[x.jobId || x.at] ? ' keep' : ''}`, title: new Date(x.at).toLocaleString(), onclick: () => ((at = i), (pick = null), show()) },
          m ? h('img', { src: srcOf(m), alt: '', loading: 'lazy' }) : icon(k === 'audio' ? 'other' : k === 'video' ? 'video' : k === 'model' ? '3d' : 'file', 22),
          h('b', {}, String(i + 1)),
        );
      }),
    );
    strip.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    if (!t) {
      return stage.replaceChildren(h('div', { class: 'blank' }, toolPic(kind, 300, true), h('p', {}, tool?.plain || pretty(kind)), h('small', {}, project ? 'nothing made with this in this project yet' : 'pick a project to see what you have made')));
    }
    const seen = t.media || [];
    const models = t.jobId ? (t.files || []).filter((f) => kindOf(f.file) === 'model') : [];
    const model = models.find((f) => f.file === pick) || models[0];
    un3d?.();
    un3d = null;
    const main = model ? null : seen.find((m) => m.name === pick) || seen.find((m) => m.kind === 'image' || m.kind === 'video');
    const sounds = seen.filter((m) => m.kind === 'audio');
    const others = seen.filter((m) => m !== main && (m.kind === 'image' || m.kind === 'video'));
    const id = t.jobId || t.at;
    stage.replaceChildren(
      h(
        'div',
        { class: 'big' },
        main ? (main.kind === 'video' ? h('video', { src: srcOf(main), controls: true, loop: true }) : h('img', { src: srcOf(main), alt: main.name })) : null,
        model ? h('div', { class: 'model3d' }) : null,
        model ? h('div', { class: 'model-say' }) : null,
        !model && !main && sounds.length ? h('div', { class: 'sounds' }, sounds.map(soundRow)) : null,
        !model && !main && !sounds.length && t.text ? h('div', { class: 'answer' }, (loosePics.get(t.at) || []).map((src) => h('img', { src, alt: '' })), readable(h, parsed(t.text), t.text), h('details', {}, h('summary', {}, 'exactly what came back'), h('pre', {}, t.text))) : null,
        !model && !main && !sounds.length && !t.text ? h('div', { class: 'files' }, t.files.map((f) => h('a', { href: media(t.jobId, f.file), target: '_blank', rel: 'noreferrer' }, icon(kindOf(f.file) === 'model' ? '3d' : 'file', 18), f.file))) : null,
      ),
      h(
        'div',
        { class: 'takebar' },
        h('button', { class: 'ib', disabled: at === 0, onclick: () => (at--, (pick = null), show()) }, '‹'),
        h('b', {}, `${at + 1} / ${takes.length}`),
        h('button', { class: 'ib', disabled: at === takes.length - 1, onclick: () => (at++, (pick = null), show()) }, '›'),
        h('button', { class: `ib${keeps()[id] ? ' on' : ''}`, title: 'mark this one as a keeper', onclick: () => (store.set('keeps', { ...keeps(), [id]: !keeps()[id] }), show()) }, icon('keep', 18)),
        t.args && tool ? h('button', { class: 'ib text', title: 'put the settings that made this back in the controls', onclick: () => (store.set(`args:${kind}`, t.args), drawSide()) }, 'use these settings') : null,
        model ? h('div', { class: 'seg' }, models.map((f) => h('button', { class: f === model ? 'on' : '', title: f.file, onclick: () => ((pick = f.file), show()) }, f.file.split('/').pop().replace(/\.glb$/i, '').slice(0, 22)))) : null,
        model ? h('a', { class: 'ib text', href: media(t.jobId, model.file), download: model.file.split('/').pop(), title: 'save this model as a file' }, 'save file') : null,
        h('span', { class: 'grow' }),
        main && sounds.length ? h('div', { class: 'sounds row' }, sounds.slice(0, 6).map(soundRow)) : null,
        h('div', { class: 'others' }, others.slice(0, 12).map((m) => h('button', { class: 'frame', title: m.name, onclick: () => ((pick = m.name), show()) }, m.kind === 'image' ? h('img', { src: srcOf(m), alt: '', loading: 'lazy' }) : icon('video', 20)))),
      ),
    );
    if (model) {
      const box = stage.querySelector('.model3d');
      const say = stage.querySelector('.model-say');
      const tell = (text, bad) => ((say.textContent = text), say.classList.toggle('bad', Boolean(bad)));
      tell('loading the 3d viewer…');
      import('/studio-3d.js')
        .then((m) => {
          if (!box.isConnected) return;
          un3d = m.mount3d(box, media(t.jobId, model.file), tell);
        })
        .catch(() => tell('the 3d viewer could not start on this pc.', true));
    }
  }

  // ----- the settings -----
  function drawSide() {
    if (!tool) return (side.hidden = true);
    side.hidden = false;
    const props = tool.inputSchema?.properties || {};
    const required = new Set(tool.inputSchema?.required || []);
    const args = store.get(`args:${kind}`, {});
    delete args.dryRun;
    delete args.idempotencyKey;
    if (props.projectId && project) args.projectId = project;
    const site = allGames.find((g) => g.projectId === project)?.siteId;
    if (props.siteId && site && !args.siteId) args.siteId = site;
    if (opt.fill) {
      const key = ['prompt', 'query', 'q', 'text', 'description'].find((k) => props[k] && !WORDS_RE.test(props[k].description || ''));
      if (key) args[key] = opt.fill;
      opt.fill = null;
    }
    const keys = Object.keys(props).filter((k) => k !== 'dryRun' && k !== 'idempotencyKey' && !(k === 'projectId' && project));
    // what the open project already answers is not asked again: it waits under the other settings
    const known = (k) => k === 'siteId' && args.siteId && args.siteId === site;
    const first = keys.filter((k) => required.has(k) && !known(k));
    const ease = (k) => (props[k].enum || ['boolean', 'integer', 'number'].includes(props[k].type) ? 0 : props[k].type === 'string' ? 1 : 2);
    const rest = keys.filter((k) => !first.includes(k)).sort((a, b) => known(a) - known(b) || ease(a) - ease(b));
    const room = Math.max(0, 3 - first.length);
    const more = rest.slice(room);
    const form = h('div', { class: 'ctls' }, [...first, ...rest.slice(0, room)].map((k) => control(k, props[k], args, required.has(k))));
    if (more.length) form.append(h('details', {}, h('summary', {}, `${more.length} more settings`), more.map((k) => control(k, props[k], args, false))));
    const status = h('p', { class: 'status' });
    const confirm = h('div', { class: 'confirm', hidden: true });
    const say = (text, bad) => {
      status.textContent = text || '';
      status.className = `status${bad ? ' bad' : ''}`;
    };

    async function follow(jobId, sent) {
      store.set(`targs:${jobId}`, sent);
      for (let i = 0; i < 40; i++) {
        const w = await call('wait_job', { jobId, seconds: 25 });
        if (!w.ok) return say(w.error, true);
        const j = w.inner ?? {};
        const st = j.status || w.data?.status;
        say(`working… ${j.progress != null ? `${j.progress}% ` : ''}${j.note || st || ''}`);
        if (st === 'failed' || st === 'error' || st === 'canceled') return say(`the job ${st}: ${j.error || j.note || ''}`, true);
        if (st === 'done' || st === 'succeeded' || st === 'complete') break;
      }
      say('done.');
      await load(true);
      at = Math.max(0, takes.findIndex((t) => t.jobId === jobId));
      if (at < 0) at = takes.length - 1;
      show();
      credits();
    }

    async function run(extra = {}, dry = false) {
      if (form.querySelector('.bad')) return say('one of the settings is not valid yet (marked in red).', true);
      const missing = [...required].filter((k) => args[k] === undefined && k !== 'idempotencyKey');
      if (missing.length && !dry) return say(`still needed: ${missing.map(pretty).join(', ')}.`, true);
      const sent = { ...args };
      store.set(`args:${kind}`, sent);
      const wire = { ...sent };
      if (dry) wire.dryRun = true;
      else if (props.idempotencyKey) wire.idempotencyKey = `studio-${Date.now().toString(36)}`;
      confirm.hidden = true;
      say(dry ? 'asking the price…' : 'sending…');
      const r = await call(kind, wire, extra);
      if (!r.ok) return say(r.signIn ? 'sign in first (top right).' : r.error, true);
      if (dry) return say(`price check: ${r.text.length < 400 ? r.text : JSON.stringify(r.inner ?? r.data)}`);
      const jobId = r.inner?.jobId || r.data?.jobId;
      if (jobId) return follow(jobId, sent);
      say('done.');
      const loose = store.get(looseKey, []);
      const now = Date.now();
      loosePics.set(now, r.pics);
      loose.push({ at: now, args: sent, media: findMedia(r.inner ?? r.data), files: [], text: r.data && r.data !== r.beside ? (JSON.stringify(r.inner ?? r.data, null, 1).length < 60000 ? JSON.stringify(r.inner ?? r.data, null, 1) : r.text.slice(0, 60000)) : r.text.slice(0, 60000) });
      store.set(looseKey, loose.slice(-20));
      await load();
      at = takes.length - 1;
      show();
    }

    function ask() {
      const lv = gateLevel(tool, args);
      // with the price on the button, the press is the yes
      if (lv === 'free' || (priced && priced === JSON.stringify(args))) return run({ confirm: true });
      confirm.hidden = false;
      if (lv === 'confirm') {
        confirm.replaceChildren(
          h('span', {}, tool.effects === 'spends credits' ? 'this spends credits.' : 'this changes your account or project.'),
          h('button', { class: 'go small', onclick: () => run({ confirm: true }) }, 'yes, do it'),
          h('button', { class: 'ib text', onclick: () => (confirm.hidden = true) }, 'not now'),
        );
      } else {
        const box = h('input', { type: 'text', placeholder: kind, spellcheck: false });
        confirm.replaceChildren(
          h('span', {}, tool.effects === 'publishes/posts publicly' ? 'this posts in public. type the tool’s name to go ahead:' : 'this tool is new and unchecked. type its name to go ahead:'),
          box,
          h('button', { class: 'go small', onclick: () => run({ typed: box.value.trim() }) }, 'go'),
          h('button', { class: 'ib text', onclick: () => (confirm.hidden = true) }, 'not now'),
        );
      }
    }

    const word = { 'read-only': 'look', 'spends credits': 'make it', 'changes account/project': 'do it', 'publishes/posts publicly': 'post it' }[tool.effects] || 'run it';
    const main = h('button', { class: 'go', onclick: ask }, word);
    // the price is asked by itself (it is free to ask) and shown on the button
    let priced = '';
    let later = 0;
    const askPrice = () => {
      priced = '';
      main.textContent = word;
      clearTimeout(later);
      if (!props.dryRun || tool.effects !== 'spends credits' || !S.signedIn) return;
      later = setTimeout(async () => {
        if (!main.isConnected || form.querySelector('.bad') || [...required].some((k) => args[k] === undefined || args[k] === '')) return;
        const asked = JSON.stringify(args);
        const r = await call(kind, { ...args, dryRun: true });
        if (!main.isConnected || asked !== JSON.stringify(args) || !r.ok || !r.inner?.cost) return;
        priced = asked;
        main.textContent = `${word} · ${r.inner.cost}`;
      }, 700);
    };
    form.addEventListener('input', askPrice);
    form.addEventListener('change', askPrice);
    form.addEventListener('click', askPrice);
    setTimeout(askPrice);
    const hand = h('textarea', { class: 'code', rows: 10, hidden: true });
    side.replaceChildren(
      h('header', { class: 'side-head' }, toolPic(kind, 56), h('div', {}, h('h2', {}, pretty(kind)), h('small', { class: tool.effects === 'spends credits' || tool.effects === 'publishes/posts publicly' ? 'cost' : '' }, tool.effects === 'spends credits' ? 'spends credits' : tool.effects === 'publishes/posts publicly' ? 'posts in public' : tool.effects === 'read-only' ? 'free to look' : ''))),
      h('div', { class: 'side-body' }, form, hand),
      h(
        'footer',
        { class: 'side-foot' },
        confirm,
        status,
        main,
        h(
          'div',
          { class: 'side-more' },
          props.dryRun ? h('button', { class: 'ib text', onclick: () => run({}, true) }, 'what will it cost?') : null,
          h(
            'button',
            {
              class: 'ib text',
              title: 'see and edit exactly what gets sent',
              onclick: () => {
                if (hand.hidden) {
                  hand.value = JSON.stringify(args, null, 1);
                  hand.hidden = false;
                  form.hidden = true;
                  return;
                }
                try {
                  store.set(`args:${kind}`, JSON.parse(hand.value || '{}'));
                  drawSide();
                } catch {
                  say('that text is not valid yet.', true);
                }
              },
            },
            'edit by hand',
          ),
          h('button', { class: 'ib text', title: tool.description || '', onclick: (e) => e.currentTarget.nextSibling.toggleAttribute('hidden') }, 'notes'),
          h('p', { class: 'about', hidden: true }, tool.description || ''),
        ),
      ),
    );
  }

  drawSide();
  show();
  await load();
  at = opt.jobId ? takes.findIndex((t) => t.jobId === opt.jobId) : -1;
  if (at < 0) at = takes.length - 1;
  show();
}

// ---------- your projects, and everything made in the one you picked ----------

async function homeView(root) {
  const grid = h('div', { class: 'projs' });
  const shelf = h('div', { class: 'shelf' });
  root.replaceChildren(h('div', { class: 'home' }, grid, shelf));
  if (!S.signedIn) {
    grid.append(h('div', { class: 'blank' }, h('p', {}, 'sign in to see your projects'), h('button', { class: 'go', onclick: () => $('#sign').click() }, 'sign in to playmcp')));
    return;
  }
  const fresh = h('button', { class: 'ptile new', onclick: () => newProject(fresh) }, h('div', { class: 'cover' }, h('span', {}, '+')), h('b', {}, 'new project'), h('small', {}, 'start from a song'));
  const drawGrid = () =>
    grid.replaceChildren(
      fresh,
      ...projects.map((p) => {
        const cover = store.get(`cover:${p.projectId}`, null);
        const tile = h(
          'button',
          { class: `ptile${p.projectId === project ? ' on' : ''}`, onclick: () => setProject(p.projectId) },
          h('div', { class: 'cover' }, cover ? h('img', { src: media(cover.job, cover.name), alt: '', loading: 'lazy' }) : icon('song', 40)),
          h('b', {}, nameOf(p)),
          h('small', {}, underOf(p)),
        );
        if (!cover)
          jobsOf(p.projectId).then((jobs) => {
            const pick = ['paint', 'cutout', 'screenshot', 'share'].flatMap((k) => jobs.filter((j) => j.kind === k)).concat(jobs).flatMap(outputsOf).find((m) => m.kind === 'image');
            if (!pick) return;
            store.set(`cover:${p.projectId}`, pick);
            tile.querySelector('.cover').replaceChildren(h('img', { src: srcOf(pick), alt: '', loading: 'lazy' }));
          });
        return tile;
      }),
    );
  drawGrid();
  if (!project) return;
  shelf.replaceChildren(h('p', { class: 'dim pad' }, 'looking through what you made…'));
  const pid = project;
  const jobs = await jobsOf(pid);
  if (view !== 'home' || pid !== project) return;
  const kinds = new Map();
  for (const j of jobs) {
    if (j.status !== 'done') continue;
    const m = outputsOf(j);
    if (!m.length) continue;
    if (!kinds.has(j.kind)) kinds.set(j.kind, []);
    kinds.get(j.kind).push(...m.map((x) => ({ ...x, at: j.finishedAt })));
  }
  if (!kinds.size) return shelf.replaceChildren(h('p', { class: 'dim pad' }, 'nothing made in this project yet. pick a tool on the left to start.'));
  const order = ['paint', 'cutout', 'make_clip', 'sprite_cycle', 'make_mesh', 'share', 'record_reel', 'analyze_music'];
  const rows = [...kinds].sort((a, b) => (order.indexOf(a[0]) + 99) % 99 - (order.indexOf(b[0]) + 99) % 99);
  const more = jobs.length >= 100 ? h('p', { class: 'dim pad' }, 'this is what the newest 100 jobs in this project made. playmcp lists no further back than that; older things are still in your account.') : null;
  shelf.replaceChildren(
    ...rows.map(([kind, items]) => {
      const pics = items.filter((m) => m.kind === 'image' || m.kind === 'video');
      const sounds = items.filter((m) => m.kind === 'audio');
      const models = items.filter((m) => m.kind === 'model');
      return h(
        'section',
        { class: 'srow' },
        h('button', { class: 'shead', title: `open ${pretty(kind)}`, onclick: () => go(`tool:${kind}`) }, toolPic(kind, 44), h('b', {}, pretty(kind)), h('small', {}, String(items.length))),
        h(
          'div',
          { class: 'sitems' },
          pics.slice(0, 60).map((m) =>
            h('button', { class: 'thumb', title: m.name, onclick: () => go(`tool:${kind}`, { jobId: m.job, file: m.name }) }, m.kind === 'image' ? h('img', { src: srcOf(m), alt: '', loading: 'lazy' }) : h('span', { class: 'vthumb' }, icon('play', 26))),
          ),
          sounds.slice(0, 24).map(soundRow),
          models.map((m) => h('button', { class: 'thumb', title: m.name, onclick: () => go(`tool:${kind}`, { jobId: m.job }) }, h('span', { class: 'vthumb' }, icon('3d', 26)))),
        ),
      );
    }),
    ...(more ? [more] : []),
  );
}

// ---------- the song ----------

// Starting something new: a project, then its song.
function newProject(tile) {
  const name = h('input', { type: 'text', placeholder: 'a working name', maxLength: 60 });
  const say = h('small', {}, 'it stays out of the open challenge until you choose to enter one.');
  const make = async () => {
    const title = name.value.trim();
    if (!title) return name.focus();
    say.textContent = 'making it…';
    const r = await call('create_project', { title, noChallenge: true }, { confirm: true });
    const id = r.inner?.projectId || r.data?.projectId;
    if (!r.ok || !id) return (say.textContent = r.error || 'it could not be made.');
    const l = await call('list_projects', {});
    if (l.ok && Array.isArray(l.inner)) projects = l.inner;
    await setProject(id);
    go('song');
  };
  name.addEventListener('keydown', (e) => e.key === 'Enter' && make());
  const form = h('div', { class: 'ptile new open' }, h('div', { class: 'cover' }, h('div', { class: 'newform' }, name, h('div', {}, h('button', { class: 'go small', onclick: make }, 'make it'), h('button', { class: 'ib text', onclick: () => form.replaceWith(tile) }, 'not now')))), h('b', {}, 'new project'), say);
  tile.replaceWith(form);
  name.focus();
}

function bringSong(root) {
  const say = h('div', { class: 'bring-say' });
  const file = h('input', { type: 'file', accept: '.mp3,.wav,.m4a,.ogg,.flac,audio/*', hidden: true });
  const link = h('input', { type: 'text', placeholder: 'or paste a youtube link to the song', spellcheck: false });
  const pid = project;
  const tell = (...kids) => say.replaceChildren(...kids);

  async function analyse(assetId) {
    tell('asking what the listening costs…');
    const c = await call('analyze_music', { projectId: pid, assetId, dryRun: true });
    if (!c.ok) return tell(c.error);
    tell(
      `the song is in. listening to it costs ${c.inner?.cost || 'some credits'} (you have ${c.inner?.balance || '?'}) and takes 4 to 7 minutes: playmcp splits it into six recordings and writes out every note. `,
      h('button', {
        class: 'go small',
        onclick: async () => {
          tell('starting…');
          const r = await call('analyze_music', { projectId: pid, assetId, idempotencyKey: `studio-${Date.now().toString(36)}` }, { confirm: true });
          const jobId = r.inner?.jobId || r.data?.jobId;
          if (!r.ok || !jobId) return tell(r.error || 'it did not start.');
          for (let i = 0; i < 60; i++) {
            const w = await call('wait_job', { jobId, seconds: 25 });
            if (!w.ok) return tell(w.error);
            const j = w.inner ?? {};
            const st = j.status || w.data?.status;
            tell(`listening to the song… ${j.progress != null ? `${j.progress}% ` : ''}${j.note || ''}`);
            if (st === 'failed' || st === 'error' || st === 'canceled') return tell(`the listening ${st}: ${j.error || j.note || ''}`);
            if (st === 'done' || st === 'succeeded' || st === 'complete') break;
          }
          credits();
          jobCache.delete(pid);
          if (project !== pid) return;
          await songOptions();
          await loadSong($('#songpick').value);
        },
      }, 'yes, listen to it'),
    );
  }

  file.addEventListener('change', async () => {
    const f = file.files[0];
    if (!f) return;
    tell(`sending ${f.name} to your project…`);
    let r;
    try {
      r = BACKEND ? await BACKEND.uploadSong(pid, f) : await (await fetch(`/api/upload-song?project=${encodeURIComponent(pid)}&name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'x-page-token': TOKEN, 'content-type': 'application/octet-stream' }, body: f })).json();
    } catch {
      r = { ok: false, error: 'the file could not be sent.' };
    }
    if (!r.ok || !r.assetId) return tell(r.error || 'the file could not be sent.');
    analyse(r.assetId);
  });
  const useLink = async () => {
    const url = link.value.trim();
    if (!/^https:\/\/(www\.|music\.|m\.)?(youtube\.com|youtu\.be)\//.test(url)) return tell('that does not look like a youtube link.');
    tell('playmcp is fetching the song from that link… (10 to 30 seconds)');
    const r = await call('upload_url', { projectId: pid, filename: 'song.mp3', youtubeUrl: url }, { confirm: true });
    const assetId = r.inner?.assetId || r.data?.assetId;
    if (!r.ok || !assetId) return tell(r.error || 'the song could not be fetched from that link. bring it as a file instead.');
    analyse(assetId);
  };
  link.addEventListener('keydown', (e) => e.key === 'Enter' && useLink());
  root.replaceChildren(
    h(
      'div',
      { class: 'blank bring' },
      icon('song', 80),
      h('p', {}, 'bring a song into this project'),
      h('small', {}, 'a song file from this pc, or a youtube link. everything else is made from the song.'),
      h('div', { class: 'bring-row' }, h('button', { class: 'go small', onclick: () => file.click() }, 'choose a song file'), link, h('button', { class: 'ib text', onclick: useLink }, 'use the link')),
      say,
      file,
      player ? h('button', { class: 'ib text', onclick: () => (store.set(`sample:${pid}`, true), draw()) }, 'or look around with the sample song') : null,
    ),
  );
  // a song already sent to this project (before a reload, say) is picked up where it was left
  call('list_assets', { projectId: pid }).then((r) => {
    const sounds = (Array.isArray(r.inner) ? r.inner : []).filter((x) => x.kind === 'audio' && x.uploaded);
    if (sounds.length === 1 && say.isConnected && !say.textContent) analyse(sounds[0].assetId);
  });
}

async function songOptions() {
  const pick = $('#songpick');
  const { samples = [] } = await api('/api/samples');
  const opts = samples.map((s) => h('option', { value: `sample:${s.name}` }, s.name.replace(/-/g, ' ')));
  let live = null;
  if (S.signedIn && project) {
    const jobId = await analysisOf(project);
    live = jobId ? { jobId } : null;
    const known = samples.find((s) => s.jobId && s.jobId === live?.jobId);
    if (live && !known) opts.unshift(h('option', { value: `live:${live.jobId}` }, projects.find((p) => p.projectId === project) ? nameOf(projects.find((p) => p.projectId === project)) : 'this project'));
    else if (known) opts.sort((a) => (a.value === `sample:${known.name}` ? -1 : 0));
  }
  pick.replaceChildren(...opts);
  pick.hidden = !opts.length;
  const want = store.get('song', '');
  // the project's own song comes first; otherwise the last one you had open
  pick.value = live && opts[0] ? opts[0].value : [...pick.options].some((o) => o.value === want) ? want : opts[0]?.value || '';
  pick.onchange = () => loadSong(pick.value);
  return { samples };
}

async function loadSong(value) {
  store.set('song', value);
  // only the song screen belongs to the song: another screen that is open (the room, the canvas) goes on
  if (view === 'song') {
    unEditor?.();
    unEditor = null;
  }
  unTransport?.();
  player?.destroy();
  player = null;
  unTransport = null;
  $('#transport').replaceChildren(h('span', { class: 'dim' }, value ? 'loading the song…' : 'no song yet: analyse one with the music tools'));
  if (view === 'song') draw();
  if (!value) return;
  let a = null;
  let job = null;
  let starter = null;
  let own = null; // a saved song that carries its own recordings
  let lent = false; // a saved song whose recordings sit in somebody's playmcp account
  songProject = project || null;
  if (value.startsWith('live:')) {
    job = value.slice(5);
    const r = await call('read_output', { jobId: job, file: 'analysis.json', maxBytes: 4000000 });
    if (r.ok) a = r.inner;
  } else {
    const name = value.slice(7);
    const { samples = [] } = await api('/api/samples');
    const src = samples.find((s) => s.name === name);
    job = src?.jobId || null;
    songProject = src?.projectId || null;
    if (src?.stems) own = (s) => (BACKEND ? BACKEND.sampleMedia(name, s) : `/api/sample-media?name=${encodeURIComponent(name)}&stem=${encodeURIComponent(s)}`);
    else lent = true;
    a = await api(`/api/sample?name=${encodeURIComponent(name)}`);
    const st = await api(`/api/sample?name=${encodeURIComponent(name)}&part=start`);
    if (Array.isArray(st?.lanes)) starter = { lanes: st.lanes, extra: st.extra || [] };
  }
  if ($('#songpick').value !== value) return;
  if (!a?.midi?.tracks?.length) return $('#transport').replaceChildren(h('span', { class: 'dim' }, 'that song could not be read.'));
  const song = songFromAnalysis(a, value, $('#songpick').selectedOptions[0]?.textContent || '', own || (job ? (s) => media(job, `stems/${s}.mp3`) : null));
  if (lent) song.missingSay = 'this copy of the sample song came without its recordings. its notes still play.';
  songJob = job;
  if (starter) song.starter = starter;
  player = createPlayer(song, media);
  unTransport = mountTransport($('#transport'), player);
  player.loadStems();
  if (view === 'song') draw();
}

// What the music editor may ask PlayMCP for, about the song that is open.
let songJob = null;
let songProject = null;
let songFinding = true; // until it is known whether the open project has a song
function songHost() {
  const pid = songProject;
  const job = songJob;
  const follow = async (jobId, say) => {
    for (let i = 0; i < 20; i++) {
      const w = await call('wait_job', { jobId, seconds: 25 });
      if (!w.ok) return w.error;
      const j = w.inner ?? {};
      const st = j.status || w.data?.status;
      say(`searching the library… ${j.progress != null ? `${j.progress}% ` : ''}${j.note || ''}`);
      if (st === 'failed' || st === 'error' || st === 'canceled') return `the search ${st}: ${j.error || j.note || ''}`;
      if (st === 'done' || st === 'succeeded' || st === 'complete') return null;
    }
    return 'the search is taking too long. it may still finish: open sounds again in a minute.';
  };
  return {
    ready: Boolean(pid && job && S.signedIn),
    url: media,
    // every instrument a sound search in this project has already found: free to browse
    async library() {
      // searches made here are remembered by id: a busy project's job list does not always show the newest ones
      const listed = (await jobsOf(pid, true)).filter((j) => j.kind === 'find_instruments' && j.status === 'done').map((j) => j.jobId);
      const jobs = [...new Set([...store.get(`finds:${pid}`, []), ...listed])].slice(0, 16).map((jobId) => ({ jobId }));
      const seen = new Set();
      const out = [];
      for (const j of jobs) {
        const r = await call('read_output', { jobId: j.jobId, file: 'instruments.json' });
        if (!r.ok) continue;
        const q = r.inner?.query || {};
        for (const i of r.inner?.instruments || []) {
          if (seen.has(i.id) || !i.preview) continue;
          seen.add(i.id);
          out.push({ ...i, job: j.jobId, asked: q.words || (q.stem ? `like the ${q.stem}` : '') });
        }
      }
      return out;
    },
    cost: (args) => call('find_instruments', { projectId: pid, analysisJobId: job, ...args, dryRun: true }),
    async find(args, say) {
      const r = await call('find_instruments', { projectId: pid, analysisJobId: job, ...args, idempotencyKey: `studio-${Date.now().toString(36)}` }, { confirm: true });
      if (!r.ok) return r.error;
      const jobId = r.inner?.jobId || r.data?.jobId;
      const bad = jobId ? await follow(jobId, say) : 'the search did not start.';
      if (jobId && !bad) store.set(`finds:${pid}`, [jobId, ...store.get(`finds:${pid}`, [])].slice(0, 12));
      credits();
      return bad;
    },
    audit: (chart) => call('audit_chart', { projectId: pid, analysisJobId: job, chart }),
    saveFile: (filename, text) => api('/api/save-file', { projectId: pid, filename, text, confirm: true }),
  };
}

function songView(root) {
  // a project of your own with no song yet: the first step is to bring one
  if (S.signedIn && project && songProject !== project && !store.get(`sample:${project}`, false)) {
    if (songFinding) return root.replaceChildren(h('div', { class: 'blank' }, icon('song', 80), h('p', {}, 'looking for this project’s song…')));
    return bringSong(root);
  }
  if (!player) return root.replaceChildren(h('div', { class: 'blank' }, icon('song', 80), h('p', {}, 'no song loaded'), h('small', {}, 'analyse a song with the music tools on the left, and it opens here')));
  unEditor = mountEditor(root, player, songHost());
}

// ---------- the game and video screens ----------

async function gameView(root, side) {
  const key = `game:${project || '-'}`;
  let shape = store.get('gameshape', 'desktop');
  const frame = h('div', { class: 'screen' });
  const box = h('input', { type: 'text', placeholder: 'the address of your game: a playmcp link, or one running on this pc', spellcheck: false, value: store.get(key, '') || games.get(project)?.url || '' });
  const load = () => {
    const url = box.value.trim();
    frame.className = `screen ${shape}`;
    if (!/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(url)) return frame.replaceChildren(h('div', { class: 'blank' }, icon('game', 80), h('p', {}, 'no game on screen'), h('small', {}, 'pick one on the right, or put its address in the box below')));
    store.set(key, url);
    frame.replaceChildren(h('iframe', { src: url, allow: 'autoplay; fullscreen; gamepad', sandbox: 'allow-scripts allow-same-origin allow-pointer-lock allow-forms' }));
  };
  box.addEventListener('keydown', (e) => e.key === 'Enter' && load());
  const shapes = h('div', { class: 'seg' });
  const drawShapes = () => shapes.replaceChildren(...['desktop', 'phone'].map((s) => h('button', { class: s === shape ? 'on' : '', title: `${s} size`, onclick: () => ((shape = s), store.set('gameshape', s), drawShapes(), load()) }, icon(s, 18))));
  drawShapes();
  root.replaceChildren(h('div', { class: 'chan' }, h('div', { class: 'stagewrap' }, frame), h('div', { class: 'chanbar' }, shapes, box, h('button', { class: 'ib', title: 'start the game over', onclick: load }, icon('reset', 18)))));
  load();
  side.hidden = false;
  const list = h('div', { class: 'side-body' });
  side.replaceChildren(h('header', { class: 'side-head' }, h('div', {}, h('h2', {}, 'your games'))), list);
  if (!S.signedIn) return list.append(h('p', { class: 'dim' }, 'sign in to list your published games.'));
  const r = await call('my_games', {});
  if (!r.ok) return list.append(h('p', { class: 'dim' }, r.error));
  const mine = Array.isArray(r.inner) ? r.inner : r.inner?.games || [];
  for (const g of mine) {
    const url = Object.values(g).find((v) => typeof v === 'string' && /^https:\/\//.test(v) && !/\.(png|jpe?g|webp|gif|mp4)(\?|$)/i.test(v));
    const pic = Object.values(g).find((v) => typeof v === 'string' && /^https:\/\/.*\.(png|jpe?g|webp)(\?|$)/i.test(v));
    if (url) list.append(h('button', { class: 'lrow', onclick: () => ((box.value = url), load()) }, pic ? h('img', { src: pic, alt: '', loading: 'lazy' }) : icon('game', 26), h('b', {}, (g.title || g.name || g.gameId || 'game').toLowerCase())));
  }
  if (!list.children.length) list.append(h('p', { class: 'dim' }, 'no published games found.'));
}

async function videoView(root, side) {
  const screen = h('div', { class: 'screen' }, h('div', { class: 'blank' }, icon('video', 80), h('p', {}, 'nothing playing'), h('small', {}, 'pick a reel or clip on the right')));
  root.replaceChildren(h('div', { class: 'chan' }, h('div', { class: 'stagewrap' }, screen)));
  side.hidden = false;
  const list = h('div', { class: 'side-body' });
  side.replaceChildren(h('header', { class: 'side-head' }, h('div', {}, h('h2', {}, 'reels and clips'))), list);
  if (!S.signedIn || !project) return list.append(h('p', { class: 'dim' }, S.signedIn ? 'pick a project to list its reels and clips.' : 'sign in to list your reels and clips.'));
  const jobs = await jobsOf(project);
  const vids = jobs.filter((j) => j.status === 'done').flatMap((j) => outputsOf(j).filter((m) => m.kind === 'video').map((m) => ({ m, j, pic: outputsOf(j).find((x) => x.kind === 'image') })));
  if (!vids.length) return list.append(h('p', { class: 'dim' }, 'no video made in this project yet.'));
  const show = (m, btn) => {
    player?.stop();
    screen.replaceChildren(h('video', { src: srcOf(m), controls: true, autoplay: true }));
    list.querySelector('.on')?.classList.remove('on');
    btn.classList.add('on');
  };
  list.append(...vids.map(({ m, j, pic }) => h('button', { class: 'lrow', onclick: (e) => show(m, e.currentTarget) }, pic ? h('img', { src: srcOf(pic), alt: '', loading: 'lazy' }) : icon('video', 26), h('b', {}, pretty(j.kind)), h('small', {}, new Date(j.finishedAt || j.createdAt).toLocaleDateString()))));
}

function helpersView(root) {
  const p = projects.find((x) => x.projectId === project);
  unEditor = mountChat(root, {
    h,
    icon,
    api,
    store,
    places: { project },
    about: () =>
      [
        p ? `project "${nameOf(p)}" (id ${p.projectId}, ${underOf(p)})` : 'no project chosen',
        player ? `open song "${player.song.title}", ${Math.round(player.song.duration)} seconds, ${Math.round(player.song.bpm || 0)} beats a minute${player.song.key ? `, in ${player.song.key.name}` : ''}${songJob ? `, analysis job ${songJob}` : ''}` : 'no song open',
        S.signedIn ? 'signed in to playmcp' : 'not signed in to playmcp',
      ].join('; '),
  });
}

// Blockrock, a music maker of its own, as it is on its own site today: when it gets better there, it is better here.
function blockrockView(root) {
  player?.stop();
  root.replaceChildren(
    h('div', { class: 'chan' },
      h('iframe', { class: 'rockframe', title: 'blockrock', src: BLOCKROCK, allow: `microphone ${BLOCKROCK}; midi ${BLOCKROCK}; autoplay ${BLOCKROCK}; clipboard-write ${BLOCKROCK}; local-network-access ${BLOCKROCK}` }),
      h('div', { class: 'chanbar' }, h('span', { class: 'dim' }, 'songs you make here are kept in this browser, for this screen. save one as a sound file to use it in a project.'), h('span', { class: 'grow' }), h('button', { class: 'ib text', onclick: () => go('song') }, 'bring a song into this project'), h('a', { class: 'ib text', href: BLOCKROCK, target: '_blank', rel: 'noopener' }, 'open it by itself'))),
  );
}

let release = null; // { version, latest, changes }
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
async function version() {
  release = await api('/api/version');
  if (!release.ok) return (release = null);
  const old = release.latest && newer(release.latest, release.version);
  $('#ver').textContent = old ? `${release.latest} is out` : release.version;
  $('#ver').classList.toggle('new', Boolean(old));
  if (view === 'news') draw();
}
function newsView(root) {
  if (!release) return root.replaceChildren(h('div', { class: 'blank' }, h('p', {}, 'this copy of the program is too old to say what changed.')));
  const old = release.latest && newer(release.latest, release.version);
  root.replaceChildren(h('div', { class: 'people' },
    h('header', {}, h('h1', {}, 'what is new'), h('p', { class: 'dim' }, `you have version ${release.version}. `, old ? h('span', {}, `to get ${release.latest}, run the set-up line again: `, h('code', {}, /Win/.test(navigator.platform) ? 'irm https://playmcpstation.pages.dev/install.ps1 | iex' : 'curl -fsSL https://playmcpstation.pages.dev/install.sh | sh')) : release.latest ? 'it is the newest one.' : 'the station site could not be asked whether there is a newer one.')),
    words(h, release.changes.replace(/^# .*\n/, ''))));
}

// enters a challenge, and goes on with the project playmcp makes for it
async function startFor(c) {
  const r = await call('join_challenge', { challengeId: c.challengeId }, { confirm: true });
  if (!r.ok) return r;
  const id = JSON.stringify(r.inner ?? r.data ?? '').match(/"projectId":"(p_[\w-]+)"/)?.[1];
  const l = await call('list_projects', {});
  if (l.ok && Array.isArray(l.inner)) projects = l.inner;
  if (id) (view = 'song'), await setProject(id);
  return r;
}

// ---------- the screen ----------

function go(next, opt) {
  view = next;
  store.set('view', view);
  draw(opt);
}

function draw(opt = {}) {
  unEditor?.();
  unEditor = null;
  un3d?.();
  un3d = null;
  one.pause();
  oneBtn?.classList.remove('on');
  closeDrawer();
  const root = $('#view');
  const side = $('#side');
  $('#app').classList.toggle('bare', view === 'stage'); // the game on the canvas has its own play controls
  side.hidden = true;
  side.replaceChildren();
  root.replaceChildren();
  if (view === 'home') homeView(root);
  else if (view === 'song') songView(root);
  else if (view === 'game') gameView(root, side);
  else if (view === 'video') videoView(root, side);
  else if (view === 'stage') unEditor = mountStage(root, side, { h, icon, api, store, games: () => allGames, signedIn: S.signedIn, hosted: Boolean(BACKEND), stopSong: () => (one.pause(), player?.stop()), sendFile, assetUrl, takes: takesOf });
  else if (view === 'helpers') helpersView(root);
  else if (view === 'blockrock') blockrockView(root);
  else if (view === 'news') newsView(root);
  else if (view === 'checks') unEditor = mountChecks(root, side, { h, icon, call, signedIn: S.signedIn, signIn: () => $('#sign').click(), project, games: () => allGames, store, media, jobs: () => jobsOf(project, true), credits, openCanvas: () => go('stage') });
  else if (view === 'challenges') unEditor = mountChallenges(root, { h, icon, call, signedIn: S.signedIn, signIn: () => $('#sign').click(), games: () => allGames, start: (c) => startFor(c) });
  else if (view === 'creators') unEditor = mountCreators(root, { h, icon, call, signedIn: S.signedIn, signIn: () => $('#sign').click(), games: () => allGames, cover: (pid) => { const m = store.get(`cover:${pid}`, null); return m && media(m.job, m.name); }, openCanvas: () => go('stage'), store });
  else if (view === 'room') unEditor = mountRoom(root, { h, icon, api, store });
  else if (view.startsWith('tool:')) toolView(root, side, view.slice(5), opt);
  else return go('home');
  drawRail();
  drawProject();
}

let drawerStage = null;
const TIER_TAG = { auto: 'runs by itself', special: 'special accounts', new: 'new' };
const usedStages = () => S.stages.filter((st) => S.tools.some((t) => t.stage === st.id && shown(t)));
const moreStages = () => usedStages().filter((st) => !STAGE_ICON[st.id]);
function closeDrawer() {
  $('#drawer').hidden = true;
  drawerStage = null;
  $('#rail')?.querySelector('.open')?.classList.remove('open');
}
function openDrawer(id, stages) {
  if (drawerStage === id) return closeDrawer();
  drawerStage = id;
  const d = $('#drawer');
  d.hidden = false;
  d.scrollTop = 0;
  d.replaceChildren(
    ...stages.flatMap((stage) => [
      h('h3', {}, stage.label.toLowerCase()),
      h(
        'div',
        { class: 'tiles' },
        S.tools
          .filter((t) => t.stage === stage.id && shown(t))
          .map((t) => h('button', { class: `tile${view === `tool:${t.name}` ? ' on' : ''}${t.tier === 'everyone' ? '' : ' hid'}`, title: t.plain || '', onclick: () => go(`tool:${t.name}`) }, toolPic(t.name, 76), h('span', {}, pretty(t.name)), t.tier === 'everyone' ? null : h('em', { title: t.tierWhy || '' }, TIER_TAG[t.tier] || t.tier), t.effects === 'spends credits' ? h('i', { class: 'dot', title: 'spends credits' }) : null)),
      ),
    ]),
    id === 'more' ? h('label', { class: 'showall', title: 'for people reviewing the studio: also show the tools the studio runs by itself and the ones for special accounts' }, h('input', { type: 'checkbox', checked: showAll, onchange: (e) => ((showAll = e.target.checked), store.set('showall', showAll), (drawerStage = null), drawRail(), openDrawer('more', moreStages())) }), 'show every tool the server offers') : null,
  );
  drawRail();
}

function drawRail() {
  const btn = (id, pic, title, on, click) => h('button', { class: `rb${on ? ' on' : ''}${drawerStage === id ? ' open' : ''}`, title, onclick: click }, icon(pic, 24), h('span', {}, title));
  const here = view.startsWith('tool:') ? byName.get(view.slice(5))?.stage : null;
  // the making stages get a button each; the housekeeping ones share "more"
  const making = usedStages().filter((st) => STAGE_ICON[st.id]);
  const rest = moreStages();
  $('#rail').replaceChildren(
    btn('home', 'home', 'projects', view === 'home', () => go('home')),
    btn('challenges', 'flag', 'challenges', view === 'challenges', () => go('challenges')),
    btn('song', 'song', 'song', view === 'song', () => go('song')),
    btn('game', 'game', 'play', view === 'game', () => go('game')),
    btn('stage', 'move', 'canvas', view === 'stage', () => go('stage')),
    btn('video', 'video', 'watch', view === 'video', () => go('video')),
    btn('checks', 'tick', 'checks', view === 'checks', () => go('checks')),
    btn('blockrock', 'keys', 'blockrock', view === 'blockrock', () => go('blockrock')),
    h('hr'),
    ...making.map((st) => btn(st.id, STAGE_ICON[st.id], st.label.toLowerCase().split(/[ &/]/)[0], here === st.id, () => openDrawer(st.id, [st]))),
    btn('more', 'more', 'more', rest.some((st) => st.id === here), () => openDrawer('more', moreStages())),
    h('hr'),
    btn('creators', 'share', 'creators', view === 'creators', () => go('creators')),
    btn('room', 'players', 'room', view === 'room', () => go('room')),
    btn('helpers', 'chat', 'ai chat', view === 'helpers', () => go('helpers')),
  );
}

function drawProject() {
  const p = projects.find((x) => x.projectId === project);
  const cover = p && store.get(`cover:${p.projectId}`, null);
  $('#proj').replaceChildren(cover ? h('img', { src: media(cover.job, cover.name), alt: '' }) : icon('home', 20), h('b', {}, p ? nameOf(p) : S.signedIn ? 'pick a project' : 'not signed in'));
}

async function credits() {
  if (!S.signedIn) return;
  const r = await call('credits', {});
  if (!r.ok) return;
  let n = null;
  JSON.stringify(r.inner ?? r.data, (k, v) => {
    if (typeof v === 'number' && n === null && /balance|credits|available/i.test(k)) n = v;
    return v;
  });
  if (n !== null) $('#credits').replaceChildren(h('b', {}, Math.round(n).toLocaleString()), ' credits');
}

// ---------- the box at the top ----------

const HINTS = {
  paint: 'picture image draw drawing background art painting character texture',
  cutout: 'cut cutout remove background transparent',
  make_clip: 'move moving animate animation clip video motion',
  sprite_cycle: 'walk run sprite frames loop cycle',
  make_mesh: '3d model mesh object',
  find_models: '3d model find library',
  process_model: '3d model shrink smaller optimize',
  peel_scene: 'depth layers parallax scene',
  find_instruments: 'sound instrument sample find',
  match_samples: 'sound kit samples match',
  analyze_music: 'song analyze analyse beats notes tempo sections stems',
  record_reel: 'reel record trailer',
  publish_game: 'publish ship release',
  host_bundle: 'host upload build bundle',
  credits: 'credits balance money cost',
  trending_songs: 'trending songs popular',
};
const PLACE_HINTS = { challenges: 'challenge prize rules deadline contest enter leaderboard win', creators: 'creators share sharing earnings plays likes comments link post',  home: 'projects home shelf made everything', song: 'song music notes editor piano stems recording', game: 'game play preview screen', stage: 'canvas arrange move position place drag resize layout edit tweak variables numbers sliders speed settings tune', video: 'video watch reel clip preview', helpers: 'ai chat ask llm model helpers claude codex copilot meshy' };
const STOP = new Set('a an the of to me my i want need make made making create with and for in on at it is some please can you'.split(' '));

function search(q) {
  const split = (s) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let words = split(q).filter((w) => w.length > 1 || /\d/.test(w));
  const kept = words.filter((w) => !STOP.has(w));
  if (kept.length) words = kept;
  if (!words.length) return [];
  const stem = (w) => w.replace(/(ing|es|s)$/, '');
  // whole words only: a match on the name or its everyday words counts for much more than one in the long description
  const score = (strong, weak) => {
    const A = new Set(split(strong).flatMap((w) => [w, stem(w)]));
    const B = new Set(split(weak).flatMap((w) => [w, stem(w)]));
    return words.reduce((n, w) => n + (A.has(w) || A.has(stem(w)) ? 4 : B.has(w) || B.has(stem(w)) ? 1 : 0), 0);
  };
  const hits = [];
  for (const [id, p] of Object.entries(PLACES)) hits.push({ kind: 'go to', title: p.title, pic: p.pic, score: score(`${p.title} ${PLACE_HINTS[id]}`, ''), go: () => go(id) });
  for (const t of S.tools.filter(shown)) {
    const fill = words.length >= 3 ? q.trim() : null;
    hits.push({ kind: 'tool', title: pretty(t.name), sub: t.plain, name: t.name, score: score(`${pretty(t.name)} ${HINTS[t.name] || ''}`, `${t.plain || ''} ${t.description || ''}`), go: () => go(`tool:${t.name}`, { fill }) });
  }
  for (const p of projects) hits.push({ kind: 'project', title: nameOf(p), pic: 'home', score: score(`${nameOf(p)} ${p.title}`, ''), go: () => setProject(p.projectId) });
  return hits.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 8);
}

function wireAsk() {
  const input = $('#ask');
  const list = $('#hits');
  let hits = [];
  let at = 0;
  const drawHits = () => {
    list.hidden = !hits.length;
    list.replaceChildren(...hits.map((x, i) => h('li', { class: i === at ? 'on' : '', onmousedown: (e) => (e.preventDefault(), pick(i)) }, x.name ? toolPic(x.name, 34) : icon(x.pic || 'tool', 24), h('small', {}, x.kind), h('b', {}, x.title), h('span', {}, x.sub || ''))));
  };
  const pick = (i) => {
    const x = hits[i];
    if (!x) return;
    input.value = '';
    hits = [];
    drawHits();
    input.blur();
    x.go();
  };
  input.addEventListener('input', () => {
    hits = search(input.value);
    at = 0;
    drawHits();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') at = Math.min(hits.length - 1, at + 1);
    else if (e.key === 'ArrowUp') at = Math.max(0, at - 1);
    else if (e.key === 'Enter') return pick(at);
    else if (e.key === 'Escape') return input.blur();
    else return;
    e.preventDefault();
    drawHits();
  });
  input.addEventListener('blur', () => (list.hidden = true));
  input.addEventListener('focus', drawHits);
  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.type !== 'range';
    if (e.key === 'Escape') closeDrawer();
    if (typing) return;
    if (e.key === '/') {
      e.preventDefault();
      input.focus();
    } else if (e.key === ' ' && player) {
      e.preventDefault();
      one.pause();
      player.toggle();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!$('#drawer').hidden && !e.target.closest('#drawer') && !e.target.closest('#rail')) closeDrawer();
  });
}

// ---------- start ----------

async function setProject(id) {
  project = id;
  store.set('project', id);
  songFinding = true;
  draw();
  const before = $('#songpick').value;
  await songOptions();
  if ($('#songpick').value !== before || !player) await loadSong($('#songpick').value);
  if (project !== id) return;
  songFinding = false;
  if (view === 'song' && !unEditor) draw();
}

function setTheme(t) {
  document.documentElement.dataset.theme = t;
  store.set('theme', t);
  document.dispatchEvent(new Event('studio-theme'));
}

async function start() {
  const q = new URLSearchParams(location.search);
  setTheme(q.get('theme') || store.get('theme', 'dark'));
  S = await api('/api/state');
  byName = new Map(S.tools.map((t) => [t.name, t]));
  const sign = $('#sign');
  sign.textContent = S.signedIn ? 'sign out' : 'sign in';
  sign.onclick = async () => {
    if (S.signedIn) {
      await api('/api/logout', {});
      return location.reload();
    }
    const r = await api('/api/login', {});
    if (r.ok) location.href = r.url;
  };
  $('#theme').append(icon('theme', 20));
  $('#theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'paper' ? 'dark' : 'paper');
  $('#mark').onclick = $('#proj').onclick = () => go('home');
  $('#ver').onclick = () => go('news');
  version();
  $('#noteb').append(icon('note', 20));
  $('#noteb').onclick = () => {
    const box = $('#notebox');
    box.hidden = !box.hidden;
    if (box.hidden) return;
    const ta = h('textarea', { rows: 5, placeholder: 'an idea, a problem, or something that should not be shown to everyone' });
    let kind = 'idea';
    const said = h('small', { class: 'dim' }, `about: ${view.replace('tool:', '').replace(/_/g, ' ')}`);
    box.replaceChildren(
      h('b', {}, 'leave a note'),
      said,
      ta,
      choice([['idea', 'idea or problem'], ['public', 'who should see this']], kind, (v) => (kind = v || 'idea')),
      h('button', { class: 'go small', onclick: async () => {
        const r = await api('/api/note', { text: ta.value, where: view, kind });
        if (!r.ok) return (said.textContent = r.error);
        ta.value = '';
        said.textContent = 'saved. thank you.';
        setTimeout(() => (box.hidden = true), 900);
      } }, 'save note'),
    );
    ta.focus();
  };
  if (S.signedIn) {
    const [r, g] = await Promise.all([call('list_projects', {}), call('my_games', {})]);
    projects = r.ok && Array.isArray(r.inner) ? r.inner : [];
    allGames = (g.ok && Array.isArray(g.inner) ? g.inner : g.inner?.games) || [];
    for (const x of allGames) if (x.projectId) games.set(x.projectId, x);
    if (q.get('project')) project = q.get('project');
    if (!projects.some((p) => p.projectId === project)) project = projects[0]?.projectId || '';
  } else project = '';
  // a link can name what to show: /?view=tool:paint
  const want = q.get('view');
  if (want) view = want;
  wireAsk();
  draw();
  credits();
  await songOptions();
  await loadSong($('#songpick').value);
  songFinding = false;
  if (view === 'song' && !unEditor) draw();
}

start();
