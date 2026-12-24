// The station site is only a screen. Everything real happens in the PlayMCP program running on
// the person's own PC: it holds their PlayMCP sign-in, makes the calls, keeps the files, and
// starts their own AI programs. This file connects the screen to that program and nothing else.
// No sign-in, song or file ever goes to this site's server; it serves these pages and that is all.
const HELPER = 'http://127.0.0.1:5220';
const KEY = 'station:pair';

// coming back from the program's "yes, connect" page with the connect code
if (location.hash.startsWith('#pair=')) {
  localStorage.setItem(KEY, location.hash.slice(6));
  history.replaceState(null, '', location.pathname + location.search);
}
const pair = () => localStorage.getItem(KEY) || '';

async function hello() {
  try {
    const r = await fetch(`${HELPER}/station/hello`, { headers: { 'x-station-pair': pair() } });
    return await r.json();
  } catch {
    return null;
  }
}

async function api(path, body) {
  try {
    const r = await fetch(HELPER + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-station-pair': pair(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    let data;
    try {
      data = await r.json();
    } catch {
      data = { ok: false, error: `the program on this pc answered ${r.status}.` };
    }
    return { status: r.status, ...data };
  } catch {
    return { status: 0, ok: false, error: 'the playmcp program on this pc is not answering. is it still running?' };
  }
}

async function uploadSong(projectId, file) {
  try {
    const r = await fetch(`${HELPER}/api/upload-song?project=${encodeURIComponent(projectId)}&name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'x-station-pair': pair(), 'content-type': 'application/octet-stream' }, body: file });
    return await r.json();
  } catch {
    return { ok: false, error: 'the file could not be sent.' };
  }
}

async function sendFile(path, blob) {
  try {
    const r = await fetch(HELPER + path, { method: 'POST', headers: { 'x-station-pair': pair(), 'content-type': 'application/octet-stream' }, body: blob });
    return await r.json();
  } catch {
    return { ok: false, error: 'the file could not be sent.' };
  }
}
const address = (path) => `${HELPER}${path}&k=${encodeURIComponent(pair())}`;
const sampleMedia = (name, stem) => `${HELPER}/api/sample-media?name=${encodeURIComponent(name)}&stem=${encodeURIComponent(stem)}&k=${encodeURIComponent(pair())}`;
const media = (job, file) => `${HELPER}/api/media?job=${encodeURIComponent(job)}&file=${encodeURIComponent(file)}&k=${encodeURIComponent(pair())}`;

// Newer browsers ask the person before a website may talk to a program on the same pc.
// Returns 'granted', 'prompt' (it will ask), 'denied', or 'unknown' (an older browser that does not ask).
async function mayReachPc() {
  for (const name of ['loopback-network', 'local-network-access']) {
    try {
      return (await navigator.permissions.query({ name })).state;
    } catch {}
  }
  return 'unknown';
}

// ---------- the screen shown until the program on this PC is connected ----------
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k === 'class' ? (e.className = v) : k.startsWith('on') ? e.addEventListener(k.slice(2), v) : e.setAttribute(k, v);
  e.append(...kids.filter((k) => k !== null));
  return e;
}
// three ways to the same place: a line to paste, a sentence for an ai, a file to double-click
function ways() {
  const win = /Win/.test(navigator.platform || navigator.userAgent);
  const copy = (text) => {
    const b = el('button', { class: 'ib text' }, 'copy');
    b.onclick = () => navigator.clipboard.writeText(text).then(() => ((b.textContent = 'copied'), setTimeout(() => (b.textContent = 'copy'), 1500)));
    return b;
  };
  const line = win ? `irm ${location.origin}/install.ps1 | iex` : `curl -fsSL ${location.origin}/install.sh | sh`;
  const said = `set up playmcp station on this computer for me. the steps are at ${location.origin}/setup.md`;
  return el(
    'div',
    { class: 'st-ways' },
    el('p', {}, win ? 'press the windows key, type powershell, press enter, and paste this:' : 'open terminal and paste this:'),
    el('div', { class: 'st-copy' }, el('code', {}, line), copy(line)),
    el('p', {}, 'or tell claude code, codex or another ai that can use your computer:'),
    el('div', { class: 'st-copy' }, el('code', {}, said), copy(said)),
    win ? el('p', {}, 'or ', el('a', { href: '/playmcp-station-setup.cmd', download: '' }, 'download this file'), ' and double-click it. windows says it does not know who made it, because the file is not signed yet: press more info, then run anyway.') : null,
  );
}

function connectScreen(found) {
  const state = el('b', { class: 'st-state' });
  const go = el('a', { class: 'go', href: `${HELPER}/pair?to=${encodeURIComponent(location.origin)}` }, 'connect this pc');
  const allow = el('p', { class: 'st-allow' });
  allow.hidden = true;
  const show = async (on) => {
    const may = on ? 'granted' : await mayReachPc();
    state.textContent = on ? 'the program is running on this pc.' : may === 'denied' ? 'this browser is not letting the site reach your pc.' : may === 'prompt' ? 'waiting for you to say allow.' : 'the program is not running on this pc yet.';
    state.classList.toggle('on', on);
    go.classList.toggle('off', !on);
    allow.hidden = on || (may !== 'denied' && may !== 'prompt');
    allow.textContent = may === 'denied'
      ? 'your browser blocked this site from reaching apps on this pc, so it cannot see the program. press the icon at the left end of the address bar, find the line about apps on this device (or local network), set it to allow, and reload this page.'
      : 'your browser will ask whether this site may reach other apps on this device. say allow: that is the site talking to the playmcp program on your own pc, and nothing else.';
  };
  show(found);
  document.getElementById('app').replaceChildren(
    el(
      'div',
      { class: 'st-connect' },
      el('h1', { class: 'mark' }, 'playmcp ', el('span', {}, 'station')),
      el('p', {}, 'a workstation for making music games with playmcp: your projects, the song as its real recordings and notes, every tool with its settings, and your own ai programs beside it.'),
      el('p', { class: 'dim' }, 'this site is the screen. the program runs on your own pc, signed in by you. your playmcp sign-in and your ai subscriptions stay on your pc and never pass through this site.'),
      el(
        'ol',
        {},
        el('li', {}, el('b', {}, 'set it up. '), 'it takes about a minute and brings everything it needs.', ways()),
        el('li', {}, el('b', {}, 'connect. '), 'press the button below and say yes on the page your pc shows.'),
      ),
      el('div', { class: 'st-row' }, go, state),
      allow,
      el('p', { class: 'dim' }, 'the ai chat works with claude code or codex if you have them, or with a free ai that runs on your pc. you pick that inside.'),
    ),
  );
  const timer = setInterval(async () => {
    const h = await hello();
    show(Boolean(h?.ok));
    if (h?.paired) {
      clearInterval(timer);
      location.reload();
    }
  }, 2500);
}

async function start() {
  const h = await hello();
  if (!h?.paired) return connectScreen(Boolean(h?.ok));
  window.PLAYMCP_BACKEND = { api, uploadSong, sendFile, address, media, sampleMedia, hosted: true };
  await import('/studio.js');
}
start();
