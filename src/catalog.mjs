// The catalog = the server's own tool list (machine layer: name, description,
// inputSchema) joined with the human layer in catalog/tools.json (stage, plain
// words, effects). The server's list always wins: a tool the human layer has
// never seen still appears, under "Unsorted", with every option callable.
import fs from 'node:fs';
import path from 'node:path';
import { CATALOG_DIR, HOME, LIVE_TOOLS_FILE } from './paths.mjs';
import { listTools } from './mcp.mjs';

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

const snapshot = readJson(path.join(CATALOG_DIR, 'tools.json'));
const stageDefs = readJson(path.join(CATALOG_DIR, 'stages.json'));
const human = new Map(snapshot.map((t) => [t.name, t]));
// who each tool is put in front of: everyone, nobody (the studio does it itself), or special accounts
const audience = readJson(path.join(CATALOG_DIR, 'audience.json'));
const tierOf = (name) => (audience.auto[name] ? { tier: 'auto', tierWhy: audience.auto[name] } : audience.special[name] ? { tier: 'special', tierWhy: audience.special[name] } : { tier: 'everyone' });
const snapshotDate = '2026-12-02'; // when the saved tool list in catalog/tools.json was read from the server

function join(liveTools) {
  const seen = new Set();
  const tools = liveTools.map((t) => {
    seen.add(t.name);
    const h = human.get(t.name);
    return {
      name: t.name,
      description: t.description || '',
      inputSchema: t.inputSchema || { type: 'object', properties: {} },
      stage: h?.stage || 'unsorted',
      plain: h?.plain || '',
      effects: h?.effects || 'unknown',
      ...(h ? tierOf(t.name) : { tier: 'new', tierWhy: 'new on the server, not sorted yet' }),
      ...(h?.effectsNote ? { effectsNote: h.effectsNote } : {}),
      ...(h?.audience ? { audience: h.audience } : {}),
      ...(h?.deprecated ? { deprecated: true } : {}),
      ...(h ? {} : { isNew: true }),
    };
  });
  // Tools the snapshot knew that the server no longer lists: shown, marked gone.
  const gone = snapshot.filter((t) => !seen.has(t.name)).map((t) => t.name);
  return { tools, gone };
}

function shape(tools, extra) {
  const stages = stageDefs.map((s) => ({ id: s.id, label: s.label }));
  if (tools.some((t) => t.stage === 'unsorted')) stages.push({ id: 'unsorted', label: 'Unsorted (new on the server)' });
  return { stages, tools, ...extra };
}

let current = null;

// What to show before (or without) sign-in: the last live list if one was
// cached, else the snapshot that ships with the app.
function offline() {
  try {
    const cached = readJson(LIVE_TOOLS_FILE);
    const { tools, gone } = join(cached.tools);
    return shape(tools, { source: 'cached', asOf: cached.at, gone });
  } catch {
    const tools = snapshot.map(({ websiteTour, ...t }) => t);
    return shape(tools, { source: 'snapshot', asOf: snapshotDate, gone: [] });
  }
}

export function getCatalog() {
  return (current ??= offline());
}

// Ask the server what it offers right now. Needs sign-in.
export async function refreshCatalog() {
  const live = await listTools();
  const at = new Date().toISOString();
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(LIVE_TOOLS_FILE, JSON.stringify({ at, tools: live }));
  const { tools, gone } = join(live);
  current = shape(tools, { source: 'live', asOf: at, gone });
  return current;
}

export function findTool(name) {
  return getCatalog().tools.find((t) => t.name === name) || null;
}

// PlayMCP's own guide pages are PlayMCP's to hand out, so a downloaded copy does not carry them: it
// takes the names from the guide tool and reads the page from the account when it is opened.
const GUIDES = path.join(CATALOG_DIR, 'guides');
export function guideNames() {
  if (!fs.existsSync(GUIDES)) return (findTool('guide')?.inputSchema?.properties?.name?.description || '').split('|').map((n) => n.trim()).filter((n) => /^[\w-]+$/.test(n)).sort();
  return fs
    .readdirSync(GUIDES)
    .filter((f) => f.endsWith('.md') && !f.startsWith('_'))
    .map((f) => f.slice(0, -3))
    .sort();
}

export function guideText(name) {
  if (!fs.existsSync(GUIDES) || !guideNames().includes(name)) return null;
  return fs.readFileSync(path.join(CATALOG_DIR, 'guides', `${name}.md`), 'utf8');
}

export { snapshotDate };
