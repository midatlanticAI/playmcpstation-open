// The canvas without a browser: reading settings out of code, writing them back, serving a game
// at its own address, and saving and undoing.    node test/stage.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'playmcp-stage-'));
const SITE = 5394;
Object.assign(process.env, { PLAYMCP_UI_HOME: home, PLAYMCP_UI_GAME_PORT: '5395', PLAYMCP_SITE: `http://127.0.0.1:${SITE}` });
const { scan, write, live, written } = await import('../src/tunes.mjs');
const stage = await import('../src/stage.mjs');
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { ok ? passed++ : failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : `\n       ${detail}`}`); };
const names = (code) => scan(code, 'a.js').settings.map((s) => `${s.name}=${s.value}`).join(' ');

// ---- reading and writing code ----
check('numbers, switches, colours and nested groups are found', names(`const A = 1.5, B = -2, C = true; const D = { e: { f: 3 }, g: [4, 5], 'h-i': '#fff' }; const X = 0xff8800;`) === `A=1.5 B=-2 C=true D.e.f=3 D.g[0]=4 D.g[1]=5 D["h-i"]=#ffffff X=#ff8800`, names(`const A = 1.5, B = -2, C = true; const D = { e: { f: 3 }, g: [4, 5], 'h-i': '#fff' }; const X = 0xff8800;`));
check('what the game changes while it runs is not offered', names(`let score = 0; const G = { t: 0, gap: 2 }; const P = { x: 1 }; const K = 7; function f(){ score++; G.t += 1; P[k] = 3; }`) === 'G.gap=2 K=7', names(`let score = 0; const G = { t: 0, gap: 2 }; const P = { x: 1 }; const K = 7; function f(){ score++; G.t += 1; P[k] = 3; }`));
check('code wrapped in a function that runs at once is read', names(`(async () => { const Q = 4; function z(){ let no = 1; } })();`) === 'Q=4');
check('notes in the code come along', scan(`const A = 1; // how fast\n// the gap\nconst B = 2;`, 'a').settings.map((s) => s.say).join('|') === 'how fast|the gap');
check('code that cannot be read is left alone', scan('const = = 3', 'a').settings.length === 0 && live('const = = 3', 'a') === 'const = = 3');
{
  const src = '#!/x\r\nconst A = 0.18; // keep\r\nconst C = "#ABC", N = 0xFF8800, M = -3;\r\nconst A2 = A * 2;\r\n';
  const r = write(src, 'a', { 'a|A': 0.25, 'a|C': '#010203', 'a|N': '#0a0b0c', 'a|M': 4 });
  check('new values are typed in and nothing else moves', r.code === '#!/x\r\nconst A = 0.25; // keep\r\nconst C = "#010203", N = 0x0a0b0c, M = 4;\r\nconst A2 = A * 2;\r\n', JSON.stringify(r.code));
  check('a value the code no longer has is reported, not guessed', write('const A = 9;', 'a', { 'a|A': 2, 'a|Z': 1 }, { 'a|A': '1', 'a|Z': '3' }).missing.join() === 'a|A,a|Z');
  let threw = false;
  try { written({ kind: 'color', raw: '"#fff"' }, '";alert(1)//'); } catch { threw = true; }
  check('a colour that is not a colour cannot be typed into the code', threw);
  threw = false;
  try { written({ kind: 'number', raw: '1' }, '1;alert(1)'); } catch { threw = true; }
  check('nor a number that is not a number', threw);
}
{
  const src = 'const A = 1, B = { c: 2 }\nconst H = 0x112233;\nexport const E = 5;\nconst F = Object.freeze({ z: 1 });\nlet got = () => [A, B.c, H, E].join();';
  const out = live(src, 'a');
  const sets = {};
  globalThis.window = { __tune: (id, f) => (sets[id] = f) };
  globalThis.__tune = window.__tune;
  const m = await import(`data:text/javascript,${encodeURIComponent(`${out}\nexport { got };`)}`);
  sets['a|A'](10); sets['a|B.c'](20); sets['a|H']('#000010'); sets['a|E'](50);
  check('values change while the code is running', m.got() === '10,20,16,50' && m.E === 50, `${m.got()}`);
  check('the running copy keeps its line numbers', out.split('\n').length === src.split('\n').length);
  delete globalThis.window;
}
check('two folds of the same name are kept apart', new Set(scan('(()=>{const A=1})();(()=>{const A=2})();', 'a').settings.map((s) => s.id)).size === 2);
{
  const src = 'function sky(speed = 2) { const lift = 0.3; let n = 0; fog.density = 0.02; s.t = 0; this.x = 5; add(new Mat({ color: 0xff8800, roughness: 0.6 })); return () => { const lift = 9; return [speed, lift]; }; }';
  const got = scan(src, 'a').settings.map((s) => `${s.home}${s.name}=${s.value}`).join(' ');
  check('named numbers inside functions are found, counters are not', got === 'sky()speed=2 sky()lift=0.3 sky()fog.density=0.02 sky()Mat.color=#ff8800 sky()Mat.roughness=0.6 sky()lift (2)=9', got);
  const f2 = 'export const f = (gain = 2) => { const lift = 0.5; return [gain, lift]; };';
  const slots = [];
  const mod = await import(`data:text/javascript,${encodeURIComponent(live(f2, 'a', (id) => (slots.includes(id) ? 0 : slots.push(id), slots.indexOf(id))))}`);
  const plain = mod.f().join();
  globalThis.__playmcp_v = [];
  globalThis.__playmcp_v[slots.indexOf('a|f()>lift')] = 0;
  check('they read as typed until changed, and zero counts as a change', plain === '2,0.5' && mod.f().join() === '2,0', `${plain} ${mod.f()}`);
  delete globalThis.__playmcp_v;
  check('and are typed back into the code', write(f2, 'a', { 'a|f()>lift': 0.75 }).code === f2.replace('0.5', '0.75'));
}
{ // a real game's code, if one is here: writing nothing changes nothing, and the running copy still parses
  const f = path.join(root, 'test', fs.existsSync(path.join(root, 'test', 'own-game.txt')) ? fs.readFileSync(path.join(root, 'test', 'own-game.txt'), 'utf8').trim() : 'no-game');
  if (fs.existsSync(f)) {
    const src = fs.readFileSync(f, 'utf8');
    const n = scan(src, 'm').settings.length;
    check(`a real game's code comes back unchanged (${n} settings)`, write(src, 'm', {}).code === src && scan(live(src, 'm'), 'm') && n > 0);
  }
}

// ---- opening and serving ----
const dir = path.join(home, 'my game');
fs.cpSync(path.join(root, 'test', 'games', 'flat'), dir, { recursive: true });
fs.writeFileSync(path.join(home, 'secret.txt'), 'secret');
fs.writeFileSync(path.join(dir, '.env'), 'KEY=1');
const says = async (p) => { try { await p(); return ''; } catch (e) { return e.message; } };
check('a folder with no game is refused in words', /no index.html/.test(await says(() => stage.openGame({ dir: home }))));
check('an unbuilt project is explained', /Build it/.test(await says(() => stage.openGame({ dir: path.join(root, 'test', 'games', 'unbuilt') }))));
check('a relative path is refused', /whole path/.test(await says(() => stage.openGame({ dir: 'x' }))));
const o = await stage.openGame({ dir: `"${dir}"` });
check('a game folder opens, quotes and all', o.ok && o.kind === 'folder' && o.url === 'http://localhost:5395/', JSON.stringify(o).slice(0, 200));
const at = 'http://127.0.0.1:5395';
const raw = (p, headers = {}, method = 'GET') => new Promise((ok) => http.request({ agent: false, host: '127.0.0.1', port: 5395, path: p, method, headers: { host: 'localhost:5395', ...headers } }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => ok({ status: r.statusCode, body: b, headers: r.headers })); }).end());
const page = (await raw('/?stagehost=x')).body;
check('the hands come first in the page', page.indexOf('/__stage/boot.js') > 0 && page.indexOf('/__stage/boot.js') < page.indexOf('fake-playmcp.js'));
check('the code runs with its settings open', /__tune\("main.js\|LAMP.size"/.test((await raw('/main.js?v=3')).body));
await raw('/look.js');
const t = stage.tunesNow();
check('settings are gathered from every file the game loads', t.files.map((f) => f.file).join() === 'main.js,look.js' && t.files[0].settings.map((s) => s.name).join() === 'LAMP.x,LAMP.y,LAMP.size,SPEED,ON,ctx.globalAlpha', JSON.stringify(t.files.map((f) => f.settings.map((s) => s.name))));
for (const [p, w] of [['/../secret.txt', 'a file above the folder'], ['/%2e%2e/secret.txt', 'the same, written sideways'], ['/..%5csecret.txt', 'the same, with a backslash'], ['/.env', 'a hidden file'], ['/C:/Windows/win.ini', 'another drive']]) check(`not served: ${w}`, (await raw(p)).status === 404, String((await raw(p)).status));
check('another host name is refused', (await raw('/', { host: 'evil.example' })).status === 403);
check('nothing can be sent to the game address', (await raw('/', {}, 'POST')).status === 405);
{
  const r = await raw('/lamp.png', { range: 'bytes=0-3' });
  check('part of a file can be asked for', r.status === 206 && r.headers['content-length'] === '4');
}

await raw('/assets/drums.mp3');
check('files the folder does not have are named', stage.tunesNow().missing.includes('assets/drums.mp3'), stage.tunesNow().missing.join());

// ---- drafts, saving, undoing ----
const before = Object.fromEntries(['index.html', 'main.js', 'look.js'].map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
const intact = () => Object.entries(before).every(([f, s]) => fs.readFileSync(path.join(dir, f), 'utf8') === s);
stage.keepDraft({ open: o.openId, places: { '2d:lamp.png': { x: 1, y: 0, s: 1, r: 0 }, '2d:still.png': { x: 0, y: 0, s: 1, r: 0 }, __proto__x: {}, '2d:bad': { x: 'NaN', s: 'x' } }, tunes: { 'look.js|SKY': { value: '#ff0000', was: '"#204060"' }, 'main.js|SPEED': { value: 0.75, was: '0.5' } } });
check('a draft touches none of the game\'s files', intact());
check('a draft is what the game runs with', /SKY = "#ff0000"/.test((await raw('/look.js')).body) && /"2d:lamp.png":\{"x":1/.test((await raw('/__stage/boot.js')).body));
check('things that did not move are not kept', Object.keys(stage.about().draft.places).join() === '2d:lamp.png', JSON.stringify(stage.about().draft.places));
check('a window whose game is no longer the open one can change nothing', (await Promise.all([() => stage.keepDraft({ open: 'other', places: {}, tunes: {} }), () => stage.save(null, 'other'), () => stage.putBack(null, 'other'), () => stage.preview('other'), () => stage.tunesNow('other')].map((f) => says(async () => f())))).every((m) => /Another window opened/.test(m)) && intact());
check('the same game in two windows: the older picture does not wipe the newer', /changed there/.test(await says(async () => stage.keepDraft({ open: o.openId, seen: 0, places: {}, tunes: {} }))) && stage.about().draft.places['2d:lamp.png'].x === 1);
check('a look at what will change writes nothing', (await stage.preview()).files.sort().join() === 'index.html,look.js,main.js,stage-places.js' && intact());
{
  const lock = path.join(dir, 'look.js'), taken = path.join(dir, 'main.js.part');
  fs.mkdirSync(taken); // main.js cannot be written now
  const m = await says(() => stage.save());
  check('a save that cannot finish changes nothing and says which file', /main\.js could not be written/.test(m) && intact() && !fs.existsSync(`${lock}.part`) && !fs.existsSync(path.join(dir, 'stage-places.js')) && !stage.about().canPutBack, m);
  fs.rmSync(taken, { recursive: true, force: true });
}
const s = await stage.save();
const now = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
check('saving writes the numbers', now('look.js') === before['look.js'].replace('#204060', '#ff0000') && now('main.js') === before['main.js'].replace('SPEED = 0.5', 'SPEED = 0.75'), now('look.js'));
check('and the moves, loaded before the game', /stage-places\.js\?v=/.test(now('index.html')) && now('stage-places.js').startsWith('window.__PLACES__={"2d:lamp.png"') && !/stage-edit|__tune/.test(now('stage-places.js') + now('main.js')), s.files.join());
check('the draft is settled', Object.keys(stage.about().draft.tunes).length === 0 && stage.about().saved['2d:lamp.png'].x === 1);
{
  const p = (await raw('/')).body;
  check('a saved game is opened with one pair of hands, not two', !p.includes('stage-places.js') && p.includes('boot.js'));
}
await stage.openGame({ dir });
check('opening it again shows the saved moves', stage.about().draft.places['2d:lamp.png']?.x === 1);
await stage.putBack();
check('the last save can be taken back, byte for byte', intact() && !fs.existsSync(path.join(dir, 'stage-places.js')));
{
  await raw('/main.js');
  stage.keepDraft({ places: {}, tunes: { 'main.js|SPEED': { value: 0.9, was: '0.5' } } });
  await stage.save();
  fs.appendFileSync(path.join(dir, 'main.js'), '\n// someone else was here\n');
  check('a file changed since is not overwritten by undo', /left alone/.test(await says(() => stage.putBack())) && /someone else/.test(now('main.js')));
  stage.keepDraft({ places: {}, tunes: { 'main.js|SPEED': { value: 0.1, was: '0.5' } } });
  await raw('/main.js');
  check('no word of a change when there is none', stage.tunesNow().touched === null);
  fs.utimesSync(path.join(dir, 'main.js'), new Date(), new Date(Date.now() + 5000));
  check('a file changed outside is noticed', stage.tunesNow().touched === 'main.js');
  const r = await stage.preview();
  check('a number the code changed by itself is left out and named', r.missing.join() === 'main.js|SPEED' && !r.files.length, JSON.stringify(r));
}

// ---- games that are not as tidy ----
{
  let k = 0;
  const make = (files) => { const d = path.join(home, `odd${++k}`); fs.mkdirSync(d); for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(d, f), t); return d; };
  const at = (d, f) => fs.readFileSync(path.join(d, f));
  const P = { '2d:a.png': { x: 1, y: 0 } };
  const accents = Buffer.from('const A = 1; const N = "caf\xe9";\n', 'latin1');
  let d = make({ 'index.html': '<html><head></head></html>', 'main.js': accents });
  await stage.openGame({ dir: d });
  await raw('/main.js');
  stage.keepDraft({ places: {}, tunes: { 'main.js|A': { value: 2, was: '1' } } });
  await stage.save();
  check('a file in another encoding is never rewritten', at(d, 'main.js').equals(accents) && !stage.tunesNow().files.length);
  check('nor is such a page opened', /not saved as UTF-8/.test(await says(() => stage.openGame({ dir: make({ 'index.html': Buffer.from('<html>caf\xe9</html>', 'latin1') }) }))));
  for (const [what, page, want] of [
    ['a <head> in a comment', '<!-- the <head> -->\n<html><head><title>x</title></head></html>', /<\/title>|<html><head><script src="stage-places/],
    ['a <head> in a script', '<canvas></canvas><script>const W = "<html><head></head></html>";</script>', /^<script src="stage-places/],
    ['a base address', '<html><head><base href="art/"><script src="/lib/playmcp.js"></script></head></html>', /<head><script src="stage-places[^>]*><\/script><base/],
  ]) {
    d = make({ 'index.html': page });
    await stage.openGame({ dir: d });
    stage.keepDraft({ places: P, tunes: {} });
    await stage.save();
    const saved = String(at(d, 'index.html'));
    stage.keepDraft({ places: {}, tunes: {} });
    await stage.save();
    check(`the moves are loaded from the right spot past ${what}, and taken out without a trace`, want.test(saved) && saved.replace(/<script src="stage-places[^>]*><\/script>/, '') === page && String(at(d, 'index.html')) === page, saved);
  }
  d = make({ 'index.html': '<html><head></head></html>' });
  await stage.openGame({ dir: d });
  stage.keepDraft({ places: P, tunes: {} });
  await stage.save();
  fs.writeFileSync(path.join(d, 'stage-places.js'), String(at(d, 'stage-places.js')).replace('{"2d:a', '{"2d:theirs.png":{"x":5,"y":5,"s":1,"r":0},"2d:a'));
  stage.keepDraft({ places: { ...P, '2d:b.png': { x: 2, y: 0 } }, tunes: {} });
  const two = await Promise.all([says(() => stage.save()), says(() => stage.save())]);
  check('moves somebody else saved meanwhile are kept', /theirs/.test(at(d, 'stage-places.js')) && /b\.png/.test(at(d, 'stage-places.js')));
  check('two saves at once do not run into each other', two.some((m) => /being saved/.test(m)), JSON.stringify(two));
  d = make({ 'index.html': '<html><head><script src="main.js" integrity="sha256-x"></script></head></html>', 'main.js': 'function f(){ fog.density.k = 0.5; }\n', '.env': 'KEY' });
  await stage.openGame({ dir: d });
  const page = await raw('/');
  await raw('/main.js');
  check('a sealed script still runs', !/integrity/.test(page.body));
  check('only the canvas may show the game', /frame-ancestors http:\/\/127/.test(page.headers['content-security-policy']));
  check('no service worker and no program address', (await raw('/main.js', { 'service-worker': 'script' })).status === 403 && (await raw('/', { host: '127.0.0.1:5395' })).status === 403);
  check('short names do not open hidden files', (await raw('/ENV~1')).status === 404);
  stage.keepDraft({ places: {}, tunes: { 'main.js|f()>fog.density.k': { value: 1, was: '0.5' } } });
  await stage.save();
  await raw('/main.js');
  check('a number set to 1 can still be changed afterwards', String(at(d, 'main.js')).includes('= 1.0;') && stage.tunesNow().files[0]?.settings[0]?.value === 1, String(at(d, 'main.js')));
  check('code nested too deep to read runs as it is', (() => { const c = `const S = "a"${'\n + "bcdefgh"'.repeat(4500)};`; return live(c, 'a').startsWith('const S'); })());
  await stage.openGame({ dir });
}

// ---- a game hosted on PlayMCP ----
const HELPER = "<script>addEventListener('click',function(e){if(e.defaultPrevented||e.button)return;location.hash=1})</script>";
const hosted = { '/s/s_abcd1234/': `<!doctype html>\n<html><head><base href="/s/s_abcd1234/~r1/">${HELPER}\n<script src="/lib/playmcp.js?v=1"></script></head><body><script type="module" src="main.js"></script></body></html>`, '/s/s_abcd1234/main.js': 'const GAP = 2;\n', '/lib/playmcp.js': '/*lib*/' };
let busy = '';
const site = http.createServer((q, r) => { const u = q.url.split('?')[0]; if (u === busy) return r.writeHead(503).end(); hosted[u] ? r.writeHead(200, { 'content-type': u.endsWith('js') ? 'text/javascript' : 'text/html' }).end(hosted[u]) : r.writeHead(404).end(); });
await new Promise((ok) => site.listen(SITE, '127.0.0.1', ok));
hosted['/s/s_abcd1234/assets/drums.mp3'] = 'BOOM';
await raw('/assets/drums.mp3');
stage.borrow('s_abcd1234');
check('and can be lent by the hosted build, for looking only', (await raw('/assets/drums.mp3')).body === 'BOOM' && !fs.existsSync(path.join(dir, 'assets')) && !stage.tunesNow().missing.length);
check('hidden files are not fetched there either', (await raw('/.env')).status === 404);
await stage.openGame({ dir });
check('which is remembered', stage.tunesNow().borrow === 's_abcd1234');
const sg = await (async () => {
  busy = '/s/s_abcd1234/stage-places.js';
  check('PlayMCP being busy is not taken for a game without moves', /did not answer/.test(await says(() => stage.openGame({ siteId: 's_abcd1234', projectId: 'p_test' }))));
  busy = '';
  return stage.openGame({ siteId: 's_abcd1234', projectId: 'p_test', title: 'Hosted' });
})();
check('a hosted game opens', sg.kind === 'site');
await raw('/');
hosted['/secret.js'] = 'x';
check('and nothing outside the game does', (await raw('/..%2f..%2fsecret.js')).status === 404);
check('its code and the PlayMCP runtime come through', /__tune\("main.js\|GAP"/.test((await raw('/s/s_abcd1234/~r1/main.js')).body) && (await raw('/lib/playmcp.js?v=1')).body === '/*lib*/');
stage.keepDraft({ places: { '2d:a.png': { x: 1, y: 0 } }, tunes: { 'main.js|GAP': { value: 3, was: '2' } } });
let sent = null;
await stage.save(async (a) => (sent = a));
const sentPage = sent.files.find((f) => f.path === 'index.html').text;
check('only changed files go back, to the same game', sent.siteId === 's_abcd1234' && sent.projectId === 'p_test' && sent.files.map((f) => f.path).sort().join() === 'index.html,main.js,stage-places.js' && sent.files.find((f) => f.path === 'main.js').text === 'const GAP = 3;\n');
check('PlayMCP\'s own additions to the page are not sent back', !/<base|defaultPrevented/.test(sentPage) && sentPage.indexOf('playmcp.js') < sentPage.indexOf('stage-places.js'), sentPage);
check('a failed upload keeps the draft', await (async () => { hosted['/s/s_abcd1234/main.js'] = 'const GAP = 3;\n'; stage.keepDraft({ places: {}, tunes: { 'main.js|GAP': { value: 5, was: '3' } } }); const m = await says(() => stage.save(async () => { throw new Error('nope'); })); return m === 'nope' && stage.about().draft.tunes['main.js|GAP'].value === 5; })());
site.close();
site.closeAllConnections();
stage.closeStage();
fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
