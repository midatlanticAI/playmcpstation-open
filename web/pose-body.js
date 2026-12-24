// Turns "this hand goes here" into a whole body that could stand that way.
// A pose is what the person asked for, measured in arm and leg lengths, so one pose fits any body:
//   { hips: [x,y,z], bend: [x,y,z], look: [x,y,z], handL: [x,y,z], elbowL: deg, footL: [x,y,z], kneeL: deg, ... }
// hips and feet are moves from where the body stood; hands are measured from the shoulder; bend and look are degrees.
// turnL is a hand's own turn [bend, side, twist], stepL a foot's [toes down, out, tilt], spin the whole hips' [x, y, z].
// loose: true lets joints go further than a real body's do.

import { PARENT, JOINTS } from './pose-fit.js';

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => mul(a, 1 / (len(a) || 1));
const mid = (v, a, b) => Math.max(a, Math.min(b, v));
// turns are quaternions [x,y,z,w]
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const inv = (q) => [-q[0], -q[1], -q[2], q[3]];
const turn = (q, v) => { const t = mul(cross(q, v), 2); return add(add(v, mul(t, q[3])), cross(q, t)); };
const about = (axis, deg) => { const r = (deg * Math.PI) / 360; return [...mul(unit(axis), Math.sin(r)), Math.cos(r)]; };
const swing = (a, b) => { // the shortest turn that takes direction a to b
  const u = unit(a), v = unit(b), d = dot(u, v);
  if (d < -0.9999) return about(Math.abs(u[0]) < 0.9 ? cross(u, [1, 0, 0]) : cross(u, [0, 1, 0]), 180);
  const c = cross(u, v), q = [...c, 1 + d], n = Math.hypot(...q);
  return q.map((x) => x / n);
};
const mixq = (a, b, t) => { const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1, q = a.map((v, i) => v + (b[i] * s - v) * t), n = Math.hypot(...q); return q.map((x) => x / n); };
const euler = (e) => qmul(about([0, 1, 0], e[1]), qmul(about([1, 0, 0], e[0]), about([0, 0, 1], e[2])));
export const vec = { add, sub, mul, dot, cross, len, unit, turn, inv, about, qmul, swing };

const SIDES = [['L', 1], ['R', -1]];
// how far a healthy adult's joints go: [where it gets hard, where it ends], both ways
export const RANGE = {
  bend: [[-20, 55, -30, 80], [-35, 35, -50, 50], [-24, 24, -36, 36]],
  look: [[-40, 40, -58, 55], [-60, 60, -80, 80], [-28, 28, -42, 42]],
  turn: [[-55, 60, -72, 80], [-20, 20, -34, 34], [-65, 65, -90, 90]],
  step: [[-15, 35, -25, 50], [-25, 30, -35, 45], [-14, 14, -26, 26]],
  elbow: [[-60, 80, -75, 100]],
  knee: [[-28, 28, -40, 45]],
};
const LOOSE = 1.7;
const hold = (kind, i, v, loose) => { const [, , a, b] = RANGE[kind][i], k = loose ? LOOSE : 1; return mid(v, Math.max(-175, a * k), Math.min(175, b * k)); };
const held = (kind, v, loose) => v.map((x, i) => hold(kind, i, x, loose));
const back = (q) => { // degrees again from a turn, in the order euler() puts them together
  const [x, y, z, w] = q, m = 2 * (w * x - y * z);
  return [Math.asin(mid(m, -1, 1)), Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y)), Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z))].map((v) => (v * 180) / Math.PI);
};
// where an upper arm or a thigh can point, seen from the body: x outward, y up, z to the front
const CONES = {
  arm: (y, z) => ({ z: -(y <= 0 ? 0.52 - 0.34 * y : 0.52 - 0.27 * y), x: z > 0 ? -(0.2 + 0.5 * z) : -0.14, out: 1, up: 1 }),
  thigh: (y, z) => ({ z: -0.52, x: -0.38, out: 0.74 + 0.16 * Math.max(0, z), up: 0.12 + 0.5 * Math.max(0, z) }),
};
function cone(kind, v) {
  let u = unit(v), moved = 0;
  for (let i = 0; i < 6; i++) {
    const c = CONES[kind](u[1], u[2]), n = [mid(u[0], c.x, c.out), Math.min(u[1], c.up), Math.max(u[2], c.z)];
    const d = len(sub(n, u));
    if (d < 1e-4) break;
    moved += d;
    u = unit(n);
  }
  return { u, moved };
}

export function makeBody({ joints, front = 1, trunk, ground = 0 }) {
  const J = joints;
  const arm = Object.fromEntries(SIDES.map(([s]) => [s, len(sub(J[`elbow${s}`], J[`arm${s}`])) + len(sub(J[`wrist${s}`], J[`elbow${s}`]))]));
  const leg = Object.fromEntries(SIDES.map(([s]) => [s, len(sub(J[`knee${s}`], J[`hip${s}`])) + len(sub(J[`ankle${s}`], J[`knee${s}`]))]));
  const legs = (leg.L + leg.R) / 2;

  const rest = () => {
    const p = { hips: [0, 0, 0], bend: [0, 0, 0], look: [0, 0, 0], spin: [0, 0, 0] };
    for (const [s] of SIDES) {
      p[`hand${s}`] = mul(sub(J[`wrist${s}`], J[`arm${s}`]), 1 / arm[s]);
      p[`foot${s}`] = [0, 0, 0];
      p[`elbow${s}`] = p[`knee${s}`] = 0;
      p[`turn${s}`] = [0, 0, 0];
      p[`step${s}`] = [0, 0, 0];
    }
    return p;
  };

  // two bones and a goal: where the middle joint goes
  function reach(A, T, a, b, pole, deg) {
    let d = sub(T, A), n = len(d);
    if (n < 1e-6) (d = [0, -1, 0]), (n = 1);
    const dir = mul(d, 1 / n);
    // neither locked straight nor folded through itself
    const near = Math.sqrt(a * a + b * b - 2 * a * b * Math.cos((38 * Math.PI) / 180));
    const L = mid(n, near, (a + b) * 0.998);
    const along = (a * a - b * b + L * L) / (2 * L);
    const out = Math.sqrt(Math.max(0, a * a - along * along));
    let side = sub(pole, mul(dir, dot(pole, dir)));
    if (len(side) < 1e-3) side = cross(dir, [1, 0, 0.3]);
    side = unit(side);
    if (deg) side = turn(about(dir, deg), side);
    return { E: add(A, add(mul(dir, along), mul(side, out))), T: add(A, mul(dir, L)) };
  }

  // the same, kept to where a shoulder or a hip lets the upper bone point
  function limb(kind, Q0, dir, A, T, a, b, pole, deg, loose) {
    const r = reach(A, T, a, b, pole, deg);
    if (loose) return { ...r, moved: 0 };
    const folded = len(sub(T, A)) < len(sub(r.T, A)) - 1e-6 ? len(sub(T, r.T)) / (a + b) : 0; // it does not fold any smaller
    const v = turn(inv(Q0), sub(r.E, A)), c = cone(kind, [v[0] * dir, v[1], v[2] * front]);
    if (c.moved < 1e-3) return { ...r, moved: folded };
    const E = add(A, mul(turn(Q0, [c.u[0] * dir, c.u[1], c.u[2] * front]), a));
    // from there the lower bone goes as near to the goal as it can
    let d = unit(sub(T, E));
    const up = unit(sub(A, E)), cos = dot(d, up), most = Math.cos((38 * Math.PI) / 180);
    if (cos > most) { const f = unit(sub(d, mul(up, cos))); d = add(mul(up, most), mul(f, Math.sqrt(1 - most * most))); }
    const end = add(E, mul(d, b));
    return { E, T: end, moved: Math.max(folded, len(sub(end, r.T)) / (a + b)) };
  }

  // a hand's own turn: bent toward the palm, to the side, and twisted with the forearm
  const wrist = (low, dir, flex, side, twist) => {
    const l = unit(low), f = unit(sub([0, 0, front], mul(l, l[2] * front))), k = cross(l, f);
    const v = add(mul(f, -flex * dir * front), mul(k, side)), n = len(v);
    return qmul(n > 1e-6 ? about(v, n) : [0, 0, 0, 1], about(low, twist * dir));
  };
  const unwrist = (low, dir, q) => {
    const l = unit(low), t = dot(q, l), n = Math.hypot(t, q[3]) || 1, T = [...mul(l, t / n), q[3] / n], S = qmul(q, inv(T));
    const f = unit(sub([0, 0, front], mul(l, l[2] * front))), k = cross(l, f);
    const g = S[3] < 0 ? -1 : 1, a = 2 * Math.acos(mid(S[3] * g, -1, 1)) * (180 / Math.PI), v = mul(unit(S.slice(0, 3)), a * g);
    let w = 2 * Math.atan2(t, q[3]) * (180 / Math.PI);
    if (w > 180) w -= 360; else if (w < -180) w += 360;
    return [-dot(v, f) * dir * front, dot(v, k), w * dir];
  };

  // where the hips were put, before a far reach takes them down a little more: hands are measured from there
  const base = (p) => add(J.hips, mul(p.hips, legs));

  // where a foot was put. Turning the hips turns the whole person around them, legs too.
  const footAt = (p, s) => { const f = add(J[`ankle${s}`], mul(p[`foot${s}`], legs)); return p.spin.some(Boolean) ? add(base(p), turn(euler(p.spin), sub(f, base(p)))) : f; };
  const footFrom = (p, s, at) => mul(sub(p.spin.some(Boolean) ? add(base(p), turn(inv(euler(p.spin)), sub(at, base(p)))) : at, J[`ankle${s}`]), 1 / legs);

  // the same for a hand, measured from its shoulder
  const handAt = (p, s) => add(base(p), turn(euler(p.spin), add(sub(J[`arm${s}`], J.hips), mul(p[`hand${s}`], arm[s]))));
  const handFrom = (p, s, at) => mul(sub(turn(inv(euler(p.spin)), sub(at, base(p))), sub(J[`arm${s}`], J.hips)), 1 / arm[s]);

  // every joint's place and turn for a pose
  function solve(p, alone) { // alone: the back as it was set, whatever the hands want
    const Q = {}, P = {};
    const F = (name, q) => { const up = PARENT[name]; Q[name] = q; P[name] = add(P[up], turn(Q[up], sub(J[name], J[up]))); };
    P.hips = base(p);
    // a hand that wants to go further than the arm takes the back along
    let bend = [...p.bend];
    const half = (e, k) => euler([e[0] * k * front, e[1] * k, e[2] * k]);
    const goal = Object.fromEntries(SIDES.map(([s]) => [s, handAt(p, s)]));
    const spin = euler(p.spin);
    const wide = p.loose ? LOOSE : 1;
    const upper = () => {
      Q.hips = qmul(spin, half(bend, 0.12));
      F('spine', qmul(Q.hips, half(bend, 0.44)));
      F('chest', qmul(Q.spine, half(bend, 0.44)));
      for (const [s] of SIDES) {
        F(`shoulder${s}`, Q.chest);
        F(`arm${s}`, Q.chest);
        // a shoulder rises with a raised arm, and the arm reaches from there
        const lift = mid(turn(inv(Q.chest), sub(goal[s], P[`arm${s}`]))[1] / arm[s], 0, 1); // up is the chest's own up: leaning is not lifting
        if (lift > 0) (F(`shoulder${s}`, qmul(Q.chest, about([0, 0, 1], (s === 'L' ? 1 : -1) * lift * 22))), F(`arm${s}`, Q.chest));
      }
    };
    upper();
    const sink = Math.max(0.0, 0.62 + p.hips[1]) * legs; // how much further down the knees can take it
    let down = 0;
    const far = Object.fromEntries(SIDES.map(([s]) => [s, mid((len(sub(goal[s], P[`arm${s}`])) / arm[s] - 1.005) * 8, 0, 1)]));
    const wish = { ...goal };
    const heel = {};
    // many small steps: it stops as soon as the hand is there, so a small pull is always a small move
    for (let n = 0; n < 40 && !alone; n++) {
      const more = [0, 0, 0];
      for (const [s, dir] of SIDES) {
        const d = sub(goal[s], P[`arm${s}`]), over = len(d) / arm[s] - 1.005; // straight arms at rest are not a far reach
        if (over <= 0 || !far[s]) continue; // only the hand that reaches: the other one is not worth bending for
        const u = unit(d), k = (Math.min(over, 0.2) * 16 + Math.min(1, over * 40) * 0.25) * Math.min(1, far[s] * 3);
        const b = turn(inv(spin), u); // as the body sees it
        const up = turn(inv(spin), unit(sub(P[`arm${s}`], P.hips))); // leaning over helps until the shoulder starts to go down
        more[0] += k * b[2] * front - k * 0.5 * Math.max(0, u[1] - 0.6) + k * 1.4 * Math.max(0, -u[1] - 0.5);
        more[1] += k * b[2] * -dir * 0.8;
        const g = b[0] * Math.max(0, up[1]) - Math.max(0, b[1]) * up[0];
        more[2] += -k * Math.sign(g) * Math.max(0, Math.abs(g) - 0.15) * 0.9; // and nobody bends far for a finger's width
        if (u[1] < -0.4) down = Math.min(sink, down + Math.min(over, 0.12) * arm[s] * 0.22 * Math.min(1, (-u[1] - 0.4) * 3));
      }
      if (!more.some((v) => Math.abs(v) > 1e-3)) break;
      bend = bend.map((v, i) => mid(v + more[i], RANGE.bend[i][2] * wide, RANGE.bend[i][3] * wide));
      P.hips = add(base(p), turn(spin, [0, -down, -front * down * 0.35])); // weight goes back as the body goes down
      for (const [s] of SIDES) goal[s] = add(wish[s], mul(sub(P.hips, base(p)), 1 - far[s])); // the other hand comes along
      upper();
    }
    F('neck', qmul(Q.chest, half(p.look, 0.4)));
    F('head', qmul(Q.neck, half(p.look, 0.6)));
    F('headTop', Q.head);
    for (const [s, dir] of SIDES) {
      const [A, E, W, H] = [`arm${s}`, `elbow${s}`, `wrist${s}`, `hand${s}`];
      const up = sub(J[E], J[A]), low = sub(J[W], J[E]);
      // elbows hang down and back, and turn out as the hand goes up
      const g = turn(inv(Q.chest), unit(sub(goal[s], P[A])));
      const pole = turn(Q.chest, [dir * (0.55 + 0.5 * Math.max(0, g[1])), -0.8, -front * 0.55]);
      const r = limb('arm', Q.chest, dir, P[A], goal[s], len(up), len(low), pole, p[E] * dir, p.loose);
      far[W] = r.moved;
      Q[A] = qmul(Q.chest, swing(up, turn(inv(Q.chest), sub(r.E, P[A]))));
      F(E, Q[A]);
      const plain = qmul(Q[A], swing(low, turn(inv(Q[A]), sub(r.T, P[E]))));
      // turning the palm turns the forearm along: half of it happens before the wrist
      const [flex, side, twist] = p[`turn${s}`];
      Q[E] = qmul(plain, about(low, twist * 0.5 * dir));
      F(W, qmul(plain, wrist(low, dir, flex, side, twist)));
      F(H, Q[W]);
      const [T, K, N, O] = [`hip${s}`, `knee${s}`, `ankle${s}`, `toe${s}`];
      F(T, Q.hips);
      const thigh = sub(J[K], J[T]), shin = sub(J[N], J[K]);
      const foot = footAt(p, s), high = p[`foot${s}`][1] * legs;
      // a knee points forward from a hanging leg and up from a raised one: the way it points turns with the leg
      let l, lifted = 0, at = foot;
      const air = mid(high / (legs * 0.35), 0, 1);
      for (let n = 0; n < 4; n++) {
        const seen = turn(inv(Q.hips), sub(at, P[T]));
        l = limb('thigh', Q.hips, dir, P[T], at, len(thigh), len(shin), turn(Q.hips, turn(swing([0, -1, 0], seen), [dir * 0.18, 0, front])), p[K] * -dir, p.loose);
        // an ankle only folds so far: in a deep crouch the heel comes up and the weight is on the toes
        const up = turn(inv(spin), sub(l.E, l.T)), lean = (Math.atan2(up[2] * front, Math.max(0.05, up[1])) * 180) / Math.PI;
        const need = mid(lifted + lean - 34 - lifted, 0, 55) * (1 - air);
        if (p.loose || Math.abs(need - lifted) < 0.5) break;
        lifted += (need - lifted) * 0.8;
        const ball = sub(J[N], J[O]);
        at = add(foot, turn(spin, sub(turn(about([1, 0, 0], lifted * front), ball), ball)));
      }
      far[N] = l.moved;
      Q[T] = qmul(Q.hips, swing(thigh, turn(inv(Q.hips), sub(l.E, P[T]))));
      F(K, Q[T]);
      Q[K] = qmul(Q[T], swing(shin, turn(inv(Q[T]), sub(l.T, P[K]))));
      F(N, Q[K]);
      // a foot on the ground lies flat; one in the air hangs a little with the shin
      const step = p[`step${s}`];
      Q[N] = qmul(mixq(qmul(spin, about([1, 0, 0], lifted * front)), Q[K], air * 0.75), euler([step[0] * front, step[1] * dir, step[2] * dir]));
      heel[s] = lifted;
      F(O, Q[N]);
    }
    return { Q, P, bend, miss: far, heel };
  }

  // the things a person can take hold of
  const face = [0, (J.headTop[1] - J.head[1]) * 0.45, front * (J.headTop[1] - J.head[1]) * 0.62];
  const HANDLES = ['head', 'chest', 'hips', 'handL', 'handR', 'footL', 'footR', 'elbowL', 'elbowR', 'kneeL', 'kneeR'];
  const spot = (h, r) => (h.startsWith('hand') ? r.P[`wrist${h[4]}`] : h.startsWith('foot') ? r.P[`ankle${h[4]}`] : h === 'head' ? add(r.P.head, turn(r.Q.head, face)) : r.P[h]);

  // hands ride along with the chest while something under them changes
  function carry(p, from, change) {
    const was = Object.fromEntries(SIDES.map(([k]) => [k, turn(inv(from.Q.chest), sub(from.P[`wrist${k}`], from.P.chest))]));
    // the lean and the knees that a far reach brought along are the person's own from here on
    p.bend = [...from.bend];
    const feet = Object.fromEntries(SIDES.map(([q]) => [q, footAt(p, q)]));
    p.hips = mul(sub(from.P.hips, J.hips), 1 / legs);
    for (const [q] of SIDES) p[`foot${q}`] = footFrom(p, q, feet[q]);
    change();
    const now = solve(p, true);
    for (const [k] of SIDES) p[`hand${k}`] = handFrom(p, k, add(now.P.chest, turn(now.Q.chest, was[k])));
  }

  // the pose with one handle pulled to a place; everything else stays as it reasonably can
  function pull(pose, h, to) {
    const p = structuredClone(pose);
    const r = solve(pose);
    const s = h.at(-1);
    const dir = s === 'L' ? 1 : -1;
    if (h === 'hips') {
      const feet = Object.fromEntries(SIDES.map(([q]) => [q, footAt(pose, q)])), plant = (o) => { for (const [q] of SIDES) o[`foot${q}`] = footFrom(o, q, feet[q]); return o; };
      const d = mul(sub(to, J.hips), 1 / legs);
      d[1] = mid(d[1], -0.92, 0.9);
      p.hips = d;
      // both feet stay where they are, so the hips go only as far as the legs do
      for (let k = 0; k < 8; k++) for (const [q] of SIDES) {
        const hip = add(add(J.hips, mul(p.hips, legs)), turn(euler(p.spin), sub(J[`hip${q}`], J.hips))), foot = feet[q], v = sub(hip, foot), n = len(v);
        if (n > leg[q] * 0.997) p.hips = add(p.hips, mul(v, (leg[q] * 0.997 - n) / n / legs));
      }
      plant(p);
      // and only as far as the knees and the hip joints can follow with the feet where they are
      const off = (q) => { const z = solve(q, true); return Math.max(z.miss.ankleL, z.miss.ankleR); };
      const was = off(pose);
      if (!p.loose && off(p) > Math.max(0.02, was + 0.005)) {
        let a = 0, b = 1;
        const at = (t) => plant({ ...p, hips: add(pose.hips, mul(sub(p.hips, pose.hips), t)) });
        for (let n = 0; n < 12; n++) { const t = (a + b) / 2; off(at(t)) > Math.max(0.02, was + 0.005) ? (b = t) : (a = t); }
        Object.assign(p, at(a));
      }
    } else if (h === 'chest') {
      carry(p, r, () => {
        // from where the chest is now, so taking hold of it changes nothing
        const lean = (at) => { const a = mul(sub(at, r.P.hips), 1 / len(sub(J.chest, J.hips))), up = Math.max(0.3, a[1]); return [Math.atan2(a[2] * front, up), -Math.atan2(a[0], up)].map((v) => (v * 180 * 1.25) / Math.PI); };
        const [now, was] = [lean(to), lean(r.P.chest)];
        p.bend[0] = hold('bend', 0, r.bend[0] + now[0] - was[0], p.loose);
        p.bend[2] = hold('bend', 2, r.bend[2] + now[1] - was[1], p.loose);
      });
    } else if (h === 'head') {
      // the face turns to where it was pulled
      const v = turn(inv(r.Q.chest), sub(sub(to, r.P.head), [0, face[1], 0]));
      const flat = Math.max(1e-3, Math.hypot(v[0], v[2]));
      p.look = [hold('look', 0, (-Math.atan2(v[1], flat) * 180) / Math.PI, p.loose), hold('look', 1, (Math.atan2(v[0] * front, v[2] * front) * 180) / Math.PI, p.loose), pose.look[2]];
    } else if (h.startsWith('hand')) {
      const T = [...to];
      T[1] = Math.max(T[1], ground + arm[s] * 0.12);
      // a hand slides around the trunk and not through it, and keeps to the side of the body it was on
      if (trunk) {
        const c = r.P.hips, top = r.P.neck[1], low = c[1] - legs * 0.12;
        const ease = mid(Math.min(top - T[1], T[1] - low) / (legs * 0.16), 0, 1); // thinner towards both ends, so nothing snaps
        if (ease > 0) {
          const t = (T[1] - c[1]) / (r.P.chest[1] - c[1] || 1), line = add(c, mul(sub(r.P.chest, c), t)), cz = line[2] + trunk.z - J.hips[2];
          const w = trunk.w * 1.12 * ease, d = (trunk.d + arm[s] * 0.1) * ease;
          const x = (T[0] - line[0]) / w, z = ((T[2] - cz) * front) / d;
          if (x * x + z * z < 1) {
            const from = (r.P[`wrist${s}`][2] - cz) * front < -0.3 * d ? 0.6 : -0.6;
            const v = [x, z - from], n = Math.hypot(...v) || 1, u = [v[0] / n, v[1] / n], k = -u[1] * from + Math.sqrt(1 - from * from * u[0] * u[0]);
            T[0] = line[0] + u[0] * k * w;
            T[2] = cz + (from + u[1] * k) * d * front;
          }
        }
      }
      let v = handFrom(p, s, T);
      const n = len(v);
      const most = 1.45 + 1.5 * Math.max(0, -v[1] / n); // the floor is far for an arm, and the knees take it there
      if (n > most) v = mul(v, most / n);
      p[h] = v;
    } else if (h.startsWith('foot')) {
      const T = [...to];
      T[1] = Math.max(T[1], J[`ankle${s}`][1]);
      const tipped = turn(euler(p.spin), [0, 1, 0])[1] < 0.95;
      const hip = r.P[`hip${s}`], v = sub(T, hip), n = len(v);
      p[h] = footFrom(p, s, n > leg[s] * 0.997 ? add(hip, mul(v, (leg[s] * 0.997) / n)) : T);
      if (!tipped) p[h][1] = Math.max(0, p[h][1]);
    } else {
      // an elbow or a knee swings around the line between its two ends
      const armed = h.startsWith('elbow');
      const [A, B] = armed ? [r.P[`arm${s}`], r.P[`wrist${s}`]] : [r.P[`hip${s}`], r.P[`ankle${s}`]];
      const ax = unit(sub(B, A)), flat = (v) => sub(v, mul(ax, dot(v, ax)));
      const a = flat(sub(r.P[h], A)), b = flat(sub(to, A));
      if (len(a) > 1e-4 && len(b) > 1e-4) {
        const deg = (Math.atan2(dot(cross(a, b), ax), dot(a, b)) * 180) / Math.PI;
        p[h] = hold(armed ? 'elbow' : 'knee', 0, p[h] + deg * (armed ? dir : -dir), p.loose);
      }
    }
    return p;
  }

  // the pose with one part turned around a line in space
  function rotate(pose, h, axis, deg) {
    const p = structuredClone(pose), r = solve(pose), s = h.at(-1), dir = s === 'L' ? 1 : -1, q = about(axis, deg);
    if (h === 'head') p.look = held('look', back(qmul(inv(r.Q.chest), qmul(q, r.Q.head))).map((v, i) => (i ? v : v * front)), p.loose);
    else if (h === 'chest') carry(p, r, () => (p.bend = held('bend', back(qmul(inv(euler(p.spin)), qmul(q, r.Q.chest))).map((v, i) => (i ? v : v * front)), p.loose)));
    else if (h === 'hips') p.spin = back(qmul(q, euler(p.spin))); // everything turns with them
    else if (h.startsWith('hand')) {
      const low = sub(J[`wrist${s}`], J[`elbow${s}`]);
      const plain = qmul(r.Q[`elbow${s}`], about(low, -p[`turn${s}`][2] * 0.5 * dir));
      p[`turn${s}`] = held('turn', unwrist(low, dir, qmul(inv(plain), qmul(q, r.Q[`wrist${s}`]))), p.loose);
    } else if (h.startsWith('foot')) {
      const e = [p[`step${s}`][0] * front, p[`step${s}`][1] * dir, p[`step${s}`][2] * dir], own = qmul(r.Q[`ankle${s}`], inv(euler(e)));
      const v = back(qmul(inv(own), qmul(q, r.Q[`ankle${s}`])));
      p[`step${s}`] = held('step', [v[0] * front, v[1] * dir, v[2] * dir], p.loose);
    } else {
      const armed = h.startsWith('elbow'), ax = unit(sub(r.P[armed ? `wrist${s}` : `ankle${s}`], r.P[armed ? `arm${s}` : `hip${s}`]));
      p[h] = hold(armed ? 'elbow' : 'knee', 0, p[h] + deg * dot(ax, unit(axis)) * (armed ? dir : -dir), p.loose);
    }
    return p;
  }

  // What a real body would not like about a pose, worst first: [{ part, words, end }]
  function strain(p, r = solve(p)) {
    const out = [];
    const say = (part, name, how) => how && out.push({ part, end: how > 1, over: how > 2, words: how > 2 ? `further than a real ${name} goes` : how > 1 ? `that is as far as ${name === 'ankle' ? 'an' : 'a'} ${name} goes` : `${name === 'ankle' ? 'an' : 'a'} ${name} feels this` });
    const level = ([a, b, A, B], v) => (v > B + 0.5 || v < A - 0.5 ? 3 : v > B - 0.5 || v < A + 0.5 ? 2 : v > b || v < a ? 1 : 0);
    const worst = (kind, v) => Math.max(...v.map((x, i) => level(RANGE[kind][i], x)));
    say('head', 'neck', worst('look', p.look));
    say('chest', 'back', worst('bend', r.bend));
    for (const [s, dir] of SIDES) {
      say(`hand${s}`, 'wrist', worst('turn', p[`turn${s}`]));
      say(`foot${s}`, 'ankle', worst('step', p[`step${s}`]));
      for (const [kind, Q0, A, E, W, part, name] of [['arm', r.Q.chest, `arm${s}`, `elbow${s}`, `wrist${s}`, `hand${s}`, 'shoulder'], ['thigh', r.Q.hips, `hip${s}`, `knee${s}`, `ankle${s}`, `foot${s}`, 'hip']]) {
        const v = turn(inv(Q0), sub(r.P[E], r.P[A])), u = unit([v[0] * dir, v[1], v[2] * front]), c = CONES[kind](u[1], u[2]);
        const near = Math.max(u[0] / c.x, u[2] / c.z, kind === 'thigh' ? Math.max(u[0] / c.out, u[1] / c.up) : 0);
        say(part, name, p.loose && near > 1.03 ? 3 : r.miss[W] > 0.02 ? 2 : near > 0.88 ? 1 : 0);
      }
    }
    // the weight has to be over the feet, unless they are off the ground
    const low = SIDES.map(([s]) => s).filter((s) => r.P[`ankle${s}`][1] < J[`ankle${s}`][1] + legs * (0.06 + 0.3 * Math.sin(((r.heel[s] || 0) * Math.PI) / 180)));
    if (low.length && turn(euler(p.spin), [0, 1, 0])[1] > 0.9) {
      const w = [['hips', 0.42], ['chest', 0.36], ['head', 0.08], ['kneeL', 0.07], ['kneeR', 0.07]].reduce((a, [k, m]) => add(a, mul(r.P[k], m)), [0, 0, 0]);
      const pts = low.flatMap((s) => [r.P[`toe${s}`], add(r.P[`ankle${s}`], mul(sub(r.P[`ankle${s}`], r.P[`toe${s}`]), 0.5))]);
      let least = Infinity;
      for (const a of pts) for (const b of pts) { const d = [b[0] - a[0], b[2] - a[2]], n = d[0] * d[0] + d[1] * d[1], t = n ? mid(((w[0] - a[0]) * d[0] + (w[2] - a[2]) * d[1]) / n, 0, 1) : 0; least = Math.min(least, Math.hypot(w[0] - a[0] - d[0] * t, w[2] - a[2] - d[1] * t)); }
      if (least > legs * 0.17) out.push({ part: 'hips', end: false, balance: true, words: 'this needs a seat, or something to lean on, or it falls over' });
    }
    return out.sort((a, b) => b.over - a.over || b.end - a.end);
  }

  // left for right
  function flip(p) {
    const m = (v) => [-v[0], v[1], v[2]], e = (v) => [v[0], -v[1], -v[2]];
    const o = { hips: m(p.hips), bend: e(p.bend), look: e(p.look), spin: e(p.spin), ...(p.loose ? { loose: true } : {}) };
    for (const [a, b] of [['L', 'R'], ['R', 'L']]) Object.assign(o, { [`hand${a}`]: m(p[`hand${b}`]), [`foot${a}`]: m(p[`foot${b}`]), [`elbow${a}`]: p[`elbow${b}`], [`knee${a}`]: p[`knee${b}`], [`turn${a}`]: [...p[`turn${b}`]], [`step${a}`]: [...p[`step${b}`]] });
    return o;
  }

  // Nobody stands perfectly still: breath, weight going from foot to foot, a head that is never fixed.
  function alive(p, t, k = 1) {
    const o = structuredClone(p), w = (f, a = 0) => Math.sin(t * f * Math.PI * 2 + a);
    const breath = w(0.24), sway = w(0.075) * 0.7 + w(0.047, 1.3) * 0.3;
    const low = Math.max(0, -p.hips[1]);
    o.hips = add(p.hips, [sway * 0.018 * k, -Math.abs(sway) * 0.004 * k + breath * 0.0025 * k - 0.004 * k, w(0.06, 2) * 0.006 * k]);
    o.bend = add(p.bend, [(-breath * 0.9 + w(0.05) * 0.5) * k, w(0.043, 0.6) * 1.4 * k, sway * -1.2 * k]);
    o.look = add(p.look, [(w(0.11, 1) * 1.6 + breath * 0.4) * k, (w(0.07, 2) * 2.6 + w(0.17, 0.4) * 1.1) * k, w(0.09) * 1.2 * k]);
    for (const [s, d] of SIDES) o[`hand${s}`] = add(p[`hand${s}`], [d * breath * 0.006 * k, (breath * 0.01 + w(0.08, d) * 0.004) * k, w(0.066, d * 2) * 0.008 * k]);
    if (low > 0.6) o.hips = [p.hips[0], o.hips[1], p.hips[2]];
    return o;
  }

  // A move made on another body, on this one: every part turns as it did there, from wherever this one's points at rest.
  function moved(m, t) {
    const n = m.n, end = m.secs, gap = m.loops ? 0 : 0.45, long = end + gap;
    let at = t % long, mix = 0;
    if (at > end) (mix = (at - end) / gap), (mix = mix * mix * (3 - 2 * mix)), (at = end); // one that does not come round is led back
    const f = (at / end) * (n - 1), i = Math.min(n - 2, Math.floor(f)), u = f - i, w = m.joints.length;
    const get = (a, k) => { const o = (a * w + k) * 4; return [m.q[o], m.q[o + 1], m.q[o + 2], m.q[o + 3]]; };
    const Q = {}, P = {}, face = front < 0 ? [0, 1, 0, 0] : null;
    const fit = (m.fits ||= new WeakMap()).get(J) || (() => {
      const c = {};
      for (const [s] of SIDES) for (const [k, to] of [[`arm${s}`, `elbow${s}`], [`elbow${s}`, `wrist${s}`], [`hip${s}`, `knee${s}`], [`knee${s}`, `ankle${s}`]]) c[k] = swing(face ? turn(face, sub(J[to], J[k])) : sub(J[to], J[k]), sub(m.rest[to], m.rest[k]));
      for (const [s] of SIDES) c[`wrist${s}`] = c[`elbow${s}`];
      m.fits.set(J, c);
      return c;
    })();
    m.joints.forEach((k, a) => {
      let q = mixq(get(i, a), get(i + 1, a), u);
      if (mix) q = mixq(q, get(0, a), mix);
      if (fit[k]) q = qmul(q, fit[k]);
      Q[k] = face ? qmul(face, qmul(q, inv(face))) : q;
    });
    const h = [0, 1, 2].map((c) => { const a = m.h[i * 3 + c] + (m.h[i * 3 + 3 + c] - m.h[i * 3 + c]) * u; return a + (m.h[c] - a) * mix; });
    P.hips = add(J.hips, mul([h[0] * (front < 0 ? -1 : 1), h[1], h[2] * (front < 0 ? -1 : 1)], legs));
    for (const k of JOINTS) if (k !== 'hips') (P[k] = add(P[PARENT[k]], turn(Q[PARENT[k]], sub(J[k], J[PARENT[k]])))), (Q[k] ||= Q[PARENT[k]]);
    return { Q, P, bend: [0, 0, 0], miss: {}, heel: {} };
  }

  return { J, rest, solve, moved, pull, rotate, strain, spot, flip, alive, HANDLES, arm, leg: legs, front };
}

// a packed move (web/moves), ready for moved()
export function readMove(m, about) {
  const nums = (b) => { const s = atob(b), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return new Int16Array(a.buffer); };
  return { ...m, q: Float32Array.from(nums(m.q), (x) => x / 32767), h: Float32Array.from(nums(m.h), (x) => x / 8000), joints: about.joints, rest: about.rest };
}

// a pose on its way to another one, with some weight: it speeds up, passes a little and settles
export function follow(now, speed, goal, dt, stiff = 120, damp = 17) {
  const steps = Math.max(1, Math.ceil(dt / 0.008)), d = dt / steps;
  for (const k in goal) {
    if (typeof goal[k] === 'boolean') { now[k] = goal[k]; continue; }
    if (now[k] === undefined) now[k] = structuredClone(goal[k]);
    const list = Array.isArray(goal[k]);
    if (list) for (let i = 0; i < 3; i++) { let v = (speed[k] ||= [0, 0, 0])[i], x = now[k][i]; for (let n = 0; n < steps; n++) (v += ((goal[k][i] - x) * stiff - v * damp) * d), (x += v * d); (speed[k][i] = v), (now[k][i] = x); }
    else { let v = speed[k] || 0, x = now[k]; for (let n = 0; n < steps; n++) (v += ((goal[k] - x) * stiff - v * damp) * d), (x += v * d); (speed[k] = v), (now[k] = x); }
  }
  return now;
}

// Places to start from. Hands in arm lengths from the shoulder, hips and feet in leg lengths; left is +x, the front is +z.
export const STARTS = {
  stand: { handL: [0.16, -0.95, 0.1], handR: [-0.16, -0.95, 0.1], elbowL: 0, elbowR: 0 },
  wave: { handL: [0.16, -0.95, 0.1], handR: [-0.55, 0.62, 0.3], look: [0, -8, -5], bend: [0, 0, 4], hips: [0.03, -0.005, 0] },
  cheer: { handL: [0.42, 0.9, 0.1], handR: [-0.42, 0.9, 0.1], look: [-16, 0, 0], bend: [-8, 0, 0], footL: [0.1, 0, 0], footR: [-0.1, 0, 0], hips: [0, -0.02, 0] },
  'hands on hips': { handL: [0.1, -0.74, 0.1], handR: [-0.1, -0.74, 0.1], elbowL: 38, elbowR: 38, footL: [0.05, 0, 0], footR: [-0.05, 0, 0], hips: [0, -0.01, 0] },
  point: { handR: [-0.1, 0.04, 1.12], handL: [0.18, -0.93, 0.05], bend: [4, 14, 0], look: [0, -6, 0], footR: [0, 0, 0.16], hips: [0, -0.03, 0.06] },
  think: { handR: [0.2, -0.13, 0.46], handL: [-0.22, -0.5, 0.42], look: [10, 12, 6], hips: [0.03, -0.01, 0] },
  sit: { hips: [0, -0.5, -0.42], footL: [0.03, 0, 0.06], footR: [-0.03, 0, 0.06], handL: [0.02, -0.62, 0.62], handR: [-0.02, -0.62, 0.62], bend: [6, 0, 0] },
  crouch: { hips: [0, -0.5, -0.1], footL: [0.08, 0, 0.12], footR: [-0.08, 0, -0.14], bend: [30, 0, 0], look: [-24, 0, 0], handL: [0.1, -0.7, 0.6], handR: [-0.2, -0.55, 0.55] },
  run: { hips: [0, -0.06, 0.05], bend: [16, 8, 0], look: [-10, -5, 0], footL: [0, 0.12, 0.52], footR: [0, 0.4, -0.55], handR: [-0.05, -0.32, 0.55], handL: [0.12, -0.62, -0.38] },
  jump: { hips: [0, 0.42, 0], bend: [-8, 0, 0], look: [-10, 0, 0], footL: [0.12, 0.62, -0.1], footR: [-0.1, 0.42, 0.12], handL: [0.6, 0.7, 0.1], handR: [-0.6, 0.72, 0.1] },
};
export function start(body, name) {
  const p = body.rest(), f = body.front;
  for (const [k, v] of Object.entries(STARTS[name])) p[k] = Array.isArray(v) && !/bend|look|spin|turn|step/.test(k) ? [v[0], v[1], v[2] * f] : structuredClone(v);
  return p;
}
export { JOINTS, PARENT };
