#!/usr/bin/env node
// The room, as a connector an AI program can load (Claude Code, Codex, ...).
//   node bin/room-mcp.mjs <name>
// It speaks the connector language on its input and output, and passes each tool call to the
// station program running on this PC, showing the room code kept in the person's own folder.
// It knows the tool list itself, so a program can load it even before the station is started.
import readline from 'node:readline';
import { WEB_PORT } from '../src/paths.mjs';
import { TOOLS, SERVER_INFO, INSTRUCTIONS, roomCode, cleanName, PERSON } from '../src/room.mjs';

const name = cleanName(process.argv[2] || process.env.PLAYMCP_ROOM_NAME);
if (!name || name === PERSON) {
  process.stderr.write('Give this program a name in the room: node bin/room-mcp.mjs claude\n');
  process.exit(2);
}
const URL_ = `http://127.0.0.1:${WEB_PORT}/mcp`;
const out = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');

async function handle(msg) {
  const { id, method, params = {} } = msg;
  if (id === undefined) return; // a notification: nothing to answer
  if (method === 'initialize') return out({ jsonrpc: '2.0', id, result: { protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-03-26', capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS } });
  if (method === 'ping') return out({ jsonrpc: '2.0', id, result: {} });
  if (method === 'tools/list') return out({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  try {
    const r = await fetch(URL_, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${roomCode()}`, 'x-room-name': name }, body: JSON.stringify(msg) });
    const text = await r.text();
    let answer = null;
    try {
      answer = JSON.parse(text);
    } catch {}
    if (answer && answer.jsonrpc) return out(answer);
    out({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: `The station answered ${r.status}: ${text.slice(0, 200)}` }) }], isError: true } });
  } catch {
    out({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'The PlayMCP station program is not running on this PC, so the room is closed. Ask the person to start it, then try again.' }) }], isError: true } });
  }
}

const pending = new Set();
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not valid JSON.' } });
  }
  const p = handle(msg).finally(() => pending.delete(p));
  pending.add(p);
});
rl.on('close', async () => {
  await Promise.allSettled([...pending].map((p) => Promise.race([p, new Promise((r) => setTimeout(r, 1500))])));
  process.exit(0);
});
