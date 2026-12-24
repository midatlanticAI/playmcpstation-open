// The parts of a game that are not numbers in code: the words on its page, and the lists of moments in its
// data files (when the player presses, where each chapter starts). Pure text in, text out: a change is typed
// into the file at its own spot, and every other character stays as it was.
import { parseExpressionAt } from 'acorn';

// ---------- lists of moments ----------

// facts about the record, or what it was heard to play: they are not the game's to move
const FACTS = /^(beats|sections|phrases|partNotes|partLines|lead|grid|bars|downbeats|energyArc|words)$/;
const RECORD = /(^|\/)(notes|band|harmony|drums|sections|lyrics|analysis|sound|kit)\.json$/i;
const isNum = (n) => n?.type === 'Literal' && typeof n.value === 'number';
const minus = (n) => n?.type === 'UnaryExpression' && n.operator === '-' && isNum(n.argument);
const numOf = (n) => (isNum(n) ? n.value : minus(n) ? -n.argument.value : null);
const prop = (o, name) => o.properties.find((p) => p.type === 'Property' && (p.key.value ?? p.key.name) === name)?.value;

function tree(text) {
  try {
    JSON.parse(text);
    return parseExpressionAt(text, 0, { ecmaVersion: 'latest' });
  } catch {
    return null;
  }
}
function timed(name, node) {
  if (node?.type !== 'ArrayExpression' || !node.elements.length || node.elements.length > 5000) return null;
  if (!node.elements.every((e) => e?.type === 'ObjectExpression')) return null;
  const chapters = name === 'chapters';
  const time = (chapters ? ['t0', 't', 'start'] : ['t', 'time']).find((k) => node.elements.every((e) => numOf(prop(e, k)) !== null));
  return time ? { name, time, kind: chapters ? 'chapters' : 'presses', node } : null;
}
function found(rel, text) {
  if (RECORD.test(rel) || text.length > 6e6) return null;
  const root = tree(text);
  if (!root) return null;
  if (root.type === 'ArrayExpression') return { root, lists: [timed('', root)].filter(Boolean) };
  if (root.type !== 'ObjectExpression') return null;
  return { root, lists: root.properties.filter((p) => !FACTS.test(p.key.value)).map((p) => timed(p.key.value, p.value)).filter(Boolean) };
}

// What a data file holds that can be moved: { beats, lists: [{ name, kind, items: [{ i, t, end, lane, label }] }] }
export function moments(rel, text) {
  const f = found(rel, text);
  if (!f?.lists.length) return null;
  const beats = f.root.type === 'ObjectExpression' ? prop(f.root, 'beats') : null;
  return {
    beats: beats?.type === 'ArrayExpression' ? beats.elements.map(numOf).filter((n) => n !== null) : [],
    lists: f.lists.map((l) => ({
      name: l.name,
      kind: l.kind,
      items: l.node.elements.map((e, i) => {
        const end = numOf(prop(e, 't1'));
        const lane = numOf(prop(e, 'lane'));
        const word = ['id', 'name', 'title', 'kind', 'act'].map((k) => prop(e, k)).find((v) => typeof v?.value === 'string')?.value;
        return { i, t: numOf(prop(e, l.time)), ...(end !== null ? { end } : {}), ...(lane !== null ? { lane } : {}), ...(word ? { label: word.slice(0, 60) } : {}) };
      }),
    })),
  };
}

const sec = (n) => String(Math.round(Math.max(0, n) * 1e4) / 1e4);
// ops: { moved: { [i]: { was, t, lane? } }, gone: { [i]: was }, added: [{ like, was, t, lane? }] }
// Items are found by their place and their old second. When the file has changed since, by the second alone.
export function retime(rel, text, name, ops) {
  const list = found(rel, text)?.lists.find((l) => l.name === name);
  const missing = [];
  if (!list) return { text, missing: ['the list is gone'] };
  const els = list.node.elements;
  const at = (i) => numOf(prop(els[i], list.time));
  const spot = (i, was) => {
    if (els[i] && Math.abs(at(i) - was) < 1e-6) return i;
    const same = els.map((_, k) => k).filter((k) => Math.abs(at(k) - was) < 1e-6);
    if (same.length === 1) return same[0];
    missing.push(was);
    return -1;
  };
  const retyped = (i, { t, lane }, id) => {
    const e = els[i];
    const cuts = [];
    const set = (n, v) => n && cuts.push([n.start - e.start, n.end - e.start, v]);
    set(prop(e, list.time), sec(t));
    const end = numOf(prop(e, 't1'));
    if (end !== null && list.kind === 'presses') set(prop(e, 't1'), sec(end + t - at(i)));
    if (lane !== undefined && isNum(prop(e, 'lane'))) set(prop(e, 'lane'), String(Math.round(lane)));
    if (id !== undefined && isNum(prop(e, 'id'))) set(prop(e, 'id'), String(id));
    let s = text.slice(e.start, e.end);
    for (const [a, b, v] of cuts.sort((x, y) => y[0] - x[0])) s = s.slice(0, a) + v + s.slice(b);
    return s;
  };
  let rows = els.map((e, i) => ({ t: at(i), s: text.slice(e.start, e.end), i }));
  let ids = Math.max(-1, ...els.map((e) => numOf(prop(e, 'id')) ?? -1));
  const extra = [];
  for (const a of ops.added || []) {
    const i = spot(a.like, a.was);
    if (i >= 0) extra.push({ t: a.t, s: retyped(i, a, ++ids), i: els.length + extra.length });
  }
  for (const [i, m] of Object.entries(ops.moved || {})) {
    const k = spot(Number(i), m.was);
    if (k >= 0) rows[k] = { ...rows[k], t: m.t, s: retyped(k, m) };
  }
  const out = new Set(Object.entries(ops.gone || {}).map(([i, was]) => spot(Number(i), was)));
  rows = rows.filter((r) => !out.has(r.i)).concat(extra);
  if (!rows.length) return { text, missing: ['a list cannot be left empty'] };
  rows.sort((a, b) => a.t - b.t || a.i - b.i);
  const gap = els.length > 1 ? text.slice(els[0].end, els[1].start) : ', ';
  return { text: text.slice(0, els[0].start) + rows.map((r) => r.s).join(gap) + text.slice(els.at(-1).end), missing };
}

// ---------- words on the page itself ----------

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const plain = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi, (all, d, x, n) => (n ? NAMED[n.toLowerCase()] : String.fromCodePoint(Math.min(0x10ffff, d ? Number(d) : parseInt(x, 16)))));
const coded = (s) => s.replace(/[&<>\u00a0]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\u00a0': '&nbsp;' })[c]);
export const pageWords = (file) => `${file} words`;

// blank: the page with its scripts, styles and comments blanked out, the same length as the page
export function scanPage(html, blank, file) {
  const out = [];
  const names = new Map();
  const from = Math.max(0, blank.search(/<body\b/i));
  for (const m of blank.slice(from).matchAll(/>([^<>]+)(?=<)/g)) {
    const raw = m[1].trim();
    if (!/\p{L}/u.test(raw) || raw.length > 600) continue;
    const start = from + m.index + 1 + m[1].indexOf(raw);
    const value = plain(raw).replace(/\s+/g, ' ');
    const key = `words>${value.slice(0, 80)}`;
    const n = names.get(key) || 0;
    names.set(key, n + 1);
    out.push({ id: `${pageWords(file)}|${key}${n ? `~${n + 1}` : ''}`, file, name: value.slice(0, 80), home: 'words', kind: 'text', value, raw, start, end: start + raw.length, line: html.slice(0, start).split('\n').length, say: '', page: true });
    if (out.length >= 300) break;
  }
  return out;
}
export function writePage(html, blank, file, values, was = {}) {
  const byId = new Map(scanPage(html, blank, file).map((s) => [s.id, s]));
  const missing = [];
  const cuts = [];
  for (const [id, v] of Object.entries(values)) {
    const s = byId.get(id);
    if (!s || (id in was && was[id] !== s.raw)) missing.push(id);
    else cuts.push([s.start, s.end, coded(String(v))]);
  }
  let out = html;
  for (const [a, b, t] of cuts.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + t + out.slice(b);
  return { code: out, missing };
}
