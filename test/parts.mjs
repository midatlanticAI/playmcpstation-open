// Words, moments, swapped files and locks, without a browser.    node test/parts.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'playmcp-parts-'));
const PORT = 5397;
Object.assign(process.env, { PLAYMCP_UI_HOME: home, PLAYMCP_UI_GAME_PORT: String(PORT), PLAYMCP_SITE: 'http://127.0.0.1:9' });
const { scan, write, live } = await import('../src/tunes.mjs');
const { moments, retime, scanPage, writePage } = await import('../src/pieces.mjs');
const stage = await import('../src/stage.mjs');
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { ok ? passed++ : failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === '' ? '' : `\n       ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };
const raw = (p) => new Promise((ok) => http.get({ host: '127.0.0.1', port: PORT, path: p, headers: { host: `localhost:${PORT}` } }, (r) => { const c = []; r.on('data', (x) => c.push(x)); r.on('end', () => ok({ status: r.statusCode, type: r.headers['content-type'], bytes: Buffer.concat(c), body: Buffer.concat(c).toString() })); }));
const says = async (f) => { try { await f(); return ''; } catch (e) { return e.message; } };
const words = (c) => scan(c, 'a').settings.filter((s) => s.kind === 'text').map((s) => s.value).join('|');

// ---- words in code ----
check('words shown on screen are found, code words are not', words(`'use strict'; import a from './the file.js'; el.addEventListener('key down', f); ctx.fillText('Go', 1, 2); ctx.font = '700 20px Some Font'; b.textContent = 'Start'; const T = { title: 'Night', id: 'night run a' , css: 'width: 3px' }; if (s === 'in the air') q = 'tap to begin'; document.querySelector('#a b');`) === 'Go|Start|Night|night run a|tap to begin', words(`'use strict'; import a from './the file.js'; el.addEventListener('key down', f); ctx.fillText('Go', 1, 2); ctx.font = '700 20px Some Font'; b.textContent = 'Start'; const T = { title: 'Night', id: 'night run a' , css: 'width: 3px' }; if (s === 'in the air') q = 'tap to begin'; document.querySelector('#a b');`));
for (const [q, src] of [["'", `say('it is on');`], ['"', `say("it is on");`], ['`', 'say(`it is on`);']]) {
  const nasty = 'he said "it\'s" `on` ${x} \\ </script> é\nnew';
  const out = write(src, 'a', { 'a|words>it is on': nasty }).code;
  let got; new Function('say', out)((v) => (got = v));
  check(`any words can be typed inside ${q}`, got === nasty && !/<\/script/i.test(out), out);
}
{
  const id = 'a|words>it is on';
  let got; const code = live(`say('it is on');`, 'a', () => 3);
  globalThis.__playmcp_v = []; new Function('say', code)((v) => (got = v)); const one = got;
  globalThis.__playmcp_v[3] = 'off now'; new Function('say', code)((v) => (got = v));
  check('words change while the game runs', one === 'it is on' && got === 'off now' && Boolean(id), code);
  delete globalThis.__playmcp_v;
}

// ---- words on the page ----
{
  const html = '<html><head><title>no</title></head><body><h1>Tom &amp; Jo</h1><!-- <p>not this</p> --><button>  Start  </button><script>var a = "<b>nor this</b>";</script></body></html>';
  const blank = html.replace(/<!--[\s\S]*?-->|(<(script|title)\b[^>]*>)([\s\S]*?)(<\/\2>)/gi, (all, o, _, b, c) => (o ? o + ' '.repeat(b.length) + c : ' '.repeat(all.length)));
  const s = scanPage(html, blank, 'index.html');
  check('words on the page are found, scripts and comments are not', s.map((x) => x.value).join('|') === 'Tom & Jo|Start', s);
  const r = writePage(html, blank, 'index.html', { [s[1].id]: 'Go <now>' }, { [s[1].id]: 'Start' });
  check('and typed back safely, with nothing else moved', r.code === html.replace('Start', 'Go &lt;now&gt;'), r.code);
}

// ---- moments ----
{
  const text = '{\n "beats": [0, 0.5, 1],\n "targets": [\n  { "id": 0, "t": 1.5, "lane": 0 },\n  { "id": 1, "t": 2, "t1": 3, "lane": 1 },\n  { "id": 2, "t": 4, "lane": 0 }\n ],\n "partNotes": [{ "t": 1 }]\n}\n';
  const m = moments('chart.json', text);
  check('presses are found, facts about the song are not', m.lists.length === 1 && m.lists[0].items.length === 3 && m.beats.length === 3, m);
  check('nothing asked, nothing changed', retime('chart.json', text, 'targets', {}).text === text);
  const r = retime('chart.json', text, 'targets', { moved: { 1: { was: 2, t: 4.5, lane: 0 } }, gone: { 0: 1.5 }, added: [{ like: 2, was: 4, t: 1.2, lane: 1 }] });
  check('moved, removed and added, in order, a hold keeps its length', r.text === '{\n "beats": [0, 0.5, 1],\n "targets": [\n  { "id": 3, "t": 1.2, "lane": 1 },\n  { "id": 2, "t": 4, "lane": 0 },\n  { "id": 1, "t": 4.5, "t1": 5.5, "lane": 0 }\n ],\n "partNotes": [{ "t": 1 }]\n}\n', r.text);
  check('a list that changed since is reported', retime('chart.json', text.replace('"t": 2,', '"t": 2.2,'), 'targets', { moved: { 1: { was: 2, t: 5 } } }).missing.length === 1);
  check('a list cannot be emptied', retime('c.json', '[{"t":1}]', '', { gone: { 0: 1 } }).missing.length === 1);
  check('broken data is left alone', moments('chart.json', '{ "targets": [ {"t":1}, ') === null);
}

// ---- a game with all of it ----
const png = (n) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(40, n)]);
const dir = path.join(home, 'game');
fs.mkdirSync(path.join(dir, 'art'), { recursive: true });
const put = (f, t) => fs.writeFileSync(path.join(dir, f), t);
const at = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const CHART = '{"targets":[{"t":2,"lane":0},{"t":3,"lane":1},{"t":4,"lane":0}]}';
const reset = () => { put('index.html', '<!doctype html><html><head></head><body><h1>My Game</h1><script src="main.js"></script></body></html>'); put('main.js', "const GAP = 2;\nctx.fillText('tap to start', 0, 0);\n"); put('chart.json', CHART); put('song.json', '{"chapters":[{"id":"road","t0":0},{"id":"sea","t0":30}]}'); fs.writeFileSync(path.join(dir, 'art/lamp.png'), png(1)); };
reset();
const first = Object.fromEntries(['index.html', 'main.js', 'chart.json', 'song.json', 'art/lamp.png'].map((f) => [f, fs.readFileSync(path.join(dir, f))]));
const load = async () => { for (const f of ['/', '/main.js', '/chart.json', '/song.json', '/art/lamp.png']) await raw(f); };
let g = await stage.openGame({ dir });
await load();
let now = stage.tunesNow();
check('the canvas lists the words, moments and files', now.files.flatMap((f) => f.settings.filter((s) => s.kind === 'text').map((s) => s.value)).sort().join() === 'My Game,tap to start' && now.data.map((d) => d.file).join() === 'chart.json,song.json' && now.assets.map((a) => a.file).join() === 'art/lamp.png', now);
check('only the right kind of file can take a place', /not one/.test(await says(() => stage.bring(g.openId, 'art/lamp.png', Buffer.from('<script>alert(1)</script>'), 'x.png'))) && /not a picture/.test(await says(() => stage.bring(g.openId, 'main.js', png(2), 'x'))));
const b = stage.bring(g.openId, 'art/lamp.png', png(2), 'mine.png');
const draft = { places: { '2d:art/lamp.png': { x: 1, y: 0 } }, tunes: { 'main.js|GAP': { value: 5, was: '2' }, 'main.js|words>tap to start': { value: 'press space', was: "'tap to start'" }, 'index.html words|words>My Game': { value: 'Our Game', was: 'My Game' } }, swaps: { 'art/lamp.png': { id: b.id, name: 'mine.png' } }, times: { 'chart.json|targets': { moved: { 0: { was: 2, t: 2.5 } }, gone: { 1: 3 }, added: [] }, 'song.json|chapters': { moved: { 1: { was: 30, t: 28 } } } } };
stage.keepDraft(draft);
check('the game runs with all of it before anything is saved', (await raw('/art/lamp.png')).bytes.equals(png(2)) && JSON.parse((await raw('/chart.json')).body).targets.length === 2 && JSON.parse((await raw('/song.json')).body).chapters[1].t0 === 28 && /Our Game/.test((await raw('/')).body) && at('chart.json') === CHART);
check('an older screen that knows only moves and numbers does not lose the rest', (stage.keepDraft({ places: draft.places, tunes: draft.tunes }), Object.keys(stage.about().draft.swaps).length === 1 && Object.keys(stage.about().draft.times).length === 2));
await stage.openGame({ dir });
check('the draft is there the next time', Object.keys(stage.about().draft.times).length === 2 && stage.about().draft.swaps['art/lamp.png'].id === b.id);
let r = await stage.save();
check('a save writes each one into its own file', r.files.sort().join() === 'art/lamp.png,chart.json,index.html,main.js,song.json,stage-places.js' && at('main.js') === "const GAP = 5;\nctx.fillText('press space', 0, 0);\n" && at('chart.json') === '{"targets":[{"t":2.5,"lane":0},{"t":4,"lane":0}]}' && at('song.json').includes('"t0":28') && fs.readFileSync(path.join(dir, 'art/lamp.png')).equals(png(2)) && at('index.html').includes('<h1>Our Game</h1>'), [r, at('main.js'), at('chart.json')]);
check('and nothing is left in the draft', !Object.keys(stage.about().draft.tunes).length && !Object.keys(stage.about().draft.swaps).length && !Object.keys(stage.about().draft.times).length);

// ---- locks ----
const kinds = () => Object.values(stage.about().locks).map((l) => l.kind).sort().join();
check('everything saved is locked by itself', kinds() === 'file,number,place,times,times,words,words', kinds());
const list = JSON.parse(at('station-locks.json'));
check('the list is in the game, in words an ai can follow', /ask the person/.test(list.about) && list.numbers[0].value === 5 && list.words.length === 2 && list.files[0] === 'art/lamp.png');
check('nothing has drifted yet', (await stage.drift()).drift.length === 0, (await stage.drift()).drift);
await stage.openGame({ dir }); // an AI writes the whole game again from its own copy
reset();
let d = (await stage.drift()).drift;
check('an ai that writes over them is noticed, all of it', d.length === 7 && d.every((x) => x.back), d);
await stage.settleLocks({ back: d.map((x) => x.id) });
r = await stage.save();
check('and mine can be put back, all of it', !r.missing.length && at('main.js') === "const GAP = 5;\nctx.fillText('press space', 0, 0);\n" && at('chart.json') === '{"targets":[{"t":2.5,"lane":0},{"t":4,"lane":0}]}' && at('song.json').includes('"t0":28') && at('index.html').includes('Our Game') && at('index.html').includes('stage-places.js') && fs.readFileSync(path.join(dir, 'art/lamp.png')).equals(png(2)) && !(await stage.drift()).drift.length, [r, at('main.js'), at('chart.json'), at('index.html'), (await stage.drift()).drift]);
put('index.html', at('index.html').replace(/<script src="stage-places[^>]*><\/script>/, ''));
d = (await stage.drift()).drift;
check('a page that lost the line for my moves is noticed', d.length === 1 && d[0].kind === 'place', d);
await stage.settleLocks({ back: [d[0].id] });
await stage.save();
check('and gets it back', at('index.html').includes('stage-places.js'));
put('main.js', at('main.js').replace('GAP = 5', 'GAP = 9'));
d = (await stage.drift()).drift;
await stage.settleLocks({ free: [d[0].id] });
check('keeping the ai\'s version lets go of the lock', d.length === 1 && d[0].now === 9 && !(await stage.drift()).drift.length && !JSON.parse(at('station-locks.json')).numbers.length, d);
await load();
stage.keepDraft({ places: stage.about().draft.places, tunes: { 'main.js|words>press space': { value: 'go', was: "'press space'" } }, swaps: {}, times: { 'chart.json|targets': { moved: { 0: { was: 2.5, t: 2.6 } } } } });
await stage.save();
check('changing my own words and times again keeps one lock for each', kinds() === 'file,place,times,times,words,words' && !(await stage.drift()).drift.length, [kinds(), (await stage.drift()).drift]);
check('the last save can be taken back, locks too', (await stage.putBack()).ok && at('main.js').includes('press space') && !(await stage.drift()).drift.length, (await stage.drift()).drift);
for (let i = 0; i < 3; i++) await stage.putBack().catch((e) => e.message);

// ---- the whole way back ----
reset();
fs.rmSync(path.join(dir, 'stage-places.js'), { force: true }); fs.rmSync(path.join(dir, 'station-locks.json'), { force: true });
fs.rmSync(path.join(home, 'stage', 'backups'), { recursive: true, force: true });
await stage.settleLocks({ free: Object.keys(stage.about().locks) });
await stage.openGame({ dir });
await load();
stage.keepDraft({ ...draft });
await stage.save();
await stage.putBack();
check('undoing a save brings every file back as it was, pictures too', Object.entries(first).every(([f, x]) => fs.readFileSync(path.join(dir, f)).equals(x)) && !fs.existsSync(path.join(dir, 'station-locks.json')) && !Object.keys(stage.about().locks).length, fs.readdirSync(dir));

// ---- a hosted game ----
{
  stage.keepDraft({ places: {}, tunes: {}, swaps: { '../out.png': { id: b.id }, 'a.png': { id: '../../x.png' }, 'ok.png': { id: b.id } }, times: { 'x.json|a': { moved: { z: 1 } } } });
  check('a draft cannot name files outside, or nonsense', Object.keys(stage.about().draft.swaps).join() !== '' && !stage.about().draft.swaps['a.png'] && !Object.keys(stage.about().draft.times).length);
  check('and a save refuses to write outside the game', /outside/.test(await says(() => stage.save())) && !fs.existsSync(path.join(home, 'out.png')));
}
stage.closeStage();
fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
