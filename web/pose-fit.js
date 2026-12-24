// Gives a standing character with no skeleton one of its own: finds where its joints are from its shape,
// then decides how much each bone pulls each point of the surface. No model and no server: it measures.
//   fit(positions, index) -> { joints: {name:[x,y,z]}, bones, skinIndex, skinWeight, sure, notes }
// The shape is filled with small cubes first, so that "near" means near through the body: a hand beside
// a hip is far from it, and moving the hand leaves the hip alone.

export const PARENT = { hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', headTop: 'head' };
for (const s of ['L', 'R']) Object.assign(PARENT, { [`shoulder${s}`]: 'chest', [`arm${s}`]: `shoulder${s}`, [`elbow${s}`]: `arm${s}`, [`wrist${s}`]: `elbow${s}`, [`hand${s}`]: `wrist${s}`, [`hip${s}`]: 'hips', [`knee${s}`]: `hip${s}`, [`ankle${s}`]: `knee${s}`, [`toe${s}`]: `ankle${s}` });
export const JOINTS = Object.keys(PARENT);
// the piece of body that turns with a joint runs from it to these
const REACH = { hips: ['spine', 'hipL', 'hipR'], spine: ['chest'], chest: ['neck', 'shoulderL', 'shoulderR'], neck: ['head'], head: ['headTop'], shoulderL: ['armL'], shoulderR: ['armR'], armL: ['elbowL'], armR: ['elbowR'], elbowL: ['wristL'], elbowR: ['wristR'], wristL: ['handL'], wristR: ['handR'], hipL: ['kneeL'], hipR: ['kneeR'], kneeL: ['ankleL'], kneeR: ['ankleR'], ankleL: ['toeL'], ankleR: ['toeR'] };
export const MOVING = Object.keys(REACH);

const TALL = 110; // cubes from the ground to the top of the head

export function solid(pos, index) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) (lo[k] = Math.min(lo[k], pos[i + k])), (hi[k] = Math.max(hi[k], pos[i + k]));
  const cell = (hi[1] - lo[1]) / TALL;
  const n = [0, 1, 2].map((k) => Math.ceil((hi[k] - lo[k]) / cell) + 5);
  const o = lo.map((v) => v - 2 * cell);
  const at = (x, y, z) => x + n[0] * (y + n[1] * z);
  const grid = new Uint8Array(n[0] * n[1] * n[2]); // 0 unknown, 1 skin, 2 outside
  const mark = (x, y, z) => (grid[at(Math.floor((x - o[0]) / cell), Math.floor((y - o[1]) / cell), Math.floor((z - o[2]) / cell))] = 1);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
    const e = Math.max(Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]), Math.hypot(pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]), Math.hypot(pos[c] - pos[b], pos[c + 1] - pos[b + 1], pos[c + 2] - pos[b + 2]));
    const m = Math.min(400, Math.max(1, Math.ceil((e / cell) * 1.7)));
    for (let i = 0; i <= m; i++) for (let j = 0; j <= m - i; j++) {
      const u = i / m, v = j / m, w = 1 - u - v;
      mark(pos[a] * w + pos[b] * u + pos[c] * v, pos[a + 1] * w + pos[b + 1] * u + pos[c + 1] * v, pos[a + 2] * w + pos[b + 2] * u + pos[c + 2] * v);
    }
  }
  // what the air can reach is outside; the rest is body
  const step = [1, -1, n[0], -n[0], n[0] * n[1], -n[0] * n[1]];
  const queue = new Int32Array(grid.length);
  let q = 0, end = 1;
  grid[0] = 2;
  while (q < end) {
    const i = queue[q++];
    for (const s of step) { const j = i + s; if (j >= 0 && j < grid.length && !grid[j]) (grid[j] = 2), (queue[end++] = j); }
  }
  const body = new Uint8Array(grid.length);
  for (let i = 0; i < grid.length; i++) body[i] = grid[i] === 2 ? 0 : 1;
  return { body, n, o, cell, lo, hi, at, step };
}

const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// the runs of body met going from left to right at one height, each with its middle
function runs(g, y) {
  const [nx, , nz] = g.n;
  const out = [];
  let run = null;
  for (let x = 0; x < nx; x++) {
    let c = 0, zs = 0;
    for (let z = 0; z < nz; z++) if (g.body[g.at(x, y, z)]) (c++, (zs += z));
    if (c) {
      if (!run) out.push((run = { a: x, b: x, n: 0, x: 0, z: 0 }));
      (run.b = x), (run.n += c), (run.x += x * c), (run.z += zs);
    } else run = null;
  }
  for (const r of out) (r.x /= r.n), (r.z /= r.n);
  return out.filter((r) => r.n > 2);
}

export function landmarks(g) {
  const notes = [];
  const rows = [];
  for (let y = 0; y < g.n[1]; y++) rows.push(runs(g, y));
  const Y = (f) => Math.round(2 + f * TALL);
  // the middle line: between the feet and through the chest
  let sx = 0, sn = 0;
  for (let y = Y(0.02); y < Y(0.98); y++) if (rows[y].length) (sx += (rows[y][0].a + rows[y].at(-1).b) / 2), sn++;
  const mid = sx / sn;
  const trunk = (y) => rows[y].find((r) => r.a <= mid + 1 && r.b >= mid - 1);
  const m = { mid };
  for (const [s, dir] of [['L', 1], ['R', -1]]) {
    // the hand reaches furthest out; the armpit is the highest place where air shows between arm and trunk
    let tip = null, pit = null;
    for (let y = Y(0.25); y < Y(0.97); y++) for (const r of rows[y]) {
      const far = dir > 0 ? r.b : r.a;
      if (!tip || (far - tip.x) * dir > 0) tip = { x: far, y, z: r.z };
    }
    // the hand hangs on below its widest place: follow it to its end
    const outer = (y) => { const r = dir > 0 ? rows[y].at(-1) : rows[y][0]; return r && (r.x - mid) * dir > 0 ? r : null; };
    let end = tip;
    for (let y = tip.y, last = tip.x; y > Y(0.1); y--) {
      const r = outer(y);
      if (!r || Math.abs((dir > 0 ? r.b : r.a) - last) > 5 || (r.a <= mid && r.b >= mid)) break;
      (end = { x: r.x, y, z: r.z }), (last = dir > 0 ? r.b : r.a);
    }
    const hand = tip.y - end.y > TALL * 0.02 ? end : tip;
    const gaps = []; // the air between arm and trunk, height by height
    for (let y = hand.y + 2; y < Y(0.92); y++) {
      const list = dir > 0 ? rows[y] : [...rows[y]].reverse();
      const t = list.findIndex((r) => r.a <= mid + 1 && r.b >= mid - 1);
      if (t < 0 || t === list.length - 1) { if (pit && y - pit.y > 3) break; continue; }
      const [inner, arm] = [list[t], list[t + 1]];
      pit = { x: dir > 0 ? (inner.b + arm.a) / 2 : (inner.a + arm.b) / 2, y, arm: { x: arm.x, z: arm.z }, gaps };
      gaps[y] = pit.x;
    }
    m[s] = { hand, pit };
  }
  // the neck is the narrowest place above the shoulders
  const from = Math.max(m.L.pit?.y || 0, m.R.pit?.y || 0, Y(0.55)) + 3;
  let neck = null;
  const wide = (y) => { const r = trunk(y); return r ? r.b - r.a : 99; };
  for (let y = from; y < Y(0.94); y++) if (!neck || wide(y) < neck.w) neck = { y, w: wide(y) };
  m.neck = neck;
  // the crotch is the highest place where air shows between the legs, unless a skirt or a coat hides it
  let crotch = null;
  for (let y = Y(0.03); y < Y(0.6); y++) {
    const legs = rows[y].filter((r) => !(r.a <= mid && r.b >= mid));
    const l = legs.some((r) => r.a > mid && r.a - mid < TALL * 0.12), rr = legs.some((r) => r.b < mid && mid - r.b < TALL * 0.12);
    if (l && rr && !trunk(y)) crotch = y;
  }
  m.crotch = crotch;
  if (!m.L.pit || !m.R.pit) notes.push('arms');
  if (!crotch) notes.push('legs');
  return { ...m, rows, trunk, Y, notes };
}

// Where the joints are. The shape gives the hands, armpits, neck and feet; a body's own proportions give the rest.
export function placeJoints(g, m) {
  const unit = TALL;
  const j = {};
  const notes = [...m.notes];
  // depth: the middle of the body at that place
  const deep = (x, y, r = 3) => {
    let c = 0, s = 0;
    for (let yy = Math.round(y) - 1; yy <= Math.round(y) + 1; yy++) for (let xx = Math.round(x) - r; xx <= Math.round(x) + r; xx++) for (let z = 0; z < g.n[2]; z++) if (xx >= 0 && xx < g.n[0] && yy >= 0 && yy < g.n[1] && g.body[g.at(xx, yy, z)]) (c++, (s += z));
    return c ? s / c : null;
  };
  const pits = [m.L.pit, m.R.pit].filter(Boolean);
  const pitY = pits.length ? pits.reduce((s, p) => s + p.y, 0) / pits.length : m.Y(0.67);
  const pitX = pits.length ? pits.reduce((s, p) => s + Math.abs(p.x - m.mid), 0) / pits.length : unit * 0.11;
  // a big head on a small body: the shoulders sit in proportion to the neck, not to the whole height
  const armY = Math.min(pitY + 0.113 * unit, (m.neck?.y ?? 1e9) - 0.03 * unit);
  const top = m.neck && m.neck.y - armY < 0.12 * unit ? m.neck.y : armY + 0.07 * unit;
  const ground = 2;
  const up = armY - ground;
  const hipsY = ground + up * 0.725;
  const hipY = hipsY - up * 0.068;
  const ankY = ground + Math.min(0.077 * unit, up * 0.1);
  const z = (x, y, d) => deep(x, y) ?? d;
  const cz = z(m.mid, hipsY, g.n[2] / 2);
  const put = (name, x, y, zz) => (j[name] = [x, y, zz]);
  put('hips', m.mid, hipsY, cz);
  put('chest', m.mid, armY - up * 0.028, z(m.mid, armY - up * 0.028, cz));
  put('spine', m.mid, hipsY + (j.chest[1] - hipsY) * 0.33, z(m.mid, hipsY + (j.chest[1] - hipsY) * 0.33, cz));
  put('neck', m.mid, armY + (top - armY) * 0.37, z(m.mid, top, cz));
  put('head', m.mid, armY + (top - armY) * 0.93, z(m.mid, top, cz));
  put('headTop', m.mid, ground + unit * 0.985, j.head[2]);
  // which way the toes point is the front
  let front = 0;
  for (const [s, dir] of [['L', 1], ['R', -1]]) {
    const side = m[s];
    const ax = m.mid + dir * pitX * 1.02;
    put(`arm${s}`, ax, armY, z(ax - dir * 2, armY, cz));
    put(`shoulder${s}`, m.mid + dir * pitX * 0.2, armY, j[`arm${s}`][2]);
    const tip = [side.hand.x, side.hand.y, z(side.hand.x, side.hand.y, side.hand.z)];
    const on = (t) => {
      const p = lerp(tip, j[`arm${s}`], t);
      // the middle of the arm itself at that height, when the arm hangs free there
      const r = (dir > 0 ? m.rows[Math.round(p[1])]?.at(-1) : m.rows[Math.round(p[1])]?.[0]);
      if (r && Math.abs(r.x - p[0]) < 0.05 * unit && !(r.a <= m.mid && r.b >= m.mid)) return [(r.x + p[0]) / 2, p[1], r.z];
      return [p[0], p[1], z(p[0], p[1], p[2])];
    };
    put(`wrist${s}`, ...on(0.31));
    put(`elbow${s}`, ...on(0.65));
    j[`hand${s}`] = tip;
    // legs: each one's own middle where they stand apart
    const leg = (y, guess) => { const r = (m.rows[Math.round(y)] || []).filter((q) => (q.x - m.mid) * dir > 0 && !(q.a <= m.mid && q.b >= m.mid) && Math.abs(q.x - m.mid) < unit * 0.25).sort((a, b) => b.n - a.n)[0]; return r ? [r.x, r.z] : [m.mid + dir * guess, z(m.mid + dir * guess, y, cz)]; };
    const [fx, fz] = leg(ankY + 2, pitX * 0.9);
    put(`ankle${s}`, fx, ankY, fz);
    const hipX = m.mid + dir * pitX * 0.52;
    put(`hip${s}`, hipX, hipY, z(hipX, hipY, cz));
    const ky = ankY + (hipY - ankY) * 0.5;
    const [kx, kz] = leg(ky, (Math.abs(fx - m.mid) + pitX * 0.52) / 2);
    put(`knee${s}`, (kx + (fx + hipX) / 2) / 2, ky, kz);
    // the foot sticks out in front of the ankle
    let a = Infinity, b = -Infinity;
    for (let x = Math.round(fx - 5); x <= fx + 5; x++) for (let y = 2; y < 6; y++) for (let zz = 0; zz < g.n[2]; zz++) if (g.body[g.at(x, y, zz)]) (a = Math.min(a, zz)), (b = Math.max(b, zz));
    const f = b - fz > fz - a ? 1 : -1;
    front += f * Math.max(b - fz, fz - a);
    j[`toe${s}`] = [fx + dir * unit * 0.015, ground + unit * 0.018, f];
    j[`toe${s}`].ends = [a, b];
  }
  const f = front >= 0 ? 1 : -1;
  for (const s of ['L', 'R']) { const t = j[`toe${s}`], [a, b] = t.ends, fz = j[`ankle${s}`][2]; t[2] = fz + ((f > 0 ? b : a) - fz) * 0.6; delete t.ends; }
  const joints = {};
  for (const [k, p] of Object.entries(j)) joints[k] = p.map((v, i) => g.o[i] + (v + (i === 1 ? 0 : 0.5)) * g.cell);
  return { joints, front: f, notes };
}

// How much each bone pulls each point: nearness through the body, blended over the joints.
export function weigh(g, joints, pos, index, m) {
  const { body, n, o, cell } = g;
  const nb = MOVING.length, size = body.length;
  const cellOf = (p) => { const c = p.map((v, k) => Math.max(0, Math.min(n[k] - 1, Math.floor((v - o[k]) / cell)))); return g.at(...c); };
  const near = []; // the 26 neighbours and how far they are
  for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (x || y || z) near.push([g.at(x, y, z), Math.round(Math.hypot(x, y, z) * 10)]);
  const verts = pos.length / 3;
  const own = new Int32Array(verts);
  for (let v = 0; v < verts; v++) own[v] = cellOf([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
  const W = new Float32Array(verts * nb);
  const dist = new Uint16Array(size);
  // The flank under the armpit is close to the arm and must not go up with it: on the trunk's side of the
  // line from the armpit to the top of the shoulder, an arm bone finds it four times as far.
  const flank = {};
  for (const [s, dir] of [['L', 1], ['R', -1]]) {
    const pit = m?.[s].pit;
    if (!pit) continue;
    const slow = (flank[s] = new Uint8Array(size)), ax = (joints[`arm${s}`][0] - o[0]) / cell, ay = (joints[`arm${s}`][1] - o[1]) / cell;
    let low = pit.gaps.findIndex((v) => v !== undefined);
    for (let y = 0; y < n[1]; y++) {
      if (y < pit.y && pit.gaps[y] !== undefined) low = y;
      const t = Math.max(0, (y - pit.y) / Math.max(1, ay - pit.y)); // at the armpit: its own place; at the joint: a little inside it
      const edge = (y < pit.y ? pit.gaps[low] : pit.x + (ax - dir * 1.5 - pit.x) * t) + dir * 0.5;
      for (let x = 0; x < n[0]; x++) if ((x - edge) * dir < 0) for (let z = 0; z < n[2]; z++) slow[g.at(x, y, z)] = 1;
    }
  }
  MOVING.forEach((name, b) => {
    dist.fill(65535);
    const slow = /^(arm|elbow|wrist)/.test(name) ? flank[name.at(-1)] : null;
    const rings = [[]];
    const put = (i, d) => { if (d < dist[i]) (dist[i] = d), (rings[d] ||= []).push(i); };
    for (const to of REACH[name]) {
      const A = joints[name], B = joints[to], len = Math.ceil(Math.hypot(...A.map((v, k) => v - B[k])) / cell) * 2 + 1;
      for (let t = 0; t <= len; t++) { const c = cellOf(lerp(A, B, t / len)); if (body[c]) put(c, 0); }
    }
    for (let d = 0; d < rings.length && d < 1100; d++) for (const i of rings[d] || []) if (dist[i] === d) for (const [s, w] of near) { const k = i + s; if (body[k]) put(k, d + (slow && slow[k] ? w * 4 : w)); }
    for (let v = 0; v < verts; v++) { const d = dist[own[v]]; W[v * nb + b] = d === 65535 ? 0 : 1 / Math.pow(d / 10 + 0.8, 4); }
  });
  // points at the same place are one point, so seams of the texture do not open; then neighbours even each other out
  const key = new Map(), one = new Int32Array(verts);
  let count = 0;
  for (let v = 0; v < verts; v++) { const k = `${Math.round(pos[v * 3] / cell * 200)},${Math.round(pos[v * 3 + 1] / cell * 200)},${Math.round(pos[v * 3 + 2] / cell * 200)}`; let q = key.get(k); if (q === undefined) key.set(k, (q = count++)); one[v] = q; }
  let A = new Float32Array(count * nb);
  for (let v = 0; v < verts; v++) { let s = 0; for (let b = 0; b < nb; b++) s += W[v * nb + b]; if (!s) { W[v * nb] = 1; s = 1; } for (let b = 0; b < nb; b++) A[one[v] * nb + b] = W[v * nb + b] / s; }
  const from = new Uint32Array(index.length * 2), to = new Uint32Array(index.length * 2);
  let e = 0;
  for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) { const a = one[index[t + k]], b = one[index[t + ((k + 1) % 3)]]; (from[e] = a), (to[e++] = b), (from[e] = b), (to[e++] = a); }
  let edge = 0, c = 0;
  for (let t = 0; t < index.length; t += 30) { const a = index[t] * 3, b = index[t + 1] * 3; edge += Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]); c++; }
  const rounds = Math.max(4, Math.min(60, Math.round(Math.pow((1.8 * cell) / (edge / c), 2)))); // the same softness whatever the size of the triangles
  const deg = new Float32Array(count);
  for (let i = 0; i < e; i++) deg[from[i]]++;
  for (let r = 0; r < rounds; r++) {
    const N = new Float32Array(count * nb);
    for (let i = 0; i < e; i++) { const f = from[i] * nb, q = to[i] * nb; for (let b = 0; b < nb; b++) N[f + b] += A[q + b]; }
    for (let v = 0; v < count; v++) for (let b = 0; b < nb; b++) N[v * nb + b] = deg[v] ? 0.5 * A[v * nb + b] + (0.5 * N[v * nb + b]) / deg[v] : A[v * nb + b];
    A = N;
  }
  const skinIndex = new Uint16Array(verts * 4), skinWeight = new Float32Array(verts * 4);
  for (let v = 0; v < verts; v++) {
    const q = one[v] * nb, best = [];
    for (let b = 0; b < nb; b++) { const w = A[q + b]; if (w > 0.01) best.push([w, b]); }
    best.sort((a, b) => b[0] - a[0]).splice(4);
    const s = best.reduce((x, [w]) => x + w, 0) || 1;
    best.forEach(([w, b], k) => ((skinIndex[v * 4 + k] = JOINTS.indexOf(MOVING[b])), (skinWeight[v * 4 + k] = w / s)));
  }
  return { skinIndex, skinWeight };
}

export function fit(pos, index, fixed) {
  const g = solid(pos, index);
  const m = landmarks(g);
  const p = placeJoints(g, m);
  if (fixed) Object.assign(p.joints, fixed);
  // how thick the trunk is, so a hand can rest on it and not go through it
  const cy = Math.round((p.joints.chest[1] * 0.5 + p.joints.spine[1] * 0.5 - g.o[1]) / g.cell);
  const x0 = Math.round((p.joints.hips[0] - g.o[0]) / g.cell);
  let a = Infinity, b = -Infinity;
  for (let y = cy - 3; y <= cy + 3; y++) for (let z = 0; z < g.n[2]; z++) if (g.body[g.at(x0, y, z)]) (a = Math.min(a, z)), (b = Math.max(b, z));
  const r = m.trunk(cy);
  const wide = m.L.pit && m.R.pit ? (m.L.pit.x - m.R.pit.x) / 2 : r ? (r.b - r.a) / 2 : TALL * 0.1;
  const trunk = { w: wide * g.cell, d: ((b - a) / 2) * g.cell, z: g.o[2] + ((a + b) / 2) * g.cell };
  return { ...p, ...weigh(g, p.joints, pos, index, m), tall: g.hi[1] - g.lo[1], ground: g.lo[1], trunk };
}
