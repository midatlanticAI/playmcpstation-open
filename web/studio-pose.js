// Posing a character on the canvas: the dots over the game, and the panel beside it. The game's frame does the
// sums (stage-edit.js), because the character is there; this screen sends what a hand did and keeps what came back.
import { mountDots, partName, PARTS } from '/pose-dots.js';

const STARTS = ['stand', 'wave', 'cheer', 'hands on hips', 'point', 'think', 'sit', 'crouch', 'run', 'jump'];
const GROUPS = { music: 'to the music', still: 'staying put', go: 'going somewhere', act: 'doing something' };
const FIX = ['neck', 'chest', 'hips', ...['L', 'R'].flatMap((s) => ['arm', 'elbow', 'wrist', 'hip', 'knee', 'ankle'].map((k) => k + s))];
// what can be set by number for each part: [label, field, which of three, least, most]
const three = (field, names, far) => names.map((n, i) => [n, field, i, -far, far]);
const NUMBERS = {
  head: three('look', ['nod', 'look left or right', 'tilt'], 90),
  chest: three('bend', ['bend forward or back', 'twist', 'lean sideways'], 90),
  hips: [...three('spin', ['tip forward or back', 'turn around', 'tip sideways'], 180), ['sideways', 'hips', 0, -1.5, 1.5], ['up and down', 'hips', 1, -1, 2], ['forward and back', 'hips', 2, -1.5, 1.5]],
};
for (const s of ['L', 'R']) {
  NUMBERS[`hand${s}`] = three(`turn${s}`, ['bend the wrist', 'roll the hand', 'wrist sideways'], 120);
  NUMBERS[`foot${s}`] = three(`step${s}`, ['point the toes', 'turn the foot', 'roll the ankle'], 90);
  NUMBERS[`elbow${s}`] = [['elbow in or out', `elbow${s}`, undefined, -120, 120]];
  NUMBERS[`knee${s}`] = [['knee in or out', `knee${s}`, undefined, -90, 90]];
}

export function mountPoser({ h, slide, send, ask, moves, places, set, commit, redraw }) {
  const layer = h('div', { class: 'st-dots' });
  let key = null, fixing = false, last = {}, tab = 'pose', part = null, wait = true, why = null, numbers = null;
  const body = () => places()[key]?.body;

  // hand movements in order, one on its way at a time, dropping all but the newest of those still waiting
  let line = Promise.resolve(), latest = 0, counted = 0;
  async function op(m) {
    const k = key;
    const r = await ask({ do: 'pose', key: k, ...m });
    if (r && r.place !== undefined && key === k) set(k, r.place);
  }
  function hand(m, kind) {
    const n = kind === 'move' ? ++latest : 0;
    line = line.then(() => (kind === 'move' && n !== latest ? null : key && op(m)));
    return line;
  }
  // a slider: a step to go back to once it has come to rest
  const slid = (m) => hand(m, 'move').then(() => (clearTimeout(counted), (counted = setTimeout(commit, 350))));
  const whole = (m) => hand(m).then(() => (commit(), redraw()));

  const dots = mountDots(layer, {
    pick(k) { if (part !== k) ((part = k), key && !fixing && numbers && redraw()); },
    pull(k, dx, dy, phase) {
      if (phase === 'start') return hand({ op: 'grab', part: k });
      if (phase === 'move') return hand({ op: 'pull', dx, dy }, 'move');
      hand({ op: 'drop' }).then(() => phase === 'end' && (commit(), redraw()));
    },
    turn(k, deg, phase) {
      if (fixing) return;
      if (phase === 'once') return whole({ op: 'twist', part: k, deg });
      if (phase === 'start') return hand({ op: 'grab', part: k });
      if (phase === 'move') return hand({ op: 'turn', deg }, 'move');
      hand({ op: 'drop' }).then(() => (commit(), redraw()));
    },
    nudge(k, dx, dy) { fixing ? (hand({ op: 'grab', part: k }), hand({ op: 'pull', dx, dy }), whole({ op: 'drop' })) : whole({ op: 'nudge', part: k, dx, dy }); },
  });

  const tell = () => send({ do: 'try', key, fixing });
  const api = {
    layer,
    get key() { return key; },
    has: (e) => layer.contains(e),
    start(t) {
      key = t.key;
      fixing = false;
      part = null;
      last = {};
      wait = true;
      why = null;
      tab = places()[key]?.body?.move ? 'move' : 'pose';
      dots.choose(null);
      layer.classList.add('on');
      tell();
    },
    stop() {
      if (!key) return;
      key = null;
      layer.classList.remove('on', 'fix');
      dots.set([]);
      dots.strain([]);
      send({ do: 'try', key: null });
    },
    again() { if (key) tell(); },
    hear(d) {
      if (d.key !== key) return;
      last = { ...last, ...d };
      if (Boolean(d.wait) !== wait || (d.why || null) !== why) ((wait = Boolean(d.wait)), (why = d.why || null), redraw());
      if (!d.dots) return dots.set([]);
      layer.classList.toggle('fix', fixing);
      const list = d.moving ? [] : fixing ? FIX : PARTS;
      if (api.list !== list) ((api.list = list), dots.set(list));
      if (layer.querySelectorAll('.pd').length !== list.length) dots.set(list);
      dots.place(d.dots);
      if (d.strain) dots.strain(d.strain);
      if (fixing || d.moving) dots.strain([]);
    },
    panel(t) {
      const b = body() || {};
      const head = h('div', { class: 'st-name' }, h('b', {}, t.label), h('button', { class: 'ib text', onclick: () => (api.stop(), redraw()) }, 'done posing'));
      const back = h('button', { class: 'ib text', onclick: () => { const { body: _, ...p } = places()[key]; const still = p.s === 1 && !p.r && !p.hide && p.p.every((n) => !n); set(key, still ? null : p); send({ do: 'place', key, place: still ? null : p }); commit(); redraw(); } }, 'back to how the game had it');
      if (why) return [head, h('p', { class: 'dim' }, why), body() ? h('div', { class: 'st-steps' }, back) : null];
      if (wait) return [head, h('p', { class: 'dim' }, 'finding its joints…')];
      if (fixing) return [
        head,
        h('p', {}, 'put each dot where that joint is. the skin is worked out again when you let go.'),
        h('div', { class: 'st-steps' }, h('button', { class: 'go small', onclick: () => ((fixing = false), tell(), redraw()) }, 'that is right'), b.joints ? h('button', { class: 'ib text', onclick: () => whole({ op: 'joints' }) }, 'find them again by itself') : null),
      ];
      const seg = h('div', { class: 'seg' }, [['pose', 'hold a pose'], ['move', 'do a move']].map(([k, w]) => h('button', { class: tab === k ? 'on' : '', onclick: () => ((tab = k), redraw()) }, w)));
      const check = (label, on, go) => { const c = h('input', { type: 'checkbox', onchange: () => go(c.checked) }); c.checked = Boolean(on); return h('label', { class: 'st-tick' }, c, label); };
      if (tab === 'move') {
        return [
          head, seg,
          Object.entries(GROUPS).map(([g, name]) => [h('h3', {}, name), h('div', { class: 'st-chips' }, moves().filter((m) => m.group === g).map((m) => h('button', { class: `chip${b.move === m.id ? ' on' : ''}`, 'aria-pressed': String(b.move === m.id), onclick: () => whole({ op: 'move', move: b.move === m.id ? null : m.id }) }, m.name)))]),
          b.move ? slide({ label: 'speed', min: 0.25, max: 2, lo: 0.1, hi: 4, step: 0.05, get: () => body()?.speed ?? 1, set: (v) => slid({ op: 'speed', v }) }) : null,
          h('small', { class: 'dim' }, 'it moves on the spot: the game takes it where it goes.'),
          body() ? h('div', { class: 'st-steps' }, back) : null,
        ];
      }
      const pose = b.pose || last.pose || {};
      const get = (f, i) => { const v = (body()?.pose || last.pose || {})[f]; return i === undefined ? v || 0 : v?.[i] || 0; };
      const open = numbers?.open;
      numbers = part && NUMBERS[part] ? h('details', { class: 'st-fine' }, h('summary', {}, `${partName(part)}, by number`), NUMBERS[part].map(([label, f, i, lo, hi]) => slide({ label, min: lo, max: hi, step: f === 'hips' ? 0.01 : 1, get: () => get(f, i), set: (v) => slid({ op: 'set', field: f, i, v }) }))) : h('details', { class: 'st-fine', hidden: true });
      if (open) numbers.open = true;
      return [
        head, seg,
        h('h3', {}, 'start from'),
        h('div', { class: 'st-chips' }, STARTS.map((s) => h('button', { class: 'chip', onclick: () => whole({ op: 'start', name: s }) }, s))),
        numbers,
        h('div', { class: 'st-checks' },
          check('breathe and shift its weight', !b.still, (on) => whole({ op: 'still', on: !on })),
          check('bend further than a body does', pose.loose, (on) => whole({ op: 'loose', on }))),
        h('div', { class: 'st-steps' }, h('button', { class: 'ib text', onclick: () => whole({ op: 'flip' }) }, 'left for right'), last.rig ? null : h('button', { class: 'ib text', onclick: () => ((fixing = true), dots.choose(null), tell(), redraw()) }, 'joints look wrong?'), body() ? back : null),
      ];
    },
  };
  return api;
}
