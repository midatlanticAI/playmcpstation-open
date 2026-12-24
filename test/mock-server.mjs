// A stand-in PlayMCP for tests: OAuth metadata, client registration, an
// authorize page that approves at once, tokens that expire, and an MCP
// endpoint over Streamable HTTP. It serves the real saved tool list plus one
// tool the app has never seen, to prove new tools show up without code changes.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const saved = JSON.parse(fs.readFileSync(path.join(here, '..', 'catalog', 'tools.json'), 'utf8'));

export function startMock({ port = 5399, tokenSeconds = 3600, dropTool = 'self_review' } = {}) {
  const origin = `http://127.0.0.1:${port}`;
  const clients = new Map();
  const codes = new Map();
  const access = new Map(); // token -> expiry ms
  const refreshTokens = new Set();
  const sessions = new Set();
  const log = { calls: [], registrations: 0, refreshes: 0, initializes: 0 };

  const tools = saved
    .filter((t) => t.name !== dropTool)
    .map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
  tools.push({
    name: 'brand_new_tool',
    description: 'A tool added after the app was written. USE WHEN: testing. NEEDS: label. THEN: wait_job.',
    inputSchema: {
      type: 'object',
      properties: { label: { type: 'string' }, mode: { type: 'string', enum: ['a', 'b'] }, size: { type: 'integer', minimum: 1, maximum: 9 } },
      required: ['label'],
      additionalProperties: false,
    },
  });

  const json = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  };
  const read = (req) =>
    new Promise((resolve) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
  const issue = () => {
    const a = crypto.randomBytes(16).toString('hex');
    const r = crypto.randomBytes(16).toString('hex');
    access.set(a, Date.now() + tokenSeconds * 1000);
    refreshTokens.add(r);
    return { access_token: a, refresh_token: r, token_type: 'Bearer', expires_in: tokenSeconds, scope: 'playmcp' };
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    if (url.pathname === '/.well-known/oauth-protected-resource') {
      return json(res, 200, { resource: `${origin}/mcp`, authorization_servers: [origin], scopes_supported: ['playmcp'], bearer_methods_supported: ['header'] });
    }
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return json(res, 200, {
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        registration_endpoint: `${origin}/oauth/register`,
        revocation_endpoint: `${origin}/oauth/revoke`,
        code_challenge_methods_supported: ['S256'],
      });
    }
    if (url.pathname === '/oauth/register' && req.method === 'POST') {
      const body = JSON.parse(await read(req));
      const id = `client_${crypto.randomBytes(6).toString('hex')}`;
      clients.set(id, body);
      log.registrations++;
      return json(res, 201, { client_id: id, ...body });
    }
    if (url.pathname === '/oauth/authorize') {
      const q = url.searchParams;
      const client = clients.get(q.get('client_id'));
      if (!client || !client.redirect_uris.includes(q.get('redirect_uri')) || q.get('code_challenge_method') !== 'S256') {
        return json(res, 400, { error: 'invalid_request' });
      }
      const code = crypto.randomBytes(12).toString('hex');
      codes.set(code, { challenge: q.get('code_challenge'), redirect: q.get('redirect_uri'), client: q.get('client_id') });
      const back = new URL(q.get('redirect_uri'));
      back.searchParams.set('code', code);
      back.searchParams.set('state', q.get('state'));
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (url.pathname === '/oauth/token' && req.method === 'POST') {
      const p = new URLSearchParams(await read(req));
      if (p.get('grant_type') === 'authorization_code') {
        const c = codes.get(p.get('code'));
        codes.delete(p.get('code'));
        const challenge = crypto.createHash('sha256').update(p.get('code_verifier') || '').digest('base64url');
        if (!c || c.challenge !== challenge || c.redirect !== p.get('redirect_uri') || c.client !== p.get('client_id')) {
          return json(res, 400, { error: 'invalid_grant' });
        }
        return json(res, 200, issue());
      }
      if (p.get('grant_type') === 'refresh_token') {
        if (!refreshTokens.delete(p.get('refresh_token'))) return json(res, 400, { error: 'invalid_grant' });
        log.refreshes++;
        return json(res, 200, issue());
      }
      return json(res, 400, { error: 'unsupported_grant_type' });
    }
    if (url.pathname === '/oauth/revoke' && req.method === 'POST') {
      const p = new URLSearchParams(await read(req));
      access.delete(p.get('token'));
      refreshTokens.delete(p.get('token'));
      return json(res, 200, {});
    }
    if (url.pathname === '/mcp' && req.method === 'POST') {
      const token = (req.headers.authorization || '').replace(/^Bearer /, '');
      if (!access.has(token) || access.get(token) < Date.now()) {
        return json(res, 401, { error: 'Sign in' }, { 'www-authenticate': `Bearer realm="playmcp", resource_metadata="${origin}/.well-known/oauth-protected-resource"` });
      }
      const msg = JSON.parse(await read(req));
      if (msg.method === 'initialize') {
        const sid = crypto.randomBytes(8).toString('hex');
        sessions.add(sid);
        log.initializes++;
        return json(res, 200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'mock', version: '1' } } }, { 'mcp-session-id': sid });
      }
      if (!sessions.has(req.headers['mcp-session-id'])) return json(res, 404, { error: 'unknown session' });
      // the real server leaves this empty reply open for good; a client that waits for its end hangs
      if (msg.method === 'notifications/initialized') return res.writeHead(202, { 'content-type': 'text/html' }).flushHeaders();
      if (msg.method === 'tools/list') {
        // two pages, to exercise the cursor
        const half = Math.ceil(tools.length / 2);
        const result = msg.params?.cursor ? { tools: tools.slice(half) } : { tools: tools.slice(0, half), nextCursor: 'page2' };
        return json(res, 200, { jsonrpc: '2.0', id: msg.id, result });
      }
      if (msg.method === 'tools/call') {
        const { name, arguments: args } = msg.params;
        log.calls.push({ name, args });
        let result;
        if (!tools.some((t) => t.name === name)) {
          return json(res, 200, { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `Unknown tool: ${name}` } });
        } else if (args.dryRun === true) {
          result = { content: [{ type: 'text', text: JSON.stringify({ dryRun: true, cost: 40, balance: 1000, covered: true }) }] };
        } else if (name === 'guide') {
          result = { content: [{ type: 'text', text: `# ${args.name}\n\nLive page text. Next call home.` }] };
        } else if (args.label === 'fail') {
          result = { isError: true, content: [{ type: 'text', text: JSON.stringify({ code: 'bad_input', message: 'label was refused' }) }] };
        } else {
          result = {
            content: [{ type: 'text', text: JSON.stringify({ tool: name, echo: args, jobId: 'j_mock123', projectId: 'p_mock9', files: [{ name: 'image-1.png', url: 'https://example.com/out/image-1.png' }], note: '<img src=x onerror=alert(1)> then wait_job' }) }],
          };
        }
        // answer tool calls as an event stream, as real servers often do
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: {} })}\n\n`);
        return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })}\n\n`);
      }
      return json(res, 200, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'no such method' } });
    }
    res.writeHead(404).end();
  });

  return new Promise((resolve) =>
    server.listen(port, '127.0.0.1', () =>
      resolve({
        origin,
        log,
        expireAccessTokens: () => access.forEach((_, k) => access.set(k, 0)),
        forgetSessions: () => sessions.clear(),
        close: () => new Promise((r) => server.close(r)),
      }),
    ),
  );
}

// Run standalone to click around the web app without a real account:
//   node test/mock-server.mjs
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const m = await startMock({ port: Number(process.env.MOCK_PORT || 5399) });
  console.log(`mock PlayMCP at ${m.origin}/mcp`);
}
