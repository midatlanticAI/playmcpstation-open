// Posing a character on the canvas, in a real Chrome with a real mouse.    node test/pose-browser.mjs [folder for pictures]
import { figure } from './pose.mjs';
import { fit, JOINTS, PARENT } from '../web/pose-fit.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'playmcp-stageb-'));
const shots = process.argv[2] || '';
const WEB = 5371, GAME = 5372, DBG = 5373;
Object.assign(process.env, { PLAYMCP_STATION_URL: 'http://127.0.0.1:9', PLAYMCP_UI_HOME: home, PLAYMCP_UI_PORT: String(WEB), PLAYMCP_UI_GAME_PORT: String(GAME), PLAYMCP_URL: 'http://127.0.0.1:9/mcp' });
const { startServer } = await import('../src/server.mjs');
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { ok ? passed++ : failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === '' ? '' : `\n       ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const g of ['posed']) fs.cpSync(path.join(root, 'test', 'games', g), path.join(home, g), { recursive: true });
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

const f = figure(), got = fit(f.pos, f.index);
const NAMES = { hips: 'Hips', spine: 'Spine', chest: 'Spine2', neck: 'Neck', head: 'Head' };
for (const [s, S] of [['L', 'Left'], ['R', 'Right']]) Object.assign(NAMES, { [`shoulder${s}`]: `${S}Shoulder`, [`arm${s}`]: `${S}Arm`, [`elbow${s}`]: `${S}ForeArm`, [`wrist${s}`]: `${S}Hand`, [`hip${s}`]: `${S}UpLeg`, [`knee${s}`]: `${S}Leg`, [`ankle${s}`]: `${S}Foot`, [`toe${s}`]: `${S}ToeBase` });
const ks = JOINTS.filter((k) => NAMES[k]), near = (k) => { while (!NAMES[k]) k = PARENT[k] || k.replace('hand', 'wrist'); return ks.indexOf(k); };
fs.writeFileSync(path.join(home, 'posed', 'figure.json'), JSON.stringify({ pos: [...f.pos], index: [...f.index], joints: got.joints, skinIndex: [...got.skinIndex].map((i) => near(JOINTS[i])), skinWeight: [...got.skinWeight], names: ks.map((k) => [k, `mixamorig:${NAMES[k]}`]), parents: ks.map((k) => (PARENT[k] ? near(PARENT[k]) : -1)) }));
const game = process.env.POSE_GAME; // another game to look at, by eye
const dotAt = (k) => js(`(()=>{const d=document.querySelector('.st-dots [data-k=${k}]');if(!d||d.hidden)return null;const b=d.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`);
const note = () => js(`(()=>{const n=document.querySelector('.st-dots .pd-note');return !n||n.hidden?'':n.textContent})()`);
const places = async () => { await sleep(400); const d = path.join(home, 'stage'), x = fs.existsSync(d) && fs.readdirSync(d).find((n) => /^folder-[\da-f]+\.json$/.test(n)); return x ? JSON.parse(fs.readFileSync(path.join(d, x), 'utf8')).places || {} : {}; };
const pickAt = async (fx, fy) => { const b = await frameBox(); await click(b.x + b.w * fx, b.y + b.h * fy); };
const list = (name) => js(`(()=>{const b=[...document.querySelectorAll('.st-list .st-row1')].find(b=>b.textContent.trim()===${JSON.stringify(name)});b?.click();return !!b})()`);
const open = async (dir) => {
  await cdp('Page.navigate', { url: `http://127.0.0.1:${WEB}/?view=stage` });
  await until(() => js(`document.querySelector('.st-open h1')?.textContent==='canvas'`));
  await js(`(()=>{const i=document.querySelector('.st-path input');i.value=${JSON.stringify(dir)};i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))})()`);
};

try {
  await connect();
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 860, deviceScaleFactor: 1, mobile: false });
  await open(game || path.join(home, 'posed'));
  if (game) {
    await until(() => inGame('window.ready'), 20000);
    await sleep(800);
    for (const [name, steps] of JSON.parse(process.env.POSE_STEPS)) {
      await until(() => list(name)); await sleep(300);
      check(`${name}: pose it`, await until(() => press('pose it')));
      check(`${name}: dots`, await until(() => dotAt('handL'), 9000), await js(`document.querySelector('#side').innerText.slice(0,300)`));
      for (const st of steps) { if (Array.isArray(st)) { const p = await dotAt(st[0]); await drag(p[0], p[1], p[0] + st[1], p[1] + st[2]); } else await press(st); await sleep(1300); await shot(`${name}-${[].concat(st).join('_')}`); }
      await press('done posing');
      await press('let go'); await sleep(300);
    }
    console.log('ms per frame', await inGame('window.cost && cost()'), logs);
    throw 0;
  }
  await until(() => inGame('window.after&&after.n>5'));
  const still = await inGame('drawn');

  // ---- one without bones ----
  await until(() => list('Plain'));
  check('a figure can be posed, said on the panel', await until(() => press('pose it')));
  check('its joints are found and the dots appear', await until(() => dotAt('handL')), [logs, await inGame(`JSON.stringify([...(window.__hands?.pose?.figures||[])].map(([k,F])=>[k,F.wait,F.why,!!F.W,!!F.body,F.gone]))+' trying '+window.__hands?.trying+' pose '+!!window.__hands?.pose`)]);
  if (!(await dotAt('handL'))) throw new Error('no dots');
  check('nothing is changed by only looking', !Object.keys(await places()).length, await places());
  await shot('p1-dots');
  const h0 = await dotAt('handL');
  await drag(h0[0], h0[1], h0[0] + 40, h0[1] - 120);
  let h1;
  await until(async () => ((h1 = await dotAt('handL')), Math.hypot(h1[0] - h0[0] - 40, h1[1] - h0[1] + 120) < 14), 5000);
  check('a hand goes where it is dragged', Math.hypot(h1[0] - h0[0] - 40, h1[1] - h0[1] + 120) < 14, [h0, h1]);
  const pk = Object.keys(await places())[0];
  check('the pose is in the draft', pk?.startsWith('3d:') && (await places())[pk].body?.pose, await places());
  const p1 = await inGame('plain');
  check('the skin follows and the game keeps its own model', p1.wide > 0.6 && !p1.bad && !p1.own && (await inGame('after.own')) === false, p1);
  await shot('p2-hand');
  await press('stand'); await sleep(900);
  const hd = await dotAt('head');
  await click(hd[0], hd[1]);
  await mouse('mousePressed', hd[0], hd[1] - 46); for (let i = 1; i <= 10; i++) { const a = (i * 14 * Math.PI) / 180; await mouse('mouseMoved', hd[0] + 46 * Math.sin(a), hd[1] - 46 * Math.cos(a)); await sleep(30); }
  await sleep(700);
  check('the ring turns the head, stops where a neck stops, and says so', /neck/.test(await note()), await note());
  await shot('p3-ring');
  await mouse('mouseReleased', hd[0], hd[1]); await sleep(300);
  const tilt = (await places())[pk].body.pose.look;
  check('and no further', Math.abs(tilt[2]) > 25 && Math.abs(tilt[2]) < 60, tilt);
  await js(`[...document.querySelectorAll('.st-tick')].find(l=>/further/.test(l.textContent)).querySelector('input').click()`); await sleep(500);
  check('unless it may', (await places())[pk].body.pose.loose === true);
  await key('z', 'KeyZ', 90, 2); await sleep(300);
  check('ctrl z steps back', !(await places())[pk].body.pose.loose);
  await press('do a move'); await sleep(200); await press('charleston');
  await sleep(1200);
  check('a move plays', (await places())[pk].body.move === 'dance-charleston');
  const a = await inGame('JSON.stringify([...__hands.pose.figures.values()][0].r.P.wristL)'); await sleep(300);
  check('and moves', a !== (await inGame('JSON.stringify([...__hands.pose.figures.values()][0].r.P.wristL)')));
  await shot('p4-move');
  await press('done posing');
  check('the dots go when it is done', !(await js(`document.querySelector('.st-dots').classList.contains('on')`)));
  await press('let go');

  // ---- one with bones ----
  await until(() => list('Rigged'));
  await until(() => press('pose it'));
  check('a skeleton is understood by its names', await until(() => dotAt('handR')), await js(`document.querySelector('#side').innerText.slice(0,200)`));
  await sleep(500);
  const d0 = await inGame('drawn');
  check('its hips and head stay where the game has them', Math.abs(d0.hipsY - still.hipsY) < 0.03 && Math.abs(d0.headY - still.headY) < 0.05, [still, d0]);
  const w0 = await dotAt('handR'), bx = await frameBox();
  const seen = await inGame(`(()=>{const v=drawn.wristR,c=[0,1.3,4.6];return v})()`);
  await drag(w0[0], w0[1], w0[0] - 30, w0[1] - 200); await sleep(900);
  const w1 = await dotAt('handR'), d1 = await inGame('drawn');
  check('its hand goes where it is dragged', Math.hypot(w1[0] - w0[0] + 30, w1[1] - w0[1] + 200) < 14 && d1.wristR[1] > seen[1] + 0.5, [w0, w1, seen, d1.wristR]);
  check('and the game has its bones back after the frame', (await inGame('after.q')) < 0.32);
  await shot('p5-rigged');
  await press('crouch'); await sleep(1000);
  check('it crouches with its feet on the ground', (await inGame('drawn')).hipsY < still.hipsY - 0.25 && Math.abs((await inGame('drawn')).ankleL[1] - still.ankleL[1]) < 0.12, await inGame('drawn'));
  await shot('p6-crouch');
  await press('done posing'); await press('let go');
  await list('Crate'); await sleep(400);
  check('a crate is not offered a pose', !(await js(`[...document.querySelectorAll('button')].some(b=>b.textContent==='pose it'&&b.offsetParent)`)));

  // ---- into the game ----
  await press('save into the game') || await press('save'); await sleep(400);
  await js(`[...document.querySelectorAll('.st-foot button')].find(b=>/^(yes|save)/.test(b.textContent.trim()))?.click()`); await sleep(1500);
  const file = path.join(home, 'posed', 'stage-places.js');
  check('saving writes the poses and the one move they use into the game', fs.existsSync(file) && /"dance-charleston"/.test(fs.readFileSync(file, 'utf8')) && !/"walk"/.test(fs.readFileSync(file, 'utf8')), await js(`document.querySelector('.st-foot')?.innerText`));
  if (fs.existsSync(file)) console.log('     what it adds to the game:', Math.round(fs.statSync(file).size / 1024), 'KB');
  // the saved game by itself, without the canvas around it
  const http = await import('node:http');
  const own = http.createServer((q, s) => { const u = new URL(q.url, 'http://x').pathname; const at = u.startsWith('/__stage/') ? path.join(root, 'node_modules/three/build', u.includes('core') ? 'three.core.js' : 'three.module.js') : path.join(home, 'posed', u === '/' ? 'index.html' : u); if (!fs.existsSync(at)) return s.writeHead(404).end(); s.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' }[path.extname(at)] }).end(fs.readFileSync(at)); }).listen(5374, '127.0.0.1');
  await cdp('Page.navigate', { url: 'http://127.0.0.1:5374/' });
  await until(() => js('window.drawn&&window.plain&&!plain.own'), 9000); await sleep(900);
  const alone = await js('({drawn,plain})');
  check('and the saved game shows them by itself', alone && alone.drawn.hipsY < still.hipsY - 0.25 && !alone.plain.own && !alone.plain.bad, alone);
  await shot('p7-saved');
  own.close();
  check('no errors anywhere', !logs.length, logs);
} catch (e) {
  if (e) { console.log(e); failed++; }
}
console.log(`\n${passed} passed, ${failed} failed`);
chrome.kill();
await sleep(400);
try { fs.rmSync(home, { recursive: true, force: true }); } catch {}
process.exit(failed ? 1 : 0);
