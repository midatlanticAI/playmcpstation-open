// Packs moves from Mesh2Motion (CC0) for the station: node tools/moves.mjs <empty folder to download into>
// Only the turns of 19 joints and the way of the hips are kept; web/pose-body.js puts them on any body.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const COMMIT = process.env.M2M_COMMIT;
if (!/^[\da-f]{40}$/.test(COMMIT || '')) throw Error('M2M_COMMIT: the commit of Mesh2Motion/mesh2motion-app to take the moves from');
const dir = process.argv[2];
const PICK = {
  music: { 'dance-simple': 'dance', 'dance-arm-pump': 'arm pump', 'dance-body-roll': 'body roll', 'dance-charleston': 'charleston', 'dance-reach-hip': 'reach and hip', dab: 'dab', moonwalk: 'moonwalk', 'head-nod': 'nod along', clapping: 'clap', singing: 'sing', 'guitar-playing': 'play guitar', drumming: 'play drums', 'cheer-two-arms': 'cheer', 'cheer-one-arms': 'cheer, one arm', 'victory-fist-pump': 'fist pump' },
  still: { 'idle-a': 'stand easy', 'idle-listening': 'listen', 'idle-foldarms': 'arms folded', 'idle-talking': 'talk', 'sitting-idle': 'sit', 'sit-ground-idle': 'sit on the ground', sleeping: 'sleep', pray: 'pray', driving: 'drive' },
  go: { walk: 'walk', 'walk-happy': 'happy walk', 'walk-formal': 'formal walk', 'walk-stealth': 'sneak', jog: 'jog', sprint: 'sprint', 'zombie-walk': 'zombie walk', 'swim-fwd': 'swim', 'flying-forward-super': 'fly', 'climb-ladder': 'climb a ladder' },
  act: { greeting: 'greet', salute: 'salute', bow: 'draw a bow', 'jump-2': 'jump', 'jumping-jacks': 'jumping jacks', backflip: 'backflip', victory: 'victory', angry: 'angry', confused: 'confused', 'fighting-idle': 'fight stance', 'punch-jab': 'punch', 'kick-spin': 'spin kick', 'sword-regular-a': 'sword swing', 'throw-ball': 'throw' },
};
const BONES = { hips: 'pelvis', spine: 'spine_01', chest: 'spine_03', neck: 'neck_01', head: 'head' };
for (const [s, e] of [['L', 'l'], ['R', 'r']]) Object.assign(BONES, { [`shoulder${s}`]: `clavicle_${e}`, [`arm${s}`]: `upperarm_${e}`, [`elbow${s}`]: `lowerarm_${e}`, [`wrist${s}`]: `hand_${e}`, [`hip${s}`]: `thigh_${e}`, [`knee${s}`]: `calf_${e}`, [`ankle${s}`]: `foot_${e}` });
const NAMES = Object.keys(BONES), RATE = 20;
const out = path.join(import.meta.dirname, '../web/moves');
fs.mkdirSync(out, { recursive: true });
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const all = Object.entries(PICK).flatMap(([group, l]) => Object.entries(l).map(([id, name]) => ({ id, name, group })));
await Promise.all(all.map(async ({ id }) => {
  const f = path.join(dir, `${id}.glb`);
  if (fs.existsSync(f)) return;
  const r = await fetch(`https://raw.githubusercontent.com/Mesh2Motion/mesh2motion-app/${COMMIT}/static/assets/human/animations/${id}.glb`);
  if (!r.ok) throw Error(`${id}: ${r.status}`);
  fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
}));
const index = [];
let rest = null;
const v = new THREE.Vector3(), q = new THREE.Quaternion();
for (const m of all) {
  const b = fs.readFileSync(path.join(dir, `${m.id}.glb`));
  const g = await loader.parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), '');
  const bone = Object.fromEntries(Object.entries(BONES).map(([k, n]) => [k, g.scene.getObjectByName(n)]));
  const toe = { toeL: g.scene.getObjectByName('ball_leaf_l'), toeR: g.scene.getObjectByName('ball_leaf_r'), headTop: g.scene.getObjectByName('head_leaf') };
  // the stand every move of this library is measured from: how the skeleton was bound
  let mesh = null;
  g.scene.traverse((o) => o.isSkinnedMesh && (mesh = o));
  if (mesh) mesh.skeleton.pose();
  g.scene.updateMatrixWorld(true);
  const R0 = {}, J = {};
  for (const [k, o] of Object.entries({ ...bone, ...toe })) ((R0[k] = o.getWorldQuaternion(new THREE.Quaternion()).invert()), (J[k] = o.getWorldPosition(v).toArray().map((x) => +x.toFixed(4))));
  if (!rest) rest = J;
  const gap = Math.max(...Object.keys(J).map((k) => Math.hypot(...J[k].map((x, i) => x - rest[k][i]))));
  if (gap > 0.02) throw Error(`${m.id} stands differently by ${gap}`);
  const leg = Math.hypot(...J.kneeL.map((x, i) => x - J.hipL[i])) + Math.hypot(...J.ankleL.map((x, i) => x - J.kneeL[i]));
  const clip = g.animations[0], mixer = new THREE.AnimationMixer(g.scene);
  mixer.clipAction(clip).setLoop(THREE.LoopOnce).play().clampWhenFinished = true;
  const n = Math.max(2, Math.round(clip.duration * RATE) + 1), Q = new Int16Array(n * NAMES.length * 4), H = [];
  for (let i = 0; i < n; i++) {
    mixer.setTime(Math.min(clip.duration - 1e-4, (i * clip.duration) / (n - 1)));
    g.scene.updateMatrixWorld(true);
    NAMES.forEach((k, a) => bone[k].getWorldQuaternion(q).multiply(R0[k]).toArray().forEach((x, c) => (Q[(i * NAMES.length + a) * 4 + c] = Math.round(x * 32767))));
    H.push(bone.hips.getWorldPosition(v).toArray().map((x, c) => (x - J.hips[c]) / leg));
  }
  // it goes on the spot: the game moves the character
  const way = [0, 2].map((c) => H[n - 1][c] - H[0][c]);
  const seam = (() => { let w = 0; NAMES.forEach((_, a) => { let d = 0; for (let c = 0; c < 4; c++) d += (Q[a * 4 + c] / 32767) * (Q[((n - 1) * NAMES.length + a) * 4 + c] / 32767); w = Math.max(w, (2 * Math.acos(Math.min(1, Math.abs(d))) * 180) / Math.PI); }); return w; })();
  const h = new Int16Array(n * 3);
  H.forEach((p, i) => [p[0] - (way[0] * i) / (n - 1), p[1], p[2] - (way[1] * i) / (n - 1)].forEach((x, c) => (h[i * 3 + c] = Math.round(x * 8000))));
  const move = { id: m.id, name: m.name, group: m.group, secs: +clip.duration.toFixed(3), n, loops: seam < 12, q: Buffer.from(Q.buffer).toString('base64'), h: Buffer.from(h.buffer).toString('base64') };
  fs.writeFileSync(path.join(out, `${m.id}.json`), JSON.stringify(move));
  index.push({ id: m.id, name: m.name, group: m.group, secs: move.secs, loops: move.loops, went: +Math.hypot(...way).toFixed(2), seam: Math.round(seam), kb: Math.round(JSON.stringify(move).length / 1024) });
}
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ about: `Moves from Mesh2Motion (github.com/Mesh2Motion/mesh2motion-app, commit ${COMMIT.slice(0, 7)}), given to the public domain under CC0.`, joints: NAMES, rest, moves: index.map(({ went, seam, kb, ...m }) => m) }));
console.table(index);
console.log('rest', JSON.stringify(rest), 'all', index.reduce((s, m) => s + m.kb, 0), 'KB');
