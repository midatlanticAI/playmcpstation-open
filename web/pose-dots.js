// The dots a person takes hold of, the ring that turns the part they picked, and what it says when a joint is
// near its end. The posing bench and the canvas both use this; where the dots are and what a pull does is theirs.
//   const dots = mountDots(layer, { h, pull(k, x, y, phase), turn(k, deg, phase), pick(k) })
//   dots.place({ head: [x, y], ... })   dots.strain([{ part, words, end, over }])

const NAMES = { head: 'head', chest: 'chest', hips: 'hips', hand: 'hand', foot: 'foot', elbow: 'elbow', knee: 'knee', arm: 'shoulder', wrist: 'wrist', hip: 'hip joint', ankle: 'ankle', neck: 'neck' };
export const partName = (k) => `${/[LR]$/.test(k) ? (k.endsWith('L') ? 'left ' : 'right ') : ''}${NAMES[k.replace(/[LR]$/, '')] || k}`;
export const PARTS = ['head', 'chest', 'hips', 'handL', 'handR', 'footL', 'footR', 'elbowL', 'elbowR', 'kneeL', 'kneeR'];
const R = 46; // the ring

let dressed = false;
export function mountDots(layer, { pull, turn, pick, nudge }) {
  if (!dressed) {
    // a sheet made here, because the studio's page allows no styles written into it
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    dressed = true;
  }
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'pd-ring none');
  svg.setAttribute('viewBox', '-60 -60 120 120');
  const grip = document.createElementNS(NS, 'circle'); // wide and unseen, easy to take
  const line = document.createElementNS(NS, 'circle');
  const knob = document.createElementNS(NS, 'circle');
  for (const [e, a] of [[line, { r: R, class: 'line' }], [grip, { r: R, class: 'grip' }], [knob, { r: 6, cx: 0, cy: -R, class: 'knob' }]]) (Object.entries(a).forEach(([k, v]) => e.setAttribute(k, v)), svg.append(e));
  const note = document.createElement('p');
  note.className = 'pd-note';
  note.hidden = true;
  note.setAttribute('role', 'status');
  layer.append(svg, note);
  const dots = new Map();
  let picked = null, at = {}, tight = new Map(), held = null, spun = 0;

  function set(list) {
    for (const [k, d] of dots) if (!list.includes(k)) (d.remove(), dots.delete(k));
    for (const k of list) {
      if (dots.has(k)) continue;
      const d = document.createElement('button');
      d.type = 'button';
      d.dataset.k = k;
      d.className = `pd${/elbow|knee/.test(k) ? ' small' : ''}`;
      d.title = d.ariaLabel = partName(k);
      d.onpointerdown = (e) => take(e, k, d);
      d.onfocus = () => choose(k);
      d.onkeydown = (e) => {
        const v = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (v) return e.preventDefault(), e.stopPropagation(), nudge(k, v[0] * (e.shiftKey ? 24 : 8), v[1] * (e.shiftKey ? 24 : 8));
        const t = { q: -5, e: 5 }[e.key.toLowerCase()];
        if (t && !e.ctrlKey && !e.metaKey) (e.preventDefault(), e.stopPropagation(), turn(k, e.shiftKey ? t * 3 : t, 'once'));
      };
      dots.set(k, d);
      layer.append(d);
    }
    if (picked && !list.includes(picked)) choose(null);
    draw();
  }
  function choose(k) {
    if (picked === k) return;
    picked = k;
    pick?.(k);
    draw();
  }
  function take(e, k, d) {
    if (e.button || !e.isPrimary) return;
    e.preventDefault();
    e.stopPropagation();
    d.focus({ preventScroll: true });
    d.setPointerCapture(e.pointerId);
    choose(k);
    held = 'pull';
    const from = [e.clientX, e.clientY];
    let moved = false;
    pull(k, 0, 0, 'start');
    d.onpointermove = (m) => {
      if (!moved && Math.hypot(m.clientX - from[0], m.clientY - from[1]) < 3) return;
      moved = true;
      pull(k, m.clientX - from[0], m.clientY - from[1], 'move');
    };
    d.onlostpointercapture = () => ((d.onpointermove = d.onlostpointercapture = null), (held = null), pull(k, 0, 0, moved ? 'end' : 'click'), draw());
    draw();
  }
  const angle = (e) => { const b = svg.getBoundingClientRect(); return (Math.atan2(e.clientY - b.top - b.height / 2, e.clientX - b.left - b.width / 2) * 180) / Math.PI; };
  for (const e0 of [grip, knob]) e0.addEventListener('pointerdown', (e) => {
    if (e.button || !e.isPrimary || !picked) return;
    e.preventDefault();
    e.stopPropagation();
    e0.setPointerCapture(e.pointerId);
    const k = picked;
    let last = angle(e), sum = 0;
    held = 'turn';
    spun = 0;
    turn(k, 0, 'start');
    const move = (m) => {
      let d = angle(m) - last;
      last = angle(m);
      d = d > 180 ? d - 360 : d < -180 ? d + 360 : d;
      sum += d;
      spun = sum;
      turn(k, sum, 'move');
      draw();
    };
    const end = () => (e0.removeEventListener('pointermove', move), e0.removeEventListener('lostpointercapture', end), (held = null), (spun = 0), turn(k, sum, 'end'), draw());
    e0.addEventListener('pointermove', move);
    e0.addEventListener('lostpointercapture', end);
  });

  function draw() {
    for (const [k, d] of dots) {
      const p = at[k], s = tight.get(k);
      d.hidden = !p;
      if (p) d.style.transform = `translate(${p[0]}px, ${p[1]}px)`;
      d.classList.toggle('on', k === picked);
      d.classList.toggle('tight', Boolean(s) && !s.over && !s.end);
      d.classList.toggle('end', Boolean(s && (s.end || s.over)));
    }
    const p = picked && at[picked];
    svg.classList.toggle('none', !p || held === 'pull');
    if (p) svg.style.transform = `translate(${p[0]}px, ${p[1]}px) rotate(${spun}deg)`;
    // one line at a time: about the part in hand, or the worst there is
    const s = (picked && tight.get(picked)) || (!held && [...tight.values()].find((x) => x.end || x.over || x.balance));
    const q = s && at[s.part];
    note.hidden = !q;
    if (q) {
      if (note.textContent !== s.words) note.textContent = s.words;
      note.classList.toggle('end', Boolean(s.end || s.over));
      const left = q[0] > layer.clientWidth - 300;
      note.style.transform = `translate(${Math.max(8, q[0] + (left ? -58 : 58))}px, ${q[1]}px) translate(${left ? '-100%' : '0'}, -50%)`;
    }
  }
  return {
    set,
    place(p) { at = p; draw(); },
    strain(list) { tight = new Map(); for (const s of list) if (!tight.has(s.part)) tight.set(s.part, s); draw(); },
    get picked() { return picked; },
    get held() { return held; },
    choose,
    remove() { svg.remove(); note.remove(); for (const d of dots.values()) d.remove(); dots.clear(); },
  };
}

const CSS = `
.pd { position: absolute; left: 0; top: 0; width: 40px; height: 40px; margin: -20px; padding: 0; border: 0; background: none; cursor: grab; touch-action: none; pointer-events: auto; }
.pd:active { cursor: grabbing; }
.pd::after { content: ""; position: absolute; inset: 13px; border-radius: 50%; border: 2px solid #fff; background: rgba(18, 17, 15, 0.5); box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.65); }
.pd.small { width: 30px; height: 30px; margin: -15px; }
.pd.small::after { inset: 10px; border-width: 1.5px; }
.pd:hover::after, .pd.on::after { background: #e5261f; }
.pd.tight::after { border-color: #ffb43a; }
.pd.end::after { border-color: #ffb43a; background: #ffb43a; }
.pd:focus-visible { outline: 2px solid #fff; outline-offset: -6px; border-radius: 50%; }
.pd[hidden] { display: none; }
.pd-ring { position: absolute; left: 0; top: 0; width: 120px; height: 120px; margin: -60px; overflow: visible; pointer-events: none; }
.pd-ring.none { display: none; }
.pd-ring .line { fill: none; stroke: #fff; stroke-width: 1.5; stroke-opacity: 0.8; stroke-dasharray: 3 5; }
.pd-ring .grip { fill: none; stroke: transparent; stroke-width: 16; pointer-events: stroke; cursor: alias; touch-action: none; }
.pd-ring .knob { fill: #e5261f; stroke: #fff; stroke-width: 1.5; pointer-events: auto; cursor: alias; touch-action: none; }
.pd-note { position: absolute; left: 0; top: 0; margin: 0; padding: 5px 9px; max-width: 220px; width: max-content; font-size: 13px; line-height: 1.35; color: #14120f; background: #ffb43a; border-radius: 3px; pointer-events: none; }
.pd-note[hidden] { display: none; }
.pd-note:not(.end) { background: rgba(18, 17, 15, 0.88); color: #ffcf80; }
`;
