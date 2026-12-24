// The canvas in a real Chrome, worked with a real mouse and keys: what is dragged on the screen is
// read back from inside the running game.    node test/stage-browser.mjs [folder for pictures]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'playmcp-stageb-'));
const shots = process.argv[2] || '';
const WEB = 5387, GAME = 5388, DBG = 5389;
Object.assign(process.env, { PLAYMCP_STATION_URL: 'http://127.0.0.1:9', PLAYMCP_UI_HOME: home, PLAYMCP_UI_PORT: String(WEB), PLAYMCP_UI_GAME_PORT: String(GAME), PLAYMCP_URL: 'http://127.0.0.1:9/mcp' });
const { startServer } = await import('../src/server.mjs');
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { ok ? passed++ : failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === '' ? '' : `\n       ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const g of ['flat', 'solid', 'layers']) fs.cpSync(path.join(root, 'test', 'games', g), path.join(home, g), { recursive: true });
await startServer({ port: WEB });
const exe = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find((p) => p && fs.existsSync(p));
if (!exe) { console.log('no chrome here: skipped'); process.exit(0); }
const chrome = spawn(exe, ['--headless=new', `--remote-debugging-port=${DBG}`, `--user-data-dir=${path.join(home, 'chrome')}`, '--no-first-run', '--window-size=1440,860', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank'], { stdio: 'ignore' });
let ws;
const wait = new Map();
let n = 0;
const kids = new Map(); // game frames: sessionId -> url
const logs = [];
async function connect() {
  for (let i = 0; i < 60; i++) {
    try { const t = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json(); const p = t.find((x) => x.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, b) => ((ws.onopen = r), (ws.onerror = b))); break; } } catch {}
    await sleep(200);
  }
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { wait.get(m.id)?.(m); wait.delete(m.id); }
    else if (m.method === 'Target.attachedToTarget') { kids.set(m.params.sessionId, m.params.targetInfo.url); cdp('Runtime.enable', {}, m.params.sessionId); cdp('Runtime.runIfWaitingForDebugger', {}, m.params.sessionId); }
    else if (m.method === 'Target.detachedFromTarget') kids.delete(m.params.sessionId);
    else if (m.method === 'Runtime.exceptionThrown') logs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  };
}
const cdp = (method, params = {}, sessionId) => new Promise((r) => { const id = ++n; wait.set(id, (m) => r(m.result || m)); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
const js = async (code, s) => (await cdp('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true }, s)).result?.value;
const inGame = (code) => js(code, [...kids.keys()].pop());
const until = async (fn, ms = 8000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await fn(); if (v) return v; await sleep(80); } return v; };
const mouse = (type, x, y, more = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more });
const click = async (x, y) => { await mouse('mousePressed', x, y); await sleep(120); await mouse('mouseReleased', x, y); await sleep(200); };
async function drag(x0, y0, x1, y1, more) { await mouse('mousePressed', x0, y0, more); await sleep(200); for (let i = 1; i <= 8; i++) { await mouse('mouseMoved', x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8, more); await sleep(25); } await sleep(150); await mouse('mouseReleased', x1, y1, more); await sleep(300); }
const key = async (k, code, vk, modifiers = 0) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers }); await sleep(150); };
const shot = async (name) => { if (!shots) return; const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(r.data, 'base64')); };
const press = (text) => js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}&&b.offsetParent);b?.click();return !!b})()`);
const frameBox = () => js(`(()=>{const b=document.querySelector('.st-hold iframe').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}})()`);
const pixel = (x, y) => inGame(`(()=>{const c=document.querySelector('canvas');return [...c.getContext('2d').getImageData(${Math.round(x)},${Math.round(y)},1,1).data].slice(0,3).join()})()`);
const picked = () => js(`document.querySelector('.st-name b')?.textContent||''`);
const draft = async () => { await sleep(400); const f = await until(() => fs.existsSync(path.join(home, 'stage')) && fs.readdirSync(path.join(home, 'stage')).find((x) => /^folder-[\da-f]+\.json$/.test(x))); return JSON.parse(fs.readFileSync(path.join(home, 'stage', f), 'utf8')); };
const slider = (label, v) => js(`(()=>{const c=[...document.querySelectorAll('.ctl')].find(c=>c.querySelector('.lab')?.firstChild.textContent===${JSON.stringify(label)});if(!c)return false;const i=c.querySelector('input[type=range],input[type=color]');i.value=${JSON.stringify(String(v))};i.dispatchEvent(new Event('input'));i.dispatchEvent(new Event('change'));return true})()`);

try {
  await connect();
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 860, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: `http://127.0.0.1:${WEB}/?view=stage` });
  const opened = await until(() => js(`document.querySelector('.st-open h1')?.textContent==='canvas'`));
  check('the canvas opens on a choice of games', opened, [await js('location.href+" "+document.body.innerText.slice(0,300)'), ...logs]);
  if (!opened) { await shot('0-stuck'); throw new Error('the screen did not open'); }
  await shot('1-open');
  await js(`(()=>{const i=document.querySelector('.st-path input');i.value=${JSON.stringify(path.join(home, 'flat'))};i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))})()`);
  check('the game runs in its own address', await until(() => inGame(`window.probe&&probe.frames>5&&location.host==='localhost:${GAME}'`)));
  check('and cannot reach the program behind the screen', await inGame(`fetch('http://127.0.0.1:${WEB}/api/state').then(()=>'read',()=>'blocked')`) === 'blocked');
  const b = await frameBox();
  const L = [b.w * 0.25, b.h * 0.5];
  check('the lamp is where its code says', (await pixel(...L)) === '255,220,0', await pixel(...L));

  // ---- picking and moving a picture ----
  await click(b.x + L[0], b.y + L[1]);
  check('a click picks up the thing, not the backdrop', (await picked()) === 'lamp', await picked());
  await drag(b.x + L[0], b.y + L[1], b.x + L[0] + 120, b.y + L[1] - 60);
  check('a drag moves it by exactly that much in the game', (await pixel(L[0] + 120, L[1] - 60)) === '255,220,0' && (await pixel(L[0] + 158, L[1] - 60)) === '255,220,0' && (await pixel(L[0] + 163, L[1] - 60)) !== '255,220,0' && (await pixel(...L)) !== '255,220,0', [await pixel(L[0] + 120, L[1] - 60), await pixel(L[0] + 158, L[1] - 60), await pixel(...L)]);
  const d = await draft();
  check('the move is kept in heights of the lamp', d.places['2d:lamp.png']?.x === 1.5 && d.places['2d:lamp.png']?.y === -0.75, d);
  await shot('2-lamp');
  await key('z', 'KeyZ', 90, 2);
  check('undo puts it back', (await pixel(...L)) === '255,220,0');
  await key('y', 'KeyY', 89, 2);
  check('redo moves it again', (await pixel(L[0] + 120, L[1] - 60)) === '255,220,0' && (await pixel(...L)) !== '255,220,0');
  await drag(b.x + b.w * 0.7, b.y + b.h * 0.5, b.x + b.w * 0.7 + 90, b.y + b.h * 0.5);
  check('one gesture picks up and moves a mirrored piece, the right way round', (await picked()) === 'boat' && (await pixel(b.w * 0.7 + 90, b.h * 0.5)) === '255,60,60' && (await pixel(b.w * 0.7 - 10, b.h * 0.5)) !== '255,60,60', await picked());
  await drag(b.x + b.w * 0.7 + 90 + 40, b.y + b.h * 0.5 + 40, b.x + b.w * 0.7 + 90 + 80, b.y + b.h * 0.5 + 80);
  check('its corner makes it bigger', (await pixel(b.w * 0.7 + 90 + 74, b.h * 0.5)) === '255,60,60', (await draft()).places);
  { // escape in the middle of a drag
    const at = [b.x + L[0] + 120, b.y + L[1] - 60];
    await mouse('mousePressed', ...at); await sleep(250); await mouse('mouseMoved', at[0] + 60, at[1] + 60); await sleep(150);
    await key('Escape', 'Escape', 27); await mouse('mouseMoved', at[0] + 90, at[1] + 90); await mouse('mouseReleased', at[0] + 90, at[1] + 90); await sleep(300);
    check('escape lets a drag go as if it never started', (await pixel(L[0] + 120, L[1] - 60)) === '255,220,0' && (await draft()).places['2d:lamp.png'].x === 1.5, (await draft()).places);
    await drag(b.x + 30, b.y + 30, b.x + 130, b.y + 130);
    check('a miss does not drag the backdrop away', (await picked()) === 'back' && !(await draft()).places['2d:back.png']);
    await click(b.x + b.w * 0.7 + 90, b.y + b.h * 0.5);
  }
  await js(`document.querySelector('.st-cover').focus()`);
  await key('Delete', 'Delete', 46);
  check('delete hides it', (await pixel(b.w * 0.7 + 90, b.h * 0.5)) !== '255,60,60');
  await key('z', 'KeyZ', 90, 2);
  check('and undo shows it', (await pixel(b.w * 0.7 + 90, b.h * 0.5)) === '255,60,60');

  // ---- the same move on a phone ----
  await js(`document.querySelector('[title="phone size"]').click()`);
  await sleep(700);
  const p = await frameBox();
  check('on a phone the lamp keeps its place beside where it was', (await pixel(p.w * 0.25 + 120, p.h * 0.5 - 60)) === '255,220,0', p);
  await shot('3-phone');
  await js(`document.querySelector('[title="desktop size"]').click()`);
  await sleep(400);

  // ---- numbers ----
  await press('numbers');
  await until(() => slider('size', 80));
  await slider('size', 160);
  check('a number changes the game while it runs', await until(() => inGame(`probe.size===160`), 2000));
  await slider('sky', '#ff0000');
  await sleep(200);
  check('a colour in another file does too', (await inGame('probe.SKY')) === '#ff0000');
  const frames = await inGame('probe.frames');
  check('without the game starting over', frames > 60, frames);
  await shot('4-numbers');
  await js(`document.querySelector('[title="start the game over from here"]').click()`);
  await sleep(1200);
  check('started over, it runs with the changes', await until(() => inGame(`window.probe&&probe.size===160&&probe.SKY==='#ff0000'&&probe.frames<400`), 4000));
  const main = () => fs.readFileSync(path.join(home, 'flat', 'main.js'), 'utf8');
  check('the files are still untouched', main().includes('size: 80') && !fs.existsSync(path.join(home, 'flat', 'stage-places.js')));

  // ---- playing ----
  await js(`document.querySelector('.st-play').click()`);
  check('play and the clock work', await until(() => inGame('PlayMCP.state().t>0.4'), 3000));
  await js(`document.querySelector('.st-play').click()`);

  // ---- saving ----
  await press('save into the game');
  check('saving asks first and names the files', await until(() => js(`/main\\.js/.test(document.querySelector('.st-sure')?.textContent)`), 3000) && main().includes('size: 80'));
  await js(`document.querySelector('[title="start the game over from here"]').click()`);
  await sleep(2600);
  check('the question stays until it is answered', await js(`!!document.querySelector('.st-sure')`));
  await shot('5-save');
  await press('yes, save it');
  check('a yes writes them', await until(() => main().includes('size: 160'), 3000));
  await sleep(1500);
  const alone = await js(`(async()=>{return document.querySelector('.st-foot .status').textContent})()`);
  check('and says so', /saved|no changes/.test(alone), alone);
  // the saved game by itself, the way a player gets it: no canvas, no station
  const { default: http } = await import('node:http');
  const plain = http.createServer((q, r) => { const f = path.join(home, 'flat', q.url.split('?')[0].slice(1) || 'index.html'); fs.existsSync(f) ? r.writeHead(200, { 'content-type': f.endsWith('js') ? 'text/javascript' : f.endsWith('png') ? 'image/png' : 'text/html' }).end(fs.readFileSync(f)) : r.writeHead(404).end(); });
  await new Promise((ok) => plain.listen(5386, '127.0.0.1', ok));
  const tab = await (await fetch(`http://127.0.0.1:${DBG}/json/new?http://127.0.0.1:5386/`, { method: 'PUT' })).json();
  const tws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (tws.onopen = r));
  const inTab = (expression) => new Promise((r) => { const id = ++n; tws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id === id) r(m.result?.result?.value); }); tws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })); });
  await until(() => inTab('!!window.probe&&probe.frames>3'));
  const own = await inTab(`(()=>{const c=document.querySelector('canvas'),x=c.getContext('2d'),g=(a,b)=>[...x.getImageData(a,b,1,1).data].slice(0,3).join();return {size:probe.size,was:g(c.width*.25,c.height*.5),is:g(c.width*.25+240,c.height*.5-120),kit:typeof window.__tune}})()`);
  check('the saved game carries it all without the station', own?.size === 160 && own.is === '255,220,0' && own.kit === 'undefined', own || 'the page did not answer');
  tws.close();
  await fetch(`http://127.0.0.1:${DBG}/json/close/${tab.id}`);
  await cdp('Page.bringToFront');
  plain.close();
  await press('undo last save'); await sleep(200); await press('yes, undo that save');
  check('the save can be undone', await until(() => main().includes('size: 80'), 3000));

  // ---- a 3D game ----
  await press('another');
  await until(() => js(`!!document.querySelector('.st-path input')`));
  kids.clear();
  await js(`(()=>{const i=document.querySelector('.st-path input');i.value=${JSON.stringify(path.join(home, 'solid'))};i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))})()`);
  await until(() => inGame(`window.probe&&probe.n>5`), 15000);
  await press('things');
  const f = await frameBox();
  const at3 = (x) => { const k = f.h / 2 / Math.tan((25 * Math.PI) / 180) / 10; return [f.x + f.w / 2 + x * k, f.y + f.h / 2, k]; };
  const [hx, hy, k] = at3(2.5);
  await click(hx, hy + 14);
  check('a 3d thing is picked up whole, in front of the sky', await until(async () => (await picked()) === 'Light House', 5000), await picked());
  await drag(hx, hy + 14, hx + k, hy + 14);
  const wx = (await inGame('probe')) || {};
  check('dragging moves it that far in the world', Math.abs(wx.wx - 3.5) < 0.12, wx);
  check('while the game\'s own numbers for it stay as they were', wx.hx === 2.5 && wx.sx === 1, wx);
  await shot('6-solid');
  await drag(hx + k, hy + 14, hx + k, hy + 60, { modifiers: 8 });
  check('shift pushes it nearer or further', Math.abs((await draft3()).p[2]) > 0.2, await draft3());
  await slider('left and right', -1);
  await sleep(200);
  check('the sliders move it too', Math.abs((await inGame('probe.wx')) - 1.5) < 0.05, await inGame('probe'));
  await press('numbers');
  await until(() => slider('bob', 0.2));
  await slider('bob', 0.5);
  check('numbers in a script inside the page work', await until(() => inGame('probe.BOB===0.5'), 2000), await inGame('probe'));
  await js(`(()=>{const b=document.querySelector('#st-find');b.value='BOB';b.dispatchEvent(new Event('input'));b.focus()})()`);
  check('a number is found by the name on screen', await js(`[...document.querySelectorAll('.st-tune .lab')].some(x=>/^bob/.test(x.textContent))`));
  await js(`document.activeElement.blur()`);

  // ---------- a game that draws through hidden canvases ----------
  await press('another');
  await until(() => js(`!!document.querySelector('.st-path input')`));
  kids.clear();
  await js(`(()=>{const i=document.querySelector('.st-path input');i.value=${JSON.stringify(path.join(home, 'layers'))};i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))})()`);
  await until(() => inGame(`window.probe&&probe.n>5`));
  {
    const q = await frameBox();
    const lamp = [q.w * 0.25, q.h * 0.5];
    const was = await pixel(...lamp);
    await click(q.x + lamp[0], q.y + lamp[1]);
    check('a picture drawn on a hidden canvas is picked up where it shows', (await until(async () => (await picked()) === 'lamp', 2000)), await picked());
    await drag(q.x + lamp[0], q.y + lamp[1], q.x + lamp[0] + 100, q.y + lamp[1] - 90);
    check('and follows the hand exactly', (await pixel(lamp[0] + 100, lamp[1] - 90)) === was && (await pixel(...lamp)) !== was, [was, await pixel(lamp[0] + 100, lamp[1] - 90)]);
    const boat = [q.w * 0.7 - 15, q.h * 0.5 - 15];
    const red = await pixel(...boat);
    await click(q.x + boat[0], q.y + boat[1]);
    check('so does one prepared on a canvas of its own', (await until(async () => (await picked()) === 'boat', 2000)), await picked());
    await drag(q.x + boat[0], q.y + boat[1], q.x + boat[0] - 60, q.y + boat[1] + 100);
    check('moved once, not twice', (await pixel(boat[0] - 60, boat[1] + 100)) === red && (await pixel(...boat)) !== red, [red, await pixel(boat[0] - 60, boat[1] + 100)]);
  }

  // ---------- a game that freezes ----------
  await sleep(500);
  const stuck = [...kids.keys()].pop();
  cdp('Runtime.evaluate', { expression: 'for(;;){}' }, stuck);
  check('a frozen game is noticed', await until(() => js(`/stopped answering/.test(document.querySelector('.st-hint').textContent)`), 9000));
  await js(`[...document.querySelectorAll('.st-hint button')].at(-1).click()`);
  check('and can be started over', await until(async () => [...kids.values()].length && (await js(`!/stopped answering/.test(document.querySelector('.st-hint').textContent)&&document.querySelector('.st-hold iframe').src.includes('//g1.localhost')&&document.querySelectorAll('.st-list .st-row1').length>0||false`)), 1000) || await until(async () => { await press('things'); return js(`document.querySelectorAll('.st-list .st-row1').length>1`); }, 9000), await js(`document.querySelector('.st-hint').textContent+document.querySelector('.st-hold iframe').src`));
  for (const [w, h2] of [[900, 600], [680, 760]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h2, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    check(`at ${w} wide the panel sits beside the game, not over it`, await js(`(()=>{const a=document.querySelector('.st-hold').getBoundingClientRect(),b=document.querySelector('#side').getBoundingClientRect();return (a.right<=b.left+1||a.bottom<=b.top+1)&&a.width>200&&a.height>150&&b.width>200})()`), await js(`JSON.stringify([document.querySelector('.st-hold').getBoundingClientRect(),document.querySelector('#side').getBoundingClientRect()])`));
    await shot(`7-${w}`);
  }
  check('nothing broke on the way', !logs.length, logs.slice(0, 4));
} catch (e) {
  failed++;
  console.log('FAIL the run stopped:', e.stack);
}
async function draft3() { await sleep(400); for (const x of fs.readdirSync(path.join(home, 'stage')).filter((x) => /^folder-[\da-f]+\.json$/.test(x))) { const d = JSON.parse(fs.readFileSync(path.join(home, 'stage', x), 'utf8')); const k = Object.keys(d.places).find((k) => k.startsWith('3d:')); if (k) return d.places[k]; } return { p: [0, 0, 0] }; }
chrome.kill();
await sleep(500);
try { fs.rmSync(home, { recursive: true, force: true }); } catch {}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
