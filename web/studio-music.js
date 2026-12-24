// The music editor. It reads PlayMCP's own song analysis and shows the song the
// way an arranger does: the real recording of each instrument as a wave, the
// game's notes and every transcribed part as notes you can move by hand, and one
// set of play controls that stays put on the screen.
import { icon } from '/studio-icons.js';
import { valueAt, fixTiming, stretches, rearrange, midiFile, zipStore, drumRows, drumName, TYPED, TYPED_DRUMS, putTake, getTake } from '/studio-music-kit.js';

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  return el;
};

const STEM_COLOR = { drums: '#d8a850', bass: '#6aa3d8', vocals: '#d9809a', guitar: '#86bd7c', piano: '#a493d6', other: '#8d98a3' };
const PART_COLORS = ['#d99466', '#62b8b0', '#c58bd0', '#a9bd6a', '#7aa6d6', '#d6b35e', '#d48aa8', '#6dba97', '#b3a7d9', '#d88585'];
const SOUNDS = ['soft', 'bright', 'hollow', 'pure', 'pluck'];
const WAVE = { soft: 'triangle', bright: 'sawtooth', hollow: 'square', pure: 'sine', pluck: 'triangle' };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const pitchName = (p) => NAMES[((p % 12) + 12) % 12] + (Math.floor(p / 12) - 1);
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}.${Math.floor((t % 1) * 10)}`;
const KEYW = 38; // piano keys, at the right edge of the note grid's left column
const LH = 56; // height of one lane
const PEAKS = 100; // wave points kept per second
const MIX = { vol: 0.85, pan: 0, lo: 0, mid: 0, hi: 0, echo: 0, room: 0 }; // what every lane's sound controls start at
const KEPT = ['vol', 'pan', 'lo', 'mid', 'hi', 'echo', 'room', 'mute', 'hear', 'sound', 'clips', 'inst', 'auto'];
let copied = []; // notes on the clipboard, shared between parts

function ink() {
  const s = getComputedStyle(document.documentElement);
  const v = (n) => s.getPropertyValue(n).trim();
  return { bg: v('--bg'), bg2: v('--bg2'), bg3: v('--bg3'), line: v('--line'), bar: v('--line2'), text: v('--text'), dim: v('--dim'), red: v('--red'), key: v('--key'), keyb: v('--keyb') };
}

// Which key the song is in, worked out from the notes the analysis heard.
const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function guessKey(lanes) {
  const hist = new Array(12).fill(0);
  for (const l of lanes) if (l.kind === 'part' && !l.isDrum) for (const n of l.notes) hist[((n.p % 12) + 12) % 12] += n.d;
  if (!hist.some(Boolean)) return null;
  const corr = (prof, tonic) => {
    const mh = hist.reduce((a, b) => a + b) / 12;
    const mp = prof.reduce((a, b) => a + b) / 12;
    let num = 0;
    let dh = 0;
    let dp = 0;
    for (let i = 0; i < 12; i++) {
      const x = hist[(i + tonic) % 12] - mh;
      const y = prof[i] - mp;
      num += x * y;
      dh += x * x;
      dp += y * y;
    }
    return num / Math.sqrt(dh * dp || 1);
  };
  let best = null;
  for (let t = 0; t < 12; t++) {
    for (const minor of [false, true]) {
      const c = corr(minor ? MIN : MAJ, t);
      if (!best || c > best.c) best = { c, tonic: t, minor };
    }
  }
  const steps = best.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  return { tonic: best.tonic, minor: best.minor, name: `${NAMES[best.tonic]} ${best.minor ? 'minor' : 'major'}`, set: new Set(steps.map((s) => (s + best.tonic) % 12)) };
}

// Turn the analysis into the editor's own shape. Nothing is dropped: the game's
// notes are a lane, each separated recording is a lane, each transcribed part is a lane.
export function songFromAnalysis(a, id, title, stemUrl) {
  const lanes = [];
  const game = a.songLayer?.events;
  const stemOfTrack = new Map();
  for (const tr of a.midi?.tracks || []) {
    const count = {};
    for (const n of tr.notes || []) if (n.stem) count[n.stem] = (count[n.stem] || 0) + 1;
    stemOfTrack.set(tr.idx, Object.keys(count).sort((x, y) => count[y] - count[x])[0] || (tr.isDrum ? 'drums' : 'other'));
  }
  if (Array.isArray(game) && game.length) {
    lanes.push({ kind: 'game', name: 'the game', icon: 'game', color: '#e5261f', sound: 'pluck', notes: game.map((e) => ({ t: e.t, d: e.d, p: e.p, v: e.v ?? 100, kind: e.kind, stem: stemOfTrack.get(e.track) || 'other' })) });
  }
  const stems = stemUrl ? (Array.isArray(a.stems) ? a.stems : Object.keys(a.stems || {})) : [];
  for (const s of stems) {
    if (typeof s === 'string') lanes.push({ kind: 'stem', name: s, icon: STEM_COLOR[s] ? s : 'other', color: STEM_COLOR[s] || '#8d98a3', url: stemUrl(s) });
  }
  (a.midi?.tracks || []).forEach((tr, i) => {
    lanes.push({ kind: 'part', name: tr.name, icon: tr.isDrum ? 'drums' : 'part', color: PART_COLORS[i % PART_COLORS.length], isDrum: Boolean(tr.isDrum), sound: SOUNDS[i % 4], stem: stemOfTrack.get(tr.idx), notes: (tr.notes || []).map((n) => ({ t: n.t, d: n.d, p: n.p, v: n.v ?? 100, ...(n.stem ? { stem: n.stem } : {}) })) });
  });
  const real = lanes.some((l) => l.kind === 'stem');
  for (const l of lanes) {
    Object.assign(l, MIX, { vol: l.kind === 'stem' ? 0.85 : 0.6, mute: false, solo: false });
    // with the real recording present, only the game's notes sound on top of it
    l.hear = l.kind === 'game' || (l.kind === 'part' && !real);
    l.notes?.sort((x, y) => x.t - y.t);
  }
  return { id, title, duration: a.duration, bpm: a.bpm, beats: a.beats || [], sections: a.sections || [], energy: a.energyArc || [], lanes, key: guessKey(lanes), grid: { bpm: a.bpm, beat: a.beat, bar: a.bar, beat0: a.firstBeat } };
}

const firstAt = (notes, t) => {
  let a = 0;
  let b = notes.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (notes[m].t < t) a = m + 1;
    else b = m;
  }
  return a;
};

// ---------- the sound path, the same for playing live and for saving a file ----------
// each lane: its pieces and notes -> bass / middle / treble -> left-right -> loudness -> out,
// with a share sent to an echo and to one shared room.

function buildGraph(ac, song) {
  const comp = ac.createDynamicsCompressor();
  const master = ac.createGain();
  master.connect(comp).connect(ac.destination);
  const meter = ac.createAnalyser();
  meter.fftSize = 512;
  master.connect(meter);
  const room = ac.createConvolver();
  const len = Math.floor(ac.sampleRate * 2.2);
  const ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  }
  room.buffer = ir;
  room.connect(master);
  const noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  const band = (type, freq) => {
    const f = ac.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    return f;
  };
  const chan = () => {
    const c = { inp: ac.createGain(), lo: band('lowshelf', 180), mid: band('peaking', 1100), hi: band('highshelf', 4500), pan: ac.createStereoPanner(), av: ac.createGain(), out: ac.createGain(), an: ac.createAnalyser(), echo: ac.createGain(), delay: ac.createDelay(1.5), fb: ac.createGain(), room: ac.createGain() };
    c.mid.Q.value = 0.8;
    c.an.fftSize = 512;
    c.fb.gain.value = 0.35;
    c.echo.gain.value = 0;
    c.room.gain.value = 0;
    c.delay.delayTime.value = Math.min(1.4, (60 / (song.bpm || 100)) * 0.75);
    c.inp.connect(c.lo).connect(c.mid).connect(c.hi).connect(c.pan).connect(c.av).connect(c.out).connect(master);
    c.out.connect(c.an);
    c.out.connect(c.echo).connect(c.delay).connect(master);
    c.delay.connect(c.fb).connect(c.delay);
    c.out.connect(c.room).connect(room);
    return c;
  };
  const click = ac.createGain();
  click.gain.value = 0.45;
  click.connect(ac.destination);
  return { ac, master, meter, noise, click, chan, ch: song.lanes.map(chan) };
}

function applyMix(Gr, song, heard, masterVol, instant) {
  const t = Gr.ac.currentTime;
  const set = (param, v) => (instant ? (param.value = v) : param.setTargetAtTime(v, t, 0.012));
  song.lanes.forEach((l, i) => {
    const c = Gr.ch[i];
    const on = heard(l) && (l.kind === 'stem' || l.hear);
    set(c.out.gain, on ? l.vol * (l.kind === 'stem' ? 1 : 0.45) : 0);
    if (!l.auto?.pan?.length) set(c.pan.pan, l.pan || 0);
    set(c.lo.gain, l.lo || 0);
    set(c.mid.gain, l.mid || 0);
    set(c.hi.gain, l.hi || 0);
    set(c.echo.gain, l.echo || 0);
    set(c.room.gain, l.room || 0);
  });
  set(Gr.master.gain, masterVol);
}

// The loudness and left-right lines. They are laid out ahead of time from `pos`, so they stay smooth.
function runLines(Gr, song, pos, startAt, rate, ahead) {
  song.lanes.forEach((l, i) => {
    const c = Gr.ch[i];
    if (!c) return;
    for (const [key, param, base] of [['vol', c.av.gain, 1], ['pan', c.pan.pan, l.pan || 0]]) {
      const pts = l.auto?.[key];
      param.cancelScheduledValues(0);
      param.setValueAtTime(valueAt(pts, pos, base), startAt);
      if (ahead && pts?.length) for (const pt of pts) if (pt.t > pos) param.linearRampToValueAtTime(pt.v, startAt + (pt.t - pos) / rate);
    }
  });
}

const TOMS = { 41: 80, 43: 100, 45: 120, 47: 145, 48: 170, 50: 200 };
function drumHit(Gr, out, p, when, vel) {
  const ac = Gr.ac;
  const g = ac.createGain();
  g.connect(out);
  if (p <= 36 || TOMS[p]) {
    const o = ac.createOscillator();
    o.frequency.setValueAtTime(TOMS[p] ? TOMS[p] * 1.7 : 130, when);
    o.frequency.exponentialRampToValueAtTime(TOMS[p] || 45, when + 0.12);
    g.gain.setValueAtTime(vel * (TOMS[p] ? 1.1 : 1.6), when);
    g.gain.exponentialRampToValueAtTime(0.001, when + (TOMS[p] ? 0.3 : 0.22));
    o.connect(g);
    o.start(when);
    o.stop(when + 0.33);
    return;
  }
  const src = ac.createBufferSource();
  src.buffer = Gr.noise;
  const f = ac.createBiquadFilter();
  const snare = p === 38 || p === 40 || p === 39;
  f.type = snare ? 'bandpass' : 'highpass';
  f.frequency.value = p === 39 ? 1200 : snare ? 1800 : 7000;
  const len = snare ? 0.16 : p >= 49 ? 0.5 : p === 46 ? 0.28 : 0.05;
  g.gain.setValueAtTime(vel * (snare ? 1 : 0.5), when);
  g.gain.exponentialRampToValueAtTime(0.001, when + len);
  src.connect(f).connect(g);
  src.start(when);
  src.stop(when + len + 0.02);
}

function voice(Gr, l, li, n, when, len) {
  const ac = Gr.ac;
  const vel = (n.v ?? 100) / 127;
  if (l.instBuf) {
    // one recorded note of the picked library instrument, shifted to the pitch asked for
    const src = ac.createBufferSource();
    src.buffer = l.instBuf;
    src.playbackRate.value = l.isDrum ? 1 : 2 ** ((n.p - (l.inst.midi ?? 60)) / 12);
    const sg = ac.createGain();
    const hold = Math.max(0.12, len);
    sg.gain.setValueAtTime(0.0001, when);
    sg.gain.linearRampToValueAtTime(vel * 0.9, when + 0.005);
    sg.gain.setTargetAtTime(0.0001, when + hold, 0.07);
    src.connect(sg).connect(Gr.ch[li].inp);
    src.start(when);
    src.stop(when + hold + 0.5);
    return;
  }
  if (l.isDrum) return drumHit(Gr, Gr.ch[li].inp, n.p, when, vel);
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = WAVE[l.sound] || 'triangle';
  o.frequency.value = 440 * 2 ** ((n.p - 69) / 12);
  const peak = vel * (o.type === 'sawtooth' || o.type === 'square' ? 0.35 : 0.7);
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(peak, when + 0.008);
  if (l.sound === 'pluck') g.gain.exponentialRampToValueAtTime(0.001, when + Math.max(0.25, len));
  else {
    g.gain.setTargetAtTime(peak * 0.6, when + 0.02, 0.08);
    g.gain.setTargetAtTime(0.0001, when + len, 0.03);
  }
  o.connect(g).connect(Gr.ch[li].inp);
  o.start(when);
  o.stop(when + Math.max(0.3, len) + 0.25);
}

// A note that sounds for as long as a key is held. Returns the way to let go of it.
function holdVoice(Gr, l, li, p, vel) {
  const ac = Gr.ac;
  const now = ac.currentTime + 0.003;
  if (l.isDrum) {
    voice(Gr, l, li, { p, v: vel }, now, 0.2);
    return () => {};
  }
  const g = ac.createGain();
  g.connect(Gr.ch[li].inp);
  const v = vel / 127;
  let src;
  g.gain.setValueAtTime(0.0001, now);
  if (l.instBuf) {
    src = ac.createBufferSource();
    src.buffer = l.instBuf;
    src.playbackRate.value = 2 ** ((p - (l.inst.midi ?? 60)) / 12);
    g.gain.linearRampToValueAtTime(v * 0.9, now + 0.005);
  } else {
    src = ac.createOscillator();
    src.type = WAVE[l.sound] || 'triangle';
    src.frequency.value = 440 * 2 ** ((p - 69) / 12);
    const peak = v * (src.type === 'sawtooth' || src.type === 'square' ? 0.35 : 0.7);
    g.gain.exponentialRampToValueAtTime(peak, now + 0.008);
    if (l.sound === 'pluck') g.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
    else g.gain.setTargetAtTime(peak * 0.6, now + 0.02, 0.08);
  }
  src.connect(g);
  src.start(now);
  return () => {
    const t = ac.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setTargetAtTime(0.0001, t, 0.04);
    src.stop(t + 0.4);
  };
}

function tickSound(Gr, when, strong) {
  const o = Gr.ac.createOscillator();
  const g = Gr.ac.createGain();
  o.frequency.value = strong ? 1650 : 1100;
  g.gain.setValueAtTime(strong ? 1 : 0.6, when);
  g.gain.exponentialRampToValueAtTime(0.001, when + 0.045);
  o.connect(g).connect(Gr.click);
  o.start(when);
  o.stop(when + 0.06);
}

// Every piece of a recording that still has sound left after `pos`, started at the right moment.
function playClips(Gr, l, li, pos, startAt, rate, sink) {
  if (!l.buf || !l.clips) return;
  const ac = Gr.ac;
  const at = (t) => startAt + (t - pos) / rate;
  for (const c of l.clips) {
    const end = c.t + c.d;
    if (end <= pos + 0.001) continue;
    const from = Math.max(c.t, pos);
    const when = at(from);
    const gv = c.gain ?? 1;
    const fi = Math.min(c.fi || 0, c.d / 2);
    const fo = Math.min(c.fo || 0, c.d / 2);
    const src = ac.createBufferSource();
    src.buffer = l.buf;
    src.playbackRate.value = rate;
    const g = ac.createGain();
    let v0 = gv;
    if (fi > 0 && from < c.t + fi) v0 = (gv * (from - c.t)) / fi;
    if (fo > 0 && from > end - fo) v0 = Math.min(v0, (gv * (end - from)) / fo);
    g.gain.setValueAtTime(v0, when);
    if (fi > 0 && from < c.t + fi) g.gain.linearRampToValueAtTime(gv, at(c.t + fi));
    if (fo > 0) {
      if (from < end - fo) g.gain.setValueAtTime(gv, at(end - fo));
      g.gain.linearRampToValueAtTime(0, at(end));
    }
    src.connect(g).connect(Gr.ch[li].inp);
    src.start(when, Math.max(0, c.off + (from - c.t)), end - from);
    sink?.push(src);
  }
}

function wavBlob(buf) {
  const ch = Math.min(2, buf.numberOfChannels);
  const n = buf.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  out.setUint32(4, 36 + n * ch * 2, true);
  str(8, 'WAVEfmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, ch, true);
  out.setUint32(24, buf.sampleRate, true);
  out.setUint32(28, buf.sampleRate * ch * 2, true);
  out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, n * ch * 2, true);
  const data = [];
  for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

// ---------- the player: one per song, kept while you move around the screen ----------

export function createPlayer(song, urlOf) {
  const KEY = `music2:${song.id}`;
  const base = song.lanes.length;
  const fresh = JSON.stringify(song.lanes.map((l) => l.notes || null));
  const timeOf = () => ({ duration: song.duration, beats: song.beats, sections: song.sections, energy: song.energy });
  const freshTime = JSON.stringify(timeOf());
  let arranged = false;
  const userLane = (s, i) => {
    const l = { ...MIX, kind: 'part', user: true, icon: 'part', color: PART_COLORS[(i + 3) % PART_COLORS.length], sound: 'pluck', mute: false, solo: false, hear: true, vol: 0.6, notes: [], ...s };
    if (l.kind === 'stem') delete l.notes;
    return l;
  };
  try {
    // a sample song can come half-started: a few edits already made, so a new person sees what the tools do
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null') || song.starter || null;
    if (saved?.lanes?.length === base) {
      song.lanes.forEach((l, i) => {
        const s = saved.lanes[i];
        for (const k of KEPT) if (s[k] !== undefined && s[k] !== null) l[k] = s[k];
        if (l.notes && Array.isArray(s.notes)) l.notes = s.notes;
      });
      (saved.extra || []).forEach((s, i) => song.lanes.push(userLane(s, i)));
      if (saved.time?.duration) {
        Object.assign(song, saved.time);
        arranged = true;
      }
    }
  } catch {}

  const P = { song, pos: 0, playing: false, rate: 1, loop: null, master: 0.8, click: false, rec: null, recMode: 'mic', recError: null, target: 0, midiNames: [], loaded: 0, wanted: song.lanes.filter((l) => l.kind === 'stem').length, failed: 0 };
  const subs = new Set();
  const emit = (what) => subs.forEach((fn) => fn(what));
  let ctx = null;
  let Gr = null;
  let live = [];
  let startCtx = 0;
  let startPos = 0;
  let sched = 0;
  let timer = null;
  let raf = 0;
  let dead = false;
  const scope = new Float32Array(512);

  function audio() {
    if (ctx) return ctx;
    try {
      ctx = new AudioContext({ sampleRate: 32000 }); // keeps six full-length recordings light in memory
    } catch {
      ctx = new AudioContext();
    }
    Gr = buildGraph(ctx, song);
    applyMix(Gr, song, heard, P.master, true);
    return ctx;
  }

  const heard = (l) => (song.lanes.some((x) => x.solo) ? l.solo : !l.mute);
  const mix = () => ctx && applyMix(Gr, song, heard, P.master, false);
  const whole = (l) => [{ t: 0, off: 0, d: l.buf.duration, gain: 1, fi: 0, fo: 0 }];
  const lat = () => (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
  const held = new Map(); // keys being held down right now

  // a decoded recording, made ready to draw and to cut
  function shape(l, buf) {
    l.buf = buf;
    if (!Array.isArray(l.clips) || !l.clips.length) l.clips = whole(l);
    const n = Math.ceil(buf.duration * PEAKS);
    const per = buf.sampleRate / PEAKS;
    const peaks = new Float32Array(n);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) {
        let m = 0;
        const end = Math.min(d.length, Math.floor((i + 1) * per));
        for (let j = Math.floor(i * per); j < end; j += 4) {
          const v = d[j] < 0 ? -d[j] : d[j];
          if (v > m) m = v;
        }
        if (m > peaks[i]) peaks[i] = m;
      }
    }
    let top = 0;
    for (let i = 0; i < n; i++) if (peaks[i] > top) top = peaks[i];
    l.peaks = peaks;
    l.top = top || 1; // each wave is drawn against its own loudest moment, so a quiet instrument still shows its shape
  }

  async function loadInst(l) {
    if (!l.inst || !urlOf) return;
    audio();
    try {
      const r = await fetch(urlOf(l.inst.job, l.inst.file));
      if (!r.ok) throw new Error(String(r.status));
      l.instBuf = await ctx.decodeAudioData(await r.arrayBuffer());
      l.instMissing = false;
    } catch {
      l.instBuf = null;
      l.instMissing = true;
    }
    emit('inst');
  }

  async function loadStems() {
    audio();
    song.lanes.forEach((l) => l.inst && loadInst(l));
    for (const l of song.lanes) {
      if (l.kind !== 'stem' || dead) continue;
      try {
        let data;
        if (l.rec) {
          // one of your own recordings, kept in this browser
          const blob = await getTake(`${song.id}:${l.rec}`);
          if (!blob) throw new Error('gone');
          data = await blob.arrayBuffer();
        } else {
          const r = await fetch(l.url);
          if (!r.ok) throw new Error(String(r.status));
          data = await r.arrayBuffer();
        }
        const buf = await ctx.decodeAudioData(data);
        if (dead) return;
        shape(l, buf);
        P.loaded++;
        if (P.playing) playClips(Gr, l, song.lanes.indexOf(l), posNow(), ctx.currentTime, P.rate, live);
      } catch {
        l.missing = true;
        P.failed++;
      }
      emit('stems');
    }
  }

  // One note, right now, whatever the lane's settings: a click or a drag is always heard.
  function blip(li, n) {
    audio();
    if (ctx.state === 'suspended') ctx.resume();
    const g = Gr.ch[li].out.gain;
    g.cancelScheduledValues(ctx.currentTime);
    g.setValueAtTime(Math.max(0.3, song.lanes[li].vol * 0.45), ctx.currentTime);
    voice(Gr, song.lanes[li], li, n, ctx.currentTime + 0.005, Math.min(0.4, n.d));
    setTimeout(mix, 500);
  }

  const posNow = () => (P.playing ? startPos + (ctx.currentTime - startCtx) * P.rate : P.pos);

  function tick() {
    const now = posNow();
    const end = P.loop ? P.loop.t1 : song.duration;
    if (now >= end) return P.loop ? seek(P.loop.t0) : stop();
    const horizon = Math.min(end, now + 0.2 * P.rate);
    if (P.click || P.rec) song.beats.forEach((b, i) => b >= sched && b < horizon && tickSound(Gr, startCtx + (b - startPos) / P.rate, i % 4 === 0));
    song.lanes.forEach((l, li) => {
      if (!l.notes || !l.hear) return;
      for (let i = firstAt(l.notes, sched); i < l.notes.length && l.notes[i].t < horizon; i++) {
        const n = l.notes[i];
        voice(Gr, l, li, n, startCtx + (n.t - startPos) / P.rate, n.d / P.rate);
      }
    });
    sched = horizon;
  }

  function play(lead = 0) {
    audio();
    if (ctx.state === 'suspended') ctx.resume();
    if (P.pos >= (P.loop ? P.loop.t1 : song.duration) - 0.05) P.pos = P.loop ? P.loop.t0 : 0;
    startCtx = ctx.currentTime + 0.06 + lead;
    startPos = P.pos;
    sched = P.pos;
    P.playing = true;
    runLines(Gr, song, startPos, startCtx, P.rate, true);
    song.lanes.forEach((l, i) => l.kind === 'stem' && playClips(Gr, l, i, startPos, startCtx, P.rate, live));
    timer = setInterval(tick, 40);
    tick();
    const frame = () => {
      if (!P.playing) return;
      P.pos = Math.max(ctx.currentTime < startCtx ? startPos : 0, posNow());
      emit('tick');
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    emit('state');
  }

  function stop(keepRec) {
    if (P.playing) P.pos = Math.max(ctx.currentTime < startCtx ? startPos : 0, posNow());
    P.playing = false;
    clearInterval(timer);
    cancelAnimationFrame(raf);
    for (const s of live) {
      try {
        s.stop();
      } catch {}
    }
    live = [];
    if (ctx) runLines(Gr, song, P.pos, ctx.currentTime, 1, false);
    if (P.rec && keepRec !== true) {
      const rec = P.rec;
      for (const p of [...held.keys()]) liveOff(p);
      P.rec = null;
      if (rec.mode === 'mic') {
        rec.end = ctx.currentTime;
        Object.assign(P, rec.was);
        try {
          rec.mr.stop();
        } catch {}
        rec.stream.getTracks().forEach((t) => t.stop());
      }
    }
    emit('state');
  }

  function seek(t) {
    const was = P.playing;
    const mic = P.rec?.mode === 'mic';
    if (mic) stop(); // moving the play line ends a microphone take: its place in the song would be lost
    else if (was) stop(true);
    P.pos = Math.max(0, Math.min(song.duration, t));
    if (was && !mic) play();
    else emit('tick');
  }

  // ---------- recording: the microphone into a new lane, or played notes into the chosen part ----------

  function countIn() {
    // four clicks at the speed of the beats around the play line
    const b = song.beats;
    let step = 60 / (song.bpm || 100);
    const i = b.findIndex((x) => x >= P.pos);
    if (i > 0) step = b[i] - b[i - 1];
    else if (b.length > 1) step = b[1] - b[0];
    step = Math.max(0.2, Math.min(1.5, step));
    for (let k = 0; k < 4; k++) tickSound(Gr, ctx.currentTime + 0.06 + k * step, k === 0);
    return 4 * step;
  }

  async function record() {
    if (P.rec) return stop();
    audio();
    if (P.playing) stop();
    P.recError = null;
    if (P.recMode === 'notes') {
      if (!song.lanes[P.target]?.notes) {
        P.recError = 'choose a part with notes first, or add one';
        return emit('state');
      }
      emit('recstart');
      P.rec = { mode: 'notes', li: P.target };
    } else {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      } catch {
        P.recError = 'the microphone could not be opened';
        return emit('state');
      }
      const mr = new MediaRecorder(stream);
      const rec = { mode: 'mic', mr, stream, chunks: [], t0: 0, was: { rate: P.rate, loop: P.loop } };
      mr.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
      mr.onstart = () => (rec.t0 = ctx.currentTime);
      mr.onstop = () => keepTake(rec);
      P.rate = 1;
      P.loop = null;
      P.rec = rec;
      mr.start();
    }
    if (ctx.state === 'suspended') await ctx.resume();
    play(countIn());
    P.rec.at = startPos;
    P.rec.ctx = startCtx;
  }

  async function keepTake(rec) {
    const blob = new Blob(rec.chunks, { type: rec.mr.mimeType });
    // the part before the song started (the count-in), and the time sound takes to reach the ear, are skipped
    const skip = Math.max(0, rec.ctx - (rec.t0 || rec.ctx)) + lat();
    const n = song.lanes.filter((l) => l.rec && l.mine).length + 1;
    const i = await addTake(blob, `my take ${n}`, rec.at, skip, 'vocals', true);
    if (i >= 0) emit('take');
  }

  // a sound of your own (a take, or a file from this pc) as a new lane that cuts and mixes like the rest
  async function addTake(blob, name, at = 0, skip = 0, pic = 'other', mine = false) {
    audio();
    let buf;
    try {
      buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    } catch {
      P.recError = 'that sound could not be read';
      emit('state');
      return -1;
    }
    if (buf.duration - skip < 0.1) {
      P.recError = 'nothing was recorded';
      emit('state');
      return -1;
    }
    const id = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    let kept = true;
    try {
      await putTake(`${song.id}:${id}`, blob);
    } catch {
      kept = false;
    }
    const k = song.lanes.length - base;
    const l = userLane({ kind: 'stem', name, icon: pic, rec: id, mine, vol: 0.85 }, k);
    l.notKept = !kept;
    song.lanes.push(l);
    Gr.ch.push(Gr.chan());
    shape(l, buf);
    l.clips = [{ t: at, off: skip, d: buf.duration - skip, gain: 1, fi: 0, fo: 0 }];
    P.wanted++;
    P.loaded++;
    mix();
    save();
    emit('lanes');
    return song.lanes.length - 1;
  }

  function liveOn(li, p, v = 100) {
    const l = song.lanes[li];
    if (!l?.notes || held.has(p)) return;
    audio();
    if (ctx.state === 'suspended') ctx.resume();
    const g = Gr.ch[li].out.gain;
    g.cancelScheduledValues(ctx.currentTime);
    g.setValueAtTime(Math.max(0.3, l.vol * 0.45), ctx.currentTime);
    const taking = P.rec?.mode === 'notes' && P.playing && ctx.currentTime >= startCtx;
    held.set(p, { off: holdVoice(Gr, l, li, p, v), li, v, t: taking ? Math.max(0, posNow() - lat() * P.rate) : null });
  }
  function liveOff(p) {
    const k = held.get(p);
    if (!k) return;
    held.delete(p);
    k.off();
    if (k.t != null && P.rec) {
      const l = song.lanes[k.li];
      l.notes.push({ t: k.t, d: Math.max(0.06, posNow() - lat() * P.rate - k.t), p, v: k.v });
      l.notes.sort((a, b) => a.t - b.t);
      save();
      emit('notes');
    }
    if (!held.size) setTimeout(mix, 400);
  }

  function save() {
    try {
      const keep = (l) => ({ vol: l.vol, pan: l.pan, lo: l.lo, mid: l.mid, hi: l.hi, echo: l.echo, room: l.room, mute: l.mute, hear: l.hear, sound: l.sound, inst: l.inst || null, clips: l.clips || null, notes: l.notes || null, auto: l.auto || null });
      const own = (l) => ({ ...keep(l), name: l.name, kind: l.kind, icon: l.icon, ...(l.isDrum ? { isDrum: true } : {}), ...(l.rec ? { rec: l.rec, mine: l.mine } : {}) });
      localStorage.setItem(KEY, JSON.stringify({ lanes: song.lanes.slice(0, base).map(keep), extra: song.lanes.slice(base).filter((l) => !l.notKept).map(own), ...(arranged ? { time: timeOf() } : {}) }));
    } catch {}
  }

  // What you hear, start to end, as a sound file: same sound path, run faster than real time.
  // With `only`, just that one lane: its own file, to take into another program.
  async function render(only = null) {
    const sr = 44100;
    const oc = new OfflineAudioContext(2, Math.ceil((song.duration + 2.5) * sr), sr);
    const og = buildGraph(oc, song);
    const on = (l) => (only ? l === only : heard(l));
    const was = only?.hear;
    if (only) only.hear = true;
    applyMix(og, song, on, P.master, true);
    if (only) only.hear = was;
    runLines(og, song, 0, 0, 1, true);
    song.lanes.forEach((l, i) => {
      if (!on(l)) return;
      if (l.kind === 'stem') playClips(og, l, i, 0, 0, 1, null);
      else if (l.notes && (only || l.hear)) for (const n of l.notes) voice(og, l, i, n, n.t, n.d);
    });
    return wavBlob(await oc.startRendering());
  }
  const withNotes = () => song.lanes.filter((l) => l.notes?.length);
  const safe = (t) => String(t).replace(/[^a-z0-9 ]+/gi, ' ').trim() || 'lane';

  Object.assign(P, {
    on: (fn) => (subs.add(fn), () => subs.delete(fn)),
    emit,
    play,
    stop,
    seek,
    toggle: () => (P.playing ? stop() : play()),
    mix,
    blip,
    heard,
    save,
    loadStems,
    render,
    whole,
    // how loud a lane (or, with -1, everything) is at this instant, 0 to 1
    level(i) {
      if (!ctx || !P.playing) return 0;
      (i < 0 ? Gr.meter : Gr.ch[i].an).getFloatTimeDomainData(scope);
      let m = 0;
      for (let k = 0; k < scope.length; k++) {
        const v = scope[k] < 0 ? -scope[k] : scope[k];
        if (v > m) m = v;
      }
      return Math.min(1, m);
    },
    // give a part a library instrument (or null to go back to a plain tone)
    setInst(li, inst) {
      const l = song.lanes[li];
      l.inst = inst;
      l.instBuf = null;
      save();
      if (inst) return loadInst(l);
      emit('inst');
    },
    addPart(drums = false) {
      const n = song.lanes.length - base;
      song.lanes.push(userLane(drums ? { name: `my drums ${song.lanes.filter((l) => l.user && l.isDrum).length + 1}`, isDrum: true, icon: 'drums' } : { name: `my part ${song.lanes.filter((l) => l.user && l.notes && !l.isDrum).length + 1}` }, n));
      if (ctx) Gr.ch.push(Gr.chan());
      mix();
      save();
      emit('lanes');
      return song.lanes.length - 1;
    },
    setRate(v) {
      const was = P.playing;
      if (was) stop();
      P.rate = v;
      if (was) play();
    },
    setLoop(loop) {
      P.loop = loop;
      if (loop && (P.pos < loop.t0 || P.pos >= loop.t1)) seek(loop.t0);
      emit('state');
    },
    sectionAt: (t) => song.sections.find((s) => t >= s.t0 && t < s.t1) || null,
    // back to what the analysis heard: its notes, and each recording in one uncut piece. your own parts stay.
    reset() {
      stop();
      const notes = JSON.parse(fresh);
      Object.assign(song, JSON.parse(freshTime));
      arranged = false;
      P.loop = null;
      P.pos = Math.min(P.pos, song.duration);
      song.lanes.forEach((l, i) => {
        if (i >= base) return;
        if (notes[i]) l.notes = notes[i];
        if (l.buf) l.clips = whole(l);
        delete l.auto;
      });
      save();
      if (ctx) runLines(Gr, song, P.pos, ctx.currentTime, 1, false);
      emit('notes');
    },
    record,
    addTake,
    liveOn,
    liveOff,
    // the drawn lines changed: make the sound follow
    lines: () => ctx && (P.playing ? seek(P.pos) : runLines(Gr, song, P.pos, ctx.currentTime, 1, false)),
    // the whole song as it stands, as one string, and back again. used by undo and by moving sections.
    freeze: () => JSON.stringify({ time: timeOf(), lanes: song.lanes.map((l) => ({ clips: l.clips || null, notes: l.notes || null, auto: l.auto || null })) }),
    thaw(str) {
      stop();
      const st = JSON.parse(str);
      Object.assign(song, st.time);
      st.lanes.forEach((x, i) => {
        const l = song.lanes[i];
        if (!l) return;
        if (x.clips) l.clips = x.clips;
        if (x.notes) l.notes = x.notes;
        if (x.auto) l.auto = x.auto;
        else delete l.auto;
      });
      arranged = JSON.stringify(st.time) !== freshTime;
      P.loop = null;
      P.pos = Math.min(P.pos, song.duration);
      save();
      if (ctx) runLines(Gr, song, P.pos, ctx.currentTime, 1, false);
      emit('notes');
      emit('state');
    },
    // play the song's stretches in a new order: every lane, the beat and the section names move together
    arrange(order) {
      const now = JSON.parse(P.freeze());
      const next = rearrange({ ...now.time, lanes: now.lanes }, order);
      P.thaw(JSON.stringify({ time: { duration: next.duration, beats: next.beats, sections: next.sections, energy: next.energy }, lanes: next.lanes }));
    },
    get arranged() {
      return arranged;
    },
    midi: () => new Blob([midiFile(withNotes(), song.beats, song.bpm)], { type: 'audio/midi' }),
    hasNotes: () => withNotes().length > 0,
    // every lane you can hear as its own sound file, plus the notes, in one zip
    async lanesZip(say) {
      const used = song.lanes.filter((l) => heard(l) && (l.kind === 'stem' ? l.buf && l.clips?.length : l.hear && l.notes?.length));
      const files = [];
      for (const [k, l] of used.entries()) {
        say?.(`${k + 1} of ${used.length}`);
        files.push({ name: `${String(k + 1).padStart(2, '0')} ${safe(l.name)}.wav`, bytes: new Uint8Array(await (await render(l)).arrayBuffer()) });
      }
      if (withNotes().length) files.push({ name: 'notes.mid', bytes: midiFile(withNotes(), song.beats, song.bpm) });
      return new Blob(zipStore(files), { type: 'application/zip' });
    },
    // a midi keyboard plugged into this pc plays the chosen part
    async midiIn() {
      P.recError = null;
      if (!navigator.requestMIDIAccess) P.recError = 'this browser cannot use a midi keyboard';
      else {
        try {
          const acc = await navigator.requestMIDIAccess();
          const bind = () => {
            P.midiNames = [];
            for (const inp of acc.inputs.values()) {
              P.midiNames.push(inp.name);
              inp.onmidimessage = (e) => {
                const [st, p, v] = e.data;
                if ((st & 0xf0) === 0x90 && v > 0) liveOn(P.target, p, v);
                else if ((st & 0xf0) === 0x80 || (st & 0xf0) === 0x90) liveOff(p);
              };
            }
            emit('inst');
          };
          acc.onstatechange = bind;
          bind();
          if (!P.midiNames.length) P.recError = 'no midi keyboard is plugged in';
        } catch {
          P.recError = 'the midi keyboard was not allowed';
        }
      }
      emit('state');
    },
    destroy() {
      dead = true;
      stop();
      subs.clear();
      ctx?.close();
    },
  });
  return P;
}

// ---------- the play controls that stay at the bottom of the screen ----------

export function mountTransport(root, P) {
  const song = P.song;
  let C = ink();
  const slider = (pic, title, min, max, step, value, on) => h('label', { class: 'tr-sl', title }, icon(pic, 18), h('input', { type: 'range', min, max, step, value, oninput: (e) => on(Number(e.target.value)) }));
  const playBtn = h('button', { class: 'tr-play', title: 'play or pause (space)', onclick: P.toggle });
  const loopBtn = h('button', { class: 'tr-btn', title: 'go round and round the part of the song you are in', onclick: () => P.setLoop(P.loop ? null : P.sectionAt(P.pos)) }, icon('loop'));
  const recBtn = h('button', { class: 'tr-btn tr-rec', title: 'record. four clicks count you in, then the song plays and you are being recorded. press again to stop.', onclick: () => P.record() }, icon('rec', 24));
  const recWhat = h('button', {
    class: 'tr-btn tr-what',
    onclick: () => {
      if (P.rec) return;
      P.recMode = P.recMode === 'mic' ? 'notes' : 'mic';
      P.recError = null;
      state();
    },
  });
  const clickBtn = h('button', { class: 'tr-btn', title: 'a click on every beat while the song plays', onclick: () => ((P.click = !P.click), state()) }, icon('click'));
  const time = h('div', { class: 'tr-time' });
  const where = h('div', { class: 'tr-where' });
  const map = h('canvas', { class: 'tr-map' });
  const g = map.getContext('2d');

  function size() {
    const r = window.devicePixelRatio || 1;
    map.width = Math.max(10, map.clientWidth * r);
    map.height = Math.max(10, map.clientHeight * r);
    g.setTransform(r, 0, 0, r, 0, 0);
    draw();
  }
  function draw() {
    const W = map.clientWidth;
    const H = map.clientHeight;
    const x = (t) => (t / song.duration) * W;
    g.clearRect(0, 0, W, H);
    song.sections.forEach((s, i) => {
      if (i % 2) return;
      g.fillStyle = C.bg3;
      g.globalAlpha = 0.5;
      g.fillRect(x(s.t0), 0, x(s.t1) - x(s.t0) - 1, H);
      g.globalAlpha = 1;
    });
    if (P.loop) {
      g.fillStyle = C.red;
      g.globalAlpha = 0.22;
      g.fillRect(x(P.loop.t0), 0, x(P.loop.t1) - x(P.loop.t0), H);
      g.globalAlpha = 1;
    }
    // how loud the song is, start to end: thin bars, the played part brighter
    const mid = H / 2;
    const en = song.energy;
    let k = 0;
    for (let bx = 0; bx < W; bx += 3) {
      const t = (bx / W) * song.duration;
      while (k < en.length - 1 && en[k + 1].t <= t) k++;
      const hgt = Math.max(1, Math.min(1, (en[k]?.e || 0) * 2.2) * (mid - 3));
      g.fillStyle = t <= P.pos ? C.text : C.bar;
      g.fillRect(bx, mid - hgt, 2, hgt * 2);
    }
    g.fillStyle = C.red;
    g.fillRect(x(P.pos) - 0.75, 0, 1.5, H);
    time.textContent = clock(P.pos);
    const s = P.sectionAt(P.pos);
    where.textContent = P.recError || (P.rec ? 'recording' : s ? s.name.toLowerCase() : '');
    where.classList.toggle('bad', Boolean(P.recError || P.rec));
  }
  function state() {
    playBtn.replaceChildren(icon(P.playing ? 'pause' : 'play', 30));
    playBtn.classList.toggle('on', P.playing);
    loopBtn.classList.toggle('on', Boolean(P.loop));
    recBtn.classList.toggle('on', Boolean(P.rec));
    clickBtn.classList.toggle('on', P.click);
    recWhat.replaceChildren(icon(P.recMode === 'mic' ? 'vocals' : 'piano', 20));
    recWhat.title = P.recMode === 'mic' ? 'recording the microphone into a new lane. press to record the notes you play instead.' : 'recording the notes you play (computer keys or a midi keyboard) into the chosen part. press to record the microphone instead.';
    draw();
  }
  const scrub = (e) => {
    const r = map.getBoundingClientRect();
    P.seek(((e.clientX - r.left) / r.width) * song.duration);
  };
  map.addEventListener('pointerdown', (e) => {
    map.setPointerCapture(e.pointerId);
    scrub(e);
  });
  map.addEventListener('pointermove', (e) => e.buttons && scrub(e));

  // everything you hear, with your cuts, levels and notes, as one sound file
  const saveWord = h('span', {}, 'save');
  const stem = song.title.replace(/[^a-z0-9]+/gi, '-') || 'song';
  const menu = h('div', { class: 'tr-menu', hidden: true });
  const saveAs = async (make, name) => {
    menu.hidden = true;
    if (saveBtn.disabled) return;
    saveBtn.disabled = true;
    saveWord.textContent = 'saving…';
    try {
      const a = h('a', { href: URL.createObjectURL(await make((t) => (saveWord.textContent = `saving ${t}`))), download: name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 8000);
      saveWord.textContent = 'saved';
    } catch {
      saveWord.textContent = 'could not save';
    }
    setTimeout(() => ((saveWord.textContent = 'save'), (saveBtn.disabled = false)), 2500);
  };
  const choice = (name, about, on) => h('button', { onclick: on }, h('b', {}, name), h('small', {}, about));
  menu.replaceChildren(
    choice('the mix', 'what you hear, start to end, as one sound file (wav). muted lanes stay out.', () => saveAs(() => P.render(), `${stem}-mix.wav`)),
    choice('every lane on its own', 'each lane you can hear as its own sound file, plus the notes, in one zip. for taking the song into another program.', () => saveAs((say) => P.lanesZip(say), `${stem}-lanes.zip`)),
    choice('the notes', 'every part with notes as a midi file, lined up to the song\'s own beat.', () => saveAs(async () => P.midi(), `${stem}-notes.mid`)),
  );
  const saveBtn = h('button', { class: 'tr-btn tr-save', title: 'save the song as a file: the mix, every lane on its own, or the notes', onclick: () => !saveBtn.disabled && (menu.hidden = !menu.hidden) }, icon('file', 20), saveWord);
  const shutMenu = (e) => !e.target.closest('.tr-savewrap') && (menu.hidden = true);
  document.addEventListener('pointerdown', shutMenu);
  const level = h('i', {});
  const meter = h('div', { class: 'tr-meter', title: 'how loud everything is right now' }, level);
  let lvl = 0;

  root.replaceChildren(
    playBtn,
    h('button', { class: 'tr-btn', title: 'back to the start', onclick: () => P.seek(P.loop ? P.loop.t0 : 0) }, icon('start')),
    loopBtn,
    clickBtn,
    h('div', { class: 'tr-recs' }, recBtn, recWhat),
    h('div', { class: 'tr-clock' }, time, where),
    map,
    slider('speed', 'speed (slower also sounds lower, like a record)', 0.5, 1.25, 0.05, P.rate, (v) => P.setRate(v)),
    slider('vol', 'volume', 0, 1, 0.01, P.master, (v) => {
      P.master = v;
      P.mix();
    }),
    meter,
    h('div', { class: 'tr-savewrap' }, saveBtn, menu),
  );
  const off = P.on((what) => {
    if (what === 'tick' || what === 'state') {
      lvl = P.playing ? Math.max(P.level(-1), lvl * 0.86) : 0;
      level.style.transform = `scaleY(${Math.min(1, lvl ** 0.6).toFixed(3)})`;
    }
    return what === 'state' ? state() : draw();
  });
  const ro = new ResizeObserver(size);
  ro.observe(map);
  const onTheme = () => {
    C = ink();
    draw();
  };
  document.addEventListener('studio-theme', onTheme);
  state();
  size();
  return () => {
    off();
    ro.disconnect();
    document.removeEventListener('studio-theme', onTheme);
    document.removeEventListener('pointerdown', shutMenu);
  };
}

// ---------- the editor that fills the middle of the screen ----------
// top: every lane across the whole song, each with its own loudness, mute, solo and live level.
// bottom: a close-up of the chosen lane. a recording shows its pieces, to cut, move, trim and fade;
// a note part shows its notes on a piano grid.

export function mountEditor(root, P, host = {}) {
  const song = P.song;
  const lanes = song.lanes;
  let C = ink();
  const all = lanes.flatMap((l) => (l.notes || []).map((n) => n.p));
  const lo = Math.max(0, Math.min(...all, 36) - 2);
  const hi = Math.min(127, Math.max(...all, 84) + 2);
  const firstStem = lanes.findIndex((l) => l.kind === 'stem');
  const V = { px: 8, rpx: 90, row: 11, sel: firstStem >= 0 ? firstStem : 0, note: null, picked: new Set(), clip: null, snap: 2, inKey: false, mode: 'main', pt: null, tight: 1, swing: 0, oct: 0 };
  let G = 190; // width of the column left of the close-up's time grid
  const undo = [];
  const redo = [];
  let drag = null;
  let meters = [];
  const lv = [];

  const ruler = h('canvas', { class: 'ed-ruler' });
  const wave = h('canvas', { class: 'ed-wave' });
  const still = document.createElement('canvas'); // the lanes, drawn once and reused while the song plays
  const heads = h('div', { class: 'ed-heads' });
  const arr = h('div', { class: 'ed-arr' }, h('div', { class: 'ed-arr-in' }, heads, wave));
  const canvas = h('canvas', { class: 'ed-canvas', tabIndex: 0 });
  const space = h('div', { class: 'ed-space' }, canvas);
  const roll = h('div', { class: 'ed-roll' }, space);
  const tools = h('div', { class: 'ed-tools' });
  const pick = h('div', { class: 'ed-pick', hidden: true });
  let lib = null; // the instruments this project has already found
  const one = new Audio();
  const gr = ruler.getContext('2d');
  const gw = wave.getContext('2d');
  const gs = still.getContext('2d');
  const g2 = canvas.getContext('2d');

  const cur = () => lanes[V.sel];
  const isStem = () => cur()?.kind === 'stem';

  // time and pitch to pixels. the close-up's canvas includes the left column; the lanes' canvas does not.
  const xr = (t) => G + t * V.rpx - roll.scrollLeft;
  const tr_ = (x) => (x - G + roll.scrollLeft) / V.rpx;
  const xa = (t) => t * V.px;
  const ta = (x) => x / V.px;
  // a part's rows: piano keys top to bottom, or for a drum part one row per drum
  const flat = () => isStem() || V.mode !== 'main';
  const isGrid = () => Boolean(cur()?.isDrum) && !isStem();
  let rowsNow = [];
  let rowIdx = new Map();
  const setRows = () => {
    rowsNow = isGrid() ? drumRows(cur().notes) : [];
    rowIdx = new Map(rowsNow.map((p, i) => [p, i]));
  };
  const RH = () => (isGrid() ? Math.max(20, V.row + 9) : V.row);
  const KW = () => (isGrid() ? 78 : KEYW);
  const rowCount = () => (isGrid() ? rowsNow.length : hi - lo + 1);
  const rowOf = (p) => (isGrid() ? rowIdx.get(p) ?? rowsNow.length : hi - p);
  const pAtRow = (r) => (isGrid() ? rowsNow[Math.max(0, Math.min(rowsNow.length - 1, r))] : hi - r);
  const moveP = (p, rows) => (isGrid() ? pAtRow(rowOf(p) + rows) : Math.max(lo, Math.min(hi, p - rows)));
  const yOf = (p) => rowOf(p) * RH() - roll.scrollTop;
  const pOf = (y) => pAtRow(Math.floor((y + roll.scrollTop) / RH()));

  function fit(c, g) {
    const r = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const hgt = c.clientHeight;
    if (c.width !== Math.round(w * r) || c.height !== Math.round(hgt * r)) {
      c.width = Math.max(10, Math.round(w * r));
      c.height = Math.max(10, Math.round(hgt * r));
    }
    g.setTransform(r, 0, 0, r, 0, 0);
    return [w, hgt];
  }

  function size() {
    setRows();
    G = flat() ? 310 : 310 + KW();
    tools.style.width = '310px';
    V.px = Math.max(1, (wave.clientWidth - 6) / song.duration);
    space.style.width = `${G + song.duration * V.rpx + 80}px`;
    space.style.height = flat() ? `${roll.clientHeight - 1}px` : `${Math.max(roll.clientHeight - 1, rowCount() * RH())}px`;
    canvas.style.width = `${roll.clientWidth}px`;
    canvas.style.height = `${roll.clientHeight}px`;
    wave.style.height = `${lanes.length * LH}px`;
    drawAll();
  }
  function drawAll() {
    drawLanes();
    draw();
  }

  function follow() {
    const x = xr(P.pos);
    if (x > roll.clientWidth * 0.88 || x < G) roll.scrollLeft = Math.max(0, P.pos * V.rpx - (roll.clientWidth - G) * 0.15);
  }

  // One piece of a recording as a wave, shaped by the piece's own loudness and fades.
  function waveClip(g, l, c, xOf, tOf, x0, x1, mid, half) {
    const a = Math.max(x0, Math.floor(xOf(c.t)));
    const b = Math.min(x1, Math.ceil(xOf(c.t + c.d)));
    for (let x = a; x < b; x++) {
      const t = tOf(x) - c.t;
      const i0 = Math.max(0, Math.floor((c.off + t) * PEAKS));
      const i1 = Math.min(l.peaks.length, Math.max(i0 + 1, Math.floor((c.off + tOf(x + 1) - c.t) * PEAKS)));
      let m = 0;
      for (let k = i0; k < i1; k++) if (l.peaks[k] > m) m = l.peaks[k];
      let hgt = (m / l.top) ** 0.6 * half * (c.gain ?? 1);
      if (c.fi && t < c.fi) hgt *= Math.max(0, t / c.fi);
      if (c.fo && t > c.d - c.fo) hgt *= Math.max(0, (c.d - t) / c.fo);
      hgt = Math.max(0.5, Math.min(half, hgt));
      g.fillRect(x, mid - hgt, 1, hgt * 2);
    }
  }

  // The lanes: real recordings as waves, note parts as small notes.
  function drawLanes() {
    const [W, H] = fit(wave, gw);
    const r = window.devicePixelRatio || 1;
    still.width = wave.width;
    still.height = wave.height;
    gs.setTransform(r, 0, 0, r, 0, 0);
    gs.fillStyle = C.bg;
    gs.fillRect(0, 0, W, H);
    song.sections.forEach((s, i) => {
      if (i % 2) return;
      gs.fillStyle = C.bg2;
      gs.fillRect(xa(s.t0), 0, xa(s.t1) - xa(s.t0), H);
    });
    song.beats.forEach((b, i) => {
      if (i % 4) return;
      const x = xa(b);
      if (x < 0 || x > W) return;
      gs.fillStyle = C.line;
      gs.fillRect(x, 0, 1, H);
    });
    const t0 = ta(0);
    const t1 = ta(W);
    lanes.forEach((l, i) => {
      const y = i * LH;
      const on = P.heard(l);
      gs.globalAlpha = on ? 1 : 0.22;
      gs.fillStyle = l.color;
      if (l.kind === 'stem') {
        const mid = y + LH / 2;
        if (l.peaks) {
          const half = (LH / 2 - 3) * (0.4 + Math.min(1, l.vol) * 0.6);
          for (const c of l.clips) {
            waveClip(gs, l, c, xa, ta, 0, W, mid, half);
            if (l.clips.length > 1) {
              gs.fillStyle = C.bar;
              gs.fillRect(xa(c.t), y + 4, 1, LH - 9);
              gs.fillRect(xa(c.t + c.d) - 1, y + 4, 1, LH - 9);
              gs.fillStyle = l.color;
            }
          }
        } else {
          gs.globalAlpha = 0.35;
          gs.fillRect(0, mid, W, 1);
          gs.fillStyle = C.dim;
          gs.font = '12px "Segoe UI", system-ui, sans-serif';
          gs.fillText(l.missing ? song.missingSay || 'this recording could not be loaded' : 'loading the recording…', 10, mid - 6);
        }
      } else {
        let a = 127;
        let b = 0;
        for (const n of l.notes) {
          if (n.p < a) a = n.p;
          if (n.p > b) b = n.p;
        }
        const span = Math.max(6, b - a);
        for (let k = firstAt(l.notes, t0 - 8); k < l.notes.length && l.notes[k].t < t1; k++) {
          const n = l.notes[k];
          const ny = y + 5 + (1 - (n.p - a) / span) * (LH - 13);
          gs.fillRect(xa(n.t), ny, Math.max(2, n.d * V.px - 1), 3);
        }
      }
      const vl = l.auto?.vol;
      if (vl?.length) {
        // its loudness line, small
        const yy = (v) => y + LH - 4 - (Math.min(1.5, v) / 1.5) * (LH - 8);
        gs.globalAlpha = 0.9;
        gs.strokeStyle = C.text;
        gs.lineWidth = 1;
        gs.beginPath();
        gs.moveTo(0, yy(vl[0].v));
        for (const pt of vl) gs.lineTo(xa(pt.t), yy(pt.v));
        gs.lineTo(W, yy(vl[vl.length - 1].v));
        gs.stroke();
      }
      gs.globalAlpha = 1;
      gs.fillStyle = C.line;
      gs.fillRect(0, y + LH - 1, W, 1);
      if (i === V.sel) {
        gs.fillStyle = l.color;
        gs.globalAlpha = 0.07;
        gs.fillRect(0, y, W, LH - 1);
        gs.globalAlpha = 1;
      }
    });
  }

  function drawRuler() {
    const [W, H] = fit(ruler, gr);
    gr.fillStyle = C.bg;
    gr.fillRect(0, 0, W, H);
    song.sections.forEach((s, i) => {
      const x = xa(s.t0);
      const xe = xa(s.t1);
      if (xe < 0 || x > W) return;
      gr.fillStyle = i % 2 ? C.bg : C.bg2;
      gr.fillRect(x, 0, xe - x, H);
      gr.save();
      gr.beginPath();
      gr.rect(x, 0, xe - x - 4, H);
      gr.clip();
      gr.fillStyle = C.text;
      gr.font = '16px "Ink Free", "Segoe Print", cursive';
      gr.fillText(s.name.toLowerCase(), Math.max(x, 0) + 8, 22);
      gr.restore();
    });
    if (P.loop) {
      gr.fillStyle = C.red;
      gr.fillRect(xa(P.loop.t0), H - 4, Math.max(2, xa(P.loop.t1) - xa(P.loop.t0)), 4);
    }
    gr.strokeStyle = C.bar;
    gr.lineWidth = 1;
    gr.beginPath();
    let started = false;
    for (const e of song.energy) {
      const x = xa(e.t);
      if (x < -20 || x > W + 20) continue;
      const y = H - 3 - Math.min(1, e.e * 2.2) * (H - 24);
      if (started) gr.lineTo(x, y);
      else gr.moveTo(x, y);
      started = true;
    }
    gr.stroke();
    const px = xa(P.pos);
    gr.fillStyle = C.red;
    gr.fillRect(px - 0.75, 0, 1.5, H);
    gr.beginPath();
    gr.moveTo(px - 6, 0);
    gr.lineTo(px + 7, 0);
    gr.lineTo(px + 0.5, 9);
    gr.fill();
  }

  function beatLines(W, H) {
    song.beats.forEach((b, i) => {
      const x = xr(b);
      if (x < G || x > W) return;
      const bar = i % 4 === 0;
      if (!bar && V.rpx < 30) return;
      g2.fillStyle = C.line;
      g2.globalAlpha = bar ? 1 : 0.5;
      g2.fillRect(x, 0, 1, H);
      g2.globalAlpha = 1;
    });
  }

  // the close-up of a recording: its pieces, each one a box you can take hold of
  function drawPieces(W, H) {
    const l = cur();
    song.sections.forEach((s, i) => {
      if (i % 2) return;
      const x = Math.max(G, xr(s.t0));
      const xe = Math.min(W, xr(s.t1));
      if (xe <= x) return;
      g2.fillStyle = C.bg2;
      g2.globalAlpha = 0.6;
      g2.fillRect(x, 0, xe - x, H);
      g2.globalAlpha = 1;
    });
    beatLines(W, H);
    if (!l.peaks) {
      g2.fillStyle = C.dim;
      g2.font = '13px "Segoe UI", system-ui, sans-serif';
      g2.fillText(l.missing ? song.missingSay || 'this recording could not be loaded' : 'loading the recording…', G + 16, 30);
      return;
    }
    const top = 12;
    const bh = H - 24;
    for (const c of l.clips) {
      const x0 = xr(c.t);
      const x1 = xr(c.t + c.d);
      if (x1 < G || x0 > W) continue;
      const on = c === V.clip;
      g2.fillStyle = l.color;
      g2.globalAlpha = on ? 0.16 : 0.07;
      g2.fillRect(x0, top, x1 - x0 - 1, bh);
      g2.globalAlpha = P.heard(l) ? 1 : 0.3;
      waveClip(g2, l, c, xr, tr_, G, W, top + bh / 2, bh / 2 - 6);
      g2.globalAlpha = 1;
      g2.strokeStyle = on ? C.text : C.bar;
      g2.lineWidth = on ? 1.5 : 1;
      g2.strokeRect(x0 + 0.5, top + 0.5, x1 - x0 - 2, bh - 1);
      if (on) {
        g2.fillStyle = C.text;
        g2.fillRect(x0, top, 4, bh);
        g2.fillRect(x1 - 5, top, 4, bh);
      }
    }
  }

  function drawNotes(W, H) {
    const l = cur();
    const grid = isGrid();
    const rh = RH();
    const kw = KW();
    const rows = rowCount();
    const black = (p) => [1, 3, 6, 8, 10].includes(p % 12);
    const useKey = V.inKey && song.key && !l.isDrum;
    for (let r = 0; r < rows; r++) {
      const y = r * rh - roll.scrollTop;
      if (y < -rh || y > H) continue;
      const p = pAtRow(r);
      if (grid ? r % 2 === 1 : useKey ? !song.key.set.has(p % 12) : black(p)) {
        g2.fillStyle = C.bg2;
        g2.fillRect(G, y, W, rh);
      }
      if (grid || p % 12 === 0) {
        g2.fillStyle = C.line;
        g2.fillRect(G, y + rh - 1, W, 1);
      }
    }
    beatLines(W, H);
    const t0 = tr_(G) - 8;
    const t1 = tr_(W);
    const paint = (pl, front) => {
      g2.globalAlpha = front ? 1 : P.heard(pl) && pl.hear ? 0.2 : 0.09;
      g2.fillStyle = front ? pl.color : C.text;
      for (let i = firstAt(pl.notes, t0); i < pl.notes.length && pl.notes[i].t < t1; i++) {
        const n = pl.notes[i];
        const x = xr(n.t);
        const w = Math.max(grid ? 9 : 5, n.d * V.rpx - 1);
        const y = yOf(n.p);
        if (y < -rh || y > H) continue;
        if (front) g2.globalAlpha = 0.45 + 0.55 * ((n.v ?? 100) / 127); // a harder hit is drawn stronger
        g2.beginPath();
        g2.roundRect(x, y + (grid ? 3 : 1), w, rh - (grid ? 6 : 1), Math.min(2, (rh - 1) / 2));
        g2.fill();
        if (front && V.picked.has(n)) {
          g2.globalAlpha = 1;
          g2.strokeStyle = C.text;
          g2.lineWidth = 1.5;
          g2.stroke();
        }
      }
      g2.globalAlpha = 1;
    };
    if (!grid) lanes.forEach((pl, i) => pl.notes && !pl.isDrum && i !== V.sel && paint(pl, false));
    if (l?.notes) paint(l, true);
    if (drag?.mode === 'box') {
      g2.strokeStyle = C.text;
      g2.lineWidth = 1;
      g2.setLineDash([4, 3]);
      g2.strokeRect(Math.min(drag.x0, drag.x1) + 0.5, Math.min(drag.y0, drag.y1) + 0.5, Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
      g2.setLineDash([]);
    }
    // the left column: piano keys, or the name of each drum
    g2.fillStyle = C.bg;
    g2.fillRect(0, 0, G, H);
    for (let r = 0; r < rows; r++) {
      const y = r * rh - roll.scrollTop;
      if (y < -rh || y > H) continue;
      const p = pAtRow(r);
      if (grid) {
        g2.fillStyle = r % 2 ? C.bg2 : C.bg3;
        g2.fillRect(G - kw, y, kw, rh - 1);
        g2.fillStyle = C.text;
        g2.font = '11px "Segoe UI", system-ui, sans-serif';
        g2.fillText(drumName(p), G - kw + 7, y + rh / 2 + 4);
        continue;
      }
      g2.fillStyle = black(p) ? C.keyb : C.key;
      g2.fillRect(G - kw, y, black(p) ? kw * 0.62 : kw, rh - (black(p) ? 0 : 0.5));
      if (p % 12 === 0 && rh >= 7) {
        g2.fillStyle = C.keyb;
        g2.font = '9px "Segoe UI", system-ui, sans-serif';
        g2.fillText(pitchName(p), G - 19, y + rh - 1.5);
      }
    }
  }

  // ---------- a line over time: the lane's loudness, or its side ----------

  const AUTO = {
    vol: { name: 'loudness over time', base: 1, min: 0, max: 1.5, top: 'louder', bottom: 'silent', hint: 'press to add a point. drag a point to move it. right-press a point to remove it. the dashed line is the lane as it is; above it is louder, below it quieter.' },
    pan: { name: 'side over time', base: 0, min: -1, max: 1, top: 'right', bottom: 'left', hint: 'press to add a point. drag a point to move it. right-press a point to remove it. the dashed line is the middle.' },
  };
  const line = () => cur().auto?.[V.mode] || [];
  const vy = (v, H) => 16 + (1 - (v - AUTO[V.mode].min) / (AUTO[V.mode].max - AUTO[V.mode].min)) * (H - 32);
  const yv = (y, H) => {
    const A = AUTO[V.mode];
    if (Math.abs(vy(A.base, H) - y) < 5) return A.base;
    return Math.max(A.min, Math.min(A.max, A.min + (1 - (y - 16) / (H - 32)) * (A.max - A.min)));
  };
  const ptAt = (x, y) => line().find((pt) => Math.abs(xr(pt.t) - x) < 8 && Math.abs(vy(pt.v, canvas.clientHeight) - y) < 8) || null;

  function drawLine(W, H) {
    const l = cur();
    const A = AUTO[V.mode];
    if (isStem()) drawPieces(W, H);
    else {
      beatLines(W, H);
      let a = 127;
      let b = 0;
      for (const n of l.notes) {
        if (n.p < a) a = n.p;
        if (n.p > b) b = n.p;
      }
      const span = Math.max(6, b - a);
      g2.fillStyle = l.color;
      for (let k = firstAt(l.notes, tr_(G) - 8); k < l.notes.length && l.notes[k].t < tr_(W); k++) {
        const n = l.notes[k];
        g2.fillRect(xr(n.t), 22 + (1 - (n.p - a) / span) * (H - 48), Math.max(3, n.d * V.rpx - 1), 4);
      }
    }
    g2.fillStyle = C.bg;
    g2.globalAlpha = 0.55;
    g2.fillRect(G, 0, W - G, H);
    g2.globalAlpha = 1;
    const by = Math.round(vy(A.base, H)) + 0.5;
    g2.strokeStyle = C.dim;
    g2.lineWidth = 1;
    g2.setLineDash([5, 4]);
    g2.beginPath();
    g2.moveTo(G, by);
    g2.lineTo(W, by);
    g2.stroke();
    g2.setLineDash([]);
    const ps = line();
    g2.strokeStyle = l.color;
    g2.lineWidth = 2;
    g2.beginPath();
    if (!ps.length) {
      g2.moveTo(G, by);
      g2.lineTo(W, by);
    } else {
      g2.moveTo(G, vy(ps[0].v, H));
      for (const pt of ps) g2.lineTo(xr(pt.t), vy(pt.v, H));
      g2.lineTo(W, vy(ps[ps.length - 1].v, H));
    }
    g2.stroke();
    for (const pt of ps) {
      const x = xr(pt.t);
      if (x < G - 8 || x > W + 8) continue;
      g2.fillStyle = pt === V.pt ? C.text : l.color;
      g2.beginPath();
      g2.arc(x, vy(pt.v, H), pt === V.pt ? 6 : 4.5, 0, 7);
      g2.fill();
      g2.strokeStyle = C.bg;
      g2.lineWidth = 1.5;
      g2.stroke();
    }
    g2.fillStyle = C.bg;
    g2.fillRect(0, 0, G, H);
    g2.fillStyle = C.dim;
    g2.font = '11px "Segoe UI", system-ui, sans-serif';
    g2.fillText(A.top, G + 8, 13);
    g2.fillText(A.bottom, G + 8, H - 5);
  }

  function lineChanged() {
    P.save();
    P.lines();
    drawTools();
    drawAll();
  }
  function lineDown(e, x, y) {
    const l = cur();
    let pt = ptAt(x, y);
    if (e.button === 2) {
      if (!pt) return;
      remember();
      l.auto[V.mode].splice(l.auto[V.mode].indexOf(pt), 1);
      if (!l.auto[V.mode].length) delete l.auto[V.mode];
      V.pt = null;
      return lineChanged();
    }
    const before = snapshot();
    const made = !pt;
    if (made) {
      l.auto ||= {};
      l.auto[V.mode] ||= [];
      pt = { t: Math.max(0, snapTime(tr_(x))), v: yv(y, canvas.clientHeight) };
      l.auto[V.mode].push(pt);
      l.auto[V.mode].sort((p1, p2) => p1.t - p2.t);
    }
    V.pt = pt;
    drag = { pt, before, moved: made };
    canvas.setPointerCapture(e.pointerId);
    draw();
  }
  function lineMove(x, y) {
    drag.pt.t = Math.max(0, Math.min(song.duration, snapTime(tr_(Math.max(G, x)))));
    drag.pt.v = yv(y, canvas.clientHeight);
    cur().auto[V.mode].sort((p1, p2) => p1.t - p2.t);
    drag.moved = true;
    draw();
  }

  function draw() {
    drawRuler();
    // lanes: the kept picture, the box showing what the close-up looks at, and the play line
    const [WW, WH] = fit(wave, gw);
    gw.setTransform(1, 0, 0, 1, 0, 0);
    gw.drawImage(still, 0, 0);
    const r = window.devicePixelRatio || 1;
    gw.setTransform(r, 0, 0, r, 0, 0);
    const w0 = xa(tr_(G));
    const w1 = xa(tr_(canvas.clientWidth));
    gw.fillStyle = C.bg;
    gw.globalAlpha = 0.3;
    gw.fillRect(0, 0, w0, WH);
    gw.fillRect(w1, 0, WW - w1, WH);
    gw.globalAlpha = 1;
    gw.strokeStyle = C.dim;
    gw.lineWidth = 1;
    gw.strokeRect(w0 + 0.5, V.sel * LH + 0.5, w1 - w0 - 1, LH - 2);
    gw.fillStyle = C.red;
    gw.fillRect(xa(P.pos) - 0.75, 0, 1.5, WH);

    const [W, H] = fit(canvas, g2);
    g2.fillStyle = C.bg;
    g2.fillRect(0, 0, W, H);
    if (V.mode !== 'main') drawLine(W, H);
    else if (isStem()) {
      drawPieces(W, H);
      g2.fillStyle = C.bg;
      g2.fillRect(0, 0, G, H);
    } else drawNotes(W, H);
    g2.fillStyle = C.bar;
    g2.fillRect(G - 1, 0, 1, H);
    const px = xr(P.pos);
    if (px >= G && px <= W) {
      g2.fillStyle = C.red;
      g2.fillRect(px - 0.75, 0, 1.5, H);
    }
  }

  // ---------- time grid ----------

  // Snap to the song's own beats: its tempo drifts, so a fixed grid would be wrong.
  let bo = null;
  let boOf = null;
  const beatObjs = () => (boOf === song.beats ? bo : ((boOf = song.beats), (bo = song.beats.map((t) => ({ t })))));
  function snapTime(t) {
    if (!V.snap || song.beats.length < 2) return Math.max(0, t);
    const b = song.beats;
    let i = firstAt(beatObjs(), t) - 1;
    i = Math.max(0, Math.min(b.length - 2, i));
    const step = (b[i + 1] - b[i]) / V.snap;
    return Math.max(0, b[i] + Math.round((t - b[i]) / step) * step);
  }
  const stepLen = () => (song.beats.length > 1 ? (song.beats[1] - song.beats[0]) / (V.snap || 4) : 0.25);
  const fitKey = (p) => {
    if (!V.inKey || !song.key || cur().isDrum) return p;
    for (const d of [0, -1, 1, -2, 2]) if (song.key.set.has((((p + d) % 12) + 12) % 12)) return p + d;
    return p;
  };

  // ---------- undo, shared by notes and pieces ----------

  // one step remembers one lane (its pieces, notes and lines), or with `all` the whole song,
  // which is what moving sections needs. going back puts the present on the redo pile.
  const snapOf = (i) => JSON.stringify({ clips: lanes[i].clips || null, notes: lanes[i].notes || null, auto: lanes[i].auto || null });
  const snapshot = () => snapOf(V.sel);
  function remember(before, all) {
    undo.push({ sel: V.sel, all: Boolean(all), data: before || (all ? P.freeze() : snapshot()) });
    if (undo.length > 80) undo.shift();
    redo.length = 0;
  }
  function travel(from, to) {
    const u = from.pop();
    if (!u || !lanes[u.sel]) return;
    to.push({ ...u, data: u.all ? P.freeze() : snapOf(u.sel) });
    V.note = null;
    V.picked.clear();
    V.clip = null;
    V.pt = null;
    if (u.all) P.thaw(u.data);
    else {
      const was = JSON.parse(u.data);
      const l = lanes[u.sel];
      if (was.clips) l.clips = was.clips;
      if (was.notes) l.notes = was.notes;
      if (was.auto) l.auto = was.auto;
      else delete l.auto;
    }
    if (u.sel !== V.sel) choose(u.sel);
    P.save();
    P.lines();
    if (P.playing) P.seek(P.pos);
    drawTools();
    size();
  }
  const back = () => travel(undo, redo);
  const forth = () => travel(redo, undo);

  // ---------- editing a recording: its pieces ----------

  const clipAt = (t) => {
    const cs = cur().clips || [];
    for (let i = cs.length - 1; i >= 0; i--) if (t >= cs[i].t && t < cs[i].t + cs[i].d) return cs[i];
    return null;
  };
  function piecesChanged() {
    cur().clips.sort((a, b) => a.t - b.t);
    P.save();
    if (P.playing) P.seek(P.pos); // start the pieces again from here, so the change is heard at once
    drawTools();
    drawAll();
  }
  function cut() {
    const l = cur();
    const t = P.pos;
    const c = V.clip && t > V.clip.t && t < V.clip.t + V.clip.d ? V.clip : clipAt(t);
    if (!c || t - c.t < 0.03 || c.t + c.d - t < 0.03) return;
    remember();
    const right = { ...c, t, off: c.off + (t - c.t), d: c.t + c.d - t, fi: 0 };
    c.d = t - c.t;
    c.fo = 0;
    l.clips.push(right);
    V.clip = right;
    piecesChanged();
  }
  function removePiece() {
    if (!V.clip) return;
    remember();
    cur().clips.splice(cur().clips.indexOf(V.clip), 1);
    V.clip = null;
    piecesChanged();
  }
  function copyPiece() {
    if (!V.clip) return;
    remember();
    const c = { ...V.clip, t: V.clip.t + V.clip.d };
    cur().clips.push(c);
    V.clip = c;
    piecesChanged();
  }

  function stemDown(e, x) {
    const t = tr_(x);
    const c = clipAt(t);
    V.clip = c;
    if (c) {
      const mode = x - xr(c.t) < 7 ? 'l' : xr(c.t + c.d) - x < 7 ? 'r' : 'move';
      drag = { stem: true, c, mode, dt: t - c.t, x0: x, before: snapshot(), moved: false, end: c.t + c.d };
    } else drag = { stem: true, c: null, mode: 'none', x0: x, moved: false };
    canvas.setPointerCapture(e.pointerId);
    drawTools();
    draw();
  }
  function stemMove(x) {
    const c = drag.c;
    if (!c || (!drag.moved && Math.abs(x - drag.x0) < 4)) return;
    drag.moved = true;
    const t = tr_(x);
    const len = cur().buf.duration;
    if (drag.mode === 'move') c.t = snapTime(t - drag.dt);
    else if (drag.mode === 'l') {
      const nt = Math.max(c.t - c.off, Math.min(drag.end - 0.05, snapTime(t)));
      c.off += nt - c.t;
      c.d = drag.end - nt;
      c.t = nt;
    } else c.d = Math.max(0.05, Math.min(len - c.off, snapTime(t) - c.t));
    drawAll();
  }
  function stemUp(x) {
    if (drag.moved && drag.c) {
      remember(drag.before);
      piecesChanged();
    } else P.seek(tr_(x)); // a plain press puts the play line there
  }

  // ---------- editing a part: its notes ----------

  const notes = () => cur().notes;
  function hit(x, y) {
    const t = tr_(x);
    const p = pOf(y);
    const ns = notes();
    for (let i = ns.length - 1; i >= 0; i--) {
      const n = ns[i];
      if (n.p === p && t >= n.t - 2 / V.rpx && t <= n.t + Math.max(n.d, 8 / V.rpx)) return n;
    }
    return null;
  }
  function changed() {
    notes().sort((a, b) => a.t - b.t);
    P.save();
    drawTools();
    drawAll();
  }
  const picked = () => notes().filter((n) => V.picked.has(n));
  function removePicked() {
    if (!V.picked.size) return;
    remember();
    cur().notes = notes().filter((n) => !V.picked.has(n));
    V.picked.clear();
    V.note = null;
    changed();
  }
  function each(fn, sound) {
    const ns = picked();
    if (!ns.length) return;
    remember();
    ns.forEach(fn);
    if (sound) P.blip(V.sel, ns[0]);
    changed();
  }
  const shift = (dp) => each((n) => (n.p = moveP(n.p, isGrid() ? -Math.sign(dp) : -dp)), true);
  const nudge = (dir) => each((n) => (n.t = Math.max(0, n.t + dir * stepLen())));
  // pull the chosen notes (or, with none chosen, every note of the part) toward the song's own beat
  function fixNow() {
    const ns = picked().length ? picked() : notes();
    if (!ns.length) return;
    remember();
    fixTiming(ns, song.beats, V.snap || 4, V.tight, V.swing);
    changed();
  }
  function copyNotes() {
    const ns = picked();
    if (!ns.length) return;
    const t0 = Math.min(...ns.map((n) => n.t));
    copied = ns.map((n) => ({ ...n, t: n.t - t0 }));
    drawTools();
  }
  function paste() {
    if (!copied.length) return;
    remember();
    const at = snapTime(P.pos);
    const made = copied.map((n) => ({ ...n, t: at + n.t }));
    notes().push(...made);
    V.picked = new Set(made);
    V.note = made[0];
    changed();
  }
  function pickAll() {
    V.picked = new Set(notes());
    V.note = notes()[0] || null;
    drawTools();
    draw();
  }

  function noteDown(e, x, y) {
    if (x < G) return x >= G - KW() && P.blip(V.sel, { p: pOf(y), d: 0.3, v: 100 });
    if (e.button === 2) {
      const n = hit(x, y);
      if (n) {
        V.picked = new Set([n]);
        removePicked();
      }
      return;
    }
    const many = e.shiftKey || e.ctrlKey || e.metaKey;
    let n = hit(x, y);
    if (n) {
      if (many) V.picked.has(n) ? V.picked.delete(n) : V.picked.add(n);
      else if (!V.picked.has(n)) V.picked = new Set([n]);
      const edge = xr(n.t + n.d) - x < 7 && n.d * V.rpx > 16;
      drag = { n, many, mode: edge && !isGrid() ? 'len' : 'move', dt: tr_(x) - n.t, before: snapshot(), moved: false, from: new Map(picked().map((m) => [m, { t: m.t, p: m.p, d: m.d }])) };
      if (!drag.from.has(n)) drag.from.set(n, { t: n.t, p: n.p, d: n.d });
    } else if (many) {
      drag = { mode: 'box', x0: x, y0: y, x1: x, y1: y, moved: false };
      V.picked.clear();
      n = null;
    } else {
      remember();
      n = { t: snapTime(tr_(x) - stepLen() / 2), d: stepLen(), p: fitKey(pOf(y)), v: 100 };
      notes().push(n);
      V.picked = new Set([n]);
      drag = { n, mode: 'len', dt: 0, before: null, moved: true, from: new Map([[n, { t: n.t, p: n.p, d: n.d }]]) };
    }
    V.note = n;
    if (n) P.blip(V.sel, n);
    canvas.setPointerCapture(e.pointerId);
    drawTools();
    draw();
  }
  function noteMove(x, y) {
    if (drag.mode === 'box') {
      drag.x1 = Math.max(G, x);
      drag.y1 = y;
      const ta0 = tr_(Math.min(drag.x0, drag.x1));
      const tb = tr_(Math.max(drag.x0, drag.x1));
      const pa = pOf(Math.max(drag.y0, drag.y1));
      const pb = pOf(Math.min(drag.y0, drag.y1));
      V.picked = new Set(notes().filter((n) => n.t + n.d > ta0 && n.t < tb && n.p >= pa && n.p <= pb));
      return draw();
    }
    const n = drag.n;
    const was = drag.from.get(n);
    if (drag.mode === 'len') {
      const dd = Math.max(stepLen() / 2, snapTime(tr_(x)) - n.t) - was.d;
      for (const [m, s] of drag.from) m.d = Math.max(stepLen() / 2, s.d + dd);
    } else {
      const p = isGrid() ? pOf(y) : fitKey(Math.max(lo, Math.min(hi, pOf(y))));
      const rows = rowOf(p) - rowOf(was.p);
      const dt = snapTime(tr_(x) - drag.dt) - was.t;
      if (p !== n.p) P.blip(V.sel, { ...n, p });
      if (!rows && Math.abs(dt) < 1e-6 && !drag.moved) return;
      for (const [m, s] of drag.from) {
        m.p = moveP(s.p, rows);
        m.t = Math.max(0, s.t + dt);
      }
    }
    drag.moved = true;
    draw();
  }

  canvas.addEventListener('pointerdown', (e) => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    canvas.focus();
    if (V.mode !== 'main') return x >= G && lineDown(e, x, y);
    if (isStem()) return x >= G && stemDown(e, x);
    noteDown(e, x, y);
  });
  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    if (!drag) {
      if (V.mode !== 'main') canvas.style.cursor = x > G && ptAt(x, y) ? 'grab' : x > G ? 'crosshair' : 'default';
      else if (isStem()) {
        const c = x > G ? clipAt(tr_(x)) : null;
        canvas.style.cursor = c ? (x - xr(c.t) < 7 || xr(c.t + c.d) - x < 7 ? 'ew-resize' : 'grab') : 'default';
      } else {
        const n = x > G ? hit(x, y) : null;
        canvas.style.cursor = x < G ? 'pointer' : n ? (xr(n.t + n.d) - x < 7 && n.d * V.rpx > 16 ? 'ew-resize' : 'grab') : 'crosshair';
      }
      return;
    }
    if (drag.pt) lineMove(x, y);
    else if (drag.stem) stemMove(x);
    else noteMove(x, y);
  });
  const drop = (e) => {
    if (!drag) return;
    const d = drag;
    if (d.pt) {
      if (d.moved) {
        remember(d.before);
        lineChanged();
      }
    } else if (d.stem) stemUp(e.clientX - canvas.getBoundingClientRect().left);
    else if (d.mode === 'box') {
      V.note = picked()[0] || null;
      drawTools();
    } else if (d.moved) {
      if (d.before) remember(d.before);
      changed();
    } else if (isGrid() && d.n && !d.many) {
      // a drum grid works like a row of switches: press a hit that is there to take it out
      drag = null;
      V.picked = new Set([d.n]);
      return removePicked();
    }
    drag = null;
    draw();
  };
  canvas.addEventListener('pointerup', drop);
  canvas.addEventListener('pointercancel', drop);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('keydown', (e) => {
    const cmd = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const done = () => e.preventDefault();
    if (k === 'z' && cmd) return done(), e.shiftKey ? forth() : back();
    if (k === 'y' && cmd) return done(), forth();
    if (V.mode !== 'main') {
      if ((k === 'delete' || k === 'backspace') && V.pt) {
        done();
        remember();
        cur().auto[V.mode].splice(cur().auto[V.mode].indexOf(V.pt), 1);
        V.pt = null;
        lineChanged();
      }
      return;
    }
    if (isStem()) {
      if (k === 'delete' || k === 'backspace') return done(), removePiece();
      if (k === 's' && !cmd) return done(), cut();
      if (k === 'd' && cmd) return done(), copyPiece();
      return;
    }
    if (k === 'delete' || k === 'backspace') return done(), removePicked();
    if (k === 'a' && cmd) return done(), pickAll();
    if (k === 'c' && cmd) return done(), copyNotes();
    if (k === 'v' && cmd) return done(), paste();
    if (k === 'arrowup') return done(), shift(e.shiftKey ? 12 : 1);
    if (k === 'arrowdown') return done(), shift(e.shiftKey ? -12 : -1);
    if (k === 'arrowleft') return done(), nudge(-1);
    if (k === 'arrowright') return done(), nudge(1);
    // the computer keyboard as a piano (or, on a drum part, as the drums)
    if (cmd || e.altKey) return;
    if (k === 'z' || k === 'x') {
      if (!e.repeat) {
        V.oct = Math.max(-3, Math.min(3, V.oct + (k === 'x' ? 1 : -1)));
        drawTools();
      }
      return done();
    }
    const p = isGrid() ? TYPED_DRUMS[k] : TYPED[k] != null ? 60 + 12 * V.oct + TYPED[k] : undefined;
    if (p == null) return;
    done();
    if (e.repeat || downKeys.has(k)) return;
    downKeys.set(k, p);
    P.liveOn(V.sel, p, 100);
  });
  const downKeys = new Map();
  const letGo = (k) => {
    if (!downKeys.has(k)) return;
    P.liveOff(downKeys.get(k));
    downKeys.delete(k);
  };
  canvas.addEventListener('keyup', (e) => letGo(e.key.toLowerCase()));
  canvas.addEventListener('blur', () => [...downKeys.keys()].forEach(letGo));

  // the ruler: press or drag to move through the song, double-click a part to loop it
  const scrub = (e) => {
    const t = ta(e.clientX - ruler.getBoundingClientRect().left);
    roll.scrollLeft = Math.max(0, t * V.rpx - (roll.clientWidth - G) / 2);
    P.seek(t);
  };
  let looping = null; // where a shift-drag on the ruler began
  const rt = (e) => Math.max(0, Math.min(song.duration, ta(e.clientX - ruler.getBoundingClientRect().left)));
  ruler.title = 'press or drag to move through the song. hold shift and drag to loop any stretch. double-press a section to loop it.';
  ruler.addEventListener('pointerdown', (e) => {
    ruler.setPointerCapture(e.pointerId);
    if (e.shiftKey) looping = snapTime(rt(e));
    else scrub(e);
  });
  ruler.addEventListener('pointermove', (e) => {
    if (!e.buttons) return;
    if (looping == null) return scrub(e);
    const t = snapTime(rt(e));
    P.loop = Math.abs(t - looping) > 0.05 ? { t0: Math.min(t, looping), t1: Math.max(t, looping) } : null;
    draw();
  });
  ruler.addEventListener('pointerup', () => {
    if (looping == null) return;
    looping = null;
    P.setLoop(P.loop && P.loop.t1 - P.loop.t0 > 0.2 ? P.loop : null);
  });
  ruler.addEventListener('dblclick', (e) => {
    const s = P.sectionAt(ta(e.clientX - ruler.getBoundingClientRect().left));
    P.setLoop(s && P.loop?.t0 === s.t0 ? null : s);
  });

  // the lanes: press one to open it below, at the spot you pressed
  wave.addEventListener('pointerdown', (e) => {
    const r = wave.getBoundingClientRect();
    const i = Math.floor((e.clientY - r.top) / LH);
    if (lanes[i] && i !== V.sel) choose(i);
    const t = ta(e.clientX - r.left);
    roll.scrollLeft = Math.max(0, t * V.rpx - (roll.clientWidth - G) / 2);
    P.seek(t);
  });
  const zoom = (v, at) => {
    const t = tr_(at);
    V.rpx = Math.max(20, Math.min(400, v));
    size();
    roll.scrollLeft = Math.max(0, t * V.rpx - (at - G));
    zoomIn.value = V.rpx;
  };
  const wheel = (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
      zoom(V.rpx * (e.deltaY < 0 ? 1.15 : 0.87), G + (roll.clientWidth - G) / 2);
    }
  };
  arr.addEventListener('wheel', wheel, { passive: false });
  roll.addEventListener('wheel', (e) => e.ctrlKey && wheel(e), { passive: false });

  // ---------- the lane heads: name, loudness, mute, solo, live level ----------

  function drawHeads() {
    meters = [];
    heads.replaceChildren(
      ...lanes.map((l, i) => {
        const pic = h('span', { class: 'ed-pic' }, icon(l.icon, 22));
        pic.style.color = l.color;
        const num = h('b', { class: 'ed-num', title: 'loudness, out of 100' }, String(Math.round(l.vol * 100)));
        const bar = h('i', {});
        bar.style.background = l.color;
        meters[i] = bar;
        const stop = (fn) => (e) => (e.stopPropagation(), fn());
        return h(
          'div',
          { class: `ed-head${i === V.sel ? ' on' : ''}${P.heard(l) ? '' : ' quiet'}`, onclick: () => choose(i) },
          pic,
          h(
            'div',
            { class: 'ed-nm' },
            h('span', {}, l.name),
            h('input', {
              type: 'range',
              min: 0,
              max: 1.5,
              step: 0.01,
              value: l.vol,
              title: 'how loud this is (double-press to put it back)',
              onclick: (e) => e.stopPropagation(),
              ondblclick: stop(() => ((l.vol = l.kind === 'stem' ? 0.85 : 0.6), P.mix(), P.save(), drawHeads(), drawAll())),
              oninput: (e) => {
                l.vol = Number(e.target.value);
                num.textContent = String(Math.round(l.vol * 100));
                P.mix();
              },
              onchange: () => (P.save(), drawTools(), drawAll()),
            }),
          ),
          num,
          h('button', { class: `ed-ms${l.mute ? ' on' : ''}`, title: 'mute: silence this one', onclick: stop(() => flip(l, 'mute')) }, 'M'),
          h('button', { class: `ed-ms solo${l.solo ? ' on' : ''}`, title: 'solo: hear only this one', onclick: stop(() => flip(l, 'solo')) }, 'S'),
          h('div', { class: 'ed-meter', title: 'how loud it is right now' }, bar),
        );
      }),
    );
  }
  function showLevels() {
    meters.forEach((bar, i) => {
      lv[i] = Math.max(P.level(i), (lv[i] || 0) * 0.86);
      bar.style.transform = `scaleY(${Math.min(1, lv[i] ** 0.6).toFixed(3)})`;
    });
  }
  function flip(l, key) {
    l[key] = !l[key];
    P.mix();
    P.save();
    drawHeads();
    drawAll();
  }
  function choose(i) {
    if (!lanes[i]) return;
    V.sel = i;
    P.target = i;
    V.pt = null;
    V.note = null;
    V.picked.clear();
    V.clip = null;
    shut();
    drawHeads();
    drawTools();
    size();
    if (lanes[i].notes) {
      const ps = lanes[i].notes.map((n) => n.p).sort((a, b) => a - b);
      roll.scrollTop = flat() || isGrid() ? 0 : Math.max(0, (hi - (ps.length ? ps[ps.length >> 1] : 60)) * V.row - roll.clientHeight / 2);
    }
    drawAll();
  }

  const zoomIn = h('input', { type: 'range', min: 20, max: 400, step: 1, value: V.rpx, oninput: (e) => zoom(Number(e.target.value), G + (roll.clientWidth - G) / 2) });
  const corner = h(
    'div',
    { class: 'ed-corner' },
    h('label', { class: 'tr-sl', title: 'how close the close-up below looks at the song (or ctrl + wheel on it)' }, icon('zoom', 18), zoomIn),
    h('button', { class: 'ed-add', title: 'add a lane: a part to write notes in, a drum part, or a sound file of your own', onclick: () => showAdd() }, '+ add'),
    h('button', { class: 'ed-add', title: 'change the order of the song: play a section twice, move it, or take it out', onclick: () => showSections() }, 'order'),
  );

  // ---------- the tools beside the close-up ----------

  const btn = (text, title, on, cls = '') => h('button', { class: `ed-b ${cls}`, title, onclick: on }, text);
  // a named slider. double-press puts it back where it started.
  const sl = (name, title, min, max, step, value, base, on, done) => {
    const input = h('input', { type: 'range', min, max, step, value, oninput: (e) => on(Number(e.target.value)), onchange: () => done?.() });
    input.addEventListener('dblclick', () => {
      input.value = base;
      on(base);
      done?.();
    });
    return h('label', { class: 'ed-sl', title: `${title} (double-press to put it back)` }, h('span', {}, name), input);
  };
  let armed = false;
  const resetBtn = () =>
    btn(armed ? 'sure?' : 'start over', armed ? 'press again: every cut and every note edit in this song is dropped' : 'go back to what the analysis heard: its notes, and each recording in one piece', () => {
      if (!armed) {
        armed = true;
        drawTools();
        return setTimeout(() => ((armed = false), drawTools()), 4000);
      }
      armed = false;
      undo.length = 0;
      V.note = null;
      V.picked.clear();
      V.clip = null;
      P.reset();
    }, armed ? 'warn wide' : 'wide');

  const setMode = (m) => {
    V.mode = m;
    V.pt = null;
    drawTools();
    size();
    roll.scrollTop = 0;
  };
  const modeSeg = () =>
    h(
      'div',
      { class: 'ed-seg', title: 'what the close-up works on: the sound itself, or a line you draw that changes its loudness, or its side (left or right), as the song goes' },
      [['main', isStem() ? 'pieces' : 'notes'], ['vol', 'loud'], ['pan', 'side']].map(([m, t]) => h('button', { class: m === V.mode ? 'on' : '', onclick: () => setMode(m) }, t)),
    );
  function lineTools(l) {
    const A = AUTO[V.mode];
    const ps = l.auto?.[V.mode] || [];
    return h(
      'div',
      { class: 'ed-col' },
      h('b', { class: 'ed-part' }, A.name),
      h('small', {}, ps.length ? `${ps.length} point${ps.length > 1 ? 's' : ''}` : 'no points yet, so it stays level'),
      h('div', { class: 'ed-grid' }, btn('undo', 'undo (ctrl+z)', back), btn('redo', 'redo (ctrl+shift+z)', forth)),
      ps.length
        ? btn('clear the line', 'take every point off this line (undo brings them back)', () => {
            remember();
            delete l.auto[V.mode];
            V.pt = null;
            lineChanged();
          }, 'wide')
        : null,
      h('small', { class: 'ed-hint' }, A.hint),
    );
  }

  function stemTools(l) {
    const c = V.clip;
    const live = (key) => (v) => ((l[key] = v), P.mix());
    const kept = () => (P.save(), drawHeads(), drawAll());
    const piece = (key) => (v) => ((c[key] = v), drawAll());
    const name = h('b', { class: 'ed-part' }, l.name);
    name.style.color = l.color;
    const held = (row) => (row.querySelector('input').addEventListener('pointerdown', () => remember()), row);
    return [
      h(
        'div',
        { class: 'ed-col' },
        name,
        h('small', {}, l.rec ? (l.mine ? 'your own take' : 'your own sound file') : 'the whole recording'),
        modeSeg(),
        sl('loud', 'how loud this recording is', 0, 1.5, 0.01, l.vol, 0.85, live('vol'), kept),
        sl('left · right', 'which side it sits on', -1, 1, 0.02, l.pan, 0, live('pan'), kept),
        sl('bass', 'more or less low end', -18, 18, 0.5, l.lo, 0, live('lo'), kept),
        sl('middle', 'more or less body', -18, 18, 0.5, l.mid, 0, live('mid'), kept),
        sl('treble', 'more or less brightness', -18, 18, 0.5, l.hi, 0, live('hi'), kept),
        sl('echo', 'repeats in time with the song', 0, 0.8, 0.01, l.echo, 0, live('echo'), kept),
        sl('room', 'how big a room it sounds like it is in', 0, 0.8, 0.01, l.room, 0, live('room'), kept),
      ),
      h(
        'div',
        { class: 'ed-col' },
        h('b', { class: 'ed-part' }, c ? 'this piece' : 'pieces'),
        h('small', {}, c ? `${clock(c.t)} · ${c.d.toFixed(1)}s long` : `${l.clips?.length || 0} · press one to choose it`),
        h('div', { class: 'ed-grid' }, btn('cut here', 'cut the recording in two at the red play line (S)', cut), btn('undo', 'undo (ctrl+z)', back), btn('redo', 'redo (ctrl+shift+z)', forth), c ? btn('copy after', 'put a copy of this piece right after it (ctrl+d)', copyPiece) : null, c ? btn('remove', 'take this piece out (delete)', removePiece) : null),
        c ? held(sl('piece loud', 'how loud just this piece is', 0, 2, 0.01, c.gain ?? 1, 1, piece('gain'), piecesChanged)) : null,
        c ? held(sl('fade in', 'seconds it takes to come up from silence', 0, Math.min(8, c.d / 2), 0.05, c.fi || 0, 0, piece('fi'), piecesChanged)) : null,
        c ? held(sl('fade out', 'seconds it takes to die away', 0, Math.min(8, c.d / 2), 0.05, c.fo || 0, 0, piece('fo'), piecesChanged)) : null,
        h('small', { class: 'ed-hint' }, c ? 'drag it to move it. drag an end to trim it.' : 'put the play line where you want a cut, then press cut here.'),
        resetBtn(),
      ),
    ];
  }

  // ---------- sounds from the library, and the rhythm check ----------

  const shut = () => {
    one.pause();
    pick.hidden = true;
  };
  const sheet = (title, ...kids) => {
    pick.hidden = false;
    pick.replaceChildren(h('div', { class: 'ed-pick-head' }, h('b', { class: 'ed-part' }, title), btn('close', 'back to the notes', shut)), ...kids.filter(Boolean));
  };

  async function showSounds(msg) {
    const l = cur();
    const li = V.sel;
    const words = h('input', { type: 'text', placeholder: 'say the sound: bright short pluck, warm rhodes, deep sub bass' });
    const stems = lanes.filter((x) => x.kind === 'stem').map((x) => x.name);
    const like = h('select', { title: 'search by words, or for what a recording sounds like where the red play line is' }, h('option', { value: '' }, 'by words'), stems.map((s) => h('option', { value: s }, `like the ${s} at the play line`)));
    const say = h('div', { class: 'ed-pick-say' }, msg || '');
    const list = h('div', { class: 'ed-pick-list' });
    const ask = async () => {
      const args = { count: 8 };
      if (words.value.trim()) args.words = words.value.trim();
      if (like.value) Object.assign(args, { stem: like.value, t0: +P.pos.toFixed(2), t1: +Math.min(song.duration, P.pos + 12).toFixed(2) });
      if (!args.words && !args.stem) return say.replaceChildren('say the sound in words, or choose a recording to match.');
      const ps = (l.notes || []).map((n) => n.p);
      if (ps.length && !l.isDrum) args.range = [Math.min(...ps), Math.max(...ps)];
      say.replaceChildren('asking the price…');
      const c = await host.cost(args);
      if (!c.ok) return say.replaceChildren(c.error);
      say.replaceChildren(
        `this search costs ${c.inner?.cost || 'some credits'}. you have ${c.inner?.balance || '?'}. `,
        btn('yes, search', 'spend the credits and search the library', async () => {
          say.replaceChildren('searching the library… this takes 30 to 60 seconds.');
          const bad = await host.find(args, (t) => say.replaceChildren(t));
          if (bad) return say.replaceChildren(bad);
          lib = null;
          showSounds('found. the new ones are at the top.');
        }, 'on'),
        btn('not now', '', () => say.replaceChildren('')),
      );
    };
    words.addEventListener('keydown', (e) => e.key === 'Enter' && ask());
    const tone = h('select', { title: 'a plain built-in tone, for sketching only', onchange: (e) => ((l.sound = e.target.value), P.setInst(li, null), P.blip(li, { p: 60, d: 0.4, v: 100 }), showSounds()) }, SOUNDS.map((s) => h('option', { value: s, selected: s === l.sound }, s)));
    sheet(
      `the sound of ${l.name}`,
      host.ready ? h('div', { class: 'ed-pick-row' }, words, like, btn('search the library', 'playmcp searches its sample library. it tells you the price first.', ask, 'on')) : h('div', { class: 'ed-pick-say' }, 'sign in and open a song from one of your projects to search the library.'),
      say,
      h('div', { class: `ed-pick-item${l.inst ? '' : ' on'}` }, h('span', {}), h('div', {}, h('b', {}, 'plain tone'), h('small', {}, 'built in. for sketching: a game should play a real instrument or the record itself.')), l.isDrum ? null : tone, l.inst ? btn('use', 'go back to the plain tone', () => (P.setInst(li, null), showSounds())) : h('em', {}, 'in use')),
      list,
    );
    if (!host.ready) return;
    if (!lib) {
      list.replaceChildren(h('small', {}, 'looking at what this project has already found…'));
      lib = await host.library();
    }
    if (cur() !== l || pick.hidden) return;
    if (!lib.length) return list.replaceChildren(h('small', {}, 'nothing found in this project yet. search above.'));
    list.replaceChildren(
      ...lib.map((i) => {
        const on = l.inst?.id === i.id;
        const play = h('button', { class: 'ed-pick-play', title: 'hear it' }, icon('play', 16));
        play.onclick = () => {
          P.stop();
          one.src = host.url(i.job, i.preview);
          one.play();
        };
        return h(
          'div',
          { class: `ed-pick-item${on ? ' on' : ''}` },
          play,
          h('div', {}, h('b', {}, i.name), h('small', {}, `${i.character || i.kind}${i.range ? ` · plays ${pitchName(i.range[0])} to ${pitchName(i.range[1])}` : ''}${i.asked ? ` · found for "${i.asked}"` : ''} · ${i.licence || ''}`)),
          on ? h('em', {}, 'in use') : btn('use', `play ${l.name} with this instrument`, async () => {
            one.pause();
            await P.setInst(li, { id: i.id, name: i.name, job: i.job, file: i.preview, midi: i.previewMidi, character: i.character });
            P.blip(li, { p: Math.round(i.previewMidi || 60), d: 0.5, v: 100 });
            showSounds();
          }),
        );
      }),
    );
  }

  // The part's notes in playmcp's chart shape, so its own checker can read them.
  function chartOf(l) {
    const targets = l.notes.map((n) => ({ t: +n.t.toFixed(4), d: +n.d.toFixed(4), ...(l.isDrum ? {} : { p: n.p }), stem: n.stem || l.stem || 'other', kind: n.kind === 'hold' ? 'hold' : 'tap', ...(n.kind === 'hold' ? { t1: +(n.t + n.d).toFixed(4) } : {}) }));
    const phrases = [];
    for (const t of targets) {
      const last = phrases[phrases.length - 1];
      if (last && last.stem === t.stem && t.t - last.t1 < 8) last.t1 = Math.max(last.t1, +(t.t + t.d).toFixed(4));
      else phrases.push({ t0: t.t, t1: +(t.t + t.d).toFixed(4), stem: t.stem });
    }
    return { version: 1, mode: 'parts', duration: song.duration, grid: song.grid, beats: song.beats, sections: song.sections, targets, phrases };
  }
  const WORD = { pass: 'good', warn: 'look at', fail: 'fix' };
  async function showCheck() {
    const l = cur();
    if (!l.notes.length) return sheet(`checking ${l.name}`, h('div', { class: 'ed-pick-say' }, 'there are no notes to check yet.'));
    sheet(`checking ${l.name}`, h('div', { class: 'ed-pick-say' }, 'playmcp is measuring these notes against its rhythm rules…'));
    const chart = chartOf(l);
    const r = await host.audit(chart);
    if (cur() !== l || pick.hidden) return;
    if (!r.ok) return sheet(`checking ${l.name}`, h('div', { class: 'ed-pick-say' }, r.error));
    const a = r.inner || {};
    const checks = a.checks || [];
    const order = { fail: 0, warn: 1, pass: 2 };
    const say = h('div', { class: 'ed-pick-say' });
    const keep = btn('save these notes into the project', 'adds the notes to your playmcp project as a chart file, where your AI and your game can read them', () => {
      say.replaceChildren(
        'this adds a file to your playmcp project. ',
        btn('yes, save', '', async () => {
          say.replaceChildren('saving…');
          const name = `studio-${l.name.replace(/[^a-z0-9]+/gi, '-')}-chart.json`;
          const s = await host.saveFile(name, JSON.stringify(chart));
          say.replaceChildren(s.ok ? `saved into the project as ${name}.` : s.error || 'it could not be saved.');
        }, 'on'),
        btn('not now', '', () => say.replaceChildren('')),
      );
    }, 'wide');
    sheet(
      `checking ${l.name}`,
      h('div', { class: 'ed-pick-say' }, `${l.notes.length} notes. ${checks.filter((c) => c.level === 'fail').length} to fix, ${checks.filter((c) => c.level === 'warn').length} to look at, ${checks.filter((c) => c.level === 'pass').length} good.`),
      h('div', { class: 'ed-pick-row' }, keep, btn('check again', 'after you change the notes', showCheck)),
      say,
      h(
        'div',
        { class: 'ed-pick-list' },
        [...checks].sort((x, y) => (order[x.level] ?? 3) - (order[y.level] ?? 3)).map((c) => h('div', { class: `ed-pick-item check ${c.level}` }, h('em', {}, WORD[c.level] || c.level), h('div', {}, h('b', {}, String(c.id || '').replace(/_/g, ' ')), h('small', {}, `${c.rule || ''}${c.value != null ? ` · measured: ${typeof c.value === 'object' ? JSON.stringify(c.value) : c.value}` : ''}`)))),
      ),
    );
  }

  // ---------- adding a lane, and the order of the song ----------

  function showAdd(msg) {
    const say = h('div', { class: 'ed-pick-say' }, msg || '');
    const file = h('input', { type: 'file', accept: 'audio/*', hidden: true });
    file.onchange = async () => {
      const f = file.files[0];
      if (!f) return;
      say.replaceChildren('reading the file…');
      const i = await P.addTake(f, f.name.replace(/\.[^.]+$/, '').slice(0, 24) || 'my sound', snapTime(P.pos), 0, 'other');
      if (i < 0) return say.replaceChildren(P.recError || 'that file could not be read.');
      shut();
      choose(i);
    };
    const row = (pic, name, about, word, on) => h('div', { class: 'ed-pick-item wrap' }, h('span', { class: 'ed-pick-pic' }, icon(pic, 20)), h('div', {}, h('b', {}, name), h('small', {}, about)), btn(word, '', on));
    sheet(
      'add a lane',
      say,
      file,
      h(
        'div',
        { class: 'ed-pick-list' },
        row('part', 'a part to write notes in', 'empty. draw notes on the grid, or play them in from the keys or a midi keyboard.', 'add', () => (shut(), choose(P.addPart()))),
        row('drums', 'a drum part', 'a grid of kick, snare, hats and toms. press a square for a hit.', 'add', () => (shut(), choose(P.addPart(true)))),
        row('other', 'a sound file from this pc', 'wav, mp3 and the like. it lands at the red play line, and cuts and mixes like any recording.', 'choose a file', () => file.click()),
        row('vocals', 'a recording of you', 'the red record button at the bottom counts you in, then records the microphone into a new lane.', 'ok', shut),
      ),
    );
  }

  function showSections(msg) {
    const segs = stretches(song.duration, song.sections);
    const ready = P.loaded + P.failed >= P.wanted;
    const idx = segs.map((_, i) => i);
    const run = (order, word) => {
      remember(null, true);
      P.arrange(order);
      showSections(word);
    };
    const swap = (i, j) => idx.map((k) => (k === i ? j : k === j ? i : k));
    sheet(
      'the order of the song',
      h(
        'div',
        { class: 'ed-pick-say' },
        ready ? msg || 'every lane, the beat and the section names move together.' : 'wait for the recordings to finish loading.',
        undo.length && undo[undo.length - 1].all ? btn('undo', 'put the order back as it was', () => (back(), showSections('put back.'))) : null,
      ),
      P.arranged ? h('div', { class: 'ed-pick-say' }, 'this order is yours now, not the record\'s. save the mix to hear it anywhere; a game made from this project still plays the original song.') : null,
      h(
        'div',
        { class: 'ed-pick-list' },
        segs.map((g, i) => {
          const name = (g.sec?.name || 'in between').toLowerCase();
          return h(
            'div',
            { class: 'ed-pick-item' },
            h('button', { class: 'ed-pick-play', title: 'hear it, round and round', onclick: () => (P.setLoop({ t0: g.t0, t1: g.t1 }), P.seek(g.t0), P.playing || P.play()) }, icon('play', 16)),
            h('div', {}, h('b', {}, name), h('small', {}, `${clock(g.t0)} · ${(g.t1 - g.t0).toFixed(1)}s long`)),
            ready
              ? h(
                  'div',
                  { class: 'ed-pick-btns' },
                  btn('twice', 'play it again right after itself', () => run([...idx.slice(0, i + 1), i, ...idx.slice(i + 1)], `${name} now plays twice.`)),
                  i > 0 ? btn('earlier', 'swap it with the one before', () => run(swap(i, i - 1), `${name} moved earlier.`)) : null,
                  i < segs.length - 1 ? btn('later', 'swap it with the one after', () => run(swap(i, i + 1), `${name} moved later.`)) : null,
                  segs.length > 1 ? btn('take out', 'leave it out of the song (undo brings it back)', () => run(idx.filter((k) => k !== i), `${name} is out.`)) : null,
                )
              : null,
          );
        }),
      ),
    );
  }

  function noteTools(l) {
    const ns = picked();
    const n = ns[0];
    const seg = h(
      'div',
      { class: 'ed-seg', title: 'what notes line up to when you move them: a beat, half, quarter, or nothing' },
      [[1, '1'], [2, '½'], [4, '¼'], [0, 'free']].map(([v, t]) => h('button', { class: v === V.snap ? 'on' : '', onclick: () => ((V.snap = v), drawTools()) }, t)),
    );
    const name = h('b', { class: 'ed-part' }, l.name);
    name.style.color = l.color;
    const hard = n ? sl('how hard', 'how hard the chosen notes are hit', 1, 127, 1, n.v ?? 100, 100, (v) => ns.forEach((m) => (m.v = v)), () => (P.save(), P.blip(V.sel, n), draw())) : null;
    hard?.querySelector('input').addEventListener('pointerdown', () => remember());
    const left = [
      name,
      h('small', {}, `${l.notes.length} ${l.isDrum ? 'hits' : 'notes'}${song.key && !l.isDrum ? ` · song is in ${song.key.name}` : ''}`),
      modeSeg(),
      h(
        'div',
        { class: 'ed-grid' },
        btn(l.hear ? 'heard' : 'silent', 'hear these notes while the song plays, or not', () => ((l.hear = !l.hear), P.mix(), P.save(), drawTools(), drawAll()), l.hear ? 'on' : ''),
        btn('undo', 'undo (ctrl+z)', back),
        btn('redo', 'redo (ctrl+shift+z)', forth),
        btn('choose all', 'choose every note in this part (ctrl+a). shift + drag chooses a box of them', pickAll),
        copied.length ? btn('paste', 'put the copied notes at the red play line (ctrl+v)', paste) : null,
      ),
      seg,
      btn(`sound: ${l.inst ? l.inst.name : `plain ${l.isDrum ? 'drums' : l.sound}`}`, 'choose the instrument these notes play with, from playmcp\'s sample library', () => showSounds(), 'wide'),
      host.ready ? btn('check my notes', 'playmcp measures these notes against its rhythm rules (free), and can save them into the project', showCheck, 'wide') : null,
      song.key && !l.isDrum ? btn(V.inKey ? `keeping to ${song.key.name}` : `keep to ${song.key.name}`, 'new and moved notes land only on notes that belong to the key of the song', () => ((V.inKey = !V.inKey), drawTools(), draw()), V.inKey ? 'on wide' : 'wide') : null,
      btn(P.midiNames.length ? `midi: ${P.midiNames[0]}` : 'use a midi keyboard', 'play this part from a midi keyboard plugged into this pc. with the record button set to notes, what you play is kept.', () => P.midiIn(), P.midiNames.length ? 'on wide' : 'wide'),
      sl('row size', 'taller or shorter rows', 5, 18, 1, V.row, 11, (v) => ((V.row = v), size())),
      h('small', { class: 'ed-hint' }, l.isDrum ? 'play it from the keys: a s d f g h j k l are the drums.' : `play it from the keys: a s d f g h j k, with w e t y u for the black keys. z and x move it an octave${V.oct ? ` (now ${V.oct > 0 ? '+' : ''}${V.oct})` : ''}.`),
    ];
    const right = [
      h('b', { class: 'ed-part' }, 'chosen notes'),
      n
        ? h(
            'div',
            { class: 'ed-note' },
            h('b', {}, ns.length > 1 ? `${ns.length} ${l.isDrum ? 'hits' : 'notes'}` : l.isDrum ? drumName(n.p) : pitchName(n.p)),
            ns.length > 1 ? null : h('small', {}, `${clock(n.t)} · ${n.d.toFixed(2)}s${n.kind ? ` · ${n.kind}` : ''}`),
            hard,
            h(
              'div',
              { class: 'ed-grid' },
              btn('up', l.isDrum ? 'one row up (arrow up)' : 'one note higher (arrow up)', () => shift(1)),
              btn('down', l.isDrum ? 'one row down (arrow down)' : 'one note lower (arrow down)', () => shift(-1)),
              l.isDrum ? null : btn('octave up', 'twelve notes higher (shift + arrow up)', () => shift(12)),
              l.isDrum ? null : btn('octave down', 'twelve notes lower (shift + arrow down)', () => shift(-12)),
              btn('copy', 'copy the chosen notes (ctrl+c), then paste them at the play line', copyNotes),
              btn('remove', 'take the chosen notes out (delete)', removePicked),
            ),
          )
        : h('small', { class: 'ed-hint' }, l.isDrum ? 'press a square to put a hit there, press it again to take it out. drag a hit to move it. shift + press chooses hits.' : 'press the grid to add a note. drag a note to move it, its end to stretch it. right-press removes.'),
      h(
        'div',
        { class: 'ed-note' },
        h('small', {}, `timing: pulls ${n ? 'the chosen notes' : 'every note'} toward the song's own beat, at the step chosen on the left`),
        sl('how tight', 'how far each note is pulled: all the way, or part of the way so it still sounds played', 0, 1, 0.05, V.tight, 1, (v) => (V.tight = v)),
        sl('swing', 'play every second step a little late, which makes the beat lilt', 0, 0.5, 0.01, V.swing, 0, (v) => (V.swing = v)),
        btn('fix timing', 'pull the notes toward the beat grid (undo brings them back)', fixNow, 'wide'),
      ),
      btn('save notes as a file', 'save these notes as a file your game (or your AI) can read', () => {
        const data = { song: song.title, part: l.name, savedAt: new Date().toISOString(), notes: l.notes.map((m) => ({ t: +m.t.toFixed(3), d: +m.d.toFixed(3), p: m.p, v: m.v ?? 100, ...(m.kind ? { kind: m.kind } : {}) })) };
        const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' })), download: `${song.title.replace(/[^a-z0-9]+/gi, '-')}-${l.name.replace(/[^a-z0-9]+/gi, '-')}-notes.json` });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      }, 'wide'),
      resetBtn(),
    ];
    return [h('div', { class: 'ed-col' }, left.filter(Boolean)), h('div', { class: 'ed-col' }, right.filter(Boolean))];
  }

  function drawTools() {
    const l = cur();
    if (!l) return tools.replaceChildren();
    tools.className = 'ed-tools two';
    const cols = isStem() ? stemTools(l) : noteTools(l);
    if (V.mode !== 'main') cols[1] = lineTools(l);
    tools.replaceChildren(...cols.filter(Boolean));
  }

  root.replaceChildren(
    h(
      'div',
      { class: 'ed' },
      h('div', { class: 'ed-rulrow' }, corner, ruler),
      arr,
      h('div', { class: 'ed-rollwrap' }, roll, tools, pick),
    ),
  );
  roll.addEventListener('scroll', drawAll);
  const ro = new ResizeObserver(size);
  ro.observe(roll);
  ro.observe(arr);
  const off = P.on((what) => {
    if (what === 'tick') {
      if (P.playing) {
        follow();
        showLevels();
      }
      return draw();
    }
    if (what === 'state' && !P.playing) {
      lv.length = 0;
      meters.forEach((bar) => (bar.style.transform = 'scaleY(0)'));
    }
    if (what === 'recstart' && lanes[V.sel]?.notes) remember();
    if (what === 'take') choose(lanes.length - 1);
    if (what === 'notes' || what === 'lanes') {
      drawHeads();
      drawTools();
      size();
    }
    if (what === 'stems' || what === 'inst') drawTools();
    drawAll();
  });
  const onTheme = () => {
    C = ink();
    drawAll();
  };
  document.addEventListener('studio-theme', onTheme);
  drawHeads();
  drawTools();
  size();
  requestAnimationFrame(() => choose(V.sel));

  return () => {
    off();
    ro.disconnect();
    document.removeEventListener('studio-theme', onTheme);
  };
}
