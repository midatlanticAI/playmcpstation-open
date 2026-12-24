// One rule for what a call needs before it runs. The web server and the CLI
// both enforce it, so no screen or command can skip it.
//   free    - read-only tools, and any dryRun: true call (it only asks the price)
//   confirm - spends credits, or changes the account or a project: one explicit yes
//   typed   - posts publicly, or a tool not yet classified: type the tool's name
import fs from 'node:fs';
import { HOME, CALL_LOG } from './paths.mjs';

export function gateLevel(tool, args) {
  const effects = tool?.effects || 'unknown';
  if (effects === 'read-only') return 'free';
  const hasDryRun = Boolean(tool?.inputSchema?.properties?.dryRun);
  if (hasDryRun && args && args.dryRun === true) return 'free';
  if (effects === 'publishes/posts publicly' || effects === 'unknown') return 'typed';
  return 'confirm';
}

// Returns null when the call may run, else a sentence saying what is missing.
export function gateProblem(tool, name, args, { confirm, typed } = {}) {
  const level = gateLevel(tool, args);
  if (level === 'free') return null;
  if (level === 'confirm') return confirm === true || typed === name ? null : `${name} ${why(tool)}. It needs your yes.`;
  return typed === name ? null : `${name} ${why(tool)}. Type the tool's name to run it.`;
}

function why(tool) {
  switch (tool?.effects) {
    case 'spends credits':
      return 'spends credits';
    case 'changes account/project':
      return 'changes your account or a project';
    case 'publishes/posts publicly':
      return 'posts publicly';
    default:
      return 'is new and not classified yet';
  }
}

export function logCall(entry) {
  try {
    fs.mkdirSync(HOME, { recursive: true });
    fs.appendFileSync(CALL_LOG, JSON.stringify({ t: new Date().toISOString(), ...entry }) + '\n');
  } catch {}
}

export function recentCalls(n = 200) {
  try {
    const lines = fs.readFileSync(CALL_LOG, 'utf8').trim().split('\n');
    return lines
      .slice(-n)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .reverse();
  } catch {
    return [];
  }
}
