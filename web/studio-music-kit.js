// The parts of the music editor that are plain sums: no screen, no sound card.
// Kept apart so they can be tested on their own.

// ---------- a line of points over time (loudness, left-right) ----------

export function valueAt(points, t, base) {
  if (!points || !points.length) return base;
  if (t <= points[0].t) return points[0].v;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (t <= b.t) return b.t === a.t ? b.v : a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
  }
  return points[points.length - 1].v;
}

// ---------- the song's own beat as a ruler ----------

// Where a moment falls, counted in beats. The beat list drifts like the drummer did.
export function beatPos(beats, t) {
  if (!beats || beats.length < 2) return t * 2;
  let i = 0;
  let b = beats.length - 1;
  while (i < b) {
    const m = (i + b + 1) >> 1;
    if (beats[m] <= t) i = m;
    else b = m - 1;
  }
  i = Math.max(0, Math.min(beats.length - 2, i));
  return i + (t - beats[i]) / (beats[i + 1] - beats[i]);
}
export function timeOfBeat(beats, pos) {
  const i = Math.max(0, Math.min(beats.length - 2, Math.floor(pos)));
  return beats[i] + (pos - i) * (beats[i + 1] - beats[i]);
}

// Pull notes toward the grid. div: steps per beat. strength 0..1: how far each note travels.
// swing 0..0.5: every second step is played that much late, which is what makes a beat lilt.
export function fixTiming(notes, beats, div, strength = 1, swing = 0) {
  if (!beats || beats.length < 2 || !div) return 0;
  let moved = 0;
  for (const n of notes) {
    const k = Math.round(beatPos(beats, n.t) * div);
    const target = timeOfBeat(beats, (k + (((k % 2) + 2) % 2 ? swing : 0)) / div);
    const t = Math.max(0, n.t + (target - n.t) * strength);
    if (Math.abs(t - n.t) > 1e-4) moved++;
    n.t = t;
  }
  return moved;
}

// ---------- putting the song's sections in a new order ----------

// The song as back-to-back stretches: its named sections, plus any gap before, between or after them.
export function stretches(duration, sections) {
  const out = [];
  let at = 0;
  for (const s of [...(sections || [])].sort((a, b) => a.t0 - b.t0)) {
    if (s.t1 <= s.t0 || s.t0 >= duration) continue;
    if (s.t0 > at + 0.02) out.push({ t0: at, t1: s.t0, sec: null });
    out.push({ t0: Math.max(at, s.t0), t1: Math.min(duration, s.t1), sec: s });
    at = Math.min(duration, s.t1);
  }
  if (duration > at + 0.02) out.push({ t0: at, t1: duration, sec: null });
  return out;
}

// state: { duration, beats, sections, energy, lanes: [{ clips, notes, auto }] }
// order: which stretch plays in each slot, by index into stretches(). A stretch may repeat or be left out.
export function rearrange(state, order) {
  const segs = stretches(state.duration, state.sections);
  const next = { duration: 0, beats: [], sections: [], energy: [], lanes: state.lanes.map((l) => ({ clips: l.clips ? [] : null, notes: l.notes ? [] : null, auto: l.auto ? Object.fromEntries(Object.keys(l.auto).map((k) => [k, []])) : null })) };
  let T = 0;
  for (const idx of order) {
    const g = segs[idx];
    if (!g) continue;
    const L = g.t1 - g.t0;
    const sh = T - g.t0;
    const inside = (t) => t >= g.t0 - 1e-6 && t < g.t1 - 1e-6;
    for (const b of state.beats || []) if (inside(b)) next.beats.push(b + sh);
    for (const e of state.energy || []) if (inside(e.t)) next.energy.push({ ...e, t: e.t + sh });
    if (g.sec) next.sections.push({ ...g.sec, t0: T, t1: T + L });
    state.lanes.forEach((l, i) => {
      const o = next.lanes[i];
      if (l.notes) for (const n of l.notes) if (inside(n.t)) o.notes.push({ ...n, t: n.t + sh, d: Math.min(n.d, Math.max(0.03, g.t1 - n.t)) });
      if (l.clips) {
        for (const c of l.clips) {
          const a = Math.max(c.t, g.t0);
          const b = Math.min(c.t + c.d, g.t1);
          if (b - a < 0.01) continue;
          o.clips.push({ ...c, t: a + sh, off: c.off + (a - c.t), d: b - a, fi: a > c.t ? 0 : c.fi || 0, fo: b < c.t + c.d ? 0 : c.fo || 0 });
        }
      }
      if (l.auto) {
        for (const [k, pts] of Object.entries(l.auto)) {
          if (!pts?.length) continue;
          const base = k === 'pan' ? 0 : 1;
          o.auto[k].push({ t: T, v: valueAt(pts, g.t0, base) });
          for (const p of pts) if (p.t > g.t0 && p.t < g.t1) o.auto[k].push({ t: p.t + sh, v: p.v });
          o.auto[k].push({ t: T + L - 0.001, v: valueAt(pts, g.t1 - 0.001, base) });
        }
      }
    });
    T += L;
  }
  next.duration = T;
  return next;
}

// ---------- notes as a standard midi file ----------

const vlq = (n) => {
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
};
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const text = (s) => [...new TextEncoder().encode(s)];

// parts: [{ name, isDrum, notes: [{t, d, p, v}] }]. Times are turned into beats along the
// song's own beat list, so the notes sit on the bar lines of whatever opens the file.
export function midiFile(parts, beats, bpm) {
  const PPQ = 480;
  const tick = (t) => Math.max(0, Math.round((beatPos(beats, t) - Math.min(0, beatPos(beats, 0))) * PPQ));
  const chunk = (id, body) => [...text(id), ...u32(body.length), ...body];
  const us = Math.round(60000000 / (bpm || 120));
  const tracks = [chunk('MTrk', [0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xff, 0x2f, 0])];
  let ch = 0;
  for (const part of parts) {
    let c = 9;
    if (!part.isDrum) {
      if (ch % 16 === 9) ch++;
      c = ch++ % 16;
    }
    const ev = [];
    for (const n of part.notes) {
      const a = tick(n.t);
      const b = Math.max(a + 1, tick(n.t + n.d));
      const p = Math.max(0, Math.min(127, Math.round(n.p)));
      ev.push([a, 1, 0x90 | c, p, Math.max(1, Math.min(127, Math.round(n.v ?? 100)))], [b, 0, 0x80 | c, p, 0]);
    }
    ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const name = text(part.name || 'part');
    const body = [0, 0xff, 0x03, ...vlq(name.length), ...name];
    let last = 0;
    for (const [t, , st, p, v] of ev) {
      body.push(...vlq(t - last), st, p, v);
      last = t;
    }
    body.push(0, 0xff, 0x2f, 0);
    tracks.push(chunk('MTrk', body));
  }
  return new Uint8Array([...text('MThd'), ...u32(6), 0, 1, (tracks.length >> 8) & 255, tracks.length & 255, (PPQ >> 8) & 255, PPQ & 255, ...tracks.flat()]);
}

// ---------- the drum grid ----------

export const DRUMS = [
  [49, 'crash'],
  [51, 'ride'],
  [46, 'open hat'],
  [42, 'hat'],
  [39, 'clap'],
  [50, 'high tom'],
  [47, 'mid tom'],
  [43, 'low tom'],
  [38, 'snare'],
  [36, 'kick'],
];
const DRUM_NAME = new Map(DRUMS);
export const drumName = (p) => DRUM_NAME.get(p) || `drum ${p}`;
// the rows a drum part shows: the usual kit, then anything else the part already plays
export function drumRows(notes) {
  const rows = DRUMS.map((d) => d[0]);
  const extra = [...new Set((notes || []).map((n) => n.p))].filter((p) => !DRUM_NAME.has(p)).sort((a, b) => b - a);
  return [...rows, ...extra];
}

// ---------- typing notes on the computer keyboard ----------

// the two rows a piano player expects: a s d f g h j k are the white keys, w e t y u the black ones
export const TYPED = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14 };
export const TYPED_DRUMS = { a: 36, s: 38, d: 42, f: 46, g: 39, h: 43, j: 47, k: 50, l: 49 };

// ---------- keeping your own recordings between visits ----------

const DB = 'playmcp-studio';
function db() {
  return new Promise((ok, bad) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('takes');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });
}
export async function putTake(key, blob) {
  const d = await db();
  return new Promise((ok, bad) => {
    const tx = d.transaction('takes', 'readwrite');
    tx.objectStore('takes').put(blob, key);
    tx.oncomplete = () => ok();
    tx.onerror = () => bad(tx.error);
  });
}
export async function getTake(key) {
  const d = await db();
  return new Promise((ok, bad) => {
    const r = d.transaction('takes').objectStore('takes').get(key);
    r.onsuccess = () => ok(r.result || null);
    r.onerror = () => bad(r.error);
  });
}

// ---------- several files as one zip (stored, not squeezed: sound files do not squeeze) ----------

let crcTable = null;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
// files: [{ name, bytes: Uint8Array }]. Returns the pieces of the zip, in order, ready for a Blob.
export function zipStore(files) {
  const parts = [];
  const central = [];
  let at = 0;
  const head = (sig, f, crc, extra) => {
    const name = new TextEncoder().encode(f.name);
    const b = new DataView(new ArrayBuffer((sig === 0x04034b50 ? 30 : 46) + name.length));
    let o = 0;
    const u16 = (v) => (b.setUint16(o, v, true), (o += 2));
    const u32 = (v) => (b.setUint32(o, v, true), (o += 4));
    u32(sig);
    if (sig !== 0x04034b50) u16(20);
    u16(20), u16(0x0800), u16(0), u16(0), u16(0x21);
    u32(crc), u32(f.bytes.length), u32(f.bytes.length);
    u16(name.length), u16(0);
    if (sig !== 0x04034b50) u16(0), u16(0), u16(0), u32(0), u32(extra);
    new Uint8Array(b.buffer).set(name, o);
    return new Uint8Array(b.buffer);
  };
  for (const f of files) {
    const crc = crc32(f.bytes);
    const local = head(0x04034b50, f, crc);
    central.push(head(0x02014b50, f, crc, at));
    parts.push(local, f.bytes);
    at += local.length + f.bytes.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  return [...parts, ...central, new Uint8Array(end.buffer)];
}
