// The page. Nothing here knows any particular PlayMCP tool: the map, the forms
// and the results are all drawn from the catalog the local server hands over,
// which is the PlayMCP server's own tool list plus plain-words notes.
// Server text is always placed with textContent, never as HTML.

const TOKEN = document.querySelector('meta[name="page-token"]').content;
const $ = (sel) => document.querySelector(sel);

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

async function api(path, body) {
  const r = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-page-token': TOKEN, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data;
  try {
    data = await r.json();
  } catch {
    data = { ok: false, error: `The local app answered ${r.status}.` };
  }
  return { status: r.status, ...data };
}

// ---------- state ----------

let S = null; // catalog + sign-in state from the local server
let byName = new Map();
let openName = null;

const EFFECT = {
  'read-only': { cls: 'ro', word: 'reads only' },
  'spends credits': { cls: 'cr', word: 'spends credits' },
  'changes account/project': { cls: 'ch', word: 'changes things' },
  'publishes/posts publicly': { cls: 'pub', word: 'posts publicly' },
  unknown: { cls: 'unk', word: 'not classified' },
};
const effectOf = (t) => EFFECT[t.effects] || EFFECT.unknown;

// Ids seen in results, offered as suggestions on fields of the same name.
const tray = JSON.parse(localStorage.getItem('playmcp.tray') || '{}');
function remember(key, value) {
  if (typeof value !== 'string' || !value || value.length > 120) return;
  const list = (tray[key] ||= []);
  const i = list.indexOf(value);
  if (i !== -1) list.splice(i, 1);
  list.unshift(value);
  list.length = Math.min(list.length, 12);
  localStorage.setItem('playmcp.tray', JSON.stringify(tray));
  drawTray();
}
function drawTray() {
  let box = $('#tray');
  if (!box) document.body.append((box = h('div', { id: 'tray', hidden: true })));
  box.replaceChildren(
    ...Object.entries(tray).map(([k, vals]) => h('datalist', { id: `tray-${k}` }, vals.map((v) => h('option', { value: v })))),
  );
}
const isIdKey = (k) => /Id$/.test(k);

// ---------- gate (the server enforces the same rule) ----------

function gateLevel(tool, args) {
  if (tool.effects === 'read-only') return 'free';
  if (tool.inputSchema?.properties?.dryRun && args.dryRun === true) return 'free';
  if (tool.effects === 'publishes/posts publicly' || tool.effects === 'unknown' || !EFFECT[tool.effects]) return 'typed';
  return 'confirm';
}

// ---------- text helpers ----------

// Turn tool names and guide("page") mentions inside server text into links.
function linkify(text) {
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!names.length) return [text];
  const re = new RegExp(`guide\\(\\s*["'“]([\\w-]+)["'”]\\s*\\)|(?<![\\w-])(${names.join('|')})(?![\\w-])|(https?://[^\\s"'<>)\\]]+)`, 'g');
  const out = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(h('a', { href: '#', class: 'ref', text: m[0], onclick: (e) => (e.preventDefault(), openGuide(m[1])) }));
    else if (m[2]) out.push(h('a', { href: `#${m[2]}`, class: 'ref tref', text: m[2], onclick: (e) => (e.preventDefault(), openTool(m[2])) }));
    else out.push(h('a', { href: m[3], target: '_blank', rel: 'noopener noreferrer', text: m[3] }));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// PlayMCP writes its descriptions as "lead. USE WHEN: ... NEEDS: ... RETURNS: ...".
function describe(text) {
  const parts = text.split(/\s*\b([A-Z][A-Z ]{2,18}):\s+/);
  const box = h('div', { class: 'desc' });
  if (parts[0].trim()) box.append(h('p', {}, linkify(parts[0].trim())));
  if (parts.length > 1) {
    const dl = h('dl');
    for (let i = 1; i < parts.length; i += 2) dl.append(h('dt', { text: parts[i].toLowerCase() }), h('dd', {}, linkify(parts[i + 1] || '')));
    box.append(dl);
  }
  return box;
}

// ---------- forms drawn from a JSON schema ----------

const WORDS = /verbatim|own words|word for word|their words|exact words/i;

function deref(schema, root) {
  let s = schema;
  for (let i = 0; i < 8 && s && typeof s.$ref === 'string' && s.$ref.startsWith('#/'); i++) {
    s = s.$ref
      .slice(2)
      .split('/')
      .reduce((o, k) => o?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], root);
  }
  return s || {};
}

const typeOf = (s) => (Array.isArray(s.type) ? s.type.find((t) => t !== 'null') : s.type);

function hint(s) {
  const bits = [];
  if (s.minimum != null || s.maximum != null) bits.push(`${s.minimum ?? ''}–${s.maximum ?? ''}`);
  if (s.minLength > 1) bits.push(`at least ${s.minLength} characters`);
  if (s.maxLength) bits.push(`up to ${s.maxLength} characters`);
  if (s.minItems) bits.push(`at least ${s.minItems}`);
  if (s.maxItems) bits.push(`up to ${s.maxItems}`);
  return bits.join(', ');
}

// Each maker returns { el, get, set }. get() gives undefined when left empty,
// so an untouched option is never sent.
function makeField(schemaIn, name, root, onChange) {
  const s = deref(schemaIn, root);
  const type = typeOf(s);

  if (Array.isArray(s.enum)) {
    const sel = h('select', { onchange: onChange }, h('option', { value: '', text: '(not set)' }), s.enum.map((v) => h('option', { value: JSON.stringify(v), text: String(v) })));
    return { el: sel, get: () => (sel.value === '' ? undefined : JSON.parse(sel.value)), set: (v) => (sel.value = JSON.stringify(v)) };
  }
  if (type === 'boolean') {
    const sel = h('select', { onchange: onChange }, ['(not set)', 'true', 'false'].map((t, i) => h('option', { value: i ? t : '', text: t })));
    return { el: sel, get: () => (sel.value === '' ? undefined : sel.value === 'true'), set: (v) => (sel.value = String(v)) };
  }
  if (type === 'integer' || type === 'number') {
    const inp = h('input', { type: 'number', step: type === 'integer' ? 1 : 'any', min: s.minimum, max: s.maximum, oninput: onChange });
    return {
      el: inp,
      get: () => {
        if (inp.value.trim() === '') return undefined;
        const n = Number(inp.value);
        if (Number.isNaN(n)) throw new Error(`${name}: not a number`);
        return n;
      },
      set: (v) => (inp.value = v),
    };
  }
  if (type === 'string') {
    const words = WORDS.test(s.description || '');
    const short = /(Id|Key|Url|Handle|Slug|Code|Email)$|^(id|name|url|handle|slug|title|file|key)$/.test(name) || (s.maxLength && s.maxLength <= 120);
    const inp = short
      ? h('input', { type: 'text', spellcheck: 'false', list: isIdKey(name) ? `tray-${name}` : null, oninput: onChange, autocomplete: 'off' })
      : h('textarea', { rows: words ? 3 : 2, oninput: onChange, placeholder: words ? 'Your own words. This app never fills this in.' : null });
    return { el: inp, words, get: () => (inp.value === '' ? undefined : inp.value), set: (v) => (inp.value = v) };
  }
  if (type === 'array') {
    const item = deref(s.items || {}, root);
    const itype = typeOf(item);
    if (Array.isArray(item.enum)) {
      const boxes = item.enum.map((v) => ({ v, box: h('input', { type: 'checkbox', onchange: onChange }) }));
      return {
        el: h('div', { class: 'checks' }, boxes.map((b) => h('label', {}, b.box, ` ${b.v}`))),
        get: () => {
          const picked = boxes.filter((b) => b.box.checked).map((b) => b.v);
          return picked.length ? picked : undefined;
        },
        set: (v) => boxes.forEach((b) => (b.box.checked = v.includes(b.v))),
      };
    }
    if (itype === 'string' || itype === 'integer' || itype === 'number') {
      const ta = h('textarea', { rows: 2, placeholder: 'one per line', spellcheck: 'false', oninput: onChange });
      return {
        el: ta,
        get: () => {
          const lines = ta.value.split('\n').map((l) => l.trim()).filter(Boolean);
          if (!lines.length) return undefined;
          if (itype === 'string') return lines;
          return lines.map((l) => {
            const n = Number(l);
            if (Number.isNaN(n)) throw new Error(`${name}: "${l}" is not a number`);
            return n;
          });
        },
        set: (v) => (ta.value = v.join('\n')),
      };
    }
    if (itype === 'object' && item.properties) {
      const rows = [];
      const list = h('div', { class: 'rows' });
      const add = (value) => {
        const sub = makeObject(item, root, onChange);
        const row = h('div', { class: 'row' }, sub.el, h('button', { type: 'button', class: 'quiet', text: 'remove', onclick: () => (rows.splice(rows.indexOf(entry), 1), row.remove(), onChange()) }));
        const entry = { sub, row };
        rows.push(entry);
        list.append(row);
        if (value) sub.set(value);
      };
      return {
        el: h('div', {}, list, h('button', { type: 'button', class: 'quiet', text: `+ add one`, onclick: () => (add(), onChange()) })),
        get: () => {
          const out = rows.map((r) => r.sub.get() ?? {});
          return out.length ? out : undefined;
        },
        set: (v) => v.forEach((x) => add(x)),
      };
    }
  }
  if (type === 'object' && s.properties && Object.keys(s.properties).length) {
    const sub = makeObject(s, root, onChange);
    sub.el.classList.add('nested');
    return sub;
  }
  // Anything else (several allowed shapes, free-form objects): typed as JSON.
  const ta = h('textarea', { rows: 3, class: 'json', spellcheck: 'false', placeholder: 'JSON', oninput: onChange });
  return {
    el: ta,
    get: () => {
      if (ta.value.trim() === '') return undefined;
      try {
        return JSON.parse(ta.value);
      } catch {
        if (!type && !s.anyOf) return ta.value; // an untyped field also takes plain text
        throw new Error(`${name}: not valid JSON`);
      }
    },
    set: (v) => (ta.value = typeof v === 'string' ? v : JSON.stringify(v, null, 1)),
  };
}

function makeObject(schema, root, onChange) {
  const required = new Set(schema.required || []);
  const fields = {};
  const el = h('div', { class: 'fields' });
  // Shown in this order: what the tool needs, then its other options, then the
  // two housekeeping ones. Only the order changes; every option is still there.
  const rank = (k) => (required.has(k) ? 0 : k === 'dryRun' || k === 'idempotencyKey' ? 2 : 1);
  const ordered = Object.entries(schema.properties || {}).sort((a, b) => rank(a[0]) - rank(b[0]));
  for (const [name, propIn] of ordered) {
    const prop = deref(propIn, root);
    const f = (fields[name] = makeField(prop, name, root, onChange));
    const note = [prop.description, hint(prop)].filter(Boolean).join(' · ');
    el.append(
      h(
        'div',
        { class: `field${required.has(name) ? ' req' : ''}${f.words ? ' words' : ''}` },
        h('label', {}, h('span', { class: 'fname', text: name }), required.has(name) ? h('span', { class: 'must', text: 'needed' }) : null),
        f.el,
        note ? h('p', { class: 'fnote' }, linkify(note)) : null,
      ),
    );
  }
  return {
    el,
    fields,
    get: () => {
      const out = {};
      for (const [k, f] of Object.entries(fields)) {
        const v = f.get();
        if (v !== undefined) out[k] = v;
      }
      return Object.keys(out).length ? out : undefined;
    },
    set: (v) => {
      for (const [k, val] of Object.entries(v || {})) if (fields[k] && val != null) fields[k].set(val);
    },
  };
}

// ---------- results ----------

const MEDIA = { img: /\.(png|jpe?g|webp|gif|avif)(\?|#|$)/i, video: /\.(mp4|webm|mov)(\?|#|$)/i, audio: /\.(mp3|wav|ogg|m4a|flac)(\?|#|$)/i };

function leaf(v) {
  if (typeof v === 'string' && /^https?:\/\/\S+$/.test(v)) {
    const a = h('a', { href: v, target: '_blank', rel: 'noopener noreferrer', text: v });
    if (MEDIA.img.test(v)) return h('span', { class: 'media' }, a, h('img', { src: v, loading: 'lazy', alt: '' }));
    if (MEDIA.video.test(v)) return h('span', { class: 'media' }, a, h('video', { src: v, controls: true, preload: 'metadata' }));
    if (MEDIA.audio.test(v)) return h('span', { class: 'media' }, a, h('audio', { src: v, controls: true, preload: 'none' }));
    return a;
  }
  if (typeof v === 'string') return h('span', { class: 'str' }, linkify(v));
  return h('span', { class: `lit ${v === null ? 'null' : typeof v}`, text: String(v) });
}

function tree(v, depth = 0) {
  if (v === null || typeof v !== 'object') return leaf(v);
  const entries = Array.isArray(v) ? v.map((x, i) => [i, x]) : Object.entries(v);
  if (!entries.length) return h('span', { class: 'lit', text: Array.isArray(v) ? '[]' : '{}' });
  const ul = h('ul', { class: 'tree' });
  for (const [k, val] of entries) {
    const nested = val !== null && typeof val === 'object' && (Array.isArray(val) ? val.length : Object.keys(val).length);
    if (nested) {
      const count = Array.isArray(val) ? `${val.length} item${val.length === 1 ? '' : 's'}` : `${Object.keys(val).length} field${Object.keys(val).length === 1 ? '' : 's'}`;
      ul.append(h('li', {}, h('details', { open: depth < 2 }, h('summary', {}, h('span', { class: 'key', text: k }), h('span', { class: 'count', text: count })), tree(val, depth + 1))));
    } else {
      ul.append(h('li', {}, h('span', { class: 'key', text: k }), ' ', tree(val, depth + 1)));
    }
  }
  return ul;
}

function collectIds(v, found = new Map(), depth = 0) {
  if (!v || typeof v !== 'object' || depth > 6) return found;
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'string' && isIdKey(k) && val.length <= 120) {
      remember(k, val);
      if (found.size < 8 && !found.has(`${k}=${val}`)) found.set(`${k}=${val}`, [k, val]);
    } else if (val && typeof val === 'object') collectIds(val, found, depth + 1);
  }
  return found;
}

function renderResult(result, sent = {}) {
  const box = h('div', { class: 'resultbody' });
  const ids = new Map();
  for (const c of result?.content || []) {
    if (c.type === 'text') {
      let parsed;
      try {
        parsed = JSON.parse(c.text);
      } catch {}
      if (parsed !== undefined && parsed !== null && typeof parsed === 'object') {
        collectIds(parsed, ids);
        box.append(tree(parsed));
      } else box.append(h('pre', { class: 'text' }, linkify(c.text)));
    } else if (c.type === 'image' && c.data) {
      box.append(h('img', { class: 'inline', src: `data:${c.mimeType || 'image/png'};base64,${c.data}`, alt: '' }));
    } else if (c.type === 'resource_link' && c.uri) {
      box.append(h('p', {}, leaf(c.uri)));
    } else box.append(h('pre', { class: 'text', text: JSON.stringify(c, null, 2) }));
  }
  if (!result?.content?.length && result?.structuredContent) {
    collectIds(result.structuredContent, ids);
    box.append(tree(result.structuredContent));
  }
  // Where an id from this answer can go next: every tool that takes a field of
  // that name. Ids that were only echoed back from the call itself are skipped.
  const next = h('div', { class: 'next' });
  for (const [key, value] of ids.values()) {
    if (sent[key] === value) continue;
    const takers = S.tools.filter((t) => t.inputSchema?.properties?.[key] && t.name !== openName && !t.deprecated);
    if (!takers.length) continue;
    const links = takers.flatMap((t, i) => [i ? ' · ' : '', h('a', { href: `#${t.name}`, class: 'ref tref', text: t.name, onclick: (e) => (e.preventDefault(), openTool(t.name, { [key]: value })) })]);
    const label = [h('span', { class: 'key', text: key }), ' ', h('code', { text: value })];
    next.append(takers.length > 8 ? h('details', {}, h('summary', {}, label, ` → ${takers.length} tools take this`), h('p', {}, links)) : h('p', {}, label, ' → ', links));
  }
  if (next.children.length) box.append(h('h4', { text: 'Use it next' }), next);
  box.append(h('details', { class: 'rawresult' }, h('summary', { text: 'The raw answer' }), h('pre', { class: 'text', text: JSON.stringify(result, null, 2) })));
  return box;
}

// ---------- the tool panel ----------

function openTool(name, prefill, rawArgs) {
  const tool = byName.get(name);
  if (!tool) return;
  openName = name;
  setView('map');
  history.replaceState(null, '', `#${name}`);
  document.querySelectorAll('.tool.on').forEach((el) => el.classList.remove('on'));
  document.querySelector(`.tool[data-name="${CSS.escape(name)}"]`)?.classList.add('on');

  const eff = effectOf(tool);
  const schema = tool.inputSchema || {};
  const hasProps = Object.keys(schema.properties || {}).length > 0;
  const hasDry = Boolean(schema.properties?.dryRun);

  const jsonBox = h('textarea', { class: 'json call', rows: 4, spellcheck: 'false', readonly: true });
  const byHand = h('input', { type: 'checkbox' });
  const jsonErr = h('p', { class: 'err', hidden: true });
  const sync = () => {
    if (byHand.checked) return;
    try {
      jsonBox.value = JSON.stringify(form.get() ?? {}, null, 2);
      jsonErr.hidden = true;
    } catch (e) {
      jsonErr.textContent = e.message;
      jsonErr.hidden = false;
    }
  };
  const form = makeObject(schema, schema, sync);
  byHand.addEventListener('change', () => {
    jsonBox.readOnly = !byHand.checked;
    form.el.classList.toggle('off', byHand.checked);
    form.el.querySelectorAll('input,select,textarea,button').forEach((el) => (el.disabled = byHand.checked));
    sync();
  });

  const readArgs = () => {
    if (!byHand.checked) return form.get() ?? {};
    const v = JSON.parse(jsonBox.value || '{}');
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('The call must be a JSON object.');
    return v;
  };

  const ask = h('div', { class: 'ask', hidden: true });
  const out = h('div', { class: 'result', hidden: true });

  async function send(args, extra) {
    ask.hidden = true;
    out.hidden = false;
    out.className = 'result waiting';
    const label = args.dryRun === true && hasDry ? 'Asking the price' : `Running ${name}`;
    const started = Date.now();
    const status = h('p', { class: 'status', text: `${label}…` });
    out.replaceChildren(status);
    const tick = setInterval(() => (status.textContent = `${label}… ${Math.round((Date.now() - started) / 1000)}s`), 1000);
    const r = await api('/api/call', { name, args, ...extra }).catch((e) => ({ ok: false, error: `Could not reach the local app: ${e.message}` }));
    clearInterval(tick);
    if (!r.ok) {
      out.className = 'result bad';
      out.replaceChildren(h('p', { class: 'status', text: r.error || 'The call failed.' }));
      if (r.signIn) out.append(h('button', { class: 'primary', text: 'Sign in to PlayMCP', onclick: signIn }));
      if (r.rpc) out.append(h('pre', { class: 'text', text: JSON.stringify(r.rpc, null, 2) }));
      return;
    }
    const failed = r.result?.isError;
    out.className = `result ${failed ? 'bad' : 'good'}`;
    out.replaceChildren(h('p', { class: 'status', text: `${failed ? 'PlayMCP said no' : 'Done'} · ${(r.ms / 1000).toFixed(1)}s` }), renderResult(r.result, args));
  }

  function run(dry) {
    let args;
    try {
      args = readArgs();
    } catch (e) {
      out.hidden = false;
      out.className = 'result bad';
      out.replaceChildren(h('p', { class: 'status', text: e.message }));
      return;
    }
    if (dry) args = { ...args, dryRun: true };
    const level = gateLevel(tool, args);
    if (level === 'free') return send(args);
    const sentence = { cr: 'This spends credits from your PlayMCP balance.', ch: 'This changes your account or a project.', pub: 'This posts publicly, where other people will see it.', unk: 'This tool is new and not classified yet, so treat it as if it posts publicly.' }[eff.cls];
    if (level === 'confirm') {
      ask.replaceChildren(h('p', { text: sentence }), h('button', { class: 'primary', text: `Yes, run ${name}`, onclick: () => send(args, { confirm: true }) }), h('button', { class: 'quiet', text: 'Cancel', onclick: () => (ask.hidden = true) }));
    } else {
      const typed = h('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: name });
      const go = h('button', { class: 'primary', text: 'Run it', disabled: true, onclick: () => send(args, { typed: typed.value }) });
      typed.addEventListener('input', () => (go.disabled = typed.value !== name));
      ask.replaceChildren(h('p', { text: `${sentence} Type ${name} to run it.` }), typed, go, h('button', { class: 'quiet', text: 'Cancel', onclick: () => (ask.hidden = true) }));
    }
    ask.hidden = false;
    ask.querySelector('input,button')?.focus();
  }

  $('#panel').replaceChildren(...[
    h('div', { class: `phead ${eff.cls}` },
      h('h2', { text: name }),
      h('p', { class: 'effect' }, eff.word, tool.audience ? ` · for ${tool.audience}` : '', tool.deprecated ? ' · old name, still works' : '', tool.isNew ? ' · new on the server' : ''),
      h('button', { class: 'quiet close', text: 'close', onclick: closeTool }),
    ),
    tool.plain ? h('p', { class: 'plain', text: tool.plain }) : null,
    tool.effectsNote ? h('p', { class: 'fnote', text: tool.effectsNote }) : null,
    h('details', { class: 'full', open: !tool.plain }, h('summary', { text: "PlayMCP's own description" }), describe(tool.description)),
    h('h3', { text: hasProps ? 'Options' : 'Takes no options' }),
    hasProps ? form.el : null,
    h('details', { class: 'calljson' },
      h('summary', { text: 'The exact call' }),
      jsonBox, jsonErr,
      h('label', { class: 'byhand' }, byHand, ' Edit this by hand instead of using the form (reaches anything the server accepts)'),
    ),
    h('div', { class: 'actions' },
      hasDry ? h('button', { text: 'Check the cost', title: 'Asks PlayMCP what this would cost. Nothing runs and nothing is charged.', onclick: () => run(true) }) : null,
      h('button', { class: 'primary', text: `Run ${name}`, onclick: () => run(false) }),
      S.signedIn ? null : h('span', { class: 'fnote', text: 'Running needs sign-in.' }),
    ),
    ask,
    out,
  ].filter(Boolean));
  if (rawArgs) {
    byHand.checked = true;
    byHand.dispatchEvent(new Event('change'));
    jsonBox.value = JSON.stringify(rawArgs, null, 2);
  } else if (prefill) form.set(prefill);
  sync();
  $('#view-map').classList.add('open');
  $('#panel').scrollTop = 0;
  document.querySelector('.tool.on')?.scrollIntoView({ block: 'nearest' });
}

function closeTool() {
  openName = null;
  history.replaceState(null, '', location.pathname);
  $('#view-map').classList.remove('open');
  document.querySelectorAll('.tool.on').forEach((el) => el.classList.remove('on'));
  $('#panel').replaceChildren();
}

// ---------- the map ----------

function drawMap() {
  const q = $('#filter').value.trim().toLowerCase();
  const map = $('#map');
  map.replaceChildren();
  let shown = 0;
  S.stages.forEach((stage, i) => {
    const tools = S.tools.filter((t) => t.stage === stage.id && (!q || `${t.name} ${t.plain} ${t.description}`.toLowerCase().includes(q)));
    if (!tools.length) return;
    shown += tools.length;
    map.append(
      h('section', { class: 'stage' },
        h('h2', {}, h('span', { class: 'num', text: String(i + 1).padStart(2, '0') }), stage.label, h('span', { class: 'count', text: tools.length })),
        h('ul', {}, tools.map((t) => {
          const eff = effectOf(t);
          return h('li', {},
            h('button', { class: `tool ${eff.cls}${t.name === openName ? ' on' : ''}${t.deprecated ? ' old' : ''}`, 'data-name': t.name, onclick: () => openTool(t.name) },
              h('span', { class: 'tname', text: t.name }),
              h('span', { class: 'tplain', text: t.plain || t.description.slice(0, 140) }),
              h('span', { class: 'teff', text: eff.word + (t.audience ? ` · ${t.audience}` : '') }),
            ));
        })),
      ),
    );
  });
  if (!shown) map.append(h('p', { class: 'empty', text: `Nothing matches "${q}".` }));
  if (S.gone.length && !q) map.append(h('p', { class: 'note', text: `No longer listed by the server: ${S.gone.join(', ')}.` }));
}

function drawChrome() {
  const when = S.asOf ? new Date(/^\d{4}-\d\d-\d\d$/.test(S.asOf) ? `${S.asOf}T12:00` : S.asOf).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
  const n = S.tools.length;
  $('#source').textContent =
    S.source === 'live' ? `${n} tools, read from the server just now`
    : S.source === 'cached' ? `${n} tools, as the server listed them on ${when}`
    : `${n} tools, from the saved list of ${when}`;
  $('#sign').textContent = S.signedIn ? 'Sign out' : 'Sign in to PlayMCP';
  $('#sign').classList.toggle('primary', !S.signedIn);
  $('#refresh').hidden = !S.signedIn;
  const banner = $('#banner');
  const msg = S.liveError ? `Could not read the live tool list: ${S.liveError}`
    : !S.signedIn ? 'You are not signed in. The whole map is here to read; sign in to run tools and to pick up anything PlayMCP has added since the saved list.'
    : '';
  banner.textContent = msg;
  banner.hidden = !msg;
  const counts = {};
  for (const t of S.tools) counts[effectOf(t).cls] = (counts[effectOf(t).cls] || 0) + 1;
  $('#legend').replaceChildren(...Object.values(EFFECT).filter((e) => counts[e.cls]).map((e) => h('li', { class: e.cls }, `${counts[e.cls]} ${e.word}`)));
}

// ---------- guides ----------

function prose(text) {
  const box = h('div', { class: 'prose' });
  let para = [], list = null, code = null;
  const flush = () => {
    if (para.length) box.append(h('p', {}, linkify(para.join(' '))));
    para = [];
  };
  for (const line of text.split(/\r?\n/)) {
    if (code) {
      if (/^```/.test(line)) (box.append(h('pre', { class: 'text', text: code.join('\n') })), (code = null));
      else code.push(line);
      continue;
    }
    if (/^```/.test(line)) { flush(); list = null; code = []; continue; }
    const head = /^(#{1,4})\s+(.*)$/.exec(line);
    const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (head) { flush(); list = null; box.append(h(`h${Math.min(head[1].length + 2, 5)}`, {}, linkify(head[2]))); }
    else if (item) { flush(); if (!list) box.append((list = h('ul'))); list.append(h('li', {}, linkify(item[1]))); }
    else if (!line.trim()) { flush(); list = null; }
    else if (list && /^\s+/.test(line)) list.lastChild.append(' ', ...linkify(line.trim()));
    else { list = null; para.push(line.trim()); }
  }
  if (code) box.append(h('pre', { class: 'text', text: code.join('\n') }));
  flush();
  return box;
}

async function openGuide(name, live) {
  setView('guides');
  document.querySelectorAll('#guides button').forEach((b) => b.classList.toggle('on', b.dataset.name === name));
  const art = $('#guide');
  art.replaceChildren(h('p', { class: 'status', text: 'Reading…' }));
  let text, from;
  if (live) {
    const r = await api('/api/call', { name: 'guide', args: { name } });
    text = r.ok ? (r.result?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n\n') : null;
    from = r.ok ? 'read from the server just now' : r.error;
    if (!r.ok) return art.replaceChildren(h('p', { class: 'err', text: r.error }));
  } else {
    const r = await api(`/api/guide?name=${encodeURIComponent(name)}`);
    if (!r.ok) return openGuide(name, true); // no saved copy: ask the server
    text = r.text;
    from = 'saved copy';
  }
  art.replaceChildren(
    h('header', {}, h('h2', { text: name }), h('p', { class: 'fnote' }, from, ' · ', live ? null : h('a', { href: '#', text: 'read it from the server now', onclick: (e) => (e.preventDefault(), openGuide(name, true)) }))),
    prose(text),
  );
  art.scrollTop = 0;
}

function drawGuides() {
  $('#guides').replaceChildren(...S.guides.map((g) => h('li', {}, h('button', { class: 'quiet', 'data-name': g, text: g, onclick: () => openGuide(g) }))));
}

// ---------- activity ----------

async function drawActivity() {
  const r = await api('/api/activity');
  const table = $('#activity');
  if (!r.calls?.length) return table.replaceChildren(h('caption', { text: 'Nothing yet.' }));
  table.replaceChildren(
    h('thead', {}, h('tr', {}, ['when', 'tool', 'options', 'result', 'took'].map((t) => h('th', { text: t })))),
    h('tbody', {}, r.calls.map((c) => {
      const tool = byName.get(c.name);
      // Reopening a past call never carries over fields that must be your own fresh words.
      const args = Object.fromEntries(Object.entries(c.args || {}).filter(([k]) => !WORDS.test(tool?.inputSchema?.properties?.[k]?.description || '')));
      return h('tr', { class: c.ok ? '' : 'bad' },
        h('td', { text: new Date(c.t).toLocaleString() }),
        h('td', {}, tool ? h('a', { href: `#${c.name}`, class: 'ref tref', text: c.name, onclick: (e) => (e.preventDefault(), openTool(c.name, null, args)) }) : c.name),
        h('td', {}, h('code', { text: JSON.stringify(c.args).slice(0, 160) })),
        h('td', { text: c.ok ? 'ok' : c.error || 'failed' }),
        h('td', { text: `${(c.ms / 1000).toFixed(1)}s` }),
      );
    })),
  );
}

// ---------- views, sign-in, start ----------

function setView(view) {
  document.querySelectorAll('.views button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  for (const v of ['map', 'guides', 'activity']) $(`#view-${v}`).hidden = v !== view;
  if (view === 'activity') drawActivity();
}

async function signIn() {
  const r = await api('/api/login', {});
  if (r.ok) location.href = r.url;
  else {
    $('#banner').textContent = `Could not start the sign-in: ${r.error}`;
    $('#banner').hidden = false;
  }
}

async function load() {
  S = await api('/api/state');
  byName = new Map(S.tools.map((t) => [t.name, t]));
  drawChrome();
  drawMap();
  drawGuides();
}

$('#sign').addEventListener('click', async () => {
  if (!S.signedIn) return signIn();
  await api('/api/logout', {});
  await load();
});
$('#refresh').addEventListener('click', async () => {
  $('#refresh').disabled = true;
  await api('/api/refresh', {});
  await load();
  $('#refresh').disabled = false;
  if (openName) openTool(openName);
});
$('#filter').addEventListener('input', drawMap);
document.querySelectorAll('.views button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) (e.preventDefault(), setView('map'), $('#filter').focus());
});

drawTray();
await load();
const wanted = decodeURIComponent(location.hash.slice(1));
if (byName.has(wanted)) openTool(wanted);
