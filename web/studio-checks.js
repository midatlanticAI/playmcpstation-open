// Checks: is the game all right, what does it look like played, what does the judge think, what did people do.
// One button each, with its price on it. PlayMCP answers in long reports written for an ai; this screen takes
// the facts out of them and shows them beside the recording they are about. The full report is one press away.

const NAMES = {
  hook_alive: 'there is a picture before it starts', chapter_events: 'every chapter has surprises', hits_audible: 'presses stand out in the sound', first_change: 'something happens early', dead_stretch: 'no long still stretch',
  registers: 'starts up with playmcp', contract: 'uses the current playmcp format', chart_loaded: 'its presses load', orientations_declared: 'says which screen shapes it is for',
  starts: 'the song starts by itself', clock: 'the song moves while it plays', media_retimed: 'the sound runs on one clock', pause: 'pause works', resume: 'play goes on after a pause', seek: 'you can jump in the song',
  starts_on_start_game: 'the start button starts it', no_dom_ui: 'no buttons or text over the game', fills_viewport: 'fills the screen', ride_can_lose: 'you have to steer to score', bot_plays: 'it can play itself',
  band_heard: 'every press is heard', clip_matches_screen: 'recordings show the whole picture', nothing_blown: 'nothing is too bright to see', window_alive: 'something always happens', windows_recorded: 'every chapter was recorded', input_judged: 'presses are counted', review_machine: 'where it was tested',
};
// the failures people meet most, said for a person. an ai gets playmcp's own words with "copy for my ai".
const SAID = {
  band_heard: (v) => { const m = v.match(/tap sounds on (\d+)\/(\d+)/); return [m ? `the check heard ${m[1] === '0' ? 'none' : m[1]} of the ${m[2]} presses it listened for.` : 'some presses made no sound the check could hear.', 'the press sounds have to go through playmcp’s own band, or its recordings miss them.']; },
  clip_matches_screen: () => ['part of the picture is drawn outside the game’s main canvas, so recordings and share videos leave it out.', 'draw everything on the one canvas the game registers.'],
  no_dom_ui: () => ['there are buttons or text drawn over the game.', 'take them off, or tell playmcp when you publish that you asked for them.'],
  seek: () => ['jumping to another part of the song does not land where it should.', ''],
  hook_alive: () => ['before the song starts, the game shows an empty screen.', 'show a picture there: it is the thumbnail, and the first thing people see.'],
  chapter_events: () => ['a chapter goes on for too long without a surprise.', 'break the pattern at least every 30 seconds, with a big moment or a rest.'],
  hits_audible: () => ['presses are hard to hear over the song.', ''],
  bot_plays: () => ['the game does not score when it plays itself, and the feed and recordings rely on that.', ''],
};
const finding = (c) => {
  const said = SAID[String(c.id).replace(/_(landscape|portrait)$/, '')]?.(String(c.value || ''));
  return { bad: c.level === 'fail', head: plainId(c.id), what: said ? said[0] : tidy(c.value), fix: said ? said[1] : tidy(c.rule), raw: `${c.id}: ${c.value}. rule: ${c.rule}` };
};
const plainId = (id) => {
  const m = String(id).match(/^(.*?)_(landscape|portrait)$/);
  const key = m ? m[1] : String(id);
  return (NAMES[key] || key.replace(/_/g, ' ')) + (m ? (m[2] === 'portrait' ? ', on a phone' : ', on a wide screen') : '');
};
const tidy = (s) => String(s || '').replace(/\s*\(?guide\([^)]*\)[^).;]*\)?/g, '').replace(/\s*\(for the record[^)]*\)/g, '').replace(/\s+([.,;])/g, '$1').trim();
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const LEAD = 2; // a recording starts this long before the chapter's hardest seconds

// the part of a watch report that a fresh reviewer wrote comes only as words
export function blindReview(text) {
  const from = String(text || '').search(/^## The blind review/m);
  if (from < 0) return null;
  const part = text.slice(from).split(/\n(?=all \d+ chapter|## )/).filter((p, i) => i === 0)[0];
  const fixes = [...part.matchAll(/^\d+\.\s+(.+)$/gm)].map((m) => {
    const w = m[1].match(/^Chapter (\d+),\s*(?:\d+:)?(\d+:\d+(?:\.\d+)?)[^:]*?(?:–\s*[\d:.]+)?:\s+(.*)$/);
    return w ? { chapter: Number(w[1]), clip: secs(w[2]), fix: w[3] } : { fix: m[1] };
  });
  const stop = part.match(/^Where a viewer would stop:\s*(.+)$/m)?.[1];
  return { ready: /^\*\*READY/im.test(part), saw: tidy(part.match(/what it saw happen:\s*([^\n]+)/)?.[1]), fixes, stop: /^(none|nowhere)/i.test(stop || '') ? '' : stop };
}
function secs(s) {
  const m = String(s || '').match(/(\d+):(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// ---------- any answer, made readable ----------

const INNER = /^(ok|status|uid|idempotencyKey|content|structuredContent|text|worker|enough|dryRun)$/;
// PlayMCP's words with their markings turned into headings, lists and lamps. Always text, never markup from outside.
export function words(h, text) {
  const out = [];
  let list = null;
  const bold = (s) => s.split(/\*\*(.+?)\*\*/g).map((p, i) => (i % 2 ? h('b', {}, p) : p.replace(/(^|\s)[_`]([^_`]+)[_`](?=\s|$|[.,])/g, '$1$2')));
  for (const line of String(text).split('\n')) {
    const lamp = line.match(/^\s*[-*]\s*\[(PASS|FAIL|WARN|INFO)\]\s*([\w]+):\s*(.*)$/);
    const item = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
    if (lamp || item) {
      if (!list) out.push((list = h('ul', { class: 'rd-list' })));
      list.append(lamp ? h('li', { class: `lamp ${lamp[1].toLowerCase()}` }, h('b', {}, plainId(lamp[2])), h('small', {}, tidy(lamp[3]))) : h('li', {}, bold(item[1])));
      continue;
    }
    list = null;
    const head = line.match(/^#+\s+(.*)$/);
    if (head) out.push(h('h3', {}, bold(head[1])));
    else if (line.trim()) out.push(h('p', {}, bold(line)));
  }
  return h('div', { class: 'readable' }, out);
}
export function readable(h, value, text) {
  const isText = (v) => v === null || typeof v !== 'object';
  const say = (v) => (v === true ? 'yes' : v === false ? 'no' : v == null || v === '' ? 'none' : typeof v === 'number' ? v.toLocaleString() : String(v));
  const name = (k) => k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  function show(v, depth) {
    if (isText(v)) return typeof v === 'string' && /\n|^#|\*\*/.test(v) ? words(h, v) : h('span', {}, say(v));
    if (depth > 5) return h('span', {}, '…');
    if (Array.isArray(v)) {
      if (!v.length) return h('span', { class: 'dim' }, 'none');
      if (v.every(isText)) return h('span', {}, v.map(say).join(', '));
      return h('ol', { class: 'rd-items' }, v.slice(0, 60).map((x) => h('li', {}, show(x, depth + 1))), v.length > 60 ? h('li', { class: 'dim' }, `and ${v.length - 60} more`) : null);
    }
    const rows = Object.entries(v).filter(([k, x]) => !INNER.test(k) && x !== null && x !== '' && !(typeof x === 'string' && /^https:\/\/storage\./.test(x)));
    return h('dl', { class: 'rd' }, rows.flatMap(([k, x]) => [h('dt', {}, name(k)), h('dd', {}, typeof x === 'string' && /^https:\/\/\S+$/.test(x) ? h('a', { href: x, target: '_blank', rel: 'noopener' }, x.replace(/^https:\/\//, '').slice(0, 60)) : show(x, depth + 1))]));
  }
  // where the answer is written out in words, the data beside it only repeats it
  if (value && typeof value === 'object') {
    const inside = value.structuredContent || value;
    if (typeof inside.text === 'string' && inside.text.length > 60) return words(h, inside.text);
    return h('div', { class: 'readable' }, show(inside, 0));
  }
  return words(h, text || say(value));
}

// ---------- the screen ----------

const KINDS = {
  check: { tab: 'runs right', go: 'check that it runs', about: 'opens the game on a real machine and tries start, pause, jumping and both screen shapes. playmcp needs this before publishing.', takes: 'about a minute' },
  watch: { tab: 'watched', go: 'watch it played', about: 'plays the hardest seconds of every chapter and records them, picture and sound.', takes: 'about a minute a chapter' },
  judge: { tab: 'judged', go: 'ask the judge', about: 'reads the recordings and says what to fix, worst first.', takes: 'one to four minutes' },
  play: { tab: 'players', go: '', about: '', takes: '' },
};
const running = new Map(); // site + kind -> what it is doing, so leaving the screen loses nothing

export function mountChecks(root, side, { h, icon, call, signedIn, signIn, project, games, store, media, jobs, credits, openCanvas }) {
  let alive = true;
  let game = games().find((g) => g.projectId === project && g.siteId) || null;
  const typed = store.get(`site:${project}`, '');
  let site = game?.siteId || typed;
  let tab = store.get('checks:tab', 'check');
  const got = {}; // kind -> report, or { none: true }
  const price = {};
  let chapter = 0;
  let jump = null;
  let said = '';
  const outputs = new Map(); // job -> the files it made

  const blank = (...kids) => root.replaceChildren(h('div', { class: 'blank' }, icon('review', 80), ...kids));
  if (!signedIn) return blank(h('p', {}, 'sign in to check a game'), h('button', { class: 'go small', onclick: signIn }, 'sign in to playmcp')), () => {};
  if (!project) return blank(h('p', {}, 'pick a project first'), h('small', {}, 'the button at the top left lists them')), () => {};
  if (!site) {
    const box = h('input', { type: 'text', placeholder: 'its play link, or the id that starts with s_', spellcheck: false });
    const take = () => {
      const id = box.value.match(/\bs_[\w-]{6,}/)?.[0];
      if (!id) return box.focus();
      store.set(`site:${project}`, id);
      stop();
      stop = mountChecks(root, side, arguments[2]);
    };
    box.addEventListener('keydown', (e) => e.key === 'Enter' && take());
    let stop = () => {};
    blank(h('p', {}, 'this project has no published game to check yet'), h('small', {}, 'if your ai has put a build on playmcp, paste its play link here'), h('div', { class: 'bring-row' }, box, h('button', { class: 'go small', onclick: take }, 'use it')));
    return () => stop();
  }

  const key = (k) => `${site}:${k}`;
  const REPORT = { check: 'check_report', watch: 'watch_report', judge: 'judge_verdict', play: 'play_sessions' };
  async function read(kind) {
    const r = await call(REPORT[kind], kind === 'play' ? { siteId: site, limit: 40 } : kind === 'check' || kind === 'judge' ? { siteId: site, frames: false } : { siteId: site, sheets: false });
    if (!alive) return;
    const d = r.beside?.result?.structuredContent || r.beside || r.inner?.structuredContent || r.inner;
    // no report yet is an answer; anything else that goes wrong is said as it is
    got[kind] = r.ok && d ? d : /no (finished|check|watch|judge|review)|not (been )?(checked|watched|judged)|none yet|nothing/i.test(r.error || '') ? { none: true } : { none: true, trouble: r.error || 'playmcp gave no answer.' };
    draw();
  }
  async function ask(kind) {
    const r = await call(kind, { projectId: project, siteId: site, dryRun: true });
    if (!alive) return;
    price[kind] = r.ok ? r.inner?.cost || '' : { no: r.error };
    draw();
  }
  async function follow(kind, jobId) {
    const k = key(kind);
    running.set(k, 'started');
    store.set(`checking:${k}`, jobId);
    draw();
    let bad = '';
    for (let i = 0; i < 60; i++) {
      const w = await call('wait_job', { jobId, seconds: 25 });
      if (!w.ok) { bad = w.error; break; }
      const j = w.inner || {};
      const st = j.status || w.data?.status;
      if (/^(failed|error|canceled)$/.test(st)) { bad = `it ${st === 'canceled' ? 'was stopped' : 'failed'}: ${j.error || j.note || 'no reason given'}`; break; }
      if (/^(done|succeeded|complete)$/.test(st)) break;
      running.set(k, j.progress != null ? `${j.progress}%` : j.note || 'working');
      draw();
    }
    running.delete(k);
    store.set(`checking:${k}`, null);
    credits();
    if (!alive) return;
    said = bad;
    chapter = 0;
    await Promise.all([read(kind), listFiles()]);
    if (kind === 'watch') ask('judge');
  }
  // the price is on the button, so the press is the yes
  async function run(kind) {
    if (running.has(key(kind))) return;
    said = '';
    running.set(key(kind), 'starting');
    draw();
    const r = await call(kind, { projectId: project, siteId: site, idempotencyKey: `studio-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` }, { confirm: true });
    const jobId = r.inner?.jobId || r.data?.jobId;
    if (!r.ok || !jobId) {
      running.delete(key(kind));
      said = r.error || 'it did not start.';
      return alive && draw();
    }
    follow(kind, jobId);
  }

  // ----- what each report comes down to -----
  function findings(kind) {
    const d = got[kind];
    if (!d || d.none) return [];
    if (kind === 'check' || kind === 'watch') {
      const rows = (d.checks || d.flags || []).filter((c) => c.level === 'fail' || c.level === 'warn').map(finding);
      const b = kind === 'watch' && blindReview(d.text);
      return rows.concat(b ? b.fixes.map((f) => ({ bad: !b.ready, head: f.fix, chapter: f.chapter, clip: f.clip })) : []).sort((x, y) => y.bad - x.bad);
    }
    const p = d.verdict?.perceptual || {};
    const one = (bad) => (f) => ({ bad, head: f.what, what: f.seen, fix: f.fix, t: secs(f.where), chapter: Number(String(f.where).match(/chapter (\d+)/i)?.[1]) || null });
    return [...(p.blocking || []).map(one(true)), ...(d.verdict?.mechanical?.checks || []).filter((c) => c.level === 'fail').map(finding), ...(p.improve || []).map(one(false))];
  }
  function verdict(kind) {
    const d = got[kind];
    const f = findings(kind);
    const bad = f.filter((x) => x.bad).length;
    const n = (c, w) => `${c} ${w}${c === 1 ? '' : 's'}`;
    if (kind === 'check') return d.pass ? { good: true, word: 'it runs right' } : { word: `${n(bad, 'thing')} to fix before publishing` };
    if (kind === 'watch') return bad ? { word: `${n(bad, 'thing')} to fix` } : f.length ? { good: true, word: `fine, with ${n(f.length, 'note')}` } : { good: true, word: 'nothing wrong seen' };
    return d.pass ? { good: true, word: 'the judge is happy with it' } : bad ? { word: `${n(bad, 'thing')} to fix` } : { good: true, word: `nothing blocking, ${n(f.length, 'idea')}` };
  }
  const report = (list, about) =>
    [`${about} "${(game?.title || 'my game').toLowerCase()}" (site ${site}):`, '', ...list.map((f, i) => `${i + 1}. ${f.head}${f.t != null ? ` (at ${mmss(f.t)})` : f.chapter ? ` (chapter ${f.chapter})` : ''}${f.what ? `\n   seen: ${f.what}` : ''}${f.fix ? `\n   wanted: ${f.fix}` : ''}${f.raw ? `\n   playmcp's words: ${f.raw}` : ''}`), '', 'Fix only what is listed and leave the rest of the game alone. If the game folder has a station-locks.json, it lists what the person set by hand: keep those as they are and ask before changing any.'].join('\n');
  const copy = (e, list) => {
    const b = e.currentTarget;
    const was = b.textContent;
    navigator.clipboard.writeText(report(list, `What ${tab === 'judge' ? "PlayMCP's judge" : 'a PlayMCP check'} found in`)).then(() => (b.textContent = 'copied'), () => (b.textContent = 'could not copy'));
    setTimeout(() => (b.textContent = was), 1600);
  };

  // what a watch recorded. it comes in two kinds: each chapter's hardest seconds, or the whole song as sheets of frames and a few clips
  function recordings() {
    const w = got.watch;
    if (!w || w.none) return [];
    if (w.windows?.length) return w.windows.map((x) => {
      const clip = (x.files || []).find((f) => /\.(webm|mp4)$/.test(f));
      const still = (x.files || []).find((f) => /^still/.test(f)) || (x.files || []).find((f) => /\.jpg$/.test(f));
      return { file: clip || still, video: Boolean(clip), thumb: still, title: String(x.title || `chapter ${x.chapter}`).toLowerCase(), sub: `${mmss(x.t0)} to ${mmss(x.t1)}`, chapter: x.chapter, from: x.t0 - LEAD };
    }).filter((x) => x.file);
    const clips = (outputs.get(w.jobId) || []).filter((f) => /\.(webm|mp4)$/.test(f)).map((f) => ({ file: f, video: true, title: f.replace(/^clip-|\.\w+$/g, '').replace(/-/g, ' '), sub: 'clip' }));
    return clips.concat((w.sheets || []).map((x) => ({ file: x.file, thumb: x.file, title: String(x.label || x.file).replace(/"/g, '').toLowerCase(), sub: 'frame by frame', chapter: Number(x.chapter) + 1 })));
  }

  // ----- the picture in the middle -----
  let shownKey = '';
  function drawStage() {
    const w = got.watch;
    const items = recordings();
    const files = tab === 'check' && got.check && !got.check.none ? (outputs.get(got.check.jobId) || []).filter((f) => /\.jpe?g$/i.test(f)).slice(0, 8) : null;
    if (tab === 'play') return drawPlayers();
    if (tab !== 'check' && items.length) {
      const it = items[Math.min(chapter, items.length - 1)];
      const k = `${w.jobId}:${it.file}:${items.length}`;
      if (shownKey !== k) {
        shownKey = k;
        root.replaceChildren(
          h('div', { class: 'ck' },
            h('div', { class: 'ck-big' }, it.video ? h('video', { src: media(w.jobId, it.file), controls: true, loop: true, playsInline: true, preload: 'auto' }) : h('img', { src: media(w.jobId, it.file), alt: it.title })),
            h('div', { class: 'ck-chapters' }, items.map((x, i) => h('button', { class: i === chapter ? 'on' : '', onclick: () => ((chapter = i), draw()) }, x.thumb ? h('img', { src: media(w.jobId, x.thumb), alt: '', loading: 'lazy' }) : h('i', {}, icon('play', 26)), h('span', {}, x.title), h('small', {}, x.sub))))),
        );
      }
      const v = root.querySelector('video');
      if (v && jump != null) {
        const at = jump;
        const put = () => ((v.currentTime = at), v.pause());
        v.readyState ? put() : v.addEventListener('loadedmetadata', put, { once: true });
      }
      jump = null;
      return;
    }
    if (files?.length) {
      const k = `check:${got.check.jobId}`;
      if (shownKey === k) return;
      shownKey = k;
      return root.replaceChildren(h('div', { class: 'ck' }, h('div', { class: 'ck-frames' }, files.map((f) => h('figure', { class: /portrait/.test(f) ? 'tall' : '' }, h('img', { src: media(got.check.jobId, f), alt: f }), h('figcaption', {}, /^first/.test(f) ? 'before the song' : /portrait/.test(f) ? 'on a phone' : 'on a wide screen'))))));
    }
    shownKey = '';
    root.replaceChildren(h('div', { class: 'blank' }, icon('review', 80), h('p', {}, !got[tab] ? 'looking…' : tab === 'check' ? 'pictures from the check show here' : 'the recording shows here once it has been watched')));
  }
  function drawPlayers() {
    shownKey = '';
    const d = got.play;
    const list = d?.sessions || [];
    if (!list.length) return root.replaceChildren(h('div', { class: 'blank' }, icon('players', 80), h('p', {}, d ? (d.trouble ? d.trouble : 'nobody has played it on its play page yet') : 'looking…')));
    root.replaceChildren(
      h('div', { class: 'people ck-play' }, h('h2', {}, 'how far people got'),
        h('ol', {}, list.map((s) => {
          const part = Number(String(s.watched || '').match(/\((\d+)\s*%\)/)?.[1]) || (s.finished ? 100 : 0);
          return h('li', {},
            h('b', {}, s.kind === 'person' ? (s.mine ? 'you' : s.who || 'a player') : 'a test by an ai'),
            h('small', {}, [new Date(s.at).toLocaleDateString(), s.device, s.siteRev !== d.siteRev ? 'an older version' : ''].filter(Boolean).join(' · ')),
            h('div', { class: 'ck-far', title: s.watched || '' }, h('i')),
            h('span', {}, s.finished ? 'played to the end' : s.stoppedAt ? `stopped at ${s.stoppedAt.at}` : s.watched || ''),
            s.words ? h('p', {}, `“${typeof s.words === 'string' ? s.words : s.words.text || JSON.stringify(s.words)}”`) : null,
            Object.assign(h('var', {}), { hidden: true, part }));
        }))),
    );
    for (const li of root.querySelectorAll('.ck-play li')) li.querySelector('i').style.width = `${li.querySelector('var').part}%`;
  }

  // ----- the answer on the right -----
  function drawSide() {
    side.hidden = false;
    const d = got[tab];
    const k = KINDS[tab];
    const busy = running.get(key(tab));
    const list = findings(tab);
    const v = d && !d.none && tab !== 'play' ? verdict(tab) : null;
    const goto = (f) => () => {
      const items = recordings();
      const i = items.findIndex((x) => x.chapter === f.chapter);
      if (i >= 0) chapter = i;
      const it = items[chapter];
      if (it?.from != null) jump = Math.max(0, f.clip != null ? f.clip : f.t - it.from);
      draw();
    };
    const calls = tab === 'judge' && d?.verdict?.perceptual?.chapterCalls;
    const open = side.querySelector('.ck-all')?.open;
    const top = side.querySelector('.side-body')?.scrollTop || 0;
    const needsWatch = tab === 'judge' && got.watch && (got.watch.none || got.watch.stale);
    const p = price[tab];
    side.replaceChildren(
      h('header', { class: 'side-head' }, h('div', {}, h('h2', {}, (game?.title || 'your game').toLowerCase()), h('small', {}, 'checks'))),
      h('div', { class: 'side-body ck-side' },
        h('div', { class: 'seg st-tabs' }, Object.entries(KINDS).map(([id, x]) => h('button', { class: id === tab ? 'on' : '', 'data-check': id, onclick: () => ((tab = id), store.set('checks:tab', id), (said = ''), draw()) }, x.tab))),
        v ? h('p', { class: `ck-word${v.good ? ' good' : ''}`, role: 'status' }, icon(v.good ? 'tick' : 'flag', 22), v.word) : null,
        d?.stale ? h('p', { class: 'dim' }, 'this is about an older version of the game. run it again to see the one that is up now.') : null,
        d?.trouble ? h('p', { class: 'bad' }, d.trouble) : null,
        tab === 'judge' && d?.verdict?.perceptual?.verdict ? h('p', {}, d.verdict.perceptual.verdict) : null,
        d?.none || !d ? h('p', { class: 'dim' }, !d ? 'looking…' : k.about) : null,
        calls?.length ? h('table', { class: 'ck-calls' }, h('tr', {}, h('th', {}, 'chapter'), ['clear', 'pleasant', 'musical', 'looks'].map((x) => h('th', {}, x))), calls.map((c) => h('tr', {}, h('td', {}, String(c.chapter)), [c.readable, c.pleasant, c.musical, c.looks].map((x) => h('td', { class: /^(yes|strong|good)$/i.test(x) ? 'good' : 'bad' }, x || '?'))))) : null,
        list.length ? h('ol', { class: 'ck-list' }, list.map((f) =>
          h('li', { class: f.bad ? 'bad' : '' }, h('b', {}, f.raw ? `not yet: ${f.head}` : f.head), f.what && f.what !== f.head ? h('p', {}, f.what) : null, f.fix ? h('p', { class: 'ck-fix' }, f.fix) : null,
            h('div', { class: 'st-steps' },
              (f.t != null || f.clip != null) && recordings().some((x) => x.from != null) ? h('button', { class: 'ib text', onclick: goto(f) }, f.t != null ? `show me ${mmss(f.t)}` : 'show me') : null,
              h('button', { class: 'ib text', onclick: (e) => copy(e, [f]) }, 'copy for my ai'))))) : null,
        tab === 'judge' && d?.verdict?.perceptual?.strengths?.length ? [h('h3', {}, 'what works'), h('ul', { class: 'ck-good' }, d.verdict.perceptual.strengths.map((s) => h('li', {}, s)))] : null,
        tab === 'play' && d && !d.none ? h('p', { class: 'dim' }, d.sessions?.length ? 'a player who stops early has usually met something unclear or dull at that second.' : 'share the play page, and what people do shows up here.') : null,
        d && !d.none && (d.text || d.checks) ? h('details', { class: 'ck-all', open: Boolean(open) }, h('summary', {}, tab === 'check' ? `everything it tried (${(d.checks || []).length})` : 'the full report'), tab === 'check' ? h('ul', { class: 'rd-list' }, d.checks.map((c) => h('li', { class: `lamp ${c.level}` }, h('b', {}, plainId(c.id)), h('small', {}, tidy(c.value))))) : words(h, d.text)) : null),
      h('footer', { class: 'side-foot' },
        h('p', { class: `status${said ? ' bad' : ''}`, role: 'status' }, said || (busy ? `${busy}. it goes on if you leave this screen.` : tab === 'play' ? '' : needsWatch ? 'the judge reads a recording of this version, so it is watched first.' : `takes ${k.takes}.`)),
        tab === 'play' ? h('button', { class: 'go', onclick: () => read('play') }, 'look again')
          : needsWatch ? h('button', { class: 'go', disabled: running.has(key('watch')), onclick: () => ((tab = 'watch'), run('watch')) }, `watch it first${typeof price.watch === 'string' ? ` · ${price.watch}` : ''}`)
          : h('button', { class: 'go', disabled: Boolean(busy) || typeof p !== 'string', title: p?.no || '', onclick: () => run(tab) }, busy ? 'working…' : `${d && !d.none ? 'run it again' : k.go}${typeof p === 'string' ? ` · ${p}` : p?.no ? '' : ' · asking the price'}`),
        p?.no && !needsWatch && !said ? h('p', { class: 'dim' }, p.no) : null,
        h('div', { class: 'side-more' }, list.length > 1 ? h('button', { class: 'ib text', onclick: (e) => copy(e, list) }, 'copy it all for my ai') : null, h('button', { class: 'ib text', onclick: openCanvas }, 'open the canvas'))),
    );
    side.querySelector('.side-body').scrollTop = top;
  }
  function draw() {
    if (!alive) return;
    drawStage();
    drawSide();
  }
  draw();
  const listFiles = () => jobs().then((all) => {
    if (!alive) return;
    for (const j of all) outputs.set(j.jobId, (j.outputs || []).map((o) => o.file));
    draw();
  });
  listFiles();
  read('check');
  for (const kind of ['watch', 'judge', 'play']) read(kind);
  for (const kind of ['check', 'watch', 'judge']) {
    ask(kind);
    const left = store.get(`checking:${key(kind)}`, null);
    if (left && !running.has(key(kind))) follow(kind, left);
  }
  return () => (alive = false);
}
