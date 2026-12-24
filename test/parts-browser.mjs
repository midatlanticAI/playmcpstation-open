// The canvas's words, times, files and locks, and the challenges and creators screens, in a real Chrome
// with a real mouse and keys.    node test/parts-browser.mjs [folder for pictures]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'playmcp-partsb-'));
const shots = process.argv[2] || '';
const WEB = 5377, GAME = 5378, DBG = 5379;
Object.assign(process.env, { PLAYMCP_STATION_URL: 'http://127.0.0.1:9', PLAYMCP_UI_HOME: home, PLAYMCP_UI_PORT: String(WEB), PLAYMCP_UI_GAME_PORT: String(GAME), PLAYMCP_URL: 'http://127.0.0.1:9/mcp' });
const { startServer } = await import('../src/server.mjs');
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { ok ? passed++ : failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === '' ? '' : `\n       ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const g of ['parts']) fs.cpSync(path.join(root, 'test', 'games', g), path.join(home, g), { recursive: true });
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
const draft = async () => { await sleep(400); const f = fs.readdirSync(path.join(home, 'stage')).find((x) => /^folder-[\da-f]+\.json$/.test(x)); return JSON.parse(fs.readFileSync(path.join(home, 'stage', f), 'utf8')); };
const slider = (label, v) => js(`(()=>{const c=[...document.querySelectorAll('.ctl')].find(c=>c.querySelector('.lab')?.firstChild.textContent===${JSON.stringify(label)});if(!c)return false;const i=c.querySelector('input[type=range],input[type=color]');i.value=${JSON.stringify(String(v))};i.dispatchEvent(new Event('input'));i.dispatchEvent(new Event('change'));return true})()`);

const tab = (name) => js(`document.querySelector('[data-tab=${name}]').click()`);
const rect = (sel) => js(`(()=>{const b=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}})()`);
const type = (t) => cdp('Input.insertText', { text: t });
const read = (f) => fs.readFileSync(path.join(home, 'parts', f), 'utf8');
const save = async () => { await sleep(300); await press('save into the game'); await until(() => press('yes, save it')); return until(() => js(`/saved into/.test(document.querySelector('.st-foot .status')?.textContent||'')`)); };
const probe = (code) => inGame(`(()=>{try{return ${code}}catch{return null}})()`);
const START = Object.fromEntries(['index.html', 'main.js', 'chart.json', 'song.json'].map((f) => [f, read(f)]));

try {
  await connect();
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 860, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: `http://127.0.0.1:${WEB}/?view=stage` });
  await until(() => js(`document.querySelector('.st-open h1')?.textContent==='canvas'`));
  await js(`(()=>{const i=document.querySelector('.st-path input');i.value=${JSON.stringify(path.join(home, 'parts'))};i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))})()`);
  check('the game opens with all five kinds of change', await until(() => probe('probe.chart.targets.length===16')) && (await js(`[...document.querySelectorAll('.st-tabs button')].map(b=>b.dataset.tab).join()`)) === 'things,words,timing,files,numbers');
  const b = await frameBox();

  // ---- words ----
  await click(b.x + b.w * 0.9, b.y + b.h * 0.3); // the backdrop first: words over it can still be reached
  await sleep(700);
  await click(b.x + b.w * 0.6, b.y + b.h * 0.8 - 8);
  check('clicking words in the game opens them for typing', await until(() => js(`document.activeElement.tagName==='TEXTAREA'&&document.activeElement.value==='press to row'`)), await js(`document.activeElement.outerHTML.slice(0,200)`));
  await type('tap to row');
  await sleep(300);
  check('and the game shows the new words while they are typed', await inGame(`(()=>new Promise(ok=>{const P=CanvasRenderingContext2D.prototype,w=P.fillText;P.fillText=function(t){P.fillText=w;ok(t);return w.apply(this,arguments)}}))()`) === 'tap to row');
  await shot('p1-words');
  await click(b.x + 80, b.y + 28);
  check('words on the page itself too', await until(() => js(`document.activeElement.value==='Night Boat'`)));
  await type('Day Boat');
  await js(`document.activeElement.blur()`);
  await until(() => press('start it over from here'));
  check('they show after a start over', await until(() => probe(`document.querySelector('h1').textContent==='Day Boat'`)));
  check('a click on a picture still picks up the picture', await (async () => { await click(b.x + b.w * 0.25, b.y + b.h * 0.5); return (await picked()) === 'lamp'; })(), await picked());

  // ---- times ----
  await tab('timing');
  await sleep(500);
  const t = await rect('.st-times');
  await shot('p2-times');
  // 12 seconds across, starting at 0; two lanes under a 22 px ruler
  const X = (s) => t.x + (s / 12) * t.w;
  const laneY = (n) => t.y + 22 + (n + 0.5) * ((t.h - 28) / 2);
  await drag(X(4), laneY(0), X(4.61), laneY(0));
  const moved = async () => (await draftOf()).times['chart.json|targets'];
  check('a press dragged lands on the beat', (await moved())?.moved[2]?.t === 4.625, await moved());
  await key('Delete', 'Delete', 46);
  check('and delete takes it out', (await moved())?.gone[2] === 4 && !(await moved()).moved[2], await moved());
  await key('z', 'KeyZ', 90, 2);
  check('undo brings it back', (await moved())?.moved[2]?.t === 4.625 && !Object.keys((await moved()).gone).length, await moved());
  for (const n of [1, 2]) { await mouse('mousePressed', X(6.5), laneY(1), { clickCount: n }); await mouse('mouseReleased', X(6.5), laneY(1), { clickCount: n }); }
  await sleep(400);
  check('a double click adds one', (await moved()).added.length === 1 && (await moved()).added[0].t === 6.5 && (await moved()).added[0].lane === 1, await moved());
  await press('chapters');
  await sleep(300);
  await drag(X(8), laneY(1), X(9), laneY(1));
  check('a chapter can start later', (await draftOf()).times['song.json|chapters']?.moved[1]?.t === 9, (await draftOf()).times);
  await shot('p3-chapters');
  await press('start it over from here');
  check('the running game has the new times', await until(() => probe('probe.chart.targets.length===17&&probe.song.chapters[1].t0===9')), await probe('JSON.stringify(probe)'));

  // ---- files ----
  await tab('files');
  await until(() => js(`document.querySelectorAll('.st-pic').length===2`));
  await shot('p4-files');
  await js(`document.querySelector('.st-pic[title="lamp.png"]').click()`);
  const doc = await cdp('DOM.getDocument');
  const input = await cdp('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#side input[type=file]' });
  await cdp('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [path.join(root, 'test', 'games', 'parts', 'boat.png')] });
  check('a picture from this pc takes the place of the old one', await until(async () => (await draftOf()).swaps['lamp.png']?.name === 'boat.png'), await js(`document.querySelector('#side').innerText`));
  const L = [b.w * 0.25, b.h * 0.5];
  const shown = await until(async () => { const p = await pixel(...L); return p !== '255,220,0' && p !== '' && p; });
  check('and the game shows it', Boolean(shown), await pixel(...L));
  await until(() => probe('probe.chart.targets.length===17'));
  await js(`document.querySelector('.st-look summary').click()`);
  await js(`(()=>{const r=document.querySelector('.st-look input');r.value=120;r.dispatchEvent(new Event('input'));r.dispatchEvent(new Event('change'))})()`);
  check('its color can be shifted', await until(async () => (await draftOf()).swaps['lamp.png']?.look?.hue === 120));
  check('and the game shows that', Boolean(await until(async () => { const p = await pixel(...L).catch(() => ''); return p && p !== shown && p !== '255,220,0'; })), [shown, await pixel(...L)]);
  await shot('p5-file');

  // ---- saving and locks ----
  check('all of it saves together', await save(), await js(`document.querySelector('.st-foot').innerText`));
  check('into the right files', /tap to row/.test(read('main.js')) && /Day Boat/.test(read('index.html')) && JSON.parse(read('chart.json')).targets.length === 17 && JSON.parse(read('song.json')).chapters[1].t0 === 9 && /ask the person/.test(read('station-locks.json')));
  check('and is locked', await until(() => js(`document.querySelector('.st-lock small')?.textContent==='5'`)), await js(`document.querySelector('.st-lock')?.textContent`));
  for (const [f, x] of Object.entries(START)) fs.writeFileSync(path.join(home, 'parts', f), x); // an ai writes its own version over it
  check('an ai that writes over it is told on', await until(() => js(`/4 things you set by hand/.test(document.querySelector('.st-hint').textContent)`), 9000), await js(`document.querySelector('.st-hint').textContent`));
  await js(`document.querySelector('.st-lock').click()`);
  await sleep(300);
  await shot('p6-locks');
  await press('put mine back');
  check('one press puts mine back on the canvas', await until(() => probe(`probe.chart.targets.length===17&&document.querySelector('h1').textContent==='Day Boat'`)), await js(`document.querySelector('.st-hint').textContent`));
  check('and a save puts them in the game', await save() && /tap to row/.test(read('main.js')) && JSON.parse(read('chart.json')).targets.length === 17);

  // ---- asking an ai about one thing ----
  await tab('things');
  await until(() => probe('probe.chart'));
  await sleep(500);
  await press('let go');
  await click(b.x + L[0], b.y + L[1]);
  await js(`window.copied='';navigator.clipboard.writeText=(t)=>{window.copied=t;return Promise.resolve()}`);
  await press('ask my ai');
  await until(() => js(`document.activeElement.tagName==='TEXTAREA'`));
  await type('make it swing');
  await shot('p7-ask');
  await press('copy it for my ai');
  const asked = await js('copied');
  check('a question names the one thing, the wish, and the locks', /the picture lamp\.png/.test(asked) && /make it swing/.test(asked) && /station-locks\.json/.test(asked), asked);

  // ---- challenges and creators, fed with answers of the shape PlayMCP gives ----
  const board = [{ rank: 1, gameId: 'g_o', title: 'Deep Snow', by: '@someone', plays: 14, url: 'https://playmcp.io/g/g_o', fun: 2.7 }, { rank: 2, gameId: 'g_m', title: 'My Tree', by: 'me', plays: 7, url: 'https://playmcp.io/g/g_m', fun: null, provisional: 1.6 }];
  const one = { challengeId: 'c_1', title: 'the winter challenge', prize: '1st $500 · 2nd $300', ticket: 'free', deadline: new Date(Date.now() + 5.5 * 864e5).toISOString(), status: 'open', entries: 2, trackSource: 'own', joined: true, page: 'https://playmcp.io/c/x/about', description: 'make a music game about winter. <img src=x onerror="window.bad=1">', howToWin: 'fun games win.', rules: '', rankedBy: 'most fun.', allEntries: board };
  // reports with the same fields as real ones, made up for a game that does not exist
  const P = { check: { ok: true, pass: false, stale: false, siteRev: 3, jobId: 'j_c', checks: [{ id: 'pause_landscape', level: 'pass', value: 'paused', rule: 'PAUSE stops the clock' }, { id: 'no_dom_ui_portrait', level: 'fail', value: '2 buttons', rule: 'NO UI over the game (guide("platform"))' }] },
    watch: { ok: true, stale: false, jobId: 'j_w', flags: [{ id: 'nothing_blown', level: 'pass', value: '0%', rule: 'x' }], windows: [{ chapter: 1, title: 'the tree', t0: 20, t1: 25, files: ['win-ch1.webm', 'win-ch1.jpg', 'still-ch1-1.jpg'] }, { chapter: 2, title: 'the snow', t0: 61, t1: 66, files: ['win-ch2.webm', 'still-ch2-1.jpg'] }] },
    judge: { ok: true, pass: false, stale: false, jobId: 'j_j', verdict: { mechanical: { checks: [] }, perceptual: { verdict: 'a warm little tree.', blocking: [{ where: 'win-ch2.jpg, 1:01.5–1:04.0 (chapter 2)', seen: 'the snow hides the lights.', what: 'the lights cannot be seen.', fix: 'thin the snow.' }], improve: [], strengths: ['the bells.'], chapterCalls: [{ chapter: 1, readable: 'yes', pleasant: 'yes', musical: 'yes', looks: 'weak' }] } } },
    play: { siteRev: 3, sessions: [{ kind: 'person', who: 'ann', at: '2026-12-20T00:00:00Z', siteRev: 3, device: 'phone', watched: '0:30 of 1:00 (50 %)', finished: false, stoppedAt: { t: 30, at: '0:30' }, words: null }], words: [] } };
  P.watch.text = '# REVIEW\n## The blind review — a fresh reviewer\n**FIX FIRST** · what it saw happen: a tree.\n**Its fixes, worst first:**\n1. Chapter 2, 00:01.500–00:04.000: Let the camera move.\nWhere a viewer would stop: 0:01 — still\n\nall 2 chapters: more';
  const md = (d) => ({ content: [{ type: 'text', text: d.text || '# FORMAT' }], structuredContent: d });
  const REPORTS = { check_report: md(P.check), watch_report: md(P.watch), judge_verdict: md(P.judge), play_sessions: md({ ok: true, result: { structuredContent: P.play } }) };
  const answers = { home: { challenges: [one] }, get_challenge: { result: one }, my_games: [{ gameId: 'g_m', siteId: 's_test01', projectId: 'p_1', title: 'My Tree', plays: 7, likes: 2, status: 'published', challenge: 'the winter challenge', url: 'https://playmcp.io/g/g_m', standaloneZip: 'https://playmcp.io/api/games/g_m/download' }], game_feedback: { result: { comments: [{ text: 'loved the bells', by: 'ann' }] } }, list_projects: { result: [{ projectId: 'p_1', title: 'My Tree', jobs: 3 }] }, list_jobs: { result: [] }, credits: {} };
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `{const A=${JSON.stringify(answers)},R=${JSON.stringify(REPORTS)},f=window.fetch;window.asked=[];window.fetch=async(u,o)=>{if(String(u)==='/api/state'){const s=await (await f(u,o)).json();return new Response(JSON.stringify({...s,signedIn:true}))}if(String(u)==='/api/call'){const q=JSON.parse(o.body),n=q.name;window.asked.push(n+(q.args.dryRun?' price':q.confirm?' yes':''));if(R[n])return new Response(JSON.stringify({ok:true,result:R[n]}));if(q.args.dryRun)return new Response(JSON.stringify({ok:true,result:{content:[{type:'text',text:JSON.stringify({cost:'20 credits'})}]}}));if(/^(watch|check|judge)$/.test(n))return new Response(JSON.stringify({ok:true,result:{content:[{type:'text',text:'{"jobId":"j_new"}'}]}}));if(n==='wait_job')return new Response(JSON.stringify({ok:true,result:{content:[{type:'text',text:'{"status":"done"}'}]}}));if(window.down)return new Response(JSON.stringify({ok:false,error:'playmcp is not answering.'}));return new Response(JSON.stringify({ok:true,result:{...(n==='home'?{content:[{type:'text',text:'words for the ai'}],structuredContent:window.odd?{}:A[n]}:{content:[{type:'text',text:JSON.stringify(A[n]??{})}]})}}))}return f(u,o)}}` });
  await cdp('Page.navigate', { url: `http://127.0.0.1:${WEB}/?view=challenges` });
  await until(() => js(`/winter challenge/.test(document.querySelector('.people h2')?.textContent||'')`));
  await sleep(300);
  const says = await js(`document.querySelector('.people').innerText`);
  check('a challenge shows its terms, and says when no rules are written', /5 days and 1[12] hours left/.test(says) && /1st \$500/.test(says) && /no separate rules/.test(says) && /ranked by most fun/.test(says), says);
  check('and where my own game stands', /my tree is number 2 of 2/.test(says) && /not settled/.test(says), says);
  check('what others wrote is text, never code', (await js('window.bad')) !== 1 && !(await js(`document.querySelector('.people section img')`)));
  await shot('p8-challenges');
  await js(`window.down=true;[...document.querySelectorAll('.people button')].find(b=>b.textContent==='check now').click()`);
  check('when playmcp is silent it says so and keeps the time of the last answer', await until(() => js(`/could not be asked just now.*this is from/s.test(document.querySelector('.people').innerText)&&/winter challenge/.test(document.querySelector('.people').innerText)`)));
  await js(`window.down=false;window.odd=true;[...document.querySelectorAll('.people button')].find(b=>b.textContent==='check now').click()`);
  check('an answer it cannot read is never taken for no challenges', await until(() => js(`/did not hold the list/.test(document.querySelector('.people').innerText)&&!/no challenge is open/.test(document.querySelector('.people').innerText)`)));
  await js('window.odd=false');
  await press('creators');
  await until(() => js(`/loved the bells/.test(document.querySelector('.people')?.innerText||'')`));
  const who = await js(`document.querySelector('.people').innerText`);
  check('creators shows my game, what players said, and what others make', /my tree/.test(who) && /loved the bells/.test(who) && /deep snow/.test(who), who);
  await js(`navigator.clipboard.writeText=(t)=>{window.copied=t;return Promise.resolve()}`);
  await press('copy words and link');
  check('and copies the words with the link', (await js('copied')) === 'i made a playable music game: my tree\nhttps://playmcp.io/g/g_m', await js('copied'));
  await shot('p9-creators');
  // ---- checks ----
  await js(`localStorage.setItem('project','"p_1"');localStorage.setItem('checks:tab','"check"')`);
  await cdp('Page.navigate', { url: `http://127.0.0.1:${WEB}/?view=checks` });
  await until(() => js(`/to fix before/.test(document.querySelector('.ck-word')?.textContent||'')&&/20 credits/.test(document.querySelector('#side .go')?.textContent||'')`));
  const ck = () => js(`document.querySelector('#side').innerText`);
  const c1 = await ck();
  check('a check comes down to what to fix, in plain words', /1 thing to fix before publishing/.test(c1) && /no buttons or text over the game, on a phone/.test(c1) && !/guide\(/.test(c1), c1);
  check('with its price on the button', /run it again · 20 credits/.test(c1), c1);
  await js(`document.querySelector('[data-check=judge]').click()`);
  await sleep(300);
  const c2 = await ck();
  check('the judge says what was seen and what it wants', /the lights cannot be seen/.test(c2) && /thin the snow/.test(c2) && /the bells/.test(c2), c2);
  await press('show me 1:01');
  await sleep(200);
  check('show me goes to that chapter', await js(`document.querySelector('.ck-chapters .on span').textContent==='the snow'`));
  await shot('p10-judge');
  await js(`navigator.clipboard.writeText=(t)=>{window.copied=t;return Promise.resolve()}`);
  await press('copy for my ai');
  check('a finding can be handed to an ai whole', /thin the snow/.test(await js('copied')) && /1:01/.test(await js('copied')) && /station-locks\.json/.test(await js('copied')), await js('copied'));
  await js(`document.querySelector('[data-check=watch]').click()`);
  await sleep(200);
  check('the fresh reviewer is read too', /let the camera move/i.test(await ck()), await ck());
  await js(`window.asked=[];document.querySelector('#side .go').click();document.querySelector('#side .go').click()`);
  await until(() => js(`window.asked.includes('watch_report')`));
  check('one press runs it, and two quick ones do not run it twice', (await js(`window.asked.filter(x=>x==='watch yes').length`)) === 1, await js('window.asked.join()'));
  await js(`document.querySelector('[data-check=play]').click()`);
  await sleep(200);
  check('players: how far each one got', /ann/.test(await js(`document.querySelector('#view').innerText`)) && (await js(`document.querySelector('.ck-far i').style.width`)) === '50%');
  await js(`document.querySelector('#ver').click()`);
  await until(() => js(`/0\\.3\\.0/.test(document.querySelector('.people')?.innerText||'')`));
  check('what is new is one press away', /checks with one button/.test(await js(`document.querySelector('.people').innerText`)));
  await press('creators');
  await until(() => js(`document.querySelector('.pe-kit')`));
  for (const w of [900, 420]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 760, deviceScaleFactor: 1, mobile: false });
    await sleep(250);
    check(`nothing runs off the side at ${w} wide`, await js(`(()=>{const p=document.querySelector('.people');return p.scrollWidth<=p.clientWidth+1})()`));
  }
  check('nothing broke on the way', !logs.length, logs.slice(0, 4));
} catch (e) {
  failed++;
  console.log('FAIL the run stopped:', e.stack);
}
async function draftOf() { await sleep(350); return draft(); }
chrome.kill();
await sleep(400);
try { fs.rmSync(home, { recursive: true, force: true }); } catch {}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
