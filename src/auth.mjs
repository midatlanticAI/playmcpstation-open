// OAuth 2.1 sign-in (PKCE, public client, dynamic registration), per the MCP
// authorization spec. The token never leaves this PC and is never printed.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { AUTH_FILE, HOME, MCP_URL, CLIENT_NAME, webRedirect, cliRedirect } from './paths.mjs';

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function readAuth() {
  try {
    const a = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    return a.server === MCP_URL ? a : {};
  } catch {
    return {};
  }
}

function writeAuth(a) {
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(AUTH_FILE, JSON.stringify({ ...a, server: MCP_URL }, null, 1), { mode: 0o600 });
}

async function getJson(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return r.json();
}

let metaCache = null;
export async function discover() {
  if (metaCache) return metaCache;
  const origin = new URL(MCP_URL).origin;
  const resource = await getJson(`${origin}/.well-known/oauth-protected-resource`);
  const issuer = (resource.authorization_servers || [origin])[0];
  const as = await getJson(`${new URL(issuer).origin}/.well-known/oauth-authorization-server`);
  metaCache = { resource: resource.resource || MCP_URL, scope: (resource.scopes_supported || []).join(' '), as };
  return metaCache;
}

async function ensureClient() {
  const auth = readAuth();
  const want = [webRedirect(), cliRedirect()];
  const have = auth.client?.redirect_uris || [];
  if (auth.client?.client_id && want.every((u) => have.includes(u))) return auth.client;
  const { as, scope } = await discover();
  if (!as.registration_endpoint) throw new Error('The server offers no client registration.');
  const r = await fetch(as.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_name: CLIENT_NAME,
      redirect_uris: want,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope,
    }),
  });
  if (!r.ok) throw new Error(`Client registration answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const reg = await r.json();
  const client = { client_id: reg.client_id, redirect_uris: want };
  writeAuth({ client }); // a new client means any old tokens are void
  return client;
}

// Sign-ins in flight: state -> { verifier, redirect }. Kept in memory only.
const pending = new Map();

export async function beginLogin(redirect) {
  const client = await ensureClient();
  const { as, scope, resource } = await discover();
  const verifier = b64url(crypto.randomBytes(48));
  const state = b64url(crypto.randomBytes(24));
  pending.set(state, { verifier, redirect, at: Date.now() });
  const u = new URL(as.authorization_endpoint);
  u.search = new URLSearchParams({
    response_type: 'code',
    client_id: client.client_id,
    redirect_uri: redirect,
    state,
    code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
    resource,
    ...(scope ? { scope } : {}),
  }).toString();
  return u.toString();
}

async function tokenRequest(params) {
  const { as } = await discover();
  const r = await fetch(as.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(params).toString(),
  });
  const text = await r.text();
  let body = {};
  try {
    body = JSON.parse(text);
  } catch {}
  if (!r.ok || !body.access_token) {
    throw new Error(`Sign-in was refused (${r.status}${body.error ? `, ${body.error}` : ''}).`);
  }
  return body;
}

function saveTokens(t, old = {}) {
  const auth = readAuth();
  auth.tokens = {
    access_token: t.access_token,
    refresh_token: t.refresh_token || old.refresh_token,
    expires_at: t.expires_in ? Date.now() + t.expires_in * 1000 : null,
  };
  writeAuth(auth);
}

export async function finishLogin(query) {
  const state = query.get('state');
  const p = pending.get(state);
  if (!p) throw new Error('This sign-in link was not started here, or was already used.');
  pending.delete(state);
  if (query.get('error')) throw new Error(`Sign-in was not completed (${query.get('error')}).`);
  const code = query.get('code');
  if (!code) throw new Error('The sign-in came back without a code.');
  const auth = readAuth();
  const { resource } = await discover();
  const t = await tokenRequest({
    grant_type: 'authorization_code',
    code,
    redirect_uri: p.redirect,
    client_id: auth.client.client_id,
    code_verifier: p.verifier,
    resource,
  });
  saveTokens(t);
}

let refreshing = null;
export function refresh() {
  refreshing ??= (async () => {
    const auth = readAuth();
    if (!auth.tokens?.refresh_token) return false;
    try {
      const { resource } = await discover();
      const t = await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: auth.tokens.refresh_token,
        client_id: auth.client.client_id,
        resource,
      });
      saveTokens(t, auth.tokens);
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export function signedIn() {
  return Boolean(readAuth().tokens?.access_token);
}

// A usable access token, refreshed a minute before it runs out. null = not signed in.
export async function accessToken() {
  let t = readAuth().tokens;
  if (!t?.access_token) return null;
  if (t.expires_at && t.expires_at - Date.now() < 60_000) {
    if (await refresh()) t = readAuth().tokens;
  }
  return t.access_token;
}

export async function logout() {
  const auth = readAuth();
  if (!auth.tokens) return;
  try {
    const { as } = await discover();
    if (as.revocation_endpoint) {
      for (const kind of ['refresh_token', 'access_token']) {
        if (!auth.tokens[kind]) continue;
        await fetch(as.revocation_endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: auth.tokens[kind], token_type_hint: kind, client_id: auth.client.client_id }).toString(),
        });
      }
    }
  } catch {
    // Revoking is best effort; the local copy is removed either way.
  }
  delete auth.tokens;
  writeAuth(auth);
}
