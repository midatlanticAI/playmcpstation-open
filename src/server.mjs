// The local web app. It listens on 127.0.0.1 only, holds the sign-in, and is
// the one place the browser page can reach PlayMCP through.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import { ROOT, WEB_DIR, WEB_PORT, MCP_URL, HOME, CLIENT_VERSION, STATION_URL, webRedirect } from './paths.mjs';
import { beginLogin, finishLogin, logout, signedIn } from './auth.mjs';
import { callTool, resetSession, NotSignedIn } from './mcp.mjs';
import { getCatalog, refreshCatalog, findTool, guideNames, guideText } from './catalog.mjs';
import { gateLevel, gateProblem, logCall, recentCalls } from './gate.mjs';
import * as room from './room.mjs';
import * as stage from './stage.mjs';
import * as localAi from './local-ai.mjs';

// Every state-changing request must carry this. It is handed only to the page
// this server serves, so another website open in the browser cannot make calls.
const PAGE_TOKEN = crypto.randomBytes(24).toString('hex');

// The hosted screen (the station site) may use this program too, once the person has connected
// it. Only the sites named here are answered at all, and only when they show the connect code,
// which this program makes once and keeps on this PC.
const STATION_SITES = stage.SCREENS;
const PAIR_FILE = path.join(HOME, 'pair.json');
function pairCode() {
  try {
    const c = JSON.parse(fs.readFileSync(PAIR_FILE, 'utf8')).code;
    if (typeof c === 'string' && c.length >= 32) return c;
  } catch {}
  const code = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(PAIR_FILE, JSON.stringify({ code }), { mode: 0o600 });
  return code;
}
const PAIR = pairCode();
const same = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
let returnTo = null; // the station site a sign-in was started from, to go back to

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const MEDIA_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm', '.glb': 'model/gltf-binary', '.json': 'application/json; charset=utf-8', '.mid': 'audio/midi' };

function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'content-type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(res.cors || {}),
    ...headers,
  });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('That file is too large.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Put a file into one of the person's PlayMCP projects by the road PlayMCP documents:
// upload_url answers with a signed address (as a curl line), and the bytes go there.
async function putAsset(projectId, filename, contentType, bytes) {
  const started = Date.now();
  const result = await callTool('upload_url', { projectId, filename, contentType });
  logCall({ name: 'upload_url', args: { projectId, filename }, ok: !result?.isError, ms: Date.now() - started, via: 'web' });
  const raw = (result?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {}
  const inner = data?.result ?? data ?? {};
  const curl = String(inner.curl || '');
  const target = (curl.match(/https:\/\/[^\s"']+/) || [])[0];
  if (!target) return { ok: false, error: 'PlayMCP did not give an address to send the file to.' };
  const headers = {};
  for (const m of curl.matchAll(/-H\s+(["'])(.+?)\1/g)) {
    const i = m[2].indexOf(':');
    if (i > 0) headers[m[2].slice(0, i).trim()] = m[2].slice(i + 1).trim();
  }
  const fields = [...curl.matchAll(/(?:-F|--form)\s+(["'])(.+?)\1/g)].map((m) => m[2]);
  let body = bytes;
  if (fields.length) {
    body = new FormData();
    for (const f of fields) {
      const i = f.indexOf('=');
      const v = f.slice(i + 1);
      if (v.startsWith('@')) body.append(f.slice(0, i), new Blob([bytes], { type: contentType }), filename);
      else body.append(f.slice(0, i), v);
    }
  }
  const method = (curl.match(/(?:-X|--request)\s+(\w+)/) || [])[1] || (fields.length ? 'POST' : 'PUT');
  const up = await fetch(target, { method, headers, body });
  if (!up.ok) return { ok: false, error: `PlayMCP refused the file (${up.status}).` };
  return { ok: true, assetId: inner.assetId || null, filename };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 8 * 1024 * 1024) {
        reject(new Error('Request too large.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new Error('The request was not valid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

// Saved song analyses in samples/<folder>/analysis.json, so the music editor
// has a real song to show before anyone signs in.
const SAMPLES_DIR = path.join(ROOT, 'samples');
function sampleNames() {
  try {
    return fs.readdirSync(SAMPLES_DIR).filter((n) => /^[a-z0-9-]+$/.test(n) && fs.existsSync(path.join(SAMPLES_DIR, n, 'analysis.json')));
  } catch {
    return [];
  }
}

// Files a PlayMCP job made (pictures, sound, video). The server's own links to
// them stop working after an hour, so the first time one is asked for it is
// fetched and kept in cache/media, and after that it is served from this PC.
const MEDIA_DIR = path.join(ROOT, 'cache', 'media');
const jobLinks = new Map(); // jobId -> { at, links: Map(file -> url) }
const inFlight = new Map();
function once(key, make) {
  if (!inFlight.has(key)) inFlight.set(key, make().finally(() => inFlight.delete(key)));
  return inFlight.get(key);
}
async function linksFor(job) {
  const have = jobLinks.get(job);
  if (have && Date.now() - have.at < 45 * 60 * 1000) return have.links;
  return once(`job:${job}`, async () => {
    const result = await callTool('get_result', { jobId: job });
    const text = (result?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    const data = JSON.parse(text);
    const inner = data && typeof data === 'object' && 'result' in data ? data.result : data;
    const links = new Map();
    for (const o of inner?.outputs || []) if (typeof o.file === 'string' && /^https:\/\//.test(o.url || '')) links.set(o.file, o.url);
    jobLinks.set(job, { at: Date.now(), links });
    return links;
  });
}
async function mediaFile(job, file) {
  if (!/^j_[A-Za-z0-9_-]{4,40}$/.test(job) || !/^[A-Za-z0-9._/ -]{1,200}$/.test(file) || file.includes('..') || file.startsWith('/')) return null;
  if (!MEDIA_TYPES[path.extname(file).toLowerCase()]) return null;
  const local = path.join(MEDIA_DIR, job, file.replace(/[/ ]/g, '__'));
  if (fs.existsSync(local)) return local;
  return once(`file:${job}:${file}`, async () => {
    const url = (await linksFor(job)).get(file);
    if (!url) return null;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`The file could not be fetched (${r.status}).`);
    const buf = Buffer.from(await r.arrayBuffer());
    fs.mkdirSync(path.dirname(local), { recursive: true });
    fs.writeFileSync(`${local}.part`, buf);
    fs.renameSync(`${local}.part`, local);
    return local;
  });
}
function sendFile(req, res, local, file) {
  const size = fs.statSync(local).size;
  const head = { 'content-type': MEDIA_TYPES[path.extname(file).toLowerCase()], 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes', ...(res.cors || {}) };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
    if (start > end || start >= size) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { ...head, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    return fs.createReadStream(local, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...head, 'content-length': size });
  fs.createReadStream(local).pipe(res);
}
const sampleStem = (name, stem) => path.join(SAMPLES_DIR, name, 'stems', `${stem}.mp3`);
const sampleHasStems = (name) => fs.existsSync(path.join(SAMPLES_DIR, name, 'stems'));
function sampleSource(name) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(SAMPLES_DIR, name, 'source.json'), 'utf8'));
    return { jobId: s.jobId || null, projectId: s.projectId || null };
  } catch {
    return { jobId: null, projectId: null };
  }
}

// ---------- talking with an AI program installed on this PC ----------
// The program is started with fixed arguments only; what the person wrote goes in through its
// input, never onto a command line. It runs in its own empty folder, with the person's own sign-in.
const CHAT = {
  claude: { args: ['-p'] },
  codex: { args: ['exec', '--skip-git-repo-check', '-'] },
};
const WORK_DIR = path.join(os.homedir(), '.playmcp-ui', 'work');
const chatting = new Set();

function findRunnable(name) {
  return new Promise((resolve) => {
    execFile(process.platform === 'win32' ? 'where' : 'which', [name], { windowsHide: true, timeout: 4000 }, (err, out) => {
      if (err) return resolve(null);
      const lines = String(out).split('\n').map((l) => l.trim()).filter(Boolean);
      resolve(process.platform === 'win32' ? lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) || null : lines[0] || null);
    });
  });
}

async function runHelper(id, prompt) {
  const prog = await findRunnable(id);
  if (!prog) return { ok: false, error: 'That program is not installed on this PC.' };
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const args = CHAT[id].args;
  const opts = { cwd: WORK_DIR, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] };
  const child = /\.(cmd|bat)$/i.test(prog)
    ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${prog}" ${args.join(' ')}"`], { ...opts, windowsVerbatimArguments: true })
    : spawn(prog, args, opts);
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ ok: false, error: 'It took longer than five minutes, so it was stopped.' });
    }, 300000);
    child.stdout.on('data', (c) => out.length < 300000 && (out += c));
    child.stderr.on('data', (c) => err.length < 20000 && (err += c));
    child.on('error', (e) => finish({ ok: false, error: `It could not be started: ${e.message}` }));
    child.on('close', (code) => {
      const text = out.trim();
      if (text) return finish({ ok: true, text });
      finish({ ok: false, error: `It gave no answer${code ? ` (it stopped with code ${code})` : ''}. ${err.trim().split('\n').slice(-2).join(' ').slice(0, 300)}` });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

// Which coding helpers are installed on this PC. Only looks; runs nothing.
function findProgram(name) {
  return new Promise((resolve) => {
    execFile(process.platform === 'win32' ? 'where' : 'which', [name], { windowsHide: true, timeout: 4000 }, (err, out) => {
      resolve(err ? null : String(out).trim().split('\n')[0].trim() || null);
    });
  });
}
async function integrations() {
  const list = [
    { id: 'claude', label: 'claude code', does: 'writes the game code' },
    { id: 'codex', label: 'codex', does: 'writes the game code' },
    { id: 'copilot', label: 'copilot', does: 'writes the game code' },
  ];
  for (const it of list) {
    it.found = Boolean(await findProgram(it.id));
    it.chat = Boolean(CHAT[it.id]);
  }
  const mine = await localAi.status();
  list.push({ id: 'local', label: 'free, on this pc', does: 'answers questions', found: mine.running && mine.models.some((m) => m.here), chat: true, local: mine });
  list.push({ id: 'meshy', label: 'meshy', does: 'makes 3d models', found: false, needsKey: true });
  return list;
}

const STUDIO_CSP =
  "default-src 'self'; img-src 'self' https: data: blob:; media-src 'self' https: blob:; style-src 'self'; script-src 'self'; connect-src 'self' blob:; frame-src https: http://127.0.0.1:* http://localhost:* http://*.localhost:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

let liveError = null;

// Sends changed files of a game to PlayMCP, over the same address. Said yes to on the canvas screen first.
async function hostGame({ files, ...args }) {
  const started = Date.now();
  // words travel in the call; pictures and sound are put in the project first, and named in it
  args.files = files.filter((f) => typeof f.text === 'string');
  const include = [];
  for (const f of files.filter((x) => typeof x.text !== 'string')) {
    const name = f.path.split('/').pop().replace(/[^\w.-]/g, '-').slice(-80);
    const r = await putAsset(args.projectId, name, MEDIA_TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream', f.text);
    if (!r.ok || !r.assetId) throw new Error(r.error || `PlayMCP did not take ${name}.`);
    include.push({ assetId: r.assetId, as: f.path });
  }
  if (include.length) args.include = include;
  const result = await callTool('host_bundle', args);
  const text = (result?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  const bad = result?.isError || data?.ok === false;
  logCall({ name: 'host_bundle', args: { projectId: args.projectId, siteId: args.siteId, files: files.map((f) => f.path) }, ok: !bad, ms: Date.now() - started, via: 'web' });
  if (bad) throw new Error(`PlayMCP did not take the change: ${String(data?.message || data?.error?.message || data?.error || text).slice(0, 300)}`);
}

async function tryRefresh() {
  if (!signedIn()) return;
  try {
    await refreshCatalog();
    liveError = null;
  } catch (e) {
    liveError = e.message;
  }
}

function state() {
  const c = getCatalog();
  return {
    server: MCP_URL,
    signedIn: signedIn(),
    source: c.source,
    asOf: c.asOf,
    liveError,
    stages: c.stages,
    tools: c.tools,
    gone: c.gone,
    guides: guideNames(),
  };
}

async function handleCall(body) {
  const { name, args = {}, confirm, typed } = body;
  if (typeof name !== 'string' || !name) return { status: 400, body: { ok: false, error: 'No tool named.' } };
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    return { status: 400, body: { ok: false, error: 'Arguments must be a JSON object.' } };
  }
  const tool = findTool(name); // a name the catalog lacks is treated as unclassified
  const problem = gateProblem(tool, name, args, { confirm, typed });
  if (problem) return { status: 409, body: { ok: false, needs: gateLevel(tool, args), error: problem } };
  const started = Date.now();
  try {
    const result = await callTool(name, args);
    const ms = Date.now() - started;
    logCall({ name, args, ok: !result?.isError, ms, via: 'web' });
    return { status: 200, body: { ok: true, result, ms } };
  } catch (e) {
    const ms = Date.now() - started;
    logCall({ name, args, ok: false, ms, via: 'web', error: e.message });
    if (e instanceof NotSignedIn) return { status: 401, body: { ok: false, error: e.message, signIn: true } };
    return { status: 502, body: { ok: false, error: e.message, rpc: e.rpc, ms } };
  }
}

async function route(req, res, port) {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  // Only answer requests addressed to this machine by its loopback name.
  const host = (req.headers.host || '').toLowerCase();
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 403, 'Wrong host.');

  // a station site: answered only if it is on the list, trusted only with the connect code
  const origin = req.headers.origin || '';
  const station = STATION_SITES.includes(origin);
  if (station) res.cors = { 'access-control-allow-origin': origin, vary: 'origin', 'access-control-allow-private-network': 'true', 'access-control-expose-headers': 'content-range, accept-ranges, content-length' };
  if (req.method === 'OPTIONS') {
    if (!station) return send(res, 403, 'Wrong origin.');
    res.writeHead(204, { ...res.cors, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type, x-station-pair, range', 'access-control-max-age': '600' });
    return res.end();
  }
  const paired = same(req.headers['x-station-pair'], PAIR) && (station || !origin);
  const trusted = req.headers['x-page-token'] === PAGE_TOKEN || paired;
  if (req.method === 'GET' && url.pathname === '/station/hello') return send(res, 200, { ok: true, app: 'playmcp-station', version: CLIENT_VERSION, paired });
  if (req.method === 'GET' && url.pathname === '/pair') {
    // the person lands here from the station site's "connect" button, and goes back carrying the code
    const to = url.searchParams.get('to') || '';
    if (!STATION_SITES.includes(to)) return send(res, 400, 'This program does not know that site, so it will not connect to it.');
    const page = `<!doctype html><meta charset="utf-8"><title>connect playmcp station</title><link rel="stylesheet" href="/studio.css"><body><div class="blank pairpage"><p>connect this pc to ${to.replace(/^https?:\/\//, '')}?</p><small>the site becomes the screen for the playmcp program running on this pc. your sign-ins stay here; the site never receives them.</small><a class="go" href="${to}/#pair=${PAIR}">yes, connect</a></div></body>`;
    return send(res, 200, page, { 'content-type': TYPES['.html'], 'content-security-policy': "default-src 'none'; style-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'", 'referrer-policy': 'no-referrer' });
  }

  if (url.pathname === '/mcp') {
    // the room connector: an AI program on this pc, let in by the room code. never a web page.
    if (origin) return send(res, 403, 'Wrong origin.');
    if (req.method !== 'POST') return send(res, 405, 'Post only.');
    const given = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
    if (!room.codeMatches(given)) return send(res, 401, { ok: false, error: 'The room code is missing or wrong.' });
    const member = room.cleanName(req.headers['x-room-name'] || url.searchParams.get('as'));
    if (!member || member === room.PERSON) return send(res, 400, { ok: false, error: 'Give a name for the room: a short lowercase word.' });
    const msg = await readBody(req);
    const answer = await room.handleRpc(msg, member, (stop) => res.on('close', () => res.writableEnded || stop()));
    if (res.destroyed) return;
    if (!answer) {
      res.writeHead(202);
      return res.end();
    }
    return send(res, 200, answer);
  }

  if (req.method === 'GET') {
    if (url.pathname === '/classic') {
      const html = fs.readFileSync(path.join(WEB_DIR, 'index.html'), 'utf8').replace('__PAGE_TOKEN__', PAGE_TOKEN);
      return send(res, 200, html, {
        'content-type': TYPES['.html'],
        'content-security-policy':
          "default-src 'self'; img-src 'self' https: data: blob:; media-src https: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      });
    }
    if (url.pathname === '/oauth/callback') {
      try {
        await finishLogin(url.searchParams);
        resetSession();
        await tryRefresh();
        const back = returnTo ? `${returnTo}/` : '/';
        returnTo = null;
        res.writeHead(302, { location: back });
        return res.end();
      } catch (e) {
        return send(res, 400, `Sign-in did not finish: ${e.message}\n\nGo back to http://127.0.0.1:${port}/ and try again.`);
      }
    }
    if (url.pathname === '/' || url.pathname === '/studio') {
      const html = fs.readFileSync(path.join(WEB_DIR, 'studio.html'), 'utf8').replace('__PAGE_TOKEN__', PAGE_TOKEN);
      // pictures and sound are asked for by the page's own tags, which cannot carry the page token in a header, so they carry it as a cookie
      return send(res, 200, html, { 'content-type': TYPES['.html'], 'content-security-policy': STUDIO_CSP, 'set-cookie': `pt=${PAGE_TOKEN}; HttpOnly; SameSite=Strict; Path=/api` });
    }
    const file = { '/app.js': 'app.js', '/style.css': 'style.css', '/studio.js': 'studio.js', '/studio-music.js': 'studio-music.js', '/studio-music-kit.js': 'studio-music-kit.js', '/studio-icons.js': 'studio-icons.js', '/studio-3d.js': 'studio-3d.js', '/studio-chat.js': 'studio-chat.js', '/studio-room.js': 'studio-room.js', '/studio-stage.js': 'studio-stage.js', '/studio-parts.js': 'studio-parts.js', '/pose-dots.js': 'pose-dots.js', '/studio-pose.js': 'studio-pose.js', '/studio-people.js': 'studio-people.js', '/studio-checks.js': 'studio-checks.js', '/studio.css': 'studio.css' }[url.pathname];
    if (file) return send(res, 200, fs.readFileSync(path.join(WEB_DIR, file)), { 'content-type': TYPES[path.extname(file)] });
    if (url.pathname.startsWith('/vendor/three/')) {
      // the 3D library, served from this folder's own copy. its add-ons ask for "three" by name; point them at the file.
      const base = path.join(ROOT, 'node_modules', 'three');
      const want = path.normalize(path.join(base, url.pathname.slice('/vendor/three/'.length)));
      if (!want.startsWith(base + path.sep) || path.extname(want) !== '.js' || !fs.existsSync(want)) return send(res, 404, 'No such file.');
      const code = fs.readFileSync(want, 'utf8').replace(/from\s+'three'/g, "from '/vendor/three/build/three.module.js'");
      return send(res, 200, code, { 'content-type': TYPES['.js'], 'cache-control': 'max-age=86400' });
    }
    if (url.pathname === '/api/media' || url.pathname === '/api/sample-media' || url.pathname === '/api/stage/asset') {
      if (!(req.headers.cookie || '').split(/;\s*/).includes(`pt=${PAGE_TOKEN}`) && !(same(url.searchParams.get('k'), PAIR) && (station || !origin))) return send(res, 403, 'Reload the page.');
      if (url.pathname === '/api/sample-media') {
        const name = url.searchParams.get('name') || '';
        const stem = url.searchParams.get('stem') || '';
        if (!sampleNames().includes(name) || !/^[a-z0-9_-]{1,40}$/.test(stem) || !fs.existsSync(sampleStem(name, stem))) return send(res, 404, 'No such file.');
        return sendFile(req, res, sampleStem(name, stem), 'x.mp3');
      }
      const file = url.searchParams.get('file') || '';
      if (url.pathname === '/api/stage/asset') {
        // one picture, sound or model of the open game, for the list of its files
        try {
          const a = await stage.asset(url.searchParams.get('open') || '', file, url.searchParams.get('which'));
          return a ? send(res, 200, a.bytes, { 'content-type': a.type, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", ...(res.cors || {}) }) : send(res, 404, 'No such file.');
        } catch (e) {
          return send(res, 400, e.message);
        }
      }
      try {
        const local = await mediaFile(url.searchParams.get('job') || '', file);
        return local ? sendFile(req, res, local, file) : send(res, 404, 'No such file.');
      } catch (e) {
        return send(res, e instanceof NotSignedIn ? 401 : 502, e.message);
      }
    }
    if (url.pathname.startsWith('/api/')) {
      if (!trusted) return send(res, 403, { ok: false, error: 'Reload the page.' });
      if (url.pathname === '/api/state') return send(res, 200, state());
      if (url.pathname === '/api/samples') return send(res, 200, { ok: true, samples: sampleNames().map((name) => ({ name, ...sampleSource(name), stems: sampleHasStems(name) })) });
      if (url.pathname === '/api/sample') {
        const name = url.searchParams.get('name') || '';
        if (!sampleNames().includes(name)) return send(res, 404, { ok: false, error: 'No such saved song.' });
        if (url.searchParams.get('part') === 'start') {
          const start = path.join(SAMPLES_DIR, name, 'start.json');
          return send(res, 200, fs.existsSync(start) ? fs.readFileSync(start) : Buffer.from('null'), { 'content-type': 'application/json; charset=utf-8' });
        }
        return send(res, 200, fs.readFileSync(path.join(SAMPLES_DIR, name, 'analysis.json')), { 'content-type': 'application/json; charset=utf-8' });
      }
      if (url.pathname === '/api/integrations') return send(res, 200, { ok: true, list: await integrations() });
      if (url.pathname === '/api/room') {
        const out = await room.screen(url.searchParams.get('after'), url.searchParams.get('hold') === '1', (stop) => res.on('close', () => res.writableEnded || stop()));
        if (res.destroyed) return;
        const bridge = path.join(ROOT, 'bin', 'room-mcp.mjs');
        return send(res, 200, { ...out, connect: [
          { id: 'claude', label: 'claude code', line: `claude mcp add --scope user playmcp-room -- node "${bridge}" claude` },
          { id: 'codex', label: 'codex', line: `codex mcp add playmcp-room -- node "${bridge}" codex` },
        ] });
      }
      if (url.pathname === '/api/stage') return send(res, 200, stage.about());
      if (url.pathname === '/api/stage/tunes') {
        try {
          return send(res, 200, { ok: true, ...stage.tunesNow(url.searchParams.get('open')) });
        } catch (e) {
          return send(res, 400, { ok: false, error: e.message, other: e.other });
        }
      }
      if (url.pathname === '/api/version') {
        const log = path.join(ROOT, 'CHANGELOG.md');
        // asks the station site which version is out; nothing about this pc is sent with it
        const latest = await fetch(`${STATION_URL}/version.json`, { signal: AbortSignal.timeout(4000) }).then((r) => (r.ok ? r.json() : null)).then((v) => (/^\d+\.\d+\.\d+$/.test(v?.version) ? v.version : null), () => null);
        return send(res, 200, { ok: true, version: CLIENT_VERSION, latest, changes: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '' });
      }
      if (url.pathname === '/api/activity') return send(res, 200, { calls: recentCalls() });
      if (url.pathname === '/api/guide') {
        const name = url.searchParams.get('name') || '';
        let text = guideText(name);
        if (text === null && guideNames().includes(name) && signedIn()) text = await callTool('guide', { name }).then((r) => (r.isError ? null : (r.content || []).map((c) => c.text || '').join('\n')), () => null);
        return text === null ? send(res, 404, { ok: false, error: 'that page is read from playmcp: sign in first.' }) : send(res, 200, { ok: true, text });
      }
    }
    return send(res, 404, 'Not found.');
  }

  if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
    if (!trusted) return send(res, 403, { ok: false, error: 'Reload the page.' });
    if (origin && !station && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) {
      return send(res, 403, { ok: false, error: 'Wrong origin.' });
    }
    if (url.pathname === '/api/upload-song') {
      // a song from this pc, sent as its plain bytes, into the project the person chose
      const projectId = url.searchParams.get('project') || '';
      const filename = (url.searchParams.get('name') || '').replace(/[^\w.-]/g, '-').slice(-80);
      const kind = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.flac': 'audio/flac' }[path.extname(filename).toLowerCase()];
      if (!/^p_[\w-]+$/.test(projectId) || !kind) return send(res, 400, { ok: false, error: 'Bring an mp3, wav, m4a, ogg or flac file.' });
      try {
        const bytes = await readRaw(req, 80 * 1024 * 1024);
        if (bytes.length < 1000) return send(res, 400, { ok: false, error: 'That file is empty.' });
        const r = await putAsset(projectId, filename, kind, bytes);
        return send(res, r.ok ? 200 : 502, r);
      } catch (e) {
        if (e instanceof NotSignedIn) return send(res, 401, { ok: false, error: e.message, signIn: true });
        return send(res, 502, { ok: false, error: e.message });
      }
    }
    if (url.pathname === '/api/stage/bring') {
      // a file the person picked on this pc, sent as its plain bytes, or one their project already made
      const q = (k) => url.searchParams.get(k) || '';
      try {
        let bytes;
        if (q('job')) {
          const local = await mediaFile(q('job'), q('file'));
          if (!local) return send(res, 404, { ok: false, error: 'That file is not there any more.' });
          bytes = fs.readFileSync(local);
          req.resume();
        } else bytes = await readRaw(req, 80 * 1024 * 1024);
        return send(res, 200, stage.bring(q('open'), q('path'), bytes, q('name')));
      } catch (e) {
        if (e instanceof NotSignedIn) return send(res, 401, { ok: false, error: e.message, signIn: true });
        return send(res, 400, { ok: false, error: e.message, other: e.other });
      }
    }
    const body = await readBody(req);
    if (url.pathname.startsWith('/api/stage/')) {
      try {
        const what = url.pathname.slice('/api/stage/'.length);
        if (what === 'open') return send(res, 200, await stage.openGame(body));
        if (what === 'browse') return send(res, 200, stage.browse(body.dir));
        if (what === 'draft') return send(res, 200, stage.keepDraft({ ...body, open: String(body.open) }));
        if (what === 'locks') return send(res, 200, await (body.free || body.back ? stage.settleLocks({ ...body, open: String(body.open) }) : stage.drift(String(body.open))));
        if (what === 'borrow') return send(res, 200, stage.borrow(body.siteId, String(body.open)));
        if (what === 'preview') return send(res, 200, await stage.preview(String(body.open)));
        if (what === 'save' || what === 'put-back') {
          if (body.confirm !== true) return send(res, 409, { ok: false, needs: 'confirm', error: 'Changing the game needs a yes.' });
          return send(res, 200, await (what === 'save' ? stage.save(hostGame, String(body.open)) : stage.putBack(hostGame, String(body.open))));
        }
      } catch (e) {
        if (e instanceof NotSignedIn) return send(res, 401, { ok: false, error: e.message, signIn: true });
        return send(res, e instanceof stage.StageError ? 400 : 502, { ok: false, error: e.message, other: e.other, newer: e.newer });
      }
      return send(res, 404, { ok: false, error: 'Not found.' });
    }
    if (url.pathname === '/api/login') {
      returnTo = station ? origin : null;
      return send(res, 200, { ok: true, url: await beginLogin(webRedirect()) });
    }
    if (url.pathname === '/api/room/say') return send(res, 200, room.say(room.PERSON, body.text, body.to));
    if (url.pathname === '/api/room/pin') return send(res, 200, room.pin(room.PERSON, body.key, body.value));
    if (url.pathname === '/api/room/task') return send(res, 200, room.taskAdd(room.PERSON, body.title, body.files));
    if (url.pathname === '/api/room/done') return send(res, 200, room.done(room.PERSON, String(body.id || ''), body.note));
    if (url.pathname === '/api/terminal') {
      // the person's own AI program, opened as itself in a terminal window on this pc
      const id = String(body.helper || '');
      if (!CHAT[id]) return send(res, 400, { ok: false, error: 'There is no such program here.' });
      const prog = await findRunnable(id);
      if (!prog) return send(res, 404, { ok: false, error: 'That program is not installed on this PC.' });
      fs.mkdirSync(WORK_DIR, { recursive: true });
      const opts = { cwd: WORK_DIR, detached: true, stdio: 'ignore' };
      const child =
        process.platform === 'win32'
          ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `start "playmcp station · ${id}" cmd /k ""${prog}""`], { ...opts, windowsVerbatimArguments: true })
          : process.platform === 'darwin'
            ? spawn('osascript', ['-e', `tell application "Terminal" to do script "cd '${WORK_DIR}' && '${prog}'"`, '-e', 'tell application "Terminal" to activate'], opts)
            : spawn('x-terminal-emulator', ['-e', prog], opts);
      child.on('error', () => {});
      child.unref();
      logCall({ name: `terminal:${id}`, args: {}, ok: true, ms: 0, via: 'web' });
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/local-ai/get') return send(res, 200, await localAi.get(String(body.model || '')));
    if (url.pathname === '/api/logout') {
      await logout();
      resetSession();
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/refresh') {
      if (!signedIn()) return send(res, 401, { ok: false, error: 'Sign in first.', signIn: true });
      await tryRefresh();
      return send(res, liveError ? 502 : 200, liveError ? { ok: false, error: liveError } : { ok: true });
    }
    if (url.pathname === '/api/note') {
      const text = String(body.text || '').trim().slice(0, 4000);
      if (!text) return send(res, 400, { ok: false, error: 'Nothing written.' });
      const dir = path.join(ROOT, 'feedback');
      fs.mkdirSync(dir, { recursive: true });
      const where = String(body.where || '').replace(/[^\w :.-]/g, '').slice(0, 80);
      fs.appendFileSync(path.join(dir, 'notes.md'), `\n## ${new Date().toISOString().slice(0, 16).replace('T', ' ')} · on: ${where || 'unknown'} · ${body.kind === 'public' ? 'about who should see this' : 'idea or problem'}\n\n${text}\n`);
      return send(res, 200, { ok: true, file: path.join(dir, 'notes.md') });
    }
    if (url.pathname === '/api/chat') {
      const id = String(body.helper || '');
      if (!CHAT[id] && id !== 'local') return send(res, 400, { ok: false, error: 'There is no chat with that one yet.' });
      if (chatting.has(id)) return send(res, 409, { ok: false, error: 'It is still answering the last question.' });
      const turns = (Array.isArray(body.turns) ? body.turns : []).slice(-16).map((t) => ({ by: t.by === 'you' ? 'Person' : 'You', text: String(t.text || '').slice(0, 12000) }));
      if (!turns.length || turns[turns.length - 1].by !== 'Person') return send(res, 400, { ok: false, error: 'Nothing was asked.' });
      const prompt = [
        'You are being asked from inside PlayMCP Studio, a local workstation app for making music games with PlayMCP (playmcp.io): a person brings a song, it is split into recordings and notes, and they build, review and publish a game from it.',
        'Answer the person directly, in plain everyday words, and keep it short. You cannot press buttons in the studio: say what to press or do instead. Do not change files, run commands, or spend PlayMCP credits unless the person asks for exactly that.',
        `Where the person is right now: ${String(body.about || 'unknown').slice(0, 1500)}`,
        'The conversation so far:',
        ...turns.map((t) => `${t.by}: ${t.text}`),
        'Reply to the last thing the person said.',
      ];
      chatting.add(id);
      const started = Date.now();
      try {
        const r = await (id === 'local' ? localAi.chat(prompt.slice(0, 3).join('\n\n'), turns) : runHelper(id, prompt.join('\n\n')));
        logCall({ name: `chat:${id}`, args: {}, ok: r.ok, ms: Date.now() - started, via: 'web' });
        return send(res, r.ok ? 200 : 502, r);
      } finally {
        chatting.delete(id);
      }
    }
    if (url.pathname === '/api/save-file') {
      // Put a small text file (edited notes, a chart) into one of the person's PlayMCP projects,
      // by the road PlayMCP documents: upload_url answers with a signed address, the bytes go there.
      if (body.confirm !== true) return send(res, 409, { ok: false, needs: 'confirm', error: 'Saving a file into the project needs a yes.' });
      const filename = String(body.filename || '').replace(/[^\w.-]/g, '-').slice(0, 80);
      const text = String(body.text || '');
      const projectId = String(body.projectId || '');
      if (!filename || !text || text.length > 4000000 || !/^p_[\w-]+$/.test(projectId)) return send(res, 400, { ok: false, error: 'That file cannot be saved.' });
      const started = Date.now();
      try {
        const result = await callTool('upload_url', { projectId, filename, contentType: 'application/json' });
        logCall({ name: 'upload_url', args: { projectId, filename }, ok: !result?.isError, ms: Date.now() - started, via: 'web' });
        const raw = (result?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
        let data = null;
        try {
          data = JSON.parse(raw);
        } catch {}
        const inner = data?.result ?? data ?? {};
        const curl = String(inner.curl || '');
        const target = (curl.match(/https:\/\/[^\s"']+/) || [])[0];
        if (!target) return send(res, 502, { ok: false, error: 'PlayMCP did not give an address to send the file to.', raw: raw.slice(0, 500) });
        const headers = {};
        for (const m of curl.matchAll(/-H\s+(["'])(.+?)\1/g)) {
          const i = m[2].indexOf(':');
          if (i > 0) headers[m[2].slice(0, i).trim()] = m[2].slice(i + 1).trim();
        }
        const fields = [...curl.matchAll(/(?:-F|--form)\s+(["'])(.+?)\1/g)].map((m) => m[2]);
        let sendBody = text;
        if (fields.length) {
          sendBody = new FormData();
          for (const f of fields) {
            const i = f.indexOf('=');
            const v = f.slice(i + 1);
            if (v.startsWith('@')) sendBody.append(f.slice(0, i), new Blob([text], { type: 'application/json' }), filename);
            else sendBody.append(f.slice(0, i), v);
          }
        }
        const method = (curl.match(/(?:-X|--request)\s+(\w+)/) || [])[1] || (fields.length ? 'POST' : 'PUT');
        const up = await fetch(target, { method, headers, body: sendBody });
        if (!up.ok) return send(res, 502, { ok: false, error: `PlayMCP refused the file (${up.status}).` });
        return send(res, 200, { ok: true, assetId: inner.assetId || null, filename });
      } catch (e) {
        if (e instanceof NotSignedIn) return send(res, 401, { ok: false, error: e.message, signIn: true });
        return send(res, 502, { ok: false, error: e.message });
      }
    }
    if (url.pathname === '/api/call') {
      const out = await handleCall(body);
      return send(res, out.status, out.body);
    }
  }
  return send(res, 404, 'Not found.');
}

export async function startServer({ port = WEB_PORT } = {}) {
  const server = http.createServer({ maxHeaderSize: 1 << 20 }, (req, res) => {
    route(req, res, port).catch((e) => {
      if (!res.headersSent) send(res, 500, { ok: false, error: e.message });
      else res.end();
    });
  });
  server.requestTimeout = 0; // wait_job may hold a call open for 50 seconds
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  // the tool list is asked for once the screen can already open: PlayMCP being slow must not keep the program shut
  await Promise.race([tryRefresh(), new Promise((r) => setTimeout(r, 4000).unref())]);
  server.on('close', () => stage.closeStage());
  return server;
}
