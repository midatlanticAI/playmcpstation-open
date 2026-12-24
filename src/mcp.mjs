// A small MCP client over Streamable HTTP: initialize, tools/list, tools/call.
import { MCP_URL, CLIENT_NAME, CLIENT_VERSION } from './paths.mjs';
import { accessToken, refresh } from './auth.mjs';

export class NotSignedIn extends Error {
  constructor(msg = 'Not signed in to PlayMCP.') {
    super(msg);
    this.code = 'not_signed_in';
  }
}

const PROTOCOL = '2025-06-18';
let session = null; // { id, protocol }
let nextId = 1;

function parseBody(text, contentType, id) {
  if (!text.trim()) return null;
  if (contentType.includes('text/event-stream')) {
    // One event per blank-line-separated block; an event's data may span lines.
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).replace(/^ /, ''))
        .join('\n');
      if (!data) continue;
      try {
        const msg = JSON.parse(data);
        if (msg.id === id) return msg;
      } catch {}
    }
    return null;
  }
  return JSON.parse(text);
}

// wait_job may hold a call for 50 seconds; nothing PlayMCP does takes longer than this to answer
const LONGEST_MS = Number(process.env.PLAYMCP_TIMEOUT_MS || 180_000);

// Reads a reply up to our answer. An event stream may stay open after it, so its end is not waited for.
async function readReply(r, id) {
  if (!(r.headers.get('content-type') || '').includes('text/event-stream') || !r.body) return r.text();
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let text = '';
  let from = 0; // where the first event not yet looked at begins
  for (;;) {
    const { done, value } = await reader.read();
    text += done ? dec.decode() : dec.decode(value, { stream: true });
    if (done) return text;
    const ends = [...text.slice(from).matchAll(/\r?\n\r?\n/g)];
    if (!ends.length) continue;
    const last = ends[ends.length - 1];
    const upto = from + last.index + last[0].length;
    if (parseBody(text.slice(from, upto), 'text/event-stream', id)) {
      reader.cancel().catch(() => {});
      return text;
    }
    from = upto;
  }
}

async function post(body, { retried = false } = {}) {
  const token = await accessToken();
  if (!token) throw new NotSignedIn();
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    authorization: `Bearer ${token}`,
  };
  if (session?.id) headers['mcp-session-id'] = session.id;
  if (session?.protocol) headers['mcp-protocol-version'] = session.protocol;
  const r = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(LONGEST_MS) });
  if (r.status === 401) {
    if (!retried && (await refresh())) return post(body, { retried: true });
    throw new NotSignedIn('PlayMCP no longer accepts this sign-in. Sign in again.');
  }
  return r;
}

async function rpc(method, params, { notify = false, reinit = true } = {}) {
  if (!session && method !== 'initialize') await initialize();
  const id = notify ? undefined : nextId++;
  const body = { jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}), ...(notify ? {} : { id }) };
  const r = await post(body);
  // A server that forgot our session answers 404: start a new one and repeat once.
  if (r.status === 404 && session?.id && reinit && method !== 'initialize') {
    session = null;
    return rpc(method, params, { notify, reinit: false });
  }
  const sid = r.headers.get('mcp-session-id');
  if (notify) {
    // nothing is said back to a notification, and PlayMCP may leave that empty reply open for good
    // (seen 2026-12-23): waiting for its end would hang every call, so it is dropped here.
    r.body?.cancel().catch(() => {});
    return null;
  }
  const text = await readReply(r, id);
  if (!r.ok) throw new Error(`PlayMCP answered ${r.status}: ${text.slice(0, 400)}`);
  const msg = parseBody(text, r.headers.get('content-type') || '', id);
  if (!msg) throw new Error('PlayMCP sent no answer to this call.');
  if (msg.error) {
    const e = new Error(msg.error.message || 'PlayMCP reported an error.');
    e.rpc = msg.error;
    throw e;
  }
  if (method === 'initialize') session = { id: sid || null, protocol: msg.result?.protocolVersion || PROTOCOL };
  return msg.result;
}

async function initialize() {
  session = null;
  let res;
  try {
    res = await rpc('initialize', {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: CLIENT_NAME, version: CLIENT_VERSION },
    });
  } catch (e) {
    // PlayMCP's server sometimes answers the handshake with an empty stream while
    // tool calls still work (seen 2026-12-20 and 12-22). Carry on without a
    // session: calls go through, and the tool list falls back to the saved one.
    if (e instanceof NotSignedIn || e.rpc) throw e;
    session = { id: null, protocol: PROTOCOL, silentHandshake: true };
    return null;
  }
  await rpc('notifications/initialized', undefined, { notify: true });
  return res;
}

export async function listTools() {
  const tools = [];
  let cursor;
  do {
    const res = await rpc('tools/list', cursor ? { cursor } : {});
    tools.push(...(res.tools || []));
    cursor = res.nextCursor;
  } while (cursor);
  return tools;
}

export function callTool(name, args) {
  return rpc('tools/call', { name, arguments: args ?? {} });
}

export function resetSession() {
  session = null;
}
