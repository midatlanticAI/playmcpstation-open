// The room, end to end: two programs join through the real connector (bin/room-mcp.mjs, as a
// separate process each), talk, wait on each other, split work on the board, and the studio's
// own screen routes see all of it. Runs on its own port with a throwaway home folder.
//   node test/room.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'playmcp-room-test-'));
const WEB = 5393;
Object.assign(process.env, { PLAYMCP_URL: 'http://127.0.0.1:5398/mcp', PLAYMCP_UI_HOME: home, PLAYMCP_UI_PORT: String(WEB), PLAYMCP_UI_NO_OPEN: '1' });

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond || !detail ? '' : `\n       ${detail}`}`);
}

// a program holding the connector: sends requests down its input, reads answers off its output
function member(name) {
  const child = spawn(process.execPath, [path.join(root, 'bin', 'room-mcp.mjs'), name], { env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  let buf = '';
  let n = 0;
  child.stdout.on('data', (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      waiting.get(msg.id)?.(msg);
      waiting.delete(msg.id);
    }
  });
  const rpc = (method, params) =>
    new Promise((resolve) => {
      const id = ++n;
      waiting.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  const tool = async (tname, args = {}) => {
    const r = await rpc('tools/call', { name: tname, arguments: args });
    return JSON.parse(r.result.content[0].text);
  };
  return { rpc, tool, close: () => child.stdin.end(), child };
}

// ---- the connector loads and lists its tools with the station not running ----
const early = member('claude');
const init = await early.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
check('connector answers initialize before the station is up', init.result?.serverInfo?.name === 'playmcp-station-room' && init.result.protocolVersion === '2025-06-18');
const list = await early.rpc('tools/list', {});
check('connector lists the eight room tools', list.result.tools.length === 8 && ['room', 'say', 'wait', 'read', 'task_add', 'claim', 'done', 'pin'].every((t) => list.result.tools.some((x) => x.name === t)));
const closed = await early.tool('room');
check('a call with the station down says the room is closed', closed.ok === false && /not running/.test(closed.error));

const { startServer } = await import('../src/server.mjs');
const server = await startServer({ port: WEB });
const base = `http://127.0.0.1:${WEB}`;
const code = JSON.parse(fs.readFileSync(path.join(home, 'room', 'code.json'), 'utf8')).code;
const raw = (headers, body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'room', arguments: {} } }) => fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

// ---- who is let in ----
check('no room code is refused', (await raw({ 'x-room-name': 'x' })).status === 401);
check('a wrong room code is refused', (await raw({ authorization: 'Bearer aaaaa-aaaaa-aaaaa-aaaaa', 'x-room-name': 'x' })).status === 401);
check('a web page is refused even with the code', (await raw({ authorization: `Bearer ${code}`, 'x-room-name': 'x', origin: 'https://evil.example' })).status === 403);
check('no name is refused', (await raw({ authorization: `Bearer ${code}` })).status === 400);
check('nobody can join as the person', (await raw({ authorization: `Bearer ${code}`, 'x-room-name': 'person' })).status === 400);
check('the room code is four short groups', /^[a-z2-9]{5}(-[a-z2-9]{5}){3}$/.test(code), code);

// ---- two programs talk ----
const claude = early;
const codex = member('codex');
const r1 = await claude.tool('room');
check('claude sees the room once the station is up', r1.ok && r1.you === 'claude');
await codex.tool('room');
const r2 = await claude.tool('room');
check('both members show as here', r2.members.filter((m) => m.here).map((m) => m.name).sort().join() === 'claude,codex', JSON.stringify(r2.members));

const t0 = Date.now();
const hearing = codex.tool('wait', { seconds: 20 });
await new Promise((r) => setTimeout(r, 300));
await claude.tool('say', { text: 'i will take the song and the first chapter' });
const heard = await hearing;
check('a waiting member hears the message as it is said', heard.messages?.length === 1 && heard.messages[0].from === 'claude' && Date.now() - t0 < 5000, JSON.stringify(heard));
const own = await claude.tool('wait', { seconds: 1 });
check('a member never hears their own words', own.quiet === true && own.messages.length === 0, JSON.stringify(own));
const again = await codex.tool('wait', { seconds: 1 });
check('a message is handed over once', again.quiet === true);

await claude.tool('say', { text: 'only for the person', to: 'person' });
const priv = await codex.tool('wait', { seconds: 1 });
check('a message to one member is not heard by another', priv.quiet === true, JSON.stringify(priv));
check('nor shown when the other reads back', !(await codex.tool('read')).messages.some((m) => /only for the person/.test(m.text)));

// ---- the board ----
const a = await claude.tool('task_add', { title: 'chapter 1: the devil arrives', files: ['game/ch1.js', 'game/shared.js'] });
const b = await codex.tool('task_add', { title: 'chapter 2: the bet', files: ['game/ch2.js', 'game\\shared.js'] });
check('tasks get ids', a.task.id === 't1' && b.task.id === 't2');
check('claude takes its task', (await claude.tool('claim', { id: 't1' })).ok);
const clash = await codex.tool('claim', { id: 't2' });
check('a task touching a claimed file is refused, naming who has it', clash.ok === false && /claude/.test(clash.error) && /shared\.js/.test(clash.error), JSON.stringify(clash));
check('another member cannot take a claimed task', (await codex.tool('claim', { id: 't1' })).ok === false);
check('nor finish it', (await codex.tool('done', { id: 't1' })).ok === false);
check('its owner finishes it with a note', (await claude.tool('done', { id: 't1', note: 'bot plays it through' })).ok);
check('then the other task can be taken', (await codex.tool('claim', { id: 't2' })).ok);
const news = await codex.tool('wait', { seconds: 1 });
check('board changes are heard too', news.messages.some((m) => m.kind === 'board' && /finished t1/.test(m.text)), JSON.stringify(news));

// ---- a newcomer ----
const late = member('copilot');
const caught = await late.tool('wait', { seconds: 1 });
check('a newcomer hears the room so far, but not what was said to others alone', caught.messages.some((m) => /first chapter/.test(m.text)) && !caught.messages.some((m) => /only for the person/.test(m.text)), JSON.stringify(caught).slice(0, 300));
late.close();

// ---- pins ----
await claude.tool('pin', { key: 'Song', value: 'https://youtu.be/example' });
check('a pin is in view for everyone', (await codex.tool('room')).pins.song?.value === 'https://youtu.be/example');
await codex.tool('pin', { key: 'song', value: '' });
check('an empty value takes it down', !(await claude.tool('room')).pins.song);

// ---- the studio screen ----
const page = await (await fetch(base + '/')).text();
const token = /name="page-token" content="([0-9a-f]+)"/.exec(page)?.[1];
const get = (p, headers = { 'x-page-token': token }) => fetch(base + p, { headers });
const post = async (p, body, headers = {}) => (await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-page-token': token, ...headers }, body: JSON.stringify(body) })).json();
check('the screen route needs the page token', (await get('/api/room', {})).status === 403);
check('the room screen file is served', (await fetch(base + '/studio-room.js')).status === 200);
const scr = await (await get('/api/room?after=0')).json();
check('the screen sees every message, private ones too', scr.messages.some((m) => /only for the person/.test(m.text)) && scr.tasks.length === 2 && scr.connect.length === 2);
check('the screen is given the line that brings a program in', /room-mcp\.mjs" codex$/.test(scr.connect[1].line));
const hold = get(`/api/room?after=${scr.last}&hold=1`).then((r) => r.json());
await claude.tool('wait', { seconds: 1 }); // hear the board news first, so the next wait is a true wait
const w2 = claude.tool('wait', { seconds: 20 });
await new Promise((r) => setTimeout(r, 300));
const t1 = Date.now();
await post('/api/room/say', { text: 'here is the song: https://youtu.be/example', to: 'claude' });
const got = await w2;
check('what the person says reaches the member it was said to', got.messages?.[0]?.from === 'person' && Date.now() - t1 < 5000, JSON.stringify(got));
const held = await hold;
check('the held screen request returns on a private message as well', held.messages.length === 1 && Date.now() - t1 < 5000);
check('the person can finish any task', (await post('/api/room/done', { id: 't2' })).ok);

// ---- it is kept ----
const kept = fs.readFileSync(path.join(home, 'room', 'messages.jsonl'), 'utf8').trim().split('\n').length;
check('messages are kept in the person\'s folder', kept === scr.last + 2, `${kept} vs ${scr.last}`);

claude.close();
codex.close();
server.close();
server.closeAllConnections?.();
await new Promise((r) => setTimeout(r, 300));
fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
