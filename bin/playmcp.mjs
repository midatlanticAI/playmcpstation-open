#!/usr/bin/env node
// playmcp: the terminal side of the PlayMCP UI. Same catalog, same sign-in,
// same confirm rules as the web app.
import http from 'node:http';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { MCP_URL, WEB_PORT, CLI_PORT, cliRedirect, AUTH_FILE } from '../src/paths.mjs';
import { beginLogin, finishLogin, logout, signedIn } from '../src/auth.mjs';
import { callTool, NotSignedIn } from '../src/mcp.mjs';
import { getCatalog, refreshCatalog, findTool, guideNames, guideText } from '../src/catalog.mjs';
import { gateProblem, logCall, recentCalls } from '../src/gate.mjs';
import { startServer } from '../src/server.mjs';

const HELP = `playmcp - everything PlayMCP can do, from the terminal

  playmcp serve [--no-open]         start the web app at http://127.0.0.1:${WEB_PORT}/
  playmcp login | logout | status   sign in to your PlayMCP account (in your browser)
  playmcp tools [stage] [--json]    the whole map, grouped by stage
  playmcp describe <tool>           what a tool does and every option it takes
  playmcp call <tool> [key=value ...] [--json '{...}'] [--file args.json]
                                    run a tool. Anything that is not read-only needs
                                    --yes; anything public needs --confirm <tool>
  playmcp cost <tool> [args...]     ask what a call would cost; nothing runs
  playmcp guide [name] [--live]     list or read the how-to pages
  playmcp refresh                   re-read the tool list from the server
  playmcp log [n]                   the most recent calls made from this PC

Arguments: key=value pairs are typed from the tool's own schema (numbers,
true/false, and JSON for lists and objects). --json and --file take the whole
argument object as-is, so every option the server accepts is reachable.`;

const argv = process.argv.slice(2);
const cmd = argv.shift();

function takeFlag(name) {
  const i = argv.indexOf(name);
  if (i === -1) return false;
  argv.splice(i, 1);
  return true;
}
function takeOpt(name) {
  const i = argv.indexOf(name);
  if (i === -1) return undefined;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
}

function openBrowser(url) {
  if (process.env.PLAYMCP_UI_NO_OPEN) return; // tests follow the printed link themselves
  if (process.platform === 'win32') spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref();
  else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
}

async function ensureLive() {
  if (!signedIn()) return getCatalog();
  try {
    return await refreshCatalog();
  } catch (e) {
    if (!(e instanceof NotSignedIn)) console.error(`(could not reach the server: ${e.message}; showing the saved list)`);
    return getCatalog();
  }
}

function sourceLine(c) {
  const when = c.asOf ? String(c.asOf).slice(0, 10) : 'unknown date';
  if (c.source === 'live') return `${c.tools.length} tools, live from ${MCP_URL}`;
  if (c.source === 'cached') return `${c.tools.length} tools, as the server listed them on ${when} (run "playmcp refresh")`;
  return `${c.tools.length} tools, from the snapshot of ${when} (run "playmcp login" to go live)`;
}

const MARK = { 'read-only': ' ', 'spends credits': '$', 'changes account/project': '*', 'publishes/posts publicly': '!', unknown: '?' };

function coerce(schema, raw, key) {
  const type = Array.isArray(schema?.type) ? schema.type[0] : schema?.type;
  if (type === 'integer' || type === 'number') {
    const n = Number(raw);
    if (Number.isNaN(n)) throw new Error(`${key} must be a number.`);
    return n;
  }
  if (type === 'boolean') {
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    throw new Error(`${key} must be true or false.`);
  }
  if (type === 'string') return raw;
  // lists, objects and untyped fields: JSON if it parses, else the text itself
  try {
    return JSON.parse(raw);
  } catch {
    if (type === 'array') return raw.split(',').map((s) => s.trim());
    return raw;
  }
}

function buildArgs(tool) {
  let args = {};
  const file = takeOpt('--file');
  const json = takeOpt('--json');
  if (file) args = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (json) args = { ...args, ...JSON.parse(json) };
  for (const a of argv.splice(0)) {
    const eq = a.indexOf('=');
    if (eq < 1) throw new Error(`Did not understand "${a}". Arguments are key=value.`);
    const key = a.slice(0, eq);
    args[key] = coerce(tool?.inputSchema?.properties?.[key], a.slice(eq + 1), key);
  }
  return args;
}

function printResult(result, raw) {
  if (raw) return console.log(JSON.stringify(result, null, 2));
  for (const c of result?.content || []) {
    if (c.type === 'text') {
      try {
        console.log(JSON.stringify(JSON.parse(c.text), null, 2));
      } catch {
        console.log(c.text);
      }
    } else if (c.type === 'image') console.log(`[image ${c.mimeType}, ${Math.round((c.data?.length || 0) * 0.75)} bytes]`);
    else console.log(JSON.stringify(c, null, 2));
  }
  if (!result?.content?.length && result?.structuredContent) console.log(JSON.stringify(result.structuredContent, null, 2));
}

async function run(name, args, { yes, typed, raw }) {
  const tool = findTool(name);
  const problem = gateProblem(tool, name, args, { confirm: yes, typed });
  if (problem) {
    const how = /Type the tool/.test(problem) ? `--confirm ${name}` : '--yes';
    console.error(`${problem}\nNothing ran. Add ${how} to run it.`);
    process.exit(2);
  }
  const started = Date.now();
  try {
    const result = await callTool(name, args);
    logCall({ name, args, ok: !result?.isError, ms: Date.now() - started, via: 'cli' });
    printResult(result, raw);
    if (result?.isError) process.exit(1);
  } catch (e) {
    logCall({ name, args, ok: false, ms: Date.now() - started, via: 'cli', error: e.message });
    throw e;
  }
}

async function cliLogin() {
  const url = await beginLogin(cliRedirect());
  let finish;
  const done = new Promise((resolve, reject) => (finish = { resolve, reject }));
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, cliRedirect());
    if (u.pathname !== '/oauth/callback') return res.writeHead(404).end();
    const head = { 'content-type': 'text/plain; charset=utf-8', connection: 'close' };
    try {
      await finishLogin(u.searchParams);
      res.writeHead(200, head).end('Signed in. You can close this tab.');
      finish.resolve();
    } catch (e) {
      res.writeHead(400, head).end(`Sign-in did not finish: ${e.message}`);
      finish.reject(e);
    }
  });
  // The link is shown only once the listener is really up, so the browser
  // can never come back to a closed door.
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(CLI_PORT, '127.0.0.1', resolve);
  });
  const giveUp = setTimeout(() => finish.reject(new Error('Gave up waiting for the sign-in after 5 minutes.')), 300_000);
  console.log('Opening your browser to sign in to PlayMCP. If it does not open, go to:\n');
  console.log(url + '\n');
  openBrowser(url);
  try {
    await done;
  } finally {
    clearTimeout(giveUp);
    server.close();
    server.closeAllConnections?.();
  }
}

const commands = {
  async serve() {
    const noOpen = takeFlag('--no-open');
    const url = `http://127.0.0.1:${WEB_PORT}/`;
    try {
      await startServer();
    } catch (e) {
      if (e.code !== 'EADDRINUSE') throw e;
      // pressed the icon twice: the one that runs is shown
      const h = await fetch(`${url}station/hello`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => null);
      if (h?.app !== 'playmcp-station') throw new Error(`Another program on this computer is using port ${WEB_PORT}, so the station cannot start.`);
      console.log(`The station is running already, at ${url}`);
      if (!noOpen) openBrowser(url);
      return;
    }
    console.log(`PlayMCP UI is running at ${url}  (Ctrl+C stops it)`);
    console.log(signedIn() ? sourceLine(getCatalog()) : 'Not signed in yet: the map shows the saved list. Press "Sign in" on the page.');
    if (!noOpen) openBrowser(url);
  },
  async login() {
    await cliLogin();
    const c = await ensureLive();
    console.log(`Signed in. ${sourceLine(c)}`);
  },
  async logout() {
    await logout();
    console.log('Signed out. The saved sign-in was removed from this PC.');
  },
  async status() {
    console.log(`Server:    ${MCP_URL}`);
    console.log(`Signed in: ${signedIn() ? 'yes' : 'no'}  (kept in ${AUTH_FILE})`);
    console.log(`Catalog:   ${sourceLine(await ensureLive())}`);
  },
  async refresh() {
    if (!signedIn()) throw new NotSignedIn();
    const c = await refreshCatalog();
    console.log(sourceLine(c));
    const fresh = c.tools.filter((t) => t.isNew).map((t) => t.name);
    if (fresh.length) console.log(`New on the server (unsorted): ${fresh.join(', ')}`);
    if (c.gone.length) console.log(`No longer listed by the server: ${c.gone.join(', ')}`);
  },
  async tools() {
    const asJson = takeFlag('--json');
    const c = await ensureLive();
    const only = argv.shift();
    if (asJson) return console.log(JSON.stringify(only ? c.tools.filter((t) => t.stage === only) : c.tools, null, 2));
    console.log(sourceLine(c));
    console.log('  $ spends credits   * changes account/project   ! posts publicly   ? not classified\n');
    for (const s of c.stages) {
      if (only && s.id !== only) continue;
      const list = c.tools.filter((t) => t.stage === s.id);
      if (!list.length) continue;
      console.log(`${s.label}  [${s.id}]`);
      for (const t of list) console.log(`  ${MARK[t.effects] ?? '?'} ${t.name.padEnd(20)} ${t.plain || t.description.slice(0, 90)}`);
      console.log('');
    }
  },
  async describe() {
    const name = argv.shift();
    await ensureLive();
    const t = findTool(name);
    if (!t) throw new Error(`No tool named "${name}". Run "playmcp tools".`);
    console.log(`${t.name}  -  ${t.effects}${t.audience ? `  (${t.audience})` : ''}${t.deprecated ? '  (deprecated)' : ''}`);
    if (t.plain) console.log(t.plain);
    if (t.effectsNote) console.log(`Note: ${t.effectsNote}`);
    console.log(`\n${t.description}\n`);
    const props = t.inputSchema?.properties || {};
    const req = new Set(t.inputSchema?.required || []);
    if (!Object.keys(props).length) return console.log('Takes no arguments.');
    console.log('Arguments:');
    for (const [k, s] of Object.entries(props)) {
      const type = s.enum ? s.enum.join(' | ') : s.type || (s.anyOf ? 'one of several shapes' : 'any');
      console.log(`  ${k}${req.has(k) ? ' (required)' : ''}: ${type}`);
      if (s.description) console.log(`      ${s.description}`);
      if (s.type === 'object' || s.type === 'array' || s.anyOf) console.log(`      schema: ${JSON.stringify(s.items || s.properties || s.anyOf)}`);
    }
  },
  async call() {
    const name = argv.shift();
    if (!name) throw new Error('Which tool? playmcp call <tool> ...');
    const yes = takeFlag('--yes');
    const raw = takeFlag('--raw');
    const typed = takeOpt('--confirm');
    await ensureLive();
    await run(name, buildArgs(findTool(name)), { yes, typed, raw });
  },
  async cost() {
    const name = argv.shift();
    await ensureLive();
    const tool = findTool(name);
    if (!tool?.inputSchema?.properties?.dryRun) throw new Error(`${name} has no price check. "playmcp call credits" lists what every tool costs.`);
    await run(name, { ...buildArgs(tool), dryRun: true }, {});
  },
  async guide() {
    const live = takeFlag('--live');
    const name = argv.shift();
    if (!name) return console.log(guideNames().join('\n'));
    if (live) return run('guide', { name }, {});
    const text = guideText(name);
    if (text === null) throw new Error(`No saved page "${name}". Try: playmcp guide ${name} --live`);
    console.log(text);
  },
  async log() {
    const n = Number(argv.shift() || 20);
    for (const c of recentCalls(n).reverse()) {
      console.log(`${c.t.slice(0, 19).replace('T', ' ')}  ${c.ok ? 'ok  ' : 'FAIL'} ${String(c.ms).padStart(6)}ms  ${c.name} ${JSON.stringify(c.args)}`);
    }
  },
};

if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
  console.log(HELP);
} else if (!commands[cmd]) {
  console.error(`Unknown command "${cmd}".\n\n${HELP}`);
  process.exit(2);
} else {
  commands[cmd]().catch((e) => {
    if (e instanceof NotSignedIn) console.error(`${e.message} Run: playmcp login`);
    else console.error(`Error: ${e.message}${e.rpc?.data ? `\n${JSON.stringify(e.rpc.data, null, 2)}` : ''}`);
    process.exit(1);
  });
}
