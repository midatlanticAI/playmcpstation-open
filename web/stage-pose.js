/* Poses and moves for the 3D characters of a game, put on just before a frame is drawn (stage-hands.js calls it).
 * Shipped inside a game only when somebody posed a character there. Needs window.__poseKit (pose-fit.js and pose-body.js).
 *
 *   place.body = { pose: {...}, move: 'walk', speed: 1, still: false, joints: {...} }
 *
 * A character with a skeleton of its own has its bones turned, and gets them back after the frame. One without gets
 * the points of its surface moved, on a copy: the game's own model is never written to. */
(function () {
  var H = window.__hands, K = window.__poseKit;
  if (!H || !K || H.pose) return;
  var add = K.vec.add, sub = K.vec.sub, turn = K.vec.turn, inv = K.vec.inv, qmul = K.vec.qmul;
  var figures = new Map(); // key -> what is known of that character
  var worn = []; // skeletons to give back after this frame
  var seen = null;
  var moves = {};
  H.moves = window.__MOVES__ || { list: {} };

  // ---------- small matrix sums (column first, as three.js has them) ----------
  function mm(a, b) {
    var o = new Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  }
  function at(m, p) {
    return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
  }
  function minv(m) {
    var a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[2], h = m[6], i = m[10];
    var A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C || 1e-12;
    var o = [A / det, B / det, C / det, 0, (c * h - b * i) / det, (a * i - c * g) / det, (b * g - a * h) / det, 0, (b * f - c * e) / det, (c * d - a * f) / det, (a * e - b * d) / det, 0, 0, 0, 0, 1];
    var t = at(o, [m[12], m[13], m[14]]);
    o[12] = -t[0]; o[13] = -t[1]; o[14] = -t[2];
    return o;
  }
  function rotOf(m) { // the turn in a matrix, without its size
    var x = Math.hypot(m[0], m[1], m[2]), y = Math.hypot(m[4], m[5], m[6]), z = Math.hypot(m[8], m[9], m[10]);
    var a = m[0] / x, b = m[1] / x, c = m[2] / x, d = m[4] / y, e = m[5] / y, f = m[6] / y, g = m[8] / z, h = m[9] / z, i = m[10] / z;
    var t = a + e + i, s;
    if (t > 0) { s = 2 * Math.sqrt(t + 1); return [(f - h) / s, (g - c) / s, (b - d) / s, s / 4]; }
    if (a > e && a > i) { s = 2 * Math.sqrt(1 + a - e - i); return [s / 4, (d + b) / s, (g + c) / s, (f - h) / s]; }
    if (e > i) { s = 2 * Math.sqrt(1 + e - a - i); return [(d + b) / s, s / 4, (h + f) / s, (g - c) / s]; }
    s = 2 * Math.sqrt(1 + i - a - e);
    return [(g + c) / s, (h + f) / s, s / 4, (b - d) / s];
  }
  function mat(q, p) {
    var x = q[0], y = q[1], z = q[2], w = q[3];
    return [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y), 0, 2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x), 0, 2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y), 0, p[0], p[1], p[2], 1];
  }

  // ---------- getting to know a character ----------
  function meshesOf(o) {
    var out = [];
    o.traverse(function (m) { if (m.isMesh && !m.isInstancedMesh && m.geometry && m.geometry.attributes && m.geometry.attributes.position) out.push(m); });
    return out;
  }
  function make(key, o, want) {
    o.updateWorldMatrix(true, true);
    var list = meshesOf(o), skinned = list.filter(function (m) { return m.isSkinnedMesh && m.skeleton && m.skeleton.bones.length > 8; });
    if (!list.length) throw new Error('there is no 3d model in this.');
    return skinned.length ? rigged(o, skinned) : bare(o, list, want);
  }

  var ROOTS = [['hips', /^(hips?|pelvis)$/], ['neck', /^neck\d*$/], ['head', /^head$/]];
  var LIMBS = [['shoulder', /^(shoulder|clavicle|collar(bone)?)$/], ['arm', /^(upper)?arm$/], ['elbow', /^(fore|lower)arm$/], ['wrist', /^(hand|wrist)$/], ['hip', /^(up(per)?leg|thigh)$/], ['knee', /^(leg|lowerleg|calf|shin)$/], ['ankle', /^(foot|ankle)$/], ['toe', /^(toebase|toes?|ball)$/]];
  function nameBones(bones) {
    var got = {}, spine = [];
    bones.forEach(function (b, i) {
      var n = String(b.name).replace(/^.*[:|]/, '').replace(/^mixamorig\d*/i, '').replace(/^(bip\d*|def|org|j_bip_[clr])[-_ .]*/i, '');
      var side = /left/i.test(n) ? 'L' : /right/i.test(n) ? 'R' : /(^|[-_. ])l([-_. ]|$)/i.test(n) ? 'L' : /(^|[-_. ])r([-_. ]|$)/i.test(n) ? 'R' : '';
      var w = n.replace(/left|right/i, '').replace(/(^|[-_. ])[lr](?=[-_. ]|$)/i, '').replace(/[-_. ]/g, '').toLowerCase().replace(/0*1$/, '');
      if (!side) {
        ROOTS.forEach(function (r) { if (!(r[0] in got) && r[1].test(w)) got[r[0]] = i; });
        if (/^(spine|chest|upperchest|torso|abdomen)\d*$/.test(w)) spine.push(i);
      } else LIMBS.forEach(function (l) { if (!(l[0] + side in got) && l[1].test(w)) got[l[0] + side] = i; });
    });
    return { got: got, spine: spine };
  }
  function rigged(o, skinned) {
    var mesh = skinned.sort(function (a, b) { return b.skeleton.bones.length - a.skeleton.bones.length; })[0], sk = mesh.skeleton, bones = sk.bones;
    var N = nameBones(bones), g = N.got;
    var bind = sk.boneInverses.map(function (m) { return minv(m.elements); });
    var pos = function (i) { return [bind[i][12], bind[i][13], bind[i][14]]; };
    var need = ['hips', 'head', 'armL', 'elbowL', 'wristL', 'armR', 'elbowR', 'wristR', 'hipL', 'kneeL', 'ankleL', 'hipR', 'kneeR', 'ankleR'];
    var miss = need.filter(function (k) { return !(k in g); });
    if (miss.length || !N.spine.length) throw new Error('this character has a skeleton of its own, with bones i do not know the names of.');
    // stand it up: some skeletons are kept lying down
    var up = K.vec.unit(sub(pos(g.head), pos(g.hips))), side = sub(pos(g.armL), pos(g.armR));
    side = K.vec.unit(sub(side, K.vec.mul(up, K.vec.dot(side, up))));
    var fwd = K.vec.cross(side, up), S = [side[0], up[0], fwd[0], 0, side[1], up[1], fwd[1], 0, side[2], up[2], fwd[2], 0, 0, 0, 0, 1], Sq = rotOf(S), Si = inv(Sq);
    var J = {};
    for (var k in g) J[k] = turn(Sq, pos(g[k]));
    N.spine.sort(function (a, b) { return turn(Sq, pos(a))[1] - turn(Sq, pos(b))[1]; });
    g.spine = N.spine[0]; g.chest = N.spine[N.spine.length - 1];
    J.spine = turn(Sq, pos(g.spine)); J.chest = turn(Sq, pos(g.chest));
    if (N.spine.length === 1) J.spine = K.vec.mul(add(J.hips, J.chest), 0.5);
    if (!J.neck) J.neck = add(J.chest, K.vec.mul(sub(J.head, J.chest), 0.7));
    var tall = (J.head[1] - Math.min(J.ankleL[1], J.ankleR[1])) * 1.16, low = Math.min(J.ankleL[1], J.ankleR[1]) - tall * 0.045;
    J.headTop = add(J.head, [0, tall * 0.13, 0]);
    ['L', 'R'].forEach(function (s) {
      if (!J['shoulder' + s]) J['shoulder' + s] = add(J.chest, K.vec.mul(sub(J['arm' + s], J.chest), 0.2));
      if (!J['toe' + s]) J['toe' + s] = add([J['ankle' + s][0], low + tall * 0.018, J['ankle' + s][2]], [0, 0, tall * 0.07]);
      J['hand' + s] = add(J['wrist' + s], K.vec.mul(sub(J['wrist' + s], J['elbow' + s]), 0.35));
    });
    // The nodes above the skeleton may or may not be counted in how it was bound (makers differ). The right count is
    // the one that puts the top bone about where it is now.
    var topBone = g.hips;
    while (bones.indexOf(bones[topBone].parent) >= 0) topBone = bones.indexOf(bones[topBone].parent);
    var tb = bones[topBone], now = [tb.scale.x, tb.quaternion, tb.position], hold = null, best = Infinity, top = null, H0 = mat([0, 0, 0, 1], [0, 0, 0]);
    for (var n = tb.parent, step = 0; n && step < 8; n = n.parent, step++) {
      var l = mm(minv(H0), bind[topBone]), lq = rotOf(l), size = Math.hypot(l[0], l[1], l[2]);
      var far = Math.abs(Math.log(size / (Math.abs(now[0]) || 1))) * 4 + 1 - Math.abs(lq[0] * now[1].x + lq[1] * now[1].y + lq[2] * now[1].z + lq[3] * now[1].w) + Math.min(1, Math.hypot(l[12] - now[2].x, l[13] - now[2].y, l[14] - now[2].z) / (Math.hypot(l[12], l[13], l[14]) + 1e-6)) * 0.3;
      if (far < best - 0.02) { best = far; hold = H0; top = n; }
      if (n.isScene) break;
      if (n.matrixAutoUpdate) n.updateMatrix();
      H0 = mm(n.matrix.elements, H0);
    }
    var above = {};
    for (var u = bones.indexOf(bones[g.hips].parent); u >= 0; u = bones.indexOf(bones[u].parent)) above[u] = 1;
    var idx = bones.map(function (b) { return bones.indexOf(b.parent); }), of = {};
    for (k in g) of[g[k]] = k;
    var width = Math.abs(J.armL[0] - J.armR[0]) / 2;
    return { kind: 'rig', o: o, top: top, above: above, mesh: mesh, bones: bones, idx: idx, of: of, bind: bind, bindI: bind.map(minv), bindQ: bind.map(rotOf), Si: Si, Sq: Sq, holdQ: rotOf(hold), holdI: minv(hold), notes: [], body: K.makeBody({ joints: J, front: 1, ground: low, trunk: { w: width * 0.85, d: width * 0.6, z: J.chest[2] } }), S: S };
  }

  // the plain kind of point list, from whichever special kind this model uses (three.js itself may be out of reach here)
  function rootClass(c) { while (c && c.prototype && !Object.prototype.hasOwnProperty.call(c.prototype, 'setXYZ')) c = Object.getPrototypeOf(c); return c && c.prototype ? c : null; }
  function bare(o, list, want) {
    var W = o.matrixWorld.elements, Wi = minv(W), total = 0, tris = 0;
    // up in the world, seen from the character: a model may be kept lying on its side
    var up = K.vec.unit(turn(inv(rotOf(W)), [0, 1, 0])), k = 0;
    for (var i = 1; i < 3; i++) if (Math.abs(up[i]) > Math.abs(up[k])) k = i;
    var axis = [0, 0, 0]; axis[k] = up[k] > 0 ? 1 : -1;
    var Sq = K.vec.swing(axis, [0, 1, 0]);
    var parts = list.map(function (m) {
      var g = m.geometry, p = g.attributes.position;
      total += p.count; tris += (g.index ? g.index.count : p.count) / 3;
      return { m: m, g: g, p: p, M: mm(mat(Sq, [0, 0, 0]), mm(Wi, m.matrixWorld.elements)) };
    });
    if (total > 400000) throw new Error('this model has too many points to pose here (' + Math.round(total / 1000) + ' thousand).');
    var all = new Float64Array(total * 3), index = new Uint32Array(Math.round(tris) * 3), a = 0, b = 0;
    function gather() {
      var lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      a = b = 0;
      parts.forEach(function (x) {
        x.from = a;
        for (var i = 0; i < x.p.count; i++, a++) { var v = at(x.M, [x.p.getX(i), x.p.getY(i), x.p.getZ(i)]); for (var c = 0; c < 3; c++) { all[a * 3 + c] = v[c]; lo[c] = Math.min(lo[c], v[c]); hi[c] = Math.max(hi[c], v[c]); } }
        var n = x.g.index ? x.g.index.count : x.p.count;
        for (i = 0; i < n - (n % 3); i++) index[b++] = x.from + (x.g.index ? x.g.index.getX(i) : i);
      });
      return sub(hi, lo);
    }
    var size = gather();
    if (size[2] > size[0] * 1.15) { // it looks along x: turn it to look at us
      var q = K.vec.about([0, 1, 0], -90);
      Sq = qmul(q, Sq);
      parts.forEach(function (x) { x.M = mm(mat(q, [0, 0, 0]), x.M); });
      size = gather();
    }
    if (size[1] < size[0] * 0.75 || size[1] < size[2] * 0.9) throw new Error('this does not have the shape of someone standing, so i can not find its joints.');
    var F = { kind: 'bare', o: o, top: o, parts: parts, total: total, S: mat(Sq, [0, 0, 0]), wait: true };
    parts.forEach(function (x) {
      var n = x.p.count, C = null, g = x.g;
      for (var q in g.attributes) if (g.attributes[q].isBufferAttribute) { C = rootClass(g.attributes[q].constructor); break; }
      if (!C && g.index) C = rootClass(g.index.constructor);
      if (!C) throw new Error('this model keeps its points in a way i can not change.');
      x.at0 = new Float32Array(n * 3);
      for (var i = 0; i < n; i++) (x.at0[i * 3] = x.p.getX(i)), (x.at0[i * 3 + 1] = x.p.getY(i)), (x.at0[i * 3 + 2] = x.p.getZ(i));
      var N = g.attributes.normal;
      if (N) { x.n0 = new Float32Array(n * 3); for (i = 0; i < n; i++) (x.n0[i * 3] = N.getX(i)), (x.n0[i * 3 + 1] = N.getY(i)), (x.n0[i * 3 + 2] = N.getZ(i)); }
      x.copy = new g.constructor();
      if (!x.copy.setAttribute) x.copy = g.clone(); else {
        for (var name in g.attributes) x.copy.setAttribute(name, g.attributes[name]);
        x.copy.setIndex(g.index);
        (g.groups || []).forEach(function (r) { x.copy.addGroup(r.start, r.count, r.materialIndex); });
      }
      x.copy.setAttribute('position', new C(new Float32Array(x.at0), 3));
      if (N) x.copy.setAttribute('normal', new C(new Float32Array(x.n0), 3));
      x.Mi = minv(x.M);
      x.cull = x.m.frustumCulled;
    });
    find(all, index.slice(0, b), want, function (f) {
      if (f.notes.length > 1) throw new Error('i can not make out arms and legs in this. it works for a figure that stands with its arms a little away from its body.');
      var used = [], small = new Uint8Array(f.skinIndex.length);
      for (var i = 0; i < f.skinIndex.length; i++) { var w = used.indexOf(f.skinIndex[i]); if (w < 0) w = used.push(f.skinIndex[i]) - 1; small[i] = w; }
      F.used = used.map(function (j) { return K.JOINTS[j]; });
      F.ji = small; F.jw = f.skinWeight; F.notes = f.notes;
      known(F, K.makeBody(f));
    }, F);
    return F;
  }
  function known(F, body) {
    F.body = body;
    F.wait = false;
    F.rest = body.rest();
    F.first = F.kind === 'rig' ? K.start(body, 'stand') : body.rest(); // a skeleton is mostly bound with its arms out
  }
  // Finding the joints takes up to a second: beside the game, not in the middle of it.
  function find(all, index, want, done, F) {
    var here = false;
    function end(f) { if (F.gone || here) return; here = true; try { done(f); } catch (e) { F.wait = false; F.why = e.message; } }
    function self() { if (here || F.gone) return; try { end(K.fit(all, index, want)); } catch (e) { here = true; F.wait = false; F.why = 'i can not find the joints of this.'; } }
    try {
      var url = URL.createObjectURL(new Blob(['var K=(' + K.make + ')();onmessage=function(e){var f=null;try{f=K.fit(e.data[0],e.data[1],e.data[2])}catch(x){}postMessage(f&&{joints:f.joints,front:f.front,notes:f.notes,skinIndex:f.skinIndex,skinWeight:f.skinWeight,tall:f.tall,ground:f.ground,trunk:f.trunk})}'], { type: 'text/javascript' }));
      var w = new Worker(url);
      w.onmessage = function (e) { w.terminate(); URL.revokeObjectURL(url); e.data ? end(e.data) : self(); };
      w.onerror = function () { w.terminate(); self(); }; // a page that allows no workers
      w.postMessage([all, index, want]);
    } catch (e) { setTimeout(self, 0); }
  }

  // ---------- once a frame ----------
  function frameOf(F, b, t) {
    var m = b.move && moveOf(b.move);
    if (m) {
      if (F.move !== b.move) change(F, t), (F.move = b.move), (F.t0 = t), (F.at = 0);
      F.at += Math.min(0.25, Math.max(0, t - F.t0)) * (b.speed || 1); // so that a new speed does not jump
      F.t0 = t;
      return F.body.moved(m, F.at);
    }
    if (F.move) (change(F, t), (F.move = null), (F.now = null));
    if (H.fixing) return F.body.solve(F.rest);
    var goal = b.pose || F.first;
    if (goal !== F.goal) for (var k in F.rest) if (!(k in goal)) goal[k] = F.rest[k];
    F.goal = goal;
    if (!F.now) (F.now = structuredClone(goal)), (F.speed = {}), (F.last = t);
    var dt = Math.min(0.4, Math.max(0, t - F.last)); // a slow machine takes several steps at once, and arrives as soon
    F.last = t;
    for (; dt > 0; dt -= 0.03) K.follow(F.now, F.speed, goal, Math.min(dt, 0.03), F.held ? 420 : 120, F.held ? 38 : 17);
    if (!goal.loose) delete F.now.loose;
    return F.body.solve(b.still ? F.now : F.body.alive(F.now, t, F.held ? 0.2 : 1));
  }
  // from one kind of moving to the other, over a moment
  function change(F, t) { if (F.r) (F.from = F.r), (F.since = t); }
  function eased(F, r, t) {
    var k = F.from ? (t - F.since) / 0.35 : 1;
    if (k >= 1) return (F.from = null), r;
    k = k * k * (3 - 2 * k);
    var o = { Q: {}, P: {}, bend: r.bend, miss: r.miss, heel: r.heel };
    for (var j in r.Q) {
      var a = F.from.Q[j], b = r.Q[j], s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
      var q = [0, 1, 2, 3].map(function (i) { return a[i] * s * (1 - k) + b[i] * k; }), n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
      o.Q[j] = q.map(function (x) { return x / n; });
    }
    for (j in r.P) o.P[j] = [0, 1, 2].map(function (i) { return F.from.P[j][i] * (1 - k) + r.P[j][i] * k; });
    return o;
  }
  function moveOf(id) {
    if (moves[id]) return moves[id];
    var m = H.moves.list[id];
    return m ? (moves[id] = K.readMove(m, H.moves)) : null;
  }
  function wearBones(F, r) {
    var J = F.body.J, W = [], P = [];
    var keep = F.bones.map(function (b) { return [b, b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w]; });
    worn.push(keep);
    // every bone's own turn as the pose wants it; one that has no part in it goes along with the one above
    function whole(i) {
      if (W[i]) return W[i];
      var up = F.idx[i], k = F.of[i];
      if (k && r.Q[k]) return (W[i] = qmul(F.Si, qmul(r.Q[k], qmul(F.Sq, F.bindQ[i]))));
      if (up < 0) return (W[i] = F.bindQ[i]);
      return (W[i] = qmul(whole(up), qmul(inv(F.bindQ[up]), F.bindQ[i])));
    }
    F.bones.forEach(function (b, i) {
      var up = F.idx[i], k = F.of[i];
      if (up < 0 || !finger(b) || k) {
        var q = up < 0 ? qmul(inv(F.holdQ), whole(i)) : qmul(inv(whole(up)), whole(i));
        b.quaternion.set(q[0], q[1], q[2], q[3]);
      }
      if (k === 'hips' || F.above[i]) {
        var d = k === 'hips' ? turn(F.Si, sub(r.P.hips, J.hips)) : [0, 0, 0], l = at(up < 0 ? F.holdI : F.bindI[up], [F.bind[i][12] + d[0], F.bind[i][13] + d[1], F.bind[i][14] + d[2]]);
        b.position.set(l[0], l[1], l[2]);
      }
    });
  }
  function finger(b) { return /thumb|index|middle|ring|pinky|finger/i.test(b.name); }
  function wearPoints(F, r, t) {
    // a big model that only breathes does not need every frame
    if (F.total > 40000 && !F.held && !F.from && !F.move && F.drawn && t - F.drawn < 0.045 && F.settled) return;
    F.settled = Object.keys(F.speed || {}).every(function (k) { return [].concat(F.speed[k]).every(function (v) { return Math.abs(v) < 0.02; }); });
    F.drawn = t;
    var J = F.body.J;
    F.parts.forEach(function (x) {
      var B = F.used.map(function (k) { var j = J[k], p = r.P[k], q = r.Q[k], m = mat(q, sub(p, turn(q, j))); return mm(x.Mi, mm(m, x.M)); });
      var T = new Float32Array(B.length * 12);
      B.forEach(function (m, b) { for (var c = 0; c < 4; c++) for (var i = 0; i < 3; i++) T[b * 12 + c * 3 + i] = m[c * 4 + i]; });
      var out = x.copy.attributes.position.array, on = x.n0 && x.copy.attributes.normal.array, p0 = x.at0, n0 = x.n0, ji = F.ji, jw = F.jw;
      for (var v = 0, n = x.p.count, o = x.from * 4; v < n; v++, o += 4) {
        var a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0, u = 0, w = 0, z = 0;
        for (var k = 0; k < 4; k++) {
          var s = jw[o + k];
          if (!s) break;
          var y = ji[o + k] * 12;
          a += T[y] * s; b += T[y + 1] * s; c += T[y + 2] * s; d += T[y + 3] * s; e += T[y + 4] * s; f += T[y + 5] * s; g += T[y + 6] * s; h += T[y + 7] * s; i += T[y + 8] * s; u += T[y + 9] * s; w += T[y + 10] * s; z += T[y + 11] * s;
        }
        var q = v * 3, X = p0[q], Y = p0[q + 1], Z = p0[q + 2];
        out[q] = a * X + d * Y + g * Z + u; out[q + 1] = b * X + e * Y + h * Z + w; out[q + 2] = c * X + f * Y + i * Z + z;
        if (on) { X = n0[q]; Y = n0[q + 1]; Z = n0[q + 2]; on[q] = a * X + d * Y + g * Z; on[q + 1] = b * X + e * Y + h * Z; on[q + 2] = c * X + f * Y + i * Z; }
      }
      x.copy.attributes.position.needsUpdate = true;
      if (on) x.copy.attributes.normal.needsUpdate = true;
      if (x.m.geometry !== x.copy) (x.m.geometry = x.copy), (x.m.frustumCulled = false);
    });
  }
  function let_go(F) {
    F.gone = true;
    if (F.kind === 'bare') F.parts.forEach(function (x) { if (x.m.geometry === x.copy) (x.m.geometry = x.g), (x.m.frustumCulled = x.cull); if (x.copy.dispose) x.copy.dispose(); });
  }

  H.pose = {
    figures: figures,
    begin: function () { seen = seen || new Set(); },
    on: function (key, o, b, scene) {
      var F = figures.get(key), t = performance.now() / 1000, want = b.joints ? JSON.stringify(b.joints) : '';
      if (F && (F.o !== o || F.want !== want)) (let_go(F), figures.delete(key), (F = null));
      if (!F) {
        try { F = make(key, o, b.joints); } catch (e) { F = { why: e.message, o: o }; }
        F.want = want; F.scene = scene; F.o = o;
        if (F.body) known(F, F.body);
        figures.set(key, F);
      }
      seen.add(key);
      if (!F.body) return;
      if (!(t - F.shown < 0.004)) (F.shown = t), (F.r = eased(F, frameOf(F, b, t), t)); // drawn twice in a frame, for a shadow or a mirror: the same both times
      if (F.kind === 'rig') wearBones(F, F.r); else wearPoints(F, F.r, t);
    },
    end: function (scene) {
      // one that is being tried on the canvas and is not posed yet
      if (H.trying && !(H.places[H.trying] || {}).body) { var o = H.find(H.trying), s = o; while (s && s.parent) s = s.parent; if (o && s === scene) H.pose.on(H.trying, o, {}, scene); }
      figures.forEach(function (F, key) { if (F.scene === scene && !seen.has(key)) (let_go(F), figures.delete(key)); });
      seen.clear();
    },
    // where a character's own measure lies in the world, read while everything is in its place
    placed: function (F) { F.W = mm(F.top.matrixWorld.elements, minv(F.S)); F.Wi = minv(F.W); F.WQ = rotOf(F.W); },
    at: at,
    off: function () {
      for (var i = worn.length - 1; i >= 0; i--) worn[i].forEach(function (k) { k[0].position.set(k[1], k[2], k[3]); k[0].quaternion.set(k[4], k[5], k[6], k[7]); });
      worn.length = 0;
    },
  };
})();
