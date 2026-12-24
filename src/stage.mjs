// The canvas: opens a game (a folder on this PC, or one hosted on PlayMCP), serves it at its own
// address with the hands and the live settings added, keeps the changes as a draft, and writes them
// into the game only when the person says so.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ROOT, WEB_DIR, HOME, GAME_PORT } from './paths.mjs';
import { scan, live, write } from './tunes.mjs';
import { moments, retime, scanPage, writePage, pageWords } from './pieces.mjs';

const DIR = path.join(HOME, 'stage');
const PLAYMCP = process.env.PLAYMCP_SITE || 'https://playmcp.io';
// where the canvas screen itself may be: this program, or the public station talking to it
export const SCREENS = ['https://playmcpstation.pages.dev', ...(process.env.PLAYMCP_STATION_SITES || '').split(',').map((s) => s.trim()).filter(Boolean)];
const PLACES_FILE = 'stage-places.js';
const LOCKS_FILE = 'station-locks.json';
const BROUGHT = path.join(DIR, 'brought'); // pictures, sounds and models put in place of a game's own
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.mp4': 'video/mp4', '.webm': 'video/webm', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.ktx2': 'image/ktx2', '.hdr': 'application/octet-stream', '.exr': 'application/octet-stream', '.wasm': 'application/wasm', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8', '.glsl': 'text/plain; charset=utf-8', '.vert': 'text/plain; charset=utf-8', '.frag': 'text/plain; charset=utf-8', '.wgsl': 'text/plain; charset=utf-8', '.mid': 'audio/midi', '.vtt': 'text/vtt', '.srt': 'text/plain; charset=utf-8', '.data': 'application/octet-stream' };

export class StageError extends Error {}
const no = (msg) => {
  throw new StageError(msg);
};

let game = null; // the one game that is open
const newId = () => crypto.randomBytes(9).toString('base64url');
// A window names the opening it belongs to, so that one window can never change another window's game.
function mine(open) {
  if (!game) no('No game is open on the canvas.');
  if (open !== undefined && open !== game.open) throw Object.assign(new StageError(`Another window opened ${game.title} on the canvas, so this one stopped here. Your changes are kept.`), { other: game.title });
  return game;
}
let server = null;

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const draftFile = (g) => path.join(DIR, `${g.key}.json`);
const readJson = (f, d) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return d;
  }
};
// Several files of a game, all or none: a file that cannot be written leaves the others as they were.
function writeAll(dir, files) {
  const todo = files.map((f) => {
    const to = path.resolve(dir, f.path);
    if (!to.startsWith(dir + path.sep) || (fs.existsSync(to) && !inFolder(dir, f.path))) no('A file outside the game was named.');
    return { ...f, to, old: fs.existsSync(to) ? fs.readFileSync(to) : null };
  });
  const done = [];
  const parts = [];
  try {
    for (const f of todo) if (f.text !== null) (fs.writeFileSync(`${f.to}.part`, f.text), parts.push(`${f.to}.part`));
    for (const f of todo) {
      done.push(f);
      if (f.text === null) fs.rmSync(f.to, { force: true });
      else fs.renameSync(`${f.to}.part`, f.to);
    }
  } catch (e) {
    const f = done.at(-1) || todo.filter((t) => t.text !== null)[parts.length] || todo[0];
    for (const d of done.slice(0, -1)) d.old === null ? fs.rmSync(d.to, { force: true }) : fs.writeFileSync(d.to, d.old);
    for (const t of parts) fs.rmSync(t, { force: true });
    no(`${f.path} could not be written${/EPERM|EACCES|EBUSY|EROFS/.test(e.code || '') ? ': it is read-only, or another program is holding it' : ` (${e.code || e.message})`}. Nothing in the game was changed.`);
  }
}
function writeFile(f, text) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.part`, text);
  fs.renameSync(`${f}.part`, f);
}

// ---------- reading a game's files ----------

// The real place of a file inside the opened folder, or null: nothing outside it, nothing hidden.
function inFolder(dir, rel) {
  if (/[\0]/.test(rel) || rel.split(/[\\/]/).some((p) => p.startsWith('.') || /[:]/.test(p))) return null;
  const want = path.resolve(dir, rel);
  if (!want.startsWith(dir + path.sep)) return null;
  try {
    // native: it also spells out Windows' short names (ENV~1 is .env)
    const real = fs.realpathSync.native(want);
    const root = fs.realpathSync.native(dir) + path.sep;
    if (!real.startsWith(root) || real.slice(root.length).split(path.sep).some((p) => p.startsWith('.')) || !fs.statSync(real).isFile()) return null;
    return want;
  } catch {
    return null;
  }
}

async function remote(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(60000), redirect: 'follow' });
  if ([403, 404, 410].includes(r.status)) return null;
  // busy is not the same as empty: taking it for empty would write over what is there
  if (!r.ok) no(`PlayMCP did not answer (${r.status}). Try again in a moment.`);
  return { bytes: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || 'application/octet-stream' };
}

// A file saved in another encoding would lose its accents if it were written back: it is shown, never changed.
function asText(g, rel, bytes) {
  const text = bytes.toString('utf8');
  Buffer.from(text).equals(bytes) ? g.odd.delete(rel) : g.odd.add(rel);
  return text;
}

// A text file of the game as it stands in the game itself, with none of the canvas's own additions.
async function source(g, rel) {
  if (g.kind === 'folder') {
    const f = inFolder(g.dir, rel);
    if (!f) return null;
    g.served.set(f, fs.statSync(f).mtimeMs);
    return asText(g, rel, fs.readFileSync(f));
  }
  if (g.text.has(rel)) return g.text.get(rel);
  const r = await remote(`${PLAYMCP}/s/${g.siteId}/${rel === g.entry ? '' : rel.split('/').map(encodeURIComponent).join('/')}`);
  if (!r) return null;
  let text = asText(g, rel, r.bytes);
  if (rel === g.entry) text = asUploaded(text);
  g.text.set(rel, text);
  return text;
}

// PlayMCP adds a base address and a small link helper to the page it serves. Neither is the game's.
export function asUploaded(html) {
  return html
    .replace(/<base href="\/s\/[^"]*">/, '')
    .replace(/<script>addEventListener\('click',function\(e\)\{if\(e\.defaultPrevented\|\|e\.button\)return;[\s\S]*?<\/script>/, '');
}

// ---------- the page, as the canvas runs it ----------

const TAG = /[ \t]*<script[^>]*\bsrc=["']?(?:\.?\/)?stage-places\.js[^>]*>\s*<\/script>[ \t]*\r?\n?/gi;
const SCRIPT = /<!--[\s\S]*?-->|(<script\b([^>]*)>)([\s\S]*?)(<\/script>)/gi;
function inlineScripts(html, each) {
  let n = 0;
  return html.replace(SCRIPT, (all, open, attrs, code, close) => {
    if (!open) return all;
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase();
    if (/\bsrc\s*=/i.test(attrs) || (type && type !== 'module' && !/javascript$/.test(type)) || !code.trim()) return all;
    return open + each(code, n++) + close;
  });
}
const inlineName = (file, n) => (n ? `${file} (${n + 1})` : file);

const tooBig = (code) => code.length > 700_000 || code.length / (code.split('\n').length || 1) > 400;
const notTheirs = (rel) => /(^|\/)(node_modules|vendor|vendors|lib|libs|three[\w.-]*)(\/|\.)/i.test(rel) || /\.min\.m?js$/i.test(rel);

function note(g, file, code) {
  if (g.packed.has(file)) g.packed.delete(file);
  if (tooBig(code)) return void g.packed.add(file);
  const { settings } = scan(code, file);
  if (settings.length) g.settings.set(file, settings);
  else g.settings.delete(file);
  g.rev++;
}
function valuesFor(g, file) {
  const out = {};
  for (const [id, t] of Object.entries(g.draft.tunes)) if (id.startsWith(`${file}|`)) out[id] = t.value;
  return out;
}
const wasFor = (g, file) => Object.fromEntries(Object.entries(g.draft.tunes).filter(([id]) => id.startsWith(`${file}|`)).map(([id, t]) => [id, t.was]));
// each setting inside a function has a numbered place the running game reads it from
function slotOf(g, id) {
  if (!g.slots.has(id)) g.slots.set(id, g.slots.size);
  return g.slots.get(id);
}
function asRun(g, file, code) {
  note(g, file, code);
  if (g.packed.has(file)) return code;
  // a number the code has changed since runs as the code has it, just as it will be saved
  const t = Object.entries(g.draft.tunes);
  return live(write(code, file, valuesFor(g, file), Object.fromEntries(t.map(([id, x]) => [id, x.was]))).code, file, (id) => slotOf(g, id));
}

// ---------- files put in place of the game's own, and moments moved ----------

const KINDS = Object.fromEntries([['picture', '.png .jpg .jpeg .webp .gif .avif'], ['sound', '.mp3 .wav .ogg .m4a .flac'], ['model', '.glb'], ['video', '.mp4 .webm']].flatMap(([k, l]) => l.split(' ').map((e) => [e, k])));
const broughtFile = (id) => path.join(BROUGHT, /^[\da-f]{16}\.\w{2,4}$/.test(id) ? id : 'none');
// what the first bytes say a file is, whatever it is called
function sort(b) {
  const at = (i, n) => b.toString('latin1', i, i + n);
  if (at(1, 3) === 'PNG') return '.png';
  if (b[0] === 0xff && b[1] === 0xd8) return '.jpg';
  if (at(0, 4) === 'RIFF') return at(8, 4) === 'WEBP' ? '.webp' : at(8, 4) === 'WAVE' ? '.wav' : null;
  if (at(0, 3) === 'GIF') return '.gif';
  if (at(0, 4) === 'glTF') return '.glb';
  if (at(0, 4) === 'OggS') return '.ogg';
  if (at(0, 4) === 'fLaC') return '.flac';
  if (at(4, 4) === 'ftyp') return /^avif/.test(at(8, 4)) ? '.avif' : /^M4A/.test(at(8, 4)) ? '.m4a' : '.mp4';
  if (at(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return '.mp3';
  if (b.readUInt32BE(0) === 0x1a45dfa3) return '.webm';
  return null;
}
// Keeps a file the person chose for a place in the game. The draft names it; the game's own stays as it is until a save.
export function bring(open, rel, bytes, name) {
  mine(open);
  const want = KINDS[path.extname(rel).toLowerCase()];
  if (!want || rel.length > 300) no('That is not a picture, sound, video or model of the game.');
  const ext = bytes.length > 12 ? sort(bytes) : null;
  if (!ext || KINDS[ext] !== want) no(`The game has a ${want} there, and that file is not one.`);
  // a browser reads a picture by its bytes, but a sound or a model by any name: only the same kind of file is safe there
  if (want !== 'picture' && ext !== path.extname(rel).toLowerCase()) no(`The game has a ${path.extname(rel)} file there, so it needs another ${path.extname(rel)}.`);
  const id = hash(bytes) + ext;
  if (!fs.existsSync(broughtFile(id))) {
    fs.mkdirSync(BROUGHT, { recursive: true });
    fs.writeFileSync(`${broughtFile(id)}.part`, bytes);
    fs.renameSync(`${broughtFile(id)}.part`, broughtFile(id));
  }
  return { ok: true, id, name: String(name || '').slice(0, 120) };
}
// The bytes of one of the game's own pictures, sounds or models, as the game has it.
async function original(g, rel) {
  if (g.kind === 'folder') {
    const f = inFolder(g.dir, rel);
    if (f) return fs.readFileSync(f);
  }
  const site = g.kind === 'site' ? g.siteId : g.borrow;
  if (!site) return null;
  return (await remote(`${PLAYMCP}/s/${site}/${rel.split('/').map(encodeURIComponent).join('/')}`))?.bytes || null;
}
export async function asset(open, rel, which) {
  mine(open);
  const ext = path.extname(rel).toLowerCase();
  if (!KINDS[ext] || rel.split(/[\\/]/).some((x) => x.startsWith('.') || x.includes(':'))) return null;
  // one the person brought, by its own name: which one it stands for does not matter
  if (which && which !== 'own') return fs.existsSync(broughtFile(which)) ? { bytes: fs.readFileSync(broughtFile(which)), type: TYPES[path.extname(which)] } : null;
  const swap = which !== 'own' && game.draft.swaps[rel];
  if (swap && fs.existsSync(broughtFile(swap.id))) return { bytes: fs.readFileSync(broughtFile(swap.id)), type: TYPES[path.extname(swap.id)] };
  const bytes = await original(game, rel);
  return bytes && { bytes, type: TYPES[(bytes.length > 12 && sort(bytes)) || ext] };
}
function withTimes(g, rel, text) {
  const missing = [];
  for (const [id, ops] of Object.entries(g.draft.times)) {
    const cut = id.lastIndexOf('|');
    if (id.slice(0, cut) !== rel) continue;
    const r = retime(rel, text, id.slice(cut + 1), ops);
    text = r.text;
    if (r.missing.length) missing.push(id);
  }
  return { text, missing };
}

function runtime() {
  const read = (f) => fs.readFileSync(path.join(WEB_DIR, f), 'utf8');
  return `window.__PLACES__=${JSON.stringify(game.draft.places)};\n${read('stage-hands.js')}\n${poseCode(movesIn(game.draft.places))}\n${read('stage-edit.js')}`;
}

// ---------- poses and moves ----------
// The posing code is written as modules, for the tests and the bench. A game gets it as one plain script.
const MOVES_DIR = path.join(WEB_DIR, 'moves');
export const moveList = () => JSON.parse(fs.readFileSync(path.join(MOVES_DIR, 'index.json'), 'utf8'));
const movesIn = (places) => [...new Set(Object.values(places).map((p) => p.body?.move).filter(Boolean))];
function poseCode(moves) {
  const plain = (f) => fs.readFileSync(path.join(WEB_DIR, f), 'utf8').replace(/^import .*$/gm, '').replace(/^export \{.*\};?\s*$/gm, '').replace(/^export /gm, '');
  const about = moveList();
  const list = Object.fromEntries(moves.map((id) => [id, JSON.parse(fs.readFileSync(path.join(MOVES_DIR, `${id}.json`), 'utf8'))]));
  // the first part names what the second one uses, and each keeps its own small helpers to itself
  return `(function () {
function make() {
var A = (function () {
${plain('pose-fit.js')}
return { PARENT, JOINTS, fit };
})();
var B = (function (PARENT, JOINTS) {
${plain('pose-body.js')}
return { vec, makeBody, follow, start, readMove };
})(A.PARENT, A.JOINTS);
return Object.assign({}, A, B);
}
window.__poseKit = make();
window.__poseKit.make = make;
window.__MOVES__ = ${JSON.stringify({ about: about.about, joints: about.joints, rest: about.rest, list })};
})();
${fs.readFileSync(path.join(WEB_DIR, 'stage-pose.js'), 'utf8')}`;
}

// The hands must be in place before anything of the game's own runs.
const FIRST = '<script src="/__stage/boot.js"></script>';
function atHead(html, tag) {
  const seen = tagsOf(html);
  const m = /<head\b[^>]*>/i.exec(seen) || /<html\b[^>]*>/i.exec(seen) || /<!doctype[^>]*>/i.exec(seen);
  return putIn(html, m ? m.index + m[0].length : html[0] === '\ufeff' ? 1 : 0, tag);
}
const putIn = (html, at, tag) => html.slice(0, at) + tag + html.slice(at);
// The page with everything that only looks like a tag blanked out: comments, and what scripts and styles hold.
const tagsOf = (html) => html.replace(/<!--[\s\S]*?-->|(<(script|style|title|textarea)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi, (all, open, _, body, close) => (open ? open + ' '.repeat(body.length) + close : ' '.repeat(all.length)));
// The saved moves go right after the PlayMCP script, which has to stay first, and before everything else.
function withPlaces(html, tag) {
  const seen = tagsOf(html);
  const first = /<script\b/i.exec(seen);
  const own = /<script[^>]*\bsrc=["']?[^"'\s>]*\/lib\/playmcp\.js[^>]*>\s*<\/script>/i.exec(seen);
  const base = /<base\b/i.exec(seen);
  let at = own && own.index === first.index ? own.index + own[0].length : atHead(html, '\0').indexOf('\0');
  if (base && base.index < at) at = base.index; // past it, the address would point somewhere else
  // on a line of its own where the page has lines, so that taking it out leaves the page as it was
  return putIn(html, at, /^\r?\n/.test(html.slice(at)) ? newline(html) + tag : tag);
}
const SEAL = /(<(?:script|link)\b[^>]*?)\s+integrity\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;

async function answer(req, res) {
  const say = (status, body, type = 'text/plain; charset=utf-8', more = {}) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', ...more });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  const host = (req.headers.host || '').toLowerCase();
  // g1.localhost and so on: a fresh address, and with it a fresh process, after a game froze the last one
  // not 127.0.0.1: that is the program's own address, and a game could fill its cookies until it no longer opens
  if (!new RegExp(`^(localhost|g\\d{1,4}\\.localhost):${GAME_PORT}$`).test(host)) return say(403, 'Wrong host.');
  if (req.method !== 'GET' && req.method !== 'HEAD') return say(405, 'This address only shows a game.');
  const g = game;
  if (!g) return say(404, 'No game is open on the canvas.');
  // a service worker would stay behind and answer for the next game opened here
  if (req.headers['service-worker']) return say(403, 'No service workers on the canvas.');
  const url = new URL(req.url, 'http://x');
  let p;
  try {
    p = decodeURIComponent(url.pathname);
  } catch {
    return say(400, 'Bad address.');
  }

  if (p === '/__stage/boot.js') return say(200, runtime(), TYPES['.js']);
  const move = /^\/__stage\/moves\/([\w-]{1,60})\.json$/.exec(p);
  if (move) return fs.existsSync(path.join(MOVES_DIR, `${move[1]}.json`)) ? say(200, fs.readFileSync(path.join(MOVES_DIR, `${move[1]}.json`)), TYPES['.json']) : say(404, 'No such move.');
  if (p === '/__stage/three.js' || p === '/__stage/three.core.js') return say(200, fs.readFileSync(path.join(ROOT, 'node_modules', 'three', 'build', p === '/__stage/three.js' ? 'three.module.js' : 'three.core.js')), TYPES['.js']);

  let rel = p.replace(/^\/+/, '');
  if (g.kind === 'site') rel = rel.replace(new RegExp(`^s/${g.siteId}/(~[^/]+/)?`), '');
  if (rel.split(/[\\/]/).some((x) => x.startsWith('.') || x.includes(':'))) return say(404, 'No such file in the game.');
  if (rel === '' || rel === g.entry) {
    let html = await source(g, g.entry);
    if (html === null) return say(404, 'The game has no page to open.');
    g.missing.clear();
    html = html.replace(TAG, '');
    const words = scanPage(html, tagsOf(html), g.entry);
    words.length ? g.settings.set(pageWords(g.entry), words) : g.settings.delete(pageWords(g.entry));
    const said = valuesFor(g, pageWords(g.entry));
    if (Object.keys(said).length) html = writePage(html, tagsOf(html), g.entry, said, wasFor(g, pageWords(g.entry))).code;
    html = inlineScripts(html, (code, n) => asRun(g, inlineName(g.entry, n), code));
    // the numbers are live in the code that runs here, so a seal on the original would refuse it
    html = html.replace(SEAL, '$1').replace(/<meta[^>]*http-equiv\s*=\s*["']?content-security-policy[^>]*>/gi, '');
    return say(200, atHead(html, FIRST), TYPES['.html'], { 'content-security-policy': `frame-ancestors http://127.0.0.1:* http://localhost:* ${SCREENS.join(' ')}` });
  }
  const ext = path.extname(rel).toLowerCase();
  if ((ext === '.js' || ext === '.mjs') && !/^(lib|engine)\//.test(rel)) {
    const code = await source(g, rel);
    if (code !== null && !g.odd.has(rel)) return say(200, notTheirs(rel) ? code : asRun(g, rel, code), TYPES['.js']);
  }
  if (KINDS[ext]) g.assets.has(rel) || (g.assets.set(rel, KINDS[ext]), g.rev++);
  const swap = g.draft.swaps[rel];
  if (swap && fs.existsSync(broughtFile(swap.id))) return file(req, res, broughtFile(swap.id), TYPES[path.extname(swap.id)] || 'application/octet-stream');
  if (ext === '.json') {
    const text = await source(g, rel);
    const m = text !== null && !g.odd.has(rel) ? moments(rel, text) : null;
    if (m) {
      g.data.set(rel, m);
      g.rev++;
      return say(200, withTimes(g, rel, text).text, TYPES['.json']);
    }
  }
  if (g.kind === 'folder') {
    const f = inFolder(g.dir, rel);
    if (f) return file(req, res, f, TYPES[ext] || 'application/octet-stream');
  }
  // the PlayMCP runtime and sound libraries, a hosted game's pictures and sound, and what a folder leaves to its hosted build
  const site = g.kind === 'site' ? g.siteId : g.borrow;
  const from = /^(lib|engine)\//.test(rel) ? `${PLAYMCP}/${rel}${url.search}` : site ? `${PLAYMCP}/s/${site}/${rel.split('/').map(encodeURIComponent).join('/')}` : null;
  const gone = () => {
    if (ext && !/favicon|\.map$/.test(rel) && g.missing.size < 500) g.missing.add(rel);
    return say(404, 'No such file in the game.');
  };
  if (!from) return gone();
  if (!g.bytes.has(from)) {
    const r = await remote(from);
    if (!r) return gone();
    g.missing.delete(rel);
    g.bytes.set(from, r);
    g.held += r.bytes.length;
    // a long session does not grow without end
    for (const [k, v] of g.bytes) {
      if (g.held < 400e6 || k === from) break;
      g.bytes.delete(k);
      g.held -= v.bytes.length;
    }
    return part(req, res, r.bytes, TYPES[ext] || r.type);
  }
  return part(req, res, g.bytes.get(from).bytes, TYPES[ext] || g.bytes.get(from).type);
}

function range(req, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (!m || (!m[1] && !m[2])) return null;
  const a = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const b = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  return a > b || a >= size ? 'bad' : [a, b];
}
function part(req, res, bytes, type) {
  const head = { 'content-type': type, 'cache-control': 'no-store', 'accept-ranges': 'bytes', 'cross-origin-resource-policy': 'same-origin' };
  const r = range(req, bytes.length);
  if (r === 'bad') return void res.writeHead(416, { 'content-range': `bytes */${bytes.length}` }).end();
  const out = r ? bytes.subarray(r[0], r[1] + 1) : bytes;
  res.writeHead(r ? 206 : 200, { ...head, 'content-length': out.length, ...(r ? { 'content-range': `bytes ${r[0]}-${r[1]}/${bytes.length}` } : {}) });
  res.end(req.method === 'HEAD' ? undefined : out);
}
function file(req, res, f, type) {
  const size = fs.statSync(f).size;
  const r = range(req, size);
  if (r === 'bad') return void res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
  res.writeHead(r ? 206 : 200, { 'content-type': type, 'cache-control': 'no-store', 'accept-ranges': 'bytes', 'cross-origin-resource-policy': 'same-origin', 'content-length': r ? r[1] - r[0] + 1 : size, ...(r ? { 'content-range': `bytes ${r[0]}-${r[1]}/${size}` } : {}) });
  if (req.method === 'HEAD') return void res.end();
  const s = fs.createReadStream(f, r ? { start: r[0], end: r[1] } : {});
  s.on('error', () => res.destroy());
  s.pipe(res);
}

async function listen() {
  if (server) return;
  const s = http.createServer({ maxHeaderSize: 1 << 20 }, (req, res) => {
    answer(req, res).catch((e) => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(`The game's file could not be read: ${e.message}`);
    });
  });
  await new Promise((ok, bad) => {
    s.once('error', (e) => bad(e.code === 'EADDRINUSE' ? new StageError(`Something else on this PC is using port ${GAME_PORT}, which the canvas needs. Close it, or start the program with PLAYMCP_UI_GAME_PORT set to another number.`) : e));
    s.listen(GAME_PORT, '127.0.0.1', ok);
  });
  server = s;
}
export function closeStage() {
  server?.close();
  server?.closeAllConnections?.();
  server = null;
  game = null;
}

// ---------- opening ----------

const ENTRIES = ['index.html', 'game.html', 'play.html'];
const entryOf = (dir) => ENTRIES.find((e) => fs.existsSync(path.join(dir, e))) || null;

const savedPlaces = (text) => {
  const m = /^window\.__PLACES__=(.*);\r?$/m.exec(text || '');
  try {
    return m ? JSON.parse(m[1]) : {};
  } catch {
    return {};
  }
};

// The moves count only while the page still loads them: an AI that rewrites the page may leave that line out.
async function placesNow(g) {
  const was = savedPlaces(await source(g, PLACES_FILE)); // asked first: PlayMCP being busy has to stop here, not pass for a game without moves
  TAG.lastIndex = 0;
  return TAG.test((await source(g, g.entry)) || '') ? was : {};
}

const unbuilt = (html) => /<script[^>]*\bsrc=["']([^"']+\.(?:tsx?|jsx|vue|svelte))["']/i.exec(html);
const plain = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi, (all, d, x, n) => (n ? { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[n.toLowerCase()] : String.fromCodePoint(Math.min(0x10ffff, d ? Number(d) : parseInt(x, 16)))));
const playable = (dir) => {
  const e = entryOf(dir);
  try {
    return Boolean(e) && !unbuilt(fs.readFileSync(path.join(dir, e), 'utf8'));
  } catch {
    return false;
  }
};

export async function openGame({ dir, siteId, projectId, title }) {
  let g;
  if (siteId) {
    if (!/^s_[\w-]{4,40}$/.test(siteId)) no('That does not look like a PlayMCP game.');
    g = { kind: 'site', siteId, projectId: /^p_[\w-]+$/.test(projectId || '') ? projectId : null, entry: 'index.html', key: `site-${siteId}`, title: String(title || siteId).slice(0, 120), text: new Map() };
  } else {
    let d = String(dir || '').trim().replace(/^["']|["']$/g, '');
    if (path.isAbsolute(d) && fs.existsSync(d) && fs.statSync(d).isFile()) d = path.dirname(d);
    if (!d || !path.isAbsolute(d)) no('Give the whole path of the folder your game is in.');
    if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) no('There is no such folder on this PC.');
    const full = path.resolve(d);
    const entry = entryOf(full);
    if (!entry) no('That folder has no index.html in it. Pick the folder that holds the page your game starts from.');
    g = { kind: 'folder', dir: full, entry, key: `folder-${hash(full.toLowerCase())}`, title: String(title || path.basename(full)).slice(0, 120) };
  }
  Object.assign(g, { settings: new Map(), packed: new Set(), bytes: new Map(), held: 0, rev: 0, slots: new Map(), missing: new Set(), odd: new Set(), served: new Map(), data: new Map(), assets: new Map(), open: newId(), rev2: 0 });
  const html = await source(g, g.entry);
  if (html === null) no(g.kind === 'site' ? 'PlayMCP does not have a game at that address.' : 'The game’s page could not be read.');
  if (g.odd.has(g.entry)) no(`${g.entry} is not saved as UTF-8, so the canvas cannot change it without spoiling its letters. Save it again as UTF-8 first.`);
  // a project that still needs building has a page the browser cannot run as it is
  const raw = unbuilt(html);
  if (raw) no(`This folder is the unbuilt project (its page starts ${raw[1]}). Build it, then open the folder the build made, usually "dist".`);
  g.saved = await placesNow(g);
  g.locks = readJson(locksFile(g), {});
  const d = readJson(draftFile(g), null);
  g.draft = { places: d?.places ? together(d.places, d.base || {}, g.saved) : { ...g.saved }, tunes: d?.tunes || {}, swaps: cleanSwaps(d?.swaps), times: cleanTimes(d?.times) };
  g.borrow = g.kind === 'folder' && /^s_[\w-]{4,40}$/.test(d?.borrow || '') ? d.borrow : null;
  if (g.kind === 'folder' && !title) g.title = plain(/<title[^>]*>([^<]{1,120})<\/title>/i.exec(html)?.[1] || g.title).trim() || g.title;
  await listen();
  game = g;
  if (g.kind === 'folder') {
    const recent = readJson(path.join(DIR, 'recent.json'), []).filter((r) => r.dir !== g.dir);
    writeFile(path.join(DIR, 'recent.json'), JSON.stringify([{ dir: g.dir, title: g.title, at: Date.now() }, ...recent].slice(0, 12)));
  }
  return about();
}

export function about() {
  if (!game) return { ok: true, open: false, recent: recent() };
  const g = game;
  return {
    ok: true,
    open: true,
    openId: g.open,
    draftRev: g.rev2,
    recent: recent(),
    kind: g.kind,
    title: g.title,
    dir: g.dir || null,
    siteId: g.siteId || null,
    projectId: g.projectId || null,
    url: `http://localhost:${GAME_PORT}/`,
    draft: g.draft,
    saved: g.saved,
    locks: g.locks,
    moves: moveList().moves,
    canPutBack: backups(g).length > 0,
    ...tunesNow(),
  };
}
export const recent = () => readJson(path.join(DIR, 'recent.json'), []).filter((r) => r.dir && fs.existsSync(r.dir));

// What the code offers so far. Files show up here as the game loads them.
export function tunesNow(open) {
  if (game && open) mine(open);
  if (!game) return { rev: 0, files: [], packed: [], missing: [], borrow: null, data: [], assets: [] };
  return {
    rev: game.rev,
    files: [...game.settings].map(([file, list]) => ({ file, settings: list.map(({ id, name, home, kind, value, raw, line, say, inside, page }) => ({ id, name, home, kind, value, raw, line, say, ...(page ? { page } : {}), ...(inside ? { slot: slotOf(game, id) } : {}) })) })),
    packed: [...game.packed],
    data: [...game.data].map(([file, m]) => ({ file, ...m })),
    assets: [...game.assets].map(([file, kind]) => ({ file, kind })),
    missing: [...game.missing].slice(0, 40),
    borrow: game.borrow || null,
    touched: touched(game),
  };
}

// Has somebody (the person's AI, most likely) changed a file since the running game read it?
function touched(g) {
  for (const [f, at] of g.served) {
    try {
      if (fs.statSync(f).mtimeMs !== at) return path.relative(g.dir, f).split(path.sep).join('/');
    } catch {
      return path.relative(g.dir, f).split(path.sep).join('/');
    }
  }
  return null;
}

// Folders to choose from, for the open-a-folder window.
export function browse(dir) {
  const roots = process.platform === 'win32' ? 'CDEFGH'.split('').map((l) => `${l}:\\`).filter((r) => fs.existsSync(r)) : ['/'];
  const want = String(dir || '').trim().replace(/^["']|["']$/g, '');
  if (want && !path.isAbsolute(want)) no('Type a whole path, such as C:\\games\\mine, or leave the box empty to look around from your home folder.');
  let at = want ? path.resolve(want) : os.homedir();
  try {
    if (fs.statSync(at).isFile()) at = path.dirname(at);
  } catch {}
  let list;
  try {
    list = fs.readdirSync(at, { withFileTypes: true });
  } catch {
    no('That folder cannot be opened.');
  }
  const dirs = list
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$') && e.name !== 'node_modules')
    .map((e) => ({ name: e.name, dir: path.join(at, e.name) }))
    .slice(0, 500)
    .map((e) => ({ ...e, game: playable(e.dir) }));
  dirs.sort((a, b) => b.game - a.game || a.name.localeCompare(b.name));
  return { ok: true, at, up: path.dirname(at) === at ? null : path.dirname(at), roots, game: playable(at), dirs };
}

// ---------- the draft ----------

const num = (v, lo, hi) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : 0);
const POSE = { hips: 3, bend: 3, look: 3, spin: 3, handL: 3, handR: 3, footL: 3, footR: 3, turnL: 3, turnR: 3, stepL: 3, stepR: 3, elbowL: 1, elbowR: 1, kneeL: 1, kneeR: 1 };
function cleanBody(b) {
  if (!b || typeof b !== 'object') return null;
  const three = (v, far) => [0, 1, 2].map((i) => Math.round(num(v[i], -far, far) * 1e4) / 1e4);
  const o = {};
  if (b.pose && typeof b.pose === 'object') {
    o.pose = {};
    for (const [k, n] of Object.entries(POSE)) if (b.pose[k] !== undefined) o.pose[k] = n === 3 ? (Array.isArray(b.pose[k]) ? three(b.pose[k], 720) : [0, 0, 0]) : Math.round(num(b.pose[k], -720, 720) * 1e4) / 1e4;
    if (b.pose.loose === true) o.pose.loose = true;
  }
  if (typeof b.move === 'string' && /^[\w-]{1,60}$/.test(b.move) && fs.existsSync(path.join(MOVES_DIR, `${b.move}.json`)) && b.move !== 'index') {
    o.move = b.move;
    const speed = num(b.speed ?? 1, 0.1, 4);
    if (speed !== 1) o.speed = speed;
  }
  if (b.still === true) o.still = true;
  const joints = Object.entries(b.joints || {}).filter(([k, v]) => /^[a-zA-Z]{2,10}$/.test(k) && Array.isArray(v)).slice(0, 25);
  if (joints.length) o.joints = Object.fromEntries(joints.map(([k, v]) => [k, three(v, 1e6)]));
  return Object.keys(o).length ? o : null;
}
export function cleanPlaces(p) {
  const out = {};
  for (const [k, v] of Object.entries(p || {}).slice(0, 2000)) {
    if (!/^(2d:|3d:\d+\/)/.test(k) || k.length > 600 || !v || typeof v !== 'object') continue;
    const s = v.s === undefined ? 1 : num(v.s, 0.01, 100) || 1;
    const r = num(v.r, -3600, 3600);
    const o = k[0] === '2' ? { x: num(v.x, -1e4, 1e4), y: num(v.y, -1e4, 1e4), s, r } : { p: [0, 1, 2].map((i) => num(v.p?.[i], -1e6, 1e6)), s, r };
    if (v.hide === true) o.hide = true;
    const body = o.p && cleanBody(v.body);
    if (body) o.body = body;
    const still = s === 1 && !r && !o.hide && !o.body && (o.p ? o.p.every((n) => !n) : !o.x && !o.y);
    if (!still) out[k] = o;
  }
  return out;
}
export function cleanSwaps(s) {
  const out = {};
  for (const [rel, v] of Object.entries(s || {}).slice(0, 500)) if (KINDS[path.extname(rel).toLowerCase()] && /^[\da-f]{16}\.\w{2,4}$/.test(v?.id || '')) out[rel] = { id: v.id, name: String(v.name || '').slice(0, 120), ...(v.look && typeof v.look === 'object' ? { look: Object.fromEntries(['hue', 'color', 'light', 'contrast', 'flip'].filter((k) => Number.isFinite(v.look[k])).map((k) => [k, v.look[k]])) } : {}), ...(/^[\da-f]{16}\.\w{2,4}$/.test(v.base || '') ? { base: v.base } : {}) };
  return out;
}
export function cleanTimes(s) {
  const out = {};
  const t = (v) => Number.isFinite(v) && v >= 0 && v < 36000;
  for (const [id, o] of Object.entries(s || {}).slice(0, 50)) {
    if (!/\.json\|/.test(id) || !o) continue;
    const move = (m) => t(m?.t) && Number.isFinite(m.was);
    const lane = (m) => (Number.isFinite(m.lane) ? { lane: Math.round(m.lane) } : {});
    const moved = Object.fromEntries(Object.entries(o.moved || {}).filter(([i, m]) => /^\d+$/.test(i) && move(m)).map(([i, m]) => [i, { was: m.was, t: m.t, ...lane(m) }]));
    const gone = Object.fromEntries(Object.entries(o.gone || {}).filter(([i, was]) => /^\d+$/.test(i) && Number.isFinite(was)));
    const added = (o.added || []).filter((a) => move(a) && Number.isInteger(a.like)).slice(0, 2000).map((a) => ({ like: a.like, was: a.was, t: a.t, ...lane(a) }));
    if (Object.keys(moved).length || Object.keys(gone).length || added.length) out[id] = { moved, gone, added };
  }
  return out;
}
export function keepDraft({ open, seen, places, tunes, swaps, times }) {
  mine(open);
  // the same game in two windows: the older picture of it must not wipe out the newer one
  if (seen !== undefined && seen !== game.rev2) throw Object.assign(new StageError('This game is open in another window too, and it was changed there.'), { newer: true });
  const t = {};
  for (const [id, x] of Object.entries(tunes || {}).slice(0, 5000)) if (id.includes('|') && x && ['number', 'string', 'boolean'].includes(typeof x.value)) t[id] = { value: x.value, was: String(x.was ?? '') };
  // an older screen sends no swaps or times: what is there stays
  game.draft = { places: cleanPlaces(places), tunes: t, swaps: swaps ? cleanSwaps(swaps) : game.draft.swaps, times: times ? cleanTimes(times) : game.draft.times };
  game.rev2++;
  store(game);
  return { ok: true, draftRev: game.rev2, places: game.draft.places };
}

// A game's folder often leaves its recordings on PlayMCP: they are taken from the hosted build, for looking only.
export function borrow(siteId, open) {
  mine(open);
  if (game?.kind !== 'folder') no('Only a game in a folder can do that.');
  if (siteId && !/^s_[\w-]{4,40}$/.test(siteId)) no('That does not look like a PlayMCP game.');
  game.borrow = siteId || null;
  game.missing.clear();
  store(game);
  return { ok: true };
}
const store = (g) => writeFile(draftFile(g), JSON.stringify({ ...g.draft, base: g.saved, ...(g.borrow ? { borrow: g.borrow } : {}) }));

// The moves of the draft on top of the moves the game has by now. base is what the game had when the draft
// was made: only what differs from it is the person's own, the rest is taken as the game has it.
function together(mine, base, now) {
  const out = {};
  for (const k of new Set([...Object.keys(now), ...Object.keys(mine)])) {
    const v = JSON.stringify(mine[k]) === JSON.stringify(base[k]) ? now[k] : mine[k];
    if (v) out[k] = v;
  }
  return out;
}

// ---------- locks: what was set by hand stays set ----------

// Every change that is saved is locked. The list goes into the game's folder too, in words an AI reads, and each
// time the game is looked at, the game is compared with it: that is what holds, whether the AI read the list or not.
const locksFile = (g) => path.join(DIR, `${g.key}.locks.json`);
function keepLocks(g, locks) {
  g.locks = locks;
  writeFile(locksFile(g), JSON.stringify(locks));
}
const nameOfTune = (id) => id.slice(id.indexOf('|') + 1).replace(/^.*\(\)>/, '').replace(/^words>/, '');
function locksAfter(g, missing, places) {
  const locks = { ...g.locks };
  for (const k of new Set([...Object.keys(places), ...Object.keys(g.saved)])) {
    if (isDeepStrictEqual(places[k], g.saved[k]) && locks[`place|${k}`]) continue;
    if (places[k]) locks[`place|${k}`] = { kind: 'place', key: k, mine: places[k] };
    // gone because the person took it out, not because an AI's version of the page no longer has it
    else if (!g.draft.places[k]) delete locks[`place|${k}`];
  }
  for (const [id, t] of Object.entries(g.draft.tunes)) {
    if (missing.includes(id)) continue;
    const file = id.slice(0, id.indexOf('|'));
    const words = /\|words>/.test(id);
    // words are known by what they say, so a second change takes the place of the first
    const said = id.slice(id.indexOf('>') + 1).replace(/~\d+$/, '');
    const first = words && Object.entries(locks).find(([, l]) => l.kind === 'words' && l.file === file && l.mine.slice(0, 80) === said);
    if (first) delete locks[first[0]];
    locks[words ? `words|${file}|${t.value}` : `number|${id}`] = words ? { kind: 'words', file, mine: t.value, was: first ? first[1].was : said } : { kind: 'number', id, file, name: nameOfTune(id), mine: t.value };
  }
  for (const [rel, s] of Object.entries(g.draft.swaps)) if (!missing.includes(`${rel}|the file you chose`)) locks[`file|${rel}`] = { kind: 'file', file: rel, mine: s.id, name: s.name };
  for (const [id, o] of Object.entries(g.draft.times)) {
    if (missing.includes(id)) continue;
    const old = locks[`times|${id}`] || { set: [], gone: [] };
    const near = (a, b) => Math.abs(a - b) < 1e-4;
    const left = [...Object.values(o.moved).map((m) => m.was), ...Object.values(o.gone)];
    const set = old.set.filter((x) => !left.some((w) => near(w, x.t))).concat(Object.values(o.moved).map((m) => ({ t: m.t, was: old.set.find((x) => near(x.t, m.was))?.was ?? m.was, ...(m.lane === undefined ? {} : { lane: m.lane }) })), o.added.map((a) => ({ t: a.t, ...(a.lane === undefined ? {} : { lane: a.lane }) })));
    const gone = old.gone.concat(Object.values(o.gone)).filter((w) => !set.some((x) => near(x.t, w)));
    locks[`times|${id}`] = { kind: 'times', file: id.slice(0, id.lastIndexOf('|')), list: id.slice(id.lastIndexOf('|') + 1), set, gone };
  }
  return locks;
}
export function locksText(locks) {
  const l = Object.values(locks);
  const of = (k) => l.filter((x) => x.kind === k);
  return `${JSON.stringify(
    {
      about: 'A person set these parts of the game by hand, in playmcp station. They are locked: build around them, and ask the person before you change, move, rename or regenerate any of them. The places are applied by the stage-places.js script in the page: keep its tag.',
      numbers: of('number').map((x) => ({ file: x.file, name: x.name, value: x.mine })),
      words: of('words').map((x) => ({ file: x.file, text: x.mine })),
      files: of('file').map((x) => x.file),
      places: of('place').map((x) => x.key.replace(/^2d:/, 'picture ').replace(/^3d:\d+\//, 'object ')),
      times: of('times').map((x) => ({ file: x.file, ...(x.list ? { list: x.list } : {}), seconds: x.set.map((s) => s.t), removed: x.gone })),
    },
    null,
    2,
  )}\n`;
}
// What the game no longer has the way the person set it: [{ id, kind, file, label, mine, now, back }]
export async function drift(open) {
  const g = mine(open);
  if (g.kind === 'site') g.text.clear();
  const out = [];
  const scans = new Map();
  const settingsOf = async (file) => {
    if (!scans.has(file)) {
      let got = [];
      const page = file.startsWith(g.entry);
      const text = await source(g, page ? g.entry : file);
      if (text !== null && file === pageWords(g.entry)) got = scanPage(text, tagsOf(text), g.entry);
      else if (text !== null && page) inlineScripts(text, (code, n) => (inlineName(g.entry, n) === file && (got = scan(code, file).settings), code));
      else if (text !== null) got = scan(text, file).settings;
      scans.set(file, got);
    }
    return scans.get(file);
  };
  const saved = await placesNow(g);
  for (const [id, l] of Object.entries(g.locks)) {
    if (l.kind === 'place') {
      if (!isDeepStrictEqual(saved[l.key], l.mine)) out.push({ id, kind: l.kind, label: l.key.replace(/^(2d:|3d:\d+\/)/, '').split('/').pop(), now: saved[l.key] ? 'moved' : 'back where the game had it', back: true });
    } else if (l.kind === 'number') {
      const s = (await settingsOf(l.file)).find((x) => x.id === l.id);
      if (!s) out.push({ id, kind: l.kind, file: l.file, label: l.name, mine: l.mine, now: 'no longer in the code', back: false });
      else if (s.value !== l.mine) out.push({ id, kind: l.kind, file: l.file, label: l.name, mine: l.mine, now: s.value, back: true });
    } else if (l.kind === 'words') {
      const all = (await settingsOf(l.file)).filter((x) => x.kind === 'text');
      if (all.some((x) => x.value === l.mine)) continue;
      out.push({ id, kind: l.kind, file: l.file, label: l.mine, mine: l.mine, now: all.some((x) => x.value.startsWith(l.was)) ? l.was : 'not in the code', back: all.some((x) => x.value.startsWith(l.was)) });
    } else if (l.kind === 'file') {
      const now = await original(g, l.file);
      if (!now || hash(now) !== l.mine.slice(0, 16)) out.push({ id, kind: l.kind, file: l.file, label: l.file.split('/').pop(), now: now ? 'another file' : 'gone', back: fs.existsSync(broughtFile(l.mine)) });
    } else if (l.kind === 'times') {
      const text = await source(g, l.file);
      const items = (text !== null && moments(l.file, text)?.lists.find((x) => x.name === l.list)?.items) || [];
      const has = (t) => items.some((i) => Math.abs(i.t - t) < 1e-4);
      const lost = l.set.filter((x) => !has(x.t));
      const again = l.gone.filter(has);
      if (lost.length || again.length) out.push({ id, kind: l.kind, file: l.file, label: `${lost.length + again.length} of your times in ${l.file.split('/').pop()}`, now: 'as they were before', back: items.length > 0 });
    }
  }
  return { ok: true, locks: g.locks, drift: out };
}
// Lets go of locks, or puts the person's own values back into the draft (a save then writes them).
export async function settleLocks({ open, free, back }) {
  const g = mine(open);
  const has = await placesNow(g);
  const ids = (l) => (Array.isArray(l) ? l.map(String).filter((id) => g.locks[id]) : []);
  for (const id of ids(back)) {
    const l = g.locks[id];
    if (l.kind === 'place') {
      g.draft.places[l.key] = l.mine;
      // measured from what the game has now, or it would count as no change
      if (has[l.key]) g.saved[l.key] = has[l.key];
      else delete g.saved[l.key];
    }
    else if (l.kind === 'file') g.draft.swaps[l.file] = { id: l.mine, name: l.name || '' };
    else if (l.kind === 'times') {
      const items = moments(l.file, (await source(g, l.file)) || '')?.lists.find((x) => x.name === l.list)?.items || [];
      const at = (t) => items.find((i) => Math.abs(i.t - t) < 1e-4);
      const o = { moved: {}, gone: {}, added: [] };
      for (const w of l.gone) if (at(w)) o.gone[at(w).i] = at(w).t;
      for (const x of l.set) {
        if (at(x.t)) continue;
        const old = x.was === undefined ? null : at(x.was);
        const like = items.reduce((a, b) => (!a || Math.abs(b.t - x.t) < Math.abs(a.t - x.t) ? b : a), null);
        if (old) o.moved[old.i] = { was: old.t, t: x.t, ...(x.lane === undefined ? {} : { lane: x.lane }) };
        else if (like) o.added.push({ like: like.i, was: like.t, t: x.t, ...(x.lane === undefined ? {} : { lane: x.lane }) });
      }
      g.draft.times[`${l.file}|${l.list}`] = o;
    } else {
      const page = l.file.startsWith(g.entry);
      const text = (await source(g, page ? g.entry : l.file)) || '';
      let all = [];
      if (l.file === pageWords(g.entry)) all = scanPage(text, tagsOf(text), g.entry);
      else if (page) inlineScripts(text, (code, n) => (inlineName(g.entry, n) === l.file && (all = scan(code, l.file).settings), code));
      else all = scan(text, l.file).settings;
      const s = l.kind === 'number' ? all.find((x) => x.id === l.id) : all.find((x) => x.kind === 'text' && x.value.startsWith(l.was));
      if (s) g.draft.tunes[s.id] = { value: l.mine, was: s.raw };
    }
  }
  const freed = ids(free);
  if (freed.length) {
    keepLocks(g, Object.fromEntries(Object.entries(g.locks).filter(([id]) => !freed.includes(id))));
    if (g.kind === 'folder' && fs.existsSync(path.join(g.dir, LOCKS_FILE))) writeAll(g.dir, [{ path: LOCKS_FILE, text: locksText(g.locks) }]);
  }
  g.rev2++;
  store(g);
  return { ...(await drift(open)), draft: g.draft, draftRev: g.rev2 };
}

// ---------- into the game ----------

const newline = (s) => (s.includes('\r\n') ? '\r\n' : '\n');
const placesFile = (places) => `window.__PLACES__=${JSON.stringify(places)};\n// Made by the canvas screen of playmcp station. The line above is what was moved; what follows applies it.\n${fs.readFileSync(path.join(WEB_DIR, 'stage-hands.js'), 'utf8')}${Object.values(places).some((p) => p.body) ? `\n${poseCode(movesIn(places))}` : ''}`;

// Every file the draft changes, as it will read: { files: [{ path, text, was }], missing: [ids] }
async function changes(g) {
  const files = new Map();
  const missing = [];
  const get = async (rel) => {
    if (!files.has(rel)) {
      const was = await source(g, rel);
      files.set(rel, { path: rel, was, text: g.odd.has(rel) ? null : was });
    }
    return files.get(rel);
  };
  const byFile = new Map();
  for (const [id, t] of Object.entries(g.draft.tunes)) {
    const f = id.slice(0, id.indexOf('|'));
    if (!byFile.has(f)) byFile.set(f, {});
    byFile.get(f)[id] = t;
  }
  for (const [name, set] of byFile) {
    const values = Object.fromEntries(Object.entries(set).map(([id, t]) => [id, t.value]));
    const was = Object.fromEntries(Object.entries(set).map(([id, t]) => [id, t.was]));
    const words = name === pageWords(g.entry);
    const inPage = words || name === g.entry || name.startsWith(`${g.entry} (`);
    const f = await get(inPage ? g.entry : name);
    if (f.text === null) {
      missing.push(...Object.keys(set));
      continue;
    }
    if (words) {
      const r = writePage(f.text, tagsOf(f.text), g.entry, values, was);
      f.text = r.code;
      missing.push(...r.missing);
    } else if (inPage) {
      let hit = false;
      f.text = inlineScripts(f.text, (code, n) => {
        if (inlineName(g.entry, n) !== name) return code;
        hit = true;
        const r = write(code, name, values, was);
        missing.push(...r.missing);
        return r.code;
      });
      if (!hit) missing.push(...Object.keys(set));
    } else {
      const r = write(f.text, name, values, was);
      f.text = r.code;
      missing.push(...r.missing);
    }
  }
  for (const rel of new Set(Object.keys(g.draft.times).map((id) => id.slice(0, id.lastIndexOf('|'))))) {
    const f = await get(rel);
    if (f.text === null) {
      missing.push(...Object.keys(g.draft.times).filter((id) => id.startsWith(`${rel}|`)));
      continue;
    }
    const r = withTimes(g, rel, f.text);
    // a list that no longer fits is left whole: half of somebody's timing is worse than none
    if (r.missing.length) missing.push(...r.missing);
    else f.text = r.text;
  }
  for (const f of [...files.values()].filter((f) => f.text !== f.was && f.path !== g.entry)) {
    // a sealed script that changed would be refused by the browser: the page lets go of its seal
    const page = await get(g.entry);
    page.text = page.text.replace(SEAL, (all, tag) => (tag.includes(f.path) ? tag : all));
  }
  const page0 = files.get(g.entry);
  if (page0 && page0.text !== page0.was && /<meta[^>]*content-security-policy[^>]*'sha\d+-/i.test(page0.was)) no(`${g.entry} only allows the exact code it was made with (its content security policy), so numbers inside that page cannot be saved from here.`);
  const now = await placesNow(g);
  const places = together(g.draft.places, g.saved, now);
  if (!isDeepStrictEqual(places, now)) {
    const page = await get(g.entry);
    const any = Object.keys(places).length > 0;
    page.text = page.text.replace(TAG, '');
    if (any) {
      const text = placesFile(places);
      const tag = `<script src="${PLACES_FILE}?v=${hash(text)}"></script>`;
      page.text = withPlaces(page.text, tag);
      files.set(PLACES_FILE, { path: PLACES_FILE, was: await source(g, PLACES_FILE), text });
    } else if (page.was !== page.text) {
      const old = await source(g, PLACES_FILE);
      if (old) files.set(PLACES_FILE, { path: PLACES_FILE, was: old, text: placesFile({}) });
    }
  }
  const list = [...files.values()].filter((f) => f.text !== null && f.text !== f.was);
  for (const [rel, s] of Object.entries(g.draft.swaps)) {
    if (!fs.existsSync(broughtFile(s.id))) {
      missing.push(`${rel}|the file you chose`);
      continue;
    }
    const text = fs.readFileSync(broughtFile(s.id));
    const was = await original(g, rel);
    if (!was || !text.equals(was)) list.push({ path: rel, text, was });
  }
  return { files: list, missing, places };
}

export async function preview(open) {
  mine(open);
  if (game.kind === 'site') game.text.clear(); // what is on PlayMCP now, not when it was opened
  const { files, missing } = await changes(game);
  return { ok: true, files: files.map((f) => f.path), missing };
}

const backupRoot = (g) => path.join(DIR, 'backups', g.key);
const backups = (g) => {
  try {
    return fs.readdirSync(backupRoot(g)).filter((n) => /^\d+$/.test(n)).sort();
  } catch {
    return [];
  }
};
function backUp(g, files) {
  const at = String(Date.now());
  files.forEach((f, i) => f.was !== null && writeFile(path.join(backupRoot(g), at, `${i}.txt`), f.was));
  writeFile(path.join(backupRoot(g), at, 'list.json'), JSON.stringify(files.map((f, i) => ({ path: f.path, had: f.was !== null, copy: `${i}.txt`, after: hash(f.text), ...(Buffer.isBuffer(f.text) ? { raw: true } : {}) }))));
  writeFile(path.join(backupRoot(g), at, 'locks.json'), JSON.stringify(g.locks));
  for (const old of backups(g).slice(0, -20)) fs.rmSync(path.join(backupRoot(g), old), { recursive: true, force: true });
  return at;
}

function settle(g, missing, places) {
  g.rev2++;
  g.served.clear(); // these changes were the canvas's own
  const left = (o, name = (id) => id) => Object.fromEntries(Object.entries(o).filter(([id]) => missing.includes(name(id))));
  g.saved = { ...places };
  g.data.clear();
  g.draft = { places: { ...g.saved }, tunes: left(g.draft.tunes), swaps: left(g.draft.swaps, (r) => `${r}|the file you chose`), times: left(g.draft.times) };
  store(g);
}

// Writes the draft into the game. host is only used for a game on PlayMCP: (args) => the tool's answer.
export const save = (host, open) => alone(mine(open), (g) => saveIt(g, host));
export const putBack = (host, open) => alone(mine(open), (g) => putItBack(g, host));
async function alone(g, work) {
  if (g.saving) no('This game is being saved right now.');
  g.saving = true;
  try {
    return await work(g);
  } finally {
    g.saving = false;
  }
}
async function saveIt(g, host) {
  if (g.kind === 'site') g.text.clear();
  const { files, missing, places } = await changes(g);
  if (!files.length) return { ok: true, files: [], missing };
  const locks = locksAfter(g, missing, places);
  if (g.kind === 'folder') {
    const text = locksText(locks);
    const was = await source(g, LOCKS_FILE);
    if (text !== was) files.push({ path: LOCKS_FILE, text, was });
  }
  if (g.kind === 'folder') {
    const at = backUp(g, files);
    try {
      writeAll(g.dir, files);
    } catch (e) {
      fs.rmSync(path.join(backupRoot(g), at), { recursive: true, force: true });
      throw e;
    }
  } else {
    if (!g.projectId) no('The project this game belongs to is not known, so it cannot be changed from here.');
    const at = backUp(g, files);
    try {
      await host({ projectId: g.projectId, siteId: g.siteId, files: files.map((f) => ({ path: f.path, text: f.text })) });
    } catch (e) {
      fs.rmSync(path.join(backupRoot(g), at), { recursive: true, force: true });
      throw e;
    }
    g.text.clear();
    g.bytes.clear();
    g.held = 0;
  }
  keepLocks(g, locks);
  settle(g, missing, places);
  return { ok: true, files: files.map((f) => f.path).filter((p) => p !== LOCKS_FILE), missing };
}

// Takes the last save back out of the game.
async function putItBack(g, host) {
  const last = backups(g).pop();
  if (!last) no('Nothing has been saved into this game from here.');
  const from = path.join(backupRoot(g), last);
  const list = readJson(path.join(from, 'list.json'), []);
  if (g.kind === 'site') g.text.clear();
  for (const f of list) {
    const now = f.raw ? await original(g, f.path) : await source(g, f.path);
    if (f.path !== LOCKS_FILE && now !== null && hash(now) !== f.after) no(`${f.path} was changed by something else since that save, so it was left alone.`);
  }
  const old = list.map((f) => ({ path: f.path, text: f.had ? (f.raw ? fs.readFileSync(path.join(from, f.copy)) : fs.readFileSync(path.join(from, f.copy), 'utf8')) : null }));
  if (g.kind === 'folder') {
    writeAll(g.dir, old); // one with no text was made by the canvas, and it still reads as it left it: it goes
  } else {
    await host({ projectId: g.projectId, siteId: g.siteId, files: old.map((f) => ({ path: f.path, text: f.text ?? placesFile({}) })) });
    g.text.clear();
  }
  const before = readJson(path.join(from, 'locks.json'), null);
  if (before) keepLocks(g, before);
  fs.rmSync(from, { recursive: true, force: true });
  g.bytes.clear();
  g.held = 0;
  g.data.clear();
  g.saved = await placesNow(g);
  g.draft = { places: { ...g.saved }, tunes: {}, swaps: {}, times: {} };
  g.rev2++;
  g.served.clear();
  store(g);
  return { ok: true, files: old.map((f) => f.path).filter((p) => p !== LOCKS_FILE) };
}
