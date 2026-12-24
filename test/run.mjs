// End-to-end test against the mock PlayMCP: sign-in, live catalog, the confirm
// rules, token refresh, session recovery, page protections and the CLI.
//   node test/run.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startMock } from './mock-server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'playmcp-ui-test-'));
const MOCK = 5399, WEB = 5391, CLI = 5396;
Object.assign(process.env, {
  PLAYMCP_URL: `http://127.0.0.1:${MOCK}/mcp`,
  PLAYMCP_UI_HOME: home,
  PLAYMCP_UI_PORT: String(WEB),
  PLAYMCP_UI_CLI_PORT: String(CLI),
  PLAYMCP_UI_NO_OPEN: '1',
});

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond || !detail ? '' : `\n       ${detail}`}`);
}

const mock = await startMock({ port: MOCK });
const { startServer } = await import('../src/server.mjs');
const { getCatalog } = await import('../src/catalog.mjs');

check('offline catalog is the 69-tool snapshot', getCatalog().tools.length === 69 && getCatalog().source === 'snapshot');

const server = await startServer({ port: WEB });
const base = `http://127.0.0.1:${WEB}`;
const page = await (await fetch(base + '/')).text();
const token = /name="page-token" content="([0-9a-f]+)"/.exec(page)?.[1];
check('page carries a page token', Boolean(token));

const get = (p, headers = { 'x-page-token': token }) => fetch(base + p, { headers });
const post = async (p, body, headers = {}) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-page-token': token, ...headers }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const calls = (name) => mock.log.calls.filter((c) => c.name === name);

check('api without the page token is refused', (await get('/api/state', {})).status === 403);
check('post without the page token is refused', (await post('/api/call', { name: 'home' }, { 'x-page-token': 'nope' })).status === 403);
check('post from another website is refused', (await post('/api/call', { name: 'home' }, { origin: 'https://evil.example' })).status === 403);
{
  // a request that reached us under another host name (DNS rebinding) is refused
  const http = await import('node:http');
  const status = await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: WEB, path: '/', headers: { host: 'evil.example' } }, (res) => (res.resume(), resolve(res.statusCode)));
    req.end();
  });
  check('wrong Host header is refused', status === 403, String(status));
}

let st = await (await get('/api/state')).json();
check('starts signed out on the snapshot', st.signedIn === false && st.source === 'snapshot' && st.tools.length === 69);
{
  const r = await post('/api/call', { name: 'home', args: {} });
  check('running while signed out asks for sign-in', r.status === 401 && r.signIn === true, JSON.stringify(r));
}

// ---- sign in through the web app ----
{
  const r = await post('/api/login', {});
  const u = new URL(r.url);
  check('login link uses PKCE and names the resource', u.searchParams.get('code_challenge_method') === 'S256' && u.searchParams.get('resource') === process.env.PLAYMCP_URL && Boolean(u.searchParams.get('state')));
  const a = await fetch(r.url, { redirect: 'manual' });
  const back = a.headers.get('location');
  check('authorize sends the browser back to the app', back?.startsWith(`${base}/oauth/callback?code=`), back);
  const cb = await fetch(back, { redirect: 'manual' });
  check('callback finishes and returns to the app', cb.status === 302 && cb.headers.get('location') === '/', `${cb.status}`);
  const replay = await fetch(back, { redirect: 'manual' });
  check('a sign-in link cannot be used twice', replay.status === 400);
}
st = await (await get('/api/state')).json();
const fresh = st.tools.find((t) => t.name === 'brand_new_tool');
check('signed in and reading the live list (two pages)', st.signedIn && st.source === 'live' && st.tools.length === 69, `${st.source} ${st.tools.length} ${st.liveError}`);
check('a tool the app never saw appears, unsorted and unclassified', fresh?.stage === 'unsorted' && fresh?.effects === 'unknown' && fresh?.isNew === true && st.stages.at(-1).id === 'unsorted');
check('a tool the server dropped is reported', st.gone.includes('self_review') && !st.tools.some((t) => t.name === 'self_review'));
check('known tools keep their plain words', st.tools.find((t) => t.name === 'paint')?.plain.startsWith('Paints pictures'));

// ---- the confirm rules ----
{
  const r = await post('/api/call', { name: 'home', args: {} });
  const body = JSON.parse(r.result.content[0].text);
  check('a read-only tool runs with no confirmation (answer read from an event stream)', r.ok && body.tool === 'home' && body.jobId === 'j_mock123', JSON.stringify(r).slice(0, 200));
}
{
  const args = { projectId: 'p1', prompt: 'a red boat' };
  const r1 = await post('/api/call', { name: 'paint', args });
  check('a credit tool without a yes does not run', r1.status === 409 && r1.needs === 'confirm' && calls('paint').length === 0, JSON.stringify(r1));
  const r2 = await post('/api/call', { name: 'paint', args: { ...args, dryRun: true } });
  check('a price check runs freely', r2.ok && JSON.parse(r2.result.content[0].text).cost === 40);
  const r3 = await post('/api/call', { name: 'paint', args, confirm: true });
  check('a credit tool runs after a yes, options passed through untouched', r3.ok && JSON.stringify(calls('paint').at(-1).args) === JSON.stringify(args));
}
{
  const r0 = await post('/api/call', { name: 'whoami', args: { dryRun: true } });
  check('dryRun on a read-only tool is just passed along', r0.ok);
  const r1 = await post('/api/call', { name: 'set_profile', args: { bio: 'x', dryRun: true } });
  check('dryRun cannot unlock a tool that has no price check', r1.status === 409, JSON.stringify(r1));
}
{
  const args = { gameId: 'g1' };
  const r1 = await post('/api/call', { name: 'publish_game', args, confirm: true });
  const r2 = await post('/api/call', { name: 'publish_game', args, typed: 'publish' });
  check('a public tool needs its name typed, a plain yes is not enough', r1.status === 409 && r1.needs === 'typed' && r2.status === 409 && calls('publish_game').length === 0);
  const r3 = await post('/api/call', { name: 'publish_game', args, typed: 'publish_game' });
  check('a public tool runs once its name is typed', r3.ok && calls('publish_game').length === 1);
}
{
  const r1 = await post('/api/call', { name: 'brand_new_tool', args: { label: 'x' }, confirm: true });
  const r2 = await post('/api/call', { name: 'brand_new_tool', args: { label: 'x', mode: 'b', size: 3 }, typed: 'brand_new_tool' });
  check('an unclassified tool is treated as public until classified', r1.status === 409 && r2.ok && calls('brand_new_tool').at(-1).args.size === 3);
}
{
  const r = await post('/api/call', { name: 'brand_new_tool', args: { label: 'fail' }, typed: 'brand_new_tool' });
  check("a tool's own refusal is shown as its answer", r.ok && r.result.isError === true);
  const r2 = await post('/api/call', { name: 'not_a_tool', args: {}, typed: 'not_a_tool' });
  check('a name the server does not know reports its error', r2.status === 502 && /Unknown tool/.test(r2.error), JSON.stringify(r2));
  const r3 = await post('/api/call', { name: 'home', args: [1] });
  check('arguments must be an object', r3.status === 400);
}

// ---- staying connected ----
{
  mock.expireAccessTokens();
  const r = await post('/api/call', { name: 'home', args: {} });
  check('an expired token is refreshed without a new sign-in', r.ok && mock.log.refreshes === 1, JSON.stringify(r).slice(0, 200));
  mock.forgetSessions();
  const before = mock.log.initializes;
  const r2 = await post('/api/call', { name: 'home', args: {} });
  check('a forgotten session is started again and the call repeated', r2.ok && mock.log.initializes === before + 1);
}
{
  const g = await (await get('/api/guide?name=new_game')).json();
  // a downloaded copy has no saved pages: it reads them from playmcp, here the stand-in
  const saved = fs.existsSync(path.join(root, 'catalog', 'guides'));
  check('guide pages are served', g.ok && g.text.length > (saved ? 500 : 0), JSON.stringify(g).slice(0, 200));
  check('guide names cannot reach other files', (await get('/api/guide?name=..%2F..%2Fpackage')).status === 404);
  const a = await (await get('/api/activity')).json();
  check('calls are logged for the activity view', a.calls.length >= 8 && a.calls[0].name === 'home');
}

// ---- the CLI, as a separate process sharing the same sign-in ----
function cli(args, { follow } = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(root, 'bin', 'playmcp.mjs'), ...args], { env: process.env });
    let out = '', err = '', followed = false;
    p.stdout.on('data', (d) => {
      out += d;
      const link = /http:\/\/127\.0\.0\.1:\d+\/oauth\/authorize\S+/.exec(out)?.[0];
      if (follow && link && !followed) {
        followed = true;
        fetch(link).catch((e) => console.log('   could not follow the sign-in link:', e.message)); // plays the browser: authorize, then the callback
      }
    });
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => resolve({ code, out, err }));
  });
}
{
  const t = await cli(['tools']);
  check('cli: tools lists the live map with the new tool', t.code === 0 && /brand_new_tool/.test(t.out) && /live from/.test(t.out) && /Publish/.test(t.out), t.err);
  const d = await cli(['describe', 'paint']);
  check('cli: describe shows every option', d.code === 0 && /refJobFiles/.test(d.out) && /projectId \(required\)/.test(d.out));
  const n = calls('paint').length;
  const c1 = await cli(['call', 'paint', 'projectId=p1', 'prompt=two words', 'count=2']);
  check('cli: a credit tool without --yes does not run', c1.code === 2 && calls('paint').length === n && /--yes/.test(c1.err), c1.err);
  const c2 = await cli(['cost', 'paint', 'projectId=p1', 'prompt=two words']);
  check('cli: cost asks the price', c2.code === 0 && /"cost": 40/.test(c2.out), c2.err);
  const c3 = await cli(['call', 'paint', 'projectId=p1', 'prompt=two words', 'count=2', 'refAssetIds=["a","b"]', '--yes']);
  const sent = calls('paint').at(-1).args;
  check('cli: key=value options are typed from the schema', c3.code === 0 && sent.count === 2 && Array.isArray(sent.refAssetIds) && sent.prompt === 'two words', JSON.stringify(sent));
  const c4 = await cli(['call', 'publish_game', '--json', '{"gameId":"g1"}', '--yes']);
  const c5 = await cli(['call', 'publish_game', '--json', '{"gameId":"g1"}', '--confirm', 'publish_game']);
  check('cli: a public tool needs --confirm <name>', c4.code === 2 && c5.code === 0);
  const g = await cli(['guide', 'new_game']);
  if (fs.existsSync(path.join(root, 'catalog', 'guides'))) check('cli: guide prints a saved page', g.code === 0 && g.out.length > 500);
  else check('cli: guide says how to read a page it does not carry', /--live/.test(g.out + g.err), JSON.stringify(g));
  const all = [t, d, c1, c2, c3, c4, c5, g].map((x) => x.out + x.err).join('');
  const secret = JSON.parse(fs.readFileSync(path.join(home, 'auth.json'), 'utf8')).tokens;
  check('the sign-in token is never printed', !all.includes(secret.access_token) && !all.includes(secret.refresh_token));
}

// ---- sign out ----
{
  const old = JSON.parse(fs.readFileSync(path.join(home, 'auth.json'), 'utf8')).tokens.access_token;
  await post('/api/logout', {});
  st = await (await get('/api/state')).json();
  const saved = JSON.parse(fs.readFileSync(path.join(home, 'auth.json'), 'utf8'));
  check('sign out removes the saved sign-in', st.signedIn === false && !saved.tokens);
  const r = await fetch(process.env.PLAYMCP_URL, { method: 'POST', headers: { authorization: `Bearer ${old}`, 'content-type': 'application/json' }, body: '{}' });
  check('sign out also revokes it at the server', r.status === 401);
  check('the map still shows the last live list after sign out', st.tools.some((t) => t.name === 'brand_new_tool'));
  const regs = mock.log.registrations;
  const l = await cli(['login'], { follow: true });
  check('cli: login signs in through the browser and reuses the registration', l.code === 0 && /Signed in/.test(l.out) && mock.log.registrations === regs, l.err + l.out);
  const s = await cli(['status']);
  check('cli: status reports signed in', /Signed in: yes/.test(s.out));
  const lo = await cli(['logout']);
  check('cli: logout', lo.code === 0);
}

server.close();
server.closeAllConnections?.();
await mock.close();
fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
