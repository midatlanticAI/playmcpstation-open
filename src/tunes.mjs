// Finds the numbers, colours and switches a game's code is set up with, so they can be sliders, and
// writes a changed one back into the code as if it had been typed there. Pure text in, text out.
import { parse } from 'acorn';

const MOST = 400; // settings from one file; past this it is data, not settings
const COLOR = /^(#[0-9a-f]{3}([0-9a-f]{3})?)$/i;

function tree(code, comments) {
  const opts = { ecmaVersion: 'latest', allowHashBang: true, allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true, onComment: comments };
  try {
    return parse(code, { ...opts, sourceType: 'module' });
  } catch {
    if (comments) comments.length = 0;
    try {
      return parse(code, { ...opts, sourceType: 'script' });
    } catch {
      return null;
    }
  }
}

// a value that can be a control: { kind, value }
function literal(node, code) {
  const raw = code.slice(node.start, node.end);
  if (node.type === 'Literal' && typeof node.value === 'number' && Number.isFinite(node.value)) {
    if (/^0x[0-9a-f]{6}$/i.test(raw)) return { kind: 'color', value: `#${raw.slice(2).toLowerCase()}` };
    return { kind: 'number', value: node.value };
  }
  if (node.type === 'UnaryExpression' && node.operator === '-' && node.argument.type === 'Literal' && typeof node.argument.value === 'number') return { kind: 'number', value: -node.argument.value };
  if (node.type === 'Literal' && typeof node.value === 'boolean') return { kind: 'switch', value: node.value };
  if (node.type === 'Literal' && typeof node.value === 'string' && COLOR.test(node.value)) {
    const v = node.value.toLowerCase();
    return { kind: 'color', value: v.length === 4 ? `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}` : v };
  }
  return null;
}

// What the code says about a setting: the note at the end of its line, or the one right above it.
function noter(code, comments) {
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === '\n') starts.push(i + 1);
  const lineOf = (pos) => {
    let a = 0;
    let b = starts.length - 1;
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (starts[m] <= pos) a = m;
      else b = m - 1;
    }
    return a;
  };
  const after = new Map();
  const above = new Map();
  for (const c of comments) {
    const text = c.value.replace(/^\s*\*+/gm, '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 260 || /^[-=─ ]+$/.test(text)) continue;
    const l = lineOf(c.start);
    if (/[-=─]{4,}/.test(text)) continue; // a line that divides the file, not a note
    // a note over several // lines is one note
    if (/^\s*$/.test(code.slice(starts[l], c.start))) {
      const all = c.type === 'Line' && above.has(l - 1) ? `${above.get(l - 1)} ${text}` : text;
      above.set(lineOf(c.end), all.length > 260 ? '' : all);
    }
    else after.set(l, text);
  }
  return { lineOf, say: (pos) => after.get(lineOf(pos)) || above.get(lineOf(pos) - 1) || '' };
}

const isFn = (n) => n && (n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression');

// Reads one script. Returns { settings, spots }: the controls, and where to put the live setters.
export function scan(code, file) {
  try {
    return read(code, file);
  } catch (e) {
    if (e instanceof RangeError) return { settings: [], homes: [] }; // nested too deep to walk: it runs as it is
    throw e;
  }
}
function read(code, file) {
  const comments = [];
  const ast = tree(code, comments);
  if (!ast) return { settings: [], homes: [] };
  const { lineOf, say } = noter(code, comments);
  const settings = [];
  const homes = []; // declarations holding at least one setting: { decl, end, ids }
  const names = new Map();

  // names the code itself changes while it runs are its memory, not its settings
  const changed = new Set();
  const taking = (t) => {
    if (!t) return;
    if (t.type === 'ArrayPattern') t.elements.forEach(taking);
    else if (t.type === 'ObjectPattern') t.properties.forEach((p) => taking(p.value || p.argument));
    else if (t.type === 'AssignmentPattern') taking(t.left);
    else if (t.type === 'RestElement') taking(t.argument);
    else if (t.type === 'Identifier') changed.add(t.name);
  };
  (function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    if ((n.type === 'ForOfStatement' || n.type === 'ForInStatement') && n.left.type !== 'VariableDeclaration') taking(n.left);
    if (n.type === 'AssignmentExpression' && /Pattern$/.test(n.left.type)) taking(n.left);
    if (n.type === 'AssignmentExpression' || n.type === 'UpdateExpression') {
      let t = n.left || n.argument;
      const road = [];
      while (t?.type === 'MemberExpression') {
        road.unshift(t.computed ? '*' : t.property.name);
        t = t.object;
      }
      if (t?.type === 'Identifier') changed.add([t.name, ...road].join('.'));
    }
    for (const k in n) if (k !== 'type' && k !== 'start' && k !== 'end' && typeof n[k] === 'object') walk(n[k]);
  })(ast.body);
  const runs = (name, road) => {
    let at = name;
    if (changed.has(at)) return true;
    for (const r of road) {
      if (changed.has(`${at}.*`)) return true;
      at += `.${r}`;
      if (changed.has(at)) return true;
    }
    return false;
  };

  function take(node, name, road, ids) {
    if (settings.length >= MOST || !node) return;
    const lit = literal(node, code);
    if (lit) {
      if (runs(name, road)) return;
      const spot = `${name}${road.map((r) => (typeof r === 'number' ? `[${r}]` : /^[A-Za-z_$][\w$]*$/.test(r) ? `.${r}` : `[${JSON.stringify(r)}]`)).join('')}`;
      const n = names.get(spot) || 0;
      names.set(spot, n + 1);
      const id = `${file}|${spot}${n ? `~${n + 1}` : ''}`;
      const s = { id, file, name: spot, home: name, kind: lit.kind, value: lit.value, raw: code.slice(node.start, node.end), start: node.start, end: node.end, line: lineOf(node.start) + 1, say: say(node.start) };
      settings.push(s);
      ids.push({ id, name, spot, hex: /^0x/i.test(s.raw) });
      return;
    }
    if (node.type === 'ObjectExpression') {
      for (const p of node.properties) {
        if (p.type !== 'Property' || p.computed || p.kind !== 'init') continue;
        take(p.value, name, [...road, p.key.name ?? p.key.value], ids);
      }
    } else if (node.type === 'ArrayExpression' && node.elements.length <= 24 && road.length < 5) {
      node.elements.forEach((e, i) => e && take(e, name, [...road, i], ids));
    } else if (node.type === 'CallExpression' && node.arguments.length === 1 && /^Object\.(freeze|seal)$/.test(code.slice(node.callee.start, node.callee.end))) {
      take(node.arguments[0], name, road, ids);
    }
  }

  function body(list) {
    for (const st of list) {
      const decl = st.type === 'ExportNamedDeclaration' ? st.declaration : st;
      if (decl?.type === 'VariableDeclaration' && decl.kind !== 'using') {
        const ids = [];
        for (const d of decl.declarations) if (d.id.type === 'Identifier') take(d.init, d.id.name, [], ids);
        if (ids.length) homes.push({ start: decl.start, kind: decl.kind, end: st.end, ids });
      }
      // code wrapped in a function that runs once, right away
      let e = st.type === 'ExpressionStatement' ? st.expression : null;
      while (e && (e.type === 'UnaryExpression' || e.type === 'AwaitExpression')) e = e.argument;
      if (e?.type === 'CallExpression' && isFn(e.callee) && e.callee.body.type === 'BlockStatement') body(e.callee.body.body);
    }
  }
  body(ast.body);

  // Then the numbers with a name inside functions: const lift = 0.3, fog.density = 0.02, { roughness: 0.6 }, (speed = 2) => …
  const taken = new Set(settings.map((s) => s.start));
  const text = (n) => code.slice(n.start, n.end).replace(/\s+/g, '');
  let inner = 0;
  function put(node, fn, name, set) {
    if (!node || inner >= MOST || taken.has(node.start)) return;
    const lit = literal(node, code);
    if (!lit || lit.kind === 'switch' || name.length > 60) return;
    taken.add(node.start);
    inner++;
    const spot = `${fn}()>${name}`;
    const n = names.get(spot) || 0;
    names.set(spot, n + 1);
    settings.push({ id: `${file}|${spot}${n ? `~${n + 1}` : ''}`, file, ...(set ? { set } : {}), name: `${name}${n ? ` (${n + 1})` : ''}`, home: `${fn}()`, inside: true, kind: lit.kind, value: lit.value, raw: code.slice(node.start, node.end), start: node.start, end: node.end, line: lineOf(node.start) + 1, say: say(node.start) });
  }
  (function look(n, fn, hint) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach((x) => look(x, fn, hint));
    let here = fn;
    if (isFn(n) || n.type === 'FunctionDeclaration') {
      here = n.id?.name || hint || fn || 'code';
      for (const p of n.params) if (p.type === 'AssignmentPattern' && p.left.type === 'Identifier') put(p.right, here, p.left.name);
    }
    if (fn && n.type === 'VariableDeclaration' && n.kind === 'const') for (const d of n.declarations) if (d.id.type === 'Identifier') put(d.init, fn, d.id.name);
    // a thing set to 0 or 1 is most often being started over, not tuned
    if (n.type === 'AssignmentExpression' && n.operator === '=' && n.left.type === 'MemberExpression' && !n.left.computed && !/^(this\.)?\w*$/.test(text(n.left).replace(/^this\./, '')) && !/^-?[01]$/.test(text(n.right))) put(n.right, fn || 'page', text(n.left), true);
    if (n.type === 'NewExpression' || n.type === 'CallExpression') {
      const who = n.callee.type === 'MemberExpression' ? n.callee.property.name : n.callee.name;
      if (who) for (const a of n.arguments) if (a.type === 'ObjectExpression') for (const p of a.properties) if (p.type === 'Property' && !p.computed && p.kind === 'init') put(p.value, fn || 'page', `${who}.${p.key.name ?? p.key.value}`);
    }
    for (const k in n) {
      if (k === 'type' || k === 'start' || k === 'end' || !n[k] || typeof n[k] !== 'object') continue;
      const name = n.type === 'VariableDeclarator' ? n.id.name : n.type === 'Property' || n.type === 'MethodDefinition' ? n.key?.name : n.type === 'AssignmentExpression' ? n.left.property?.name : null;
      look(n[k], here, name || null);
    }
  })(ast.body, null, null);

  // Last, the words: text the code writes on the screen. A string is taken for words when it is handed to
  // something that shows text, sits under a name such as "title", or reads like a phrase.
  const SHOWS = /^(fillText|strokeText|measureText|createTextNode)$/;
  const SAYS = /^(text|textContent|innerText|label|title|subtitle|sub|say|caption|message|msg|hint|line|headline|button|prompt|tip)$/i;
  const ASKS = /^(addEventListener|removeEventListener|getElementById|querySelector|querySelectorAll|closest|matches|createElement|getContext|fetch|import|require|getItem|setItem|setAttribute|getAttribute|add|remove|toggle|contains|startsWith|endsWith|includes|split|join|replace|test|on|load|warn|log|error|Error|RegExp|Worker|URL|register)$/;
  const phrase = (t) => /\p{L}{2,}[\p{P}]*\s+\p{L}/u.test(t) && !/[{}<>;=\\]|\d(px|em|rem|vh|vw|%)\b|^[.#@/]|:\/\/|\b(rgba?|hsla?|gradient|url)\(|sans-serif|monospace|^(use |[\w-]+ [\w-]+ [\d.]+m?s)/.test(t);
  let spoken = 0;
  (function speak(n, up, key, sure) {
    if (!n || typeof n !== 'object' || spoken >= MOST) return;
    if (Array.isArray(n)) return n.forEach((x) => speak(x, up, key, sure));
    const text = n.type === 'Literal' && typeof n.value === 'string' ? n.value : n.type === 'TemplateLiteral' && !n.expressions.length ? n.quasis[0].value.cooked : null;
    if (text !== null) {
      if (taken.has(n.start) || text.length > 600 || !/\p{L}/u.test(text) || COLOR.test(text) || !(sure ? !/[{}<>]/.test(text) : phrase(text))) return;
      taken.add(n.start);
      spoken++;
      const spot = `words>${text.slice(0, 80)}`;
      const k = names.get(spot) || 0;
      names.set(spot, k + 1);
      settings.push({ id: `${file}|${spot}${k ? `~${k + 1}` : ''}`, file, name: text.slice(0, 80), home: 'words', inside: true, kind: 'text', value: text, raw: code.slice(n.start, n.end), start: n.start, end: n.end, line: lineOf(n.start) + 1, say: say(n.start) });
      return;
    }
    if (n.type === 'ImportDeclaration' || n.type === 'ExportAllDeclaration' || n.type === 'ImportExpression' || n.type === 'TaggedTemplateExpression') return;
    if (n.type === 'ExpressionStatement' && n.directive) return;
    for (const k in n) {
      if (k === 'type' || k === 'start' || k === 'end' || !n[k] || typeof n[k] !== 'object') continue;
      if (n.type === 'ExportNamedDeclaration' && k === 'source') continue;
      if (/^(Property|MethodDefinition|PropertyDefinition)$/.test(n.type) && k === 'key') continue;
      if (n.type === 'MemberExpression' && k === 'property') continue;
      if (n.type === 'SwitchCase' && k === 'test') continue;
      if (n.type === 'BinaryExpression' && /^([=!]==?|in|instanceof)$/.test(n.operator)) continue;
      let ok = /^(ConditionalExpression|LogicalExpression|BinaryExpression|ArrayExpression|TemplateLiteral)$/.test(n.type) && sure;
      if (n.type === 'CallExpression' || n.type === 'NewExpression') {
        const who = n.callee.type === 'MemberExpression' ? n.callee.property.name : n.callee.name;
        if (k === 'arguments' && ASKS.test(who || '')) {
          n.arguments.forEach((a) => a.type !== 'Literal' && a.type !== 'TemplateLiteral' && speak(a, n, k, false));
          continue;
        }
        if (k === 'arguments' && SHOWS.test(who || '')) {
          n.arguments.forEach((a, i) => speak(a, n, k, !i));
          continue;
        }
      }
      if (n.type === 'Property' && k === 'value') ok = SAYS.test(n.key.name ?? n.key.value ?? '');
      if (n.type === 'VariableDeclarator' && k === 'init') ok = SAYS.test(n.id.name || '');
      if (n.type === 'AssignmentExpression' && k === 'right') ok = SAYS.test(n.left.property?.name || n.left.name || '') && n.left.property?.name !== 'title';
      speak(n[k], n, k, ok);
    }
  })(ast.body, null, null, false);
  return { settings, homes };
}

const tidy = (v) => {
  const n = Number.isSafeInteger(Number(v)) ? Number(v) : Number(Number(v).toPrecision(12));
  return Object.is(n, -0) ? '0' : String(n);
};
// a new value written the way the old one was
export function written(s, value) {
  if (s.kind === 'color') {
    if (!/^#[0-9a-f]{6}$/i.test(String(value))) throw new Error('That is not a colour.');
    if (/^0x/i.test(s.raw)) return `0x${String(value).slice(1).toLowerCase()}`;
    const q = s.raw[0];
    return `${q}${String(value).toLowerCase()}${q}`;
  }
  if (s.kind === 'switch') {
    if (typeof value !== 'boolean') throw new Error('That is not on or off.');
    return String(value);
  }
  if (s.kind === 'text') {
    if (typeof value !== 'string' || value.length > 2000) throw new Error('Those words are too long.');
    const q = s.raw[0];
    const t = JSON.stringify(value).slice(1, -1).replace(/\\"/g, '"').replace(/<\/(script)/gi, '<\\/$1');
    return q + (q === '`' ? t.replace(/`/g, '\\`').replace(/\$\{/g, '\\${') : t.replaceAll(q, `\\${q}`)) + q;
  }
  if (!/^(number|string)$/.test(typeof value) || !String(value).trim() || !Number.isFinite(Number(value))) throw new Error('That is not a number.');
  const t = tidy(value);
  return s.set && /^-?[01]$/.test(t) ? `${t}.0` : t; // a bare 0 or 1 set there is not read as a setting (see below)
}

// The code with new values typed in: { code, done: [ids], missing: [ids] }
export function write(code, file, values, was = {}) {
  const { settings } = scan(code, file);
  const byId = new Map(settings.map((s) => [s.id, s]));
  const done = [];
  const missing = [];
  const cuts = [];
  for (const [id, v] of Object.entries(values)) {
    const s = byId.get(id);
    // the code moved on since this was changed on the canvas: leave it be and say so
    if (!s || (id in was && was[id] !== s.raw && written(s, v) !== s.raw)) missing.push(id);
    else {
      cuts.push([s.start, s.end, written(s, v)]);
      done.push(id);
    }
  }
  let out = code;
  for (const [a, b, t] of cuts.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + t + out.slice(b);
  return { code: out, done, missing };
}

// The code as the canvas runs it: the same lines, with every setting able to change while the game plays.
// A top-level setting gets a setter beside it. One inside a function is read from a slot each time that
// function runs, and falls back to what was typed there (code in a worker never sees the slots).
export function live(code, file, slot = () => 0) {
  const { homes, settings } = scan(code, file);
  const edits = [];
  for (const s of settings) if (s.inside) edits.push([s.start, s.end, `(globalThis.__playmcp_v?.[${slot(s.id)}]??${s.raw})`]);
  for (const h of homes) {
    const sets = h.ids.map((x) => `__tune(${JSON.stringify(x.id)},function(v){${x.spot}=${x.hex ? 'parseInt(v.slice(1),16)' : 'v'}});`).join('');
    edits.push([h.end, h.end, `;if(globalThis.__tune){${sets.replace(/<\//g, '<\\/')}}`]); // inside a page, </script> would end the script
    // a plain value sits in the name itself, so the name has to be allowed to change
    if (h.kind === 'const' && h.ids.some((x) => x.spot === x.name)) edits.push([h.start, h.start + 5, 'let  ']);
  }
  let out = code;
  for (const [a, b, t] of edits.sort((x, y) => y[0] - x[0] || y[1] - x[1])) out = out.slice(0, a) + t + out.slice(b);
  return out;
}
