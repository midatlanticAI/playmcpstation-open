// Where things live. Two env overrides exist so the test suite can point the
// app at a mock server and a throwaway home folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CATALOG_DIR = path.join(ROOT, 'catalog');
export const WEB_DIR = path.join(ROOT, 'web');

// The MCP endpoint. Same address for everyone; sign-in decides whose account it is.
export const MCP_URL = process.env.PLAYMCP_URL || 'https://playmcp.io/mcp';

// Sign-in tokens, the cached live tool list and the call log stay here, on this PC only.
export const HOME = process.env.PLAYMCP_UI_HOME || path.join(os.homedir(), '.playmcp-ui');
export const AUTH_FILE = path.join(HOME, 'auth.json');
export const LIVE_TOOLS_FILE = path.join(HOME, 'tools-live.json');
export const CALL_LOG = path.join(HOME, 'calls.jsonl');

// Fixed loopback ports, because OAuth redirect addresses are registered up front.
export const WEB_PORT = Number(process.env.PLAYMCP_UI_PORT || 5220);
// the game open on the canvas gets an address of its own, so its code never shares one with the sign-in
export const GAME_PORT = Number(process.env.PLAYMCP_UI_GAME_PORT || 5222);
export const CLI_PORT = Number(process.env.PLAYMCP_UI_CLI_PORT || 5221);
export const webRedirect = () => `http://127.0.0.1:${WEB_PORT}/oauth/callback`;
export const cliRedirect = () => `http://127.0.0.1:${CLI_PORT}/oauth/callback`;

export const CLIENT_NAME = 'PlayMCP UI (local)';
// one number for everything: the version in package.json
export const CLIENT_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
export const STATION_URL = process.env.PLAYMCP_STATION_URL || 'https://playmcpstation.pages.dev';
