// Posing: joints found in a figure made here, and a body that never breaks however it is pulled.
import { fit, JOINTS } from '../web/pose-fit.js';
import { makeBody, start, follow, STARTS, RANGE, vec } from '../web/pose-body.js';
let ok = 0, bad = 0;
const t = (name, pass, more = '') => (pass ? ok++ : (bad++, console.log('  no: ' + name, more)));

// a figure of boxes, joined into one shape: [middle, half sizes, lean sideways per height]
export function figure(face = 1, scale = 1) {
  const pos = [], index = [];
  const box = ([x, y, z], [w, h, d], lean = 0) => {
    const b = pos.length / 3, n = 8;
    for (const f of [[0, 1, 2, 1], [0, 1, 2, -1], [1, 0, 2, 1], [1, 0, 2, -1], [2, 0, 1, 1], [2, 0, 1, -1]]) {
      const at = pos.length / 3;
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
        const u = [0, 0, 0];
        (u[f[0]] = f[3]), (u[f[1]] = (i / n) * 2 - 1), (u[f[2]] = (j / n) * 2 - 1);
        pos.push((x + u[0] * w + u[1] * h * lean) * scale, (y + u[1] * h) * scale, (z + u[2] * d) * face * scale);
      }
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const q = at + i * (n + 1) + j; index.push(q, q + 1, q + n + 1, q + 1, q + n + 2, q + n + 1); }
    }
    return b;
  };
  box([0, 1.66, 0], [0.08, 0.13, 0.1]); // head
  box([0, 1.5, 0], [0.045, 0.06, 0.045]); // neck
  box([0, 1.18, 0], [0.15, 0.28, 0.09]); // trunk
  for (const s of [1, -1]) {
    box([s * 0.36, 1.14, 0], [0.045, 0.3, 0.045], -s * 0.75); // arm, hanging outward
    box([s * 0.09, 0.47, 0], [0.065, 0.45, 0.065]); // leg
    box([s * 0.09, 0.035, 0.05], [0.055, 0.035, 0.13]); // foot
  }
  return { pos: new Float64Array(pos), index: new Uint32Array(index) };
}

export function pulls(body, runs = 88) {
  let seed = 7, broken = 0, floor = 0, worst = 0, where = '';
  const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const tall = body.J.headTop[1] - body.J.ankleL[1];
  const ground = Math.min(body.J.toeL[1], body.J.toeR[1]) - tall * 0.03;
  for (let run = 0; run < runs; run++) {
    let p = start(body, ['stand', 'sit', 'cheer', 'run'][(run >> 2) % 4]);
    const h = body.HANDLES[run % body.HANDLES.length], a = body.spot(h, body.solve(p)), d = [R() - 0.5, R() - 0.5, R() - 0.5];
    let r = body.solve(p);
    for (let i = 1; i <= 150; i++) {
      p = body.pull(p, h, a.map((v, k) => v + (d[k] * 1.4 * tall * i) / 150));
      const q = body.solve(p);
      for (const k in q.P) {
        if (![...q.P[k], ...q.Q[k]].every(Number.isFinite)) broken++;
        if (/wrist|ankle/.test(k) && q.P[k][1] < ground) floor++;
        const s = Math.hypot(...q.P[k].map((v, j) => v - r.P[k][j])) / tall;
        if (s > worst) (worst = s), (where = `${h} moved ${k}, run ${run} step ${i}`);
      }
      r = q;
    }
  }
  return { broken, floor, worst, where };
}

if (process.argv[1]?.endsWith('pose.mjs')) {
  const g = figure(), f = fit(g.pos, g.index), J = f.joints;
  const near = (k, x, y, by) => t(`${k} is found`, Math.hypot(J[k][0] - x, J[k][1] - y) < by, J[k].map((v) => v.toFixed(2)).join());
  near('hips', 0, 0.98, 0.09); near('armL', 0.17, 1.4, 0.09); near('armR', -0.17, 1.4, 0.09); near('elbowL', 0.33, 1.18, 0.1); near('wristL', 0.49, 0.98, 0.1); near('kneeL', 0.09, 0.5, 0.09); near('ankleR', -0.09, 0.12, 0.06); near('head', 0, 1.54, 0.09);
  t('it faces the way its feet point', f.front === 1 && fit(...Object.values(figure(-1))).front === -1);
  t('nothing was left unseen', !f.notes.length, f.notes.join());
  const sums = []; for (let v = 0; v < f.skinWeight.length; v += 4) sums.push(f.skinWeight[v] + f.skinWeight[v + 1] + f.skinWeight[v + 2] + f.skinWeight[v + 3]);
  t('every point of the skin is held by its bones, wholly', sums.every((s) => Math.abs(s - 1) < 1e-4));
  // the flank stays when the arm moves, and the foot does not hear of the hand
  const pull = (v, re) => { let s = 0; for (let k = 0; k < 4; k++) if (re.test(JOINTS[f.skinIndex[v * 4 + k]])) s += f.skinWeight[v * 4 + k]; return s; };
  let flank = 0, foot = 0;
  for (let v = 0; v < g.pos.length / 3; v++) { const [x, y] = [Math.abs(g.pos[v * 3]), g.pos[v * 3 + 1]]; if (x < 0.151 && y > 0.95 && y < 1.2) flank = Math.max(flank, pull(v, /^(arm|elbow|wrist)/)); if (y < 0.3) foot = Math.max(foot, pull(v, /arm|elbow|wrist|chest/)); }
  t('the side of the trunk is not tied to the arm', flank < 0.12, flank); t('nor the feet', foot < 0.01, foot);
  const big = figure(1, 40), F = fit(big.pos, big.index);
  t('the size of the model makes no difference', JOINTS.every((k) => Math.hypot(...F.joints[k].map((v, i) => v / 40 - J[k][i])) < 0.03));
  for (const [name, b] of [['facing us', makeBody(f)], ['facing away', makeBody(fit(...Object.values(figure(-1))))]]) {
    const r = pulls(b);
    t(`${name}: no pull breaks it`, !r.broken && !r.floor, JSON.stringify(r));
    // the largest are a hand pulled through its own shoulder and a foot through its own hip: a limb has to swing around there
    t(`${name}: small pulls make small moves`, r.worst < 0.2, `${r.worst.toFixed(3)} ${r.where}`);
    for (const s of Object.keys(STARTS)) {
      const p = start(b, s), q = b.solve(p), z = b.solve(b.flip(b.flip(p)));
      t(`${name}: ${s} is a whole body`, Object.values(q.P).flat().every(Number.isFinite) && JOINTS.every((k) => Math.hypot(...q.P[k].map((v, i) => v - z.P[k][i])) < 1e-9));
      const arm = (k) => Math.hypot(...q.P[`elbow${k}`].map((v, i) => v - q.P[`arm${k}`][i])) / Math.hypot(...b.J[`elbow${k}`].map((v, i) => v - b.J[`arm${k}`][i]));
      t(`${name}: ${s} stretches no bone`, Math.abs(arm('L') - 1) < 1e-6 && Math.abs(arm('R') - 1) < 1e-6);
    }
  }
  const same = makeBody(f), q0 = same.solve(same.rest());
  t('at rest it stands as it was made, to within 3 cm', JOINTS.every((k) => Math.hypot(...q0.P[k].map((v, i) => v - f.joints[k][i])) < 0.03), JOINTS.map((k) => Math.hypot(...q0.P[k].map((v, i) => v - f.joints[k][i])).toFixed(3)).join());
  for (const h of same.HANDLES) for (const s of ['stand', 'sit', 'cheer']) {
    const p = start(same, s), a = same.solve(p), z = same.solve(same.pull(p, h, same.spot(h, a)));
    const most = Math.max(...JOINTS.map((k) => Math.hypot(...a.P[k].map((v, i) => v - z.P[k][i]))));
    t(`taking hold of the ${h} in ${s} moves nothing`, most < 0.05, most.toFixed(3));
  }
  // turning: a part turns by what was asked, around the line that was asked
  const angle = (q) => (2 * Math.acos(Math.min(1, Math.abs(q[3]))) * 180) / Math.PI;
  for (const [body, way] of [[same, 'facing us'], [makeBody(fit(...Object.values(figure(-1)))), 'facing away']])
    for (const [h, part] of [['handL', 'wristL'], ['handR', 'wristR'], ['footL', 'ankleL'], ['footR', 'ankleR'], ['head', 'head'], ['chest', 'chest'], ['hips', 'hips']]) {
      let worst = 0;
      for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.6, 0.5, -0.62]]) for (const deg of [9, -9]) {
        const p = start(body, 'stand'), was = body.solve(p).Q[part], now = body.solve(body.rotate(p, h, axis, deg)).Q[part];
        worst = Math.max(worst, angle(vec.qmul(vec.inv(now), vec.qmul(vec.about(axis, deg), was))));
      }
      t(`${way}: turning the ${h} by 9 degrees does that`, worst < 1.5, worst.toFixed(2));
    }
  // however far it is asked to go, it stops where a body stops, and says so
  let p9 = start(same, 'stand');
  for (let i = 0; i < 40; i++) p9 = same.rotate(p9, 'handL', [0, 0, 1], 9);
  t('a wrist stops', p9.turnL.every((v, i) => v >= RANGE.turn[i][2] - 1e-6 && v <= RANGE.turn[i][3] + 1e-6), p9.turnL.join());
  t('and it is told', same.strain(p9).some((s) => s.part === 'handL' && s.end));
  const own = (q) => vec.unit(vec.turn(vec.inv(q.Q.chest), vec.sub(q.P.elbowL, q.P.armL)))[2]; // how far back, as the chest sees it
  const far = { ...start(same, 'stand'), handL: [0.45, 0.05, -0.85] }, A = same.solve(far);
  t('a shoulder does not let the arm go straight back at shoulder height', own(A) > -0.66 && same.strain(far).some((s) => s.words.includes('shoulder')), own(A));
  const free = same.solve({ ...far, loose: true });
  t('unless it may', own(free) < own(A) - 0.1 && same.strain({ ...far, loose: true }).some((s) => s.over));
  t('a leg does not go up behind the back', same.solve(same.pull(start(same, 'stand'), 'footL', [0.1, 1.2, -0.6])).P.kneeL[2] > -0.35);
  t('leaning out over nothing is told', same.strain({ ...start(same, 'stand'), hips: [0, -0.05, -0.45] }).some((s) => s.balance));
  const deep = same.solve(same.pull(start(same, 'stand'), 'hips', [0, 0.1, 0.1]));
  t('a deep crouch lifts the heels, and stops before the feet go into the floor', deep.heel.L > 8 && deep.P.ankleL[1] > f.joints.ankleL[1] - 0.005 && deep.P.hips[1] > 0.25, `${deep.heel.L} ${deep.P.ankleL} ${deep.P.hips}`);
  const lying = same.solve({ ...start(same, 'stand'), spin: [-90, 0, 0] }), up = same.solve(start(same, 'stand'));
  const high = same.solve(same.pull(same.rest(), 'handL', [f.joints.armL[0] + 0.45, f.joints.armL[1] + 0.5, 0]));
  t('reaching up too far does not make it squat', high.P.hips[1] > f.joints.hips[1] - 0.01 && high.P.ankleL[1] < f.joints.ankleL[1] + 0.01 && Math.abs(high.bend[0]) < 12, `${high.P.hips} ${high.bend}`);
  t('laid down, it is the same person lying', JOINTS.every((k) => { const a = vec.sub(up.P[k], up.P.hips), b = vec.sub(lying.P[k], lying.P.hips); return Math.hypot(b[0] - a[0], b[1] - a[2], b[2] + a[1]) < 0.02; }));
  for (const s of Object.keys(STARTS)) { const q = same.strain(start(same, s)).filter((x) => x.end || (x.balance && s !== 'sit')); t(`${s} is comfortable`, !q.length, JSON.stringify(q)); }
  const b = makeBody(f), p = start(b, 'stand');
  let least = 9, most = 0, last = null, feet = 0;
  for (let i = 0; i < 1800; i++) { const r = b.solve(b.alive(p, i / 60)); if (last) { const s = Math.hypot(...r.P.head.map((v, k) => v - last.P.head[k])) * 60; most = Math.max(most, s); feet = Math.max(feet, Math.hypot(...r.P.ankleL.map((v, k) => v - last.P.ankleL[k]))); } if (i % 60 === 0) { if (last?.sec) least = Math.min(least, Math.hypot(...r.P.wristL.map((v, k) => v - last.sec[k]))); r.sec = r.P.wristL; } else r.sec = last.sec; last = r; }
  t('it breathes: never still for a second, never fast, feet planted', least > 1e-5 && most < 0.08 && feet < 1e-3, `${least} ${most} ${feet}`);
  const now = structuredClone(start(b, 'stand')), speed = {}, goal = start(b, 'cheer'); let over = 0;
  for (let i = 0; i < 90; i++) { follow(now, speed, goal, 1 / 60); over = Math.max(over, now.handL[1] - goal.handL[1]); }
  t('a new pose is reached in a second and a half, and hardly passed', Math.abs(now.handL[1] - goal.handL[1]) < 0.01 && over < 0.15, over);
  const { cleanPlaces } = await import('../src/stage.mjs');
  const kept = cleanPlaces({ '3d:0/A': { p: [0, 0, 0], s: 1, r: 0, body: { pose: { handL: [1, 2, 3], elbowL: '9', evil: 'x', loose: 1, look: '</script>' }, move: '../../package', speed: 1e9, joints: { armL: [0, 1, 'x'], '__proto__x': [1, 2, 3] } } }, '3d:0/B': { p: [0, 0, 0], body: { move: 'walk', speed: 99 } }, '2d:a.png': { x: 0, y: 0, body: { move: 'walk' } }, '3d:0/C': { p: [0, 0, 0], body: { move: 'index' } } });
  t('only a real pose or move gets into a game', JSON.stringify(kept) === JSON.stringify({ '3d:0/A': { p: [0, 0, 0], s: 1, r: 0, body: { pose: { look: [0, 0, 0], handL: [1, 2, 3], elbowL: 9 }, joints: { armL: [0, 1, 0] } } }, '3d:0/B': { p: [0, 0, 0], s: 1, r: 0, body: { move: 'walk', speed: 4 } } }), JSON.stringify(kept));
  console.log(`pose: ${ok} good, ${bad} bad`);
  process.exit(bad ? 1 : 0);
}
