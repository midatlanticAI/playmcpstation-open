/* Runs inside the game while it is open on the canvas screen (never shipped with a game). It answers the
 * screen around it: what is under this point, where is that thing now, move it there, set this number. */
(function () {
  var H = window.__hands;
  if (!H || window.parent === window) return;
  window.__playmcp_v = []; // numbers inside functions are read from here once they are changed
  var tunes = new Map(); // id -> the setters the game's own code left (one per time that code ran)
  window.__tune = function (id, set) {
    var l = tunes.get(id);
    if (!l) tunes.set(id, (l = []));
    l.push(set);
    if (l.length > 8) l.shift();
  };

  // only the screen that opened this game is listened to
  var HOST = null;
  try {
    HOST = new URLSearchParams(location.search).get('stagehost');
  } catch (e) {}
  if (!/^(http:\/\/(127\.0\.0\.1|localhost):\d+|https:\/\/[\w.-]+)$/.test(HOST || '')) return;
  var tell = function (m) {
    m.stage = 1;
    window.parent.postMessage(m, HOST);
  };

  // ---------- what was drawn in the last whole frame ----------
  var now = [];
  var last = [];
  var views = []; // 3D draws: { r, scene, camera, view }
  var lastViews = [];
  H.record = function (ctx, key, part, x, y, w, h, m, base, gone) {
    if (now.length > 6000) return;
    now.push({ c: ctx.canvas, key: key, part: part, x: x, y: y, w: w, h: h, m: m, base: base || m, a: gone ? 0 : ctx.globalAlpha });
  };
  H.render = function (r, scene, camera) {
    if (!camera || !camera.projectionMatrix || views.length > 200) return;
    var v = null;
    try {
      if (r.getRenderTarget && !r.getRenderTarget() && r.getCurrentViewport)
        v = r.getCurrentViewport({ copy: function (o) { this.x = o.x; this.y = o.y; this.z = o.z; this.w = o.w; return this; } });
    } catch (e) {}
    // the matrices are read now, while the moves are still on
    if (H.pose) H.pose.figures.forEach(function (F) { if (F.body && F.scene === scene) H.pose.placed(F); });
    views.push({ r: r, scene: scene, camera: camera, view: v });
  };

  var size = new WeakMap();
  function weigh(scene) {
    var s = size.get(scene);
    if (s && s.at > performance.now() - 1000) return s.n;
    var n = 0;
    scene.traverse(function (o) { if (o.isMesh || o.isSprite || o.isPoints) n++; });
    size.set(scene, { n: n, at: performance.now() });
    return n;
  }
  function mainView() {
    var best = null, most = 0;
    for (var i = lastViews.length - 1; i >= 0; i--) {
      var n = weigh(lastViews[i].scene);
      if (n > most) { most = n; best = lastViews[i]; }
    }
    return best;
  }
  function bigCanvas() {
    var best = null, area = 0;
    document.querySelectorAll('canvas').forEach(function (c) {
      var b = c.getBoundingClientRect();
      if (b.width * b.height > area) { area = b.width * b.height; best = c; }
    });
    return best;
  }

  // ---------- words the game shows ----------
  var written = new Map(); // words drawn on a canvas -> where and when, newest
  ['fillText', 'strokeText'].forEach(function (name) {
    var P = window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype, was = P && P[name];
    if (!was) return;
    P[name] = function (t, x, y) {
      var s = String(t);
      if (s && s.length < 600 && this.canvas) {
        written.delete(s);
        written.set(s, { c: this.canvas, x: x, y: y, m: this.getTransform(), font: this.font, align: this.textAlign, base: this.textBaseline, at: performance.now() });
        if (written.size > 400) written.delete(written.keys().next().value);
      }
      return was.apply(this, arguments);
    };
  });
  function ownText(e) {
    var s = '';
    for (var i = 0; i < e.childNodes.length; i++) if (e.childNodes[i].nodeType === 3) s += e.childNodes[i].data;
    return s.replace(/\s+/g, ' ').trim();
  }
  function wordsNow() {
    var out = [], t = performance.now();
    written.forEach(function (w, s) { if (t - w.at < 1500 || !w.c.isConnected || lastDraw(w)) out.push(s); });
    if (document.body) document.body.querySelectorAll('*').forEach(function (e) {
      if (out.length > 300 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(e.tagName)) return;
      var s = ownText(e);
      if (s && e.getClientRects().length && (!e.checkVisibility || e.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) out.push(s);
    });
    return out;
  }
  // a game that stands still draws its words once, and they stay
  function lastDraw(w) {
    var newest = 0;
    written.forEach(function (o) { if (o.c === w.c && o.at > newest) newest = o.at; });
    return newest - w.at < 300;
  }
  var ruler = null;
  function wordsAt(x, y) {
    var list = document.elementsFromPoint(x, y);
    for (var i = 0; i < list.length && list[i].tagName !== 'CANVAS'; i++) if (ownText(list[i])) return ownText(list[i]);
    var hit = null;
    ruler = ruler || document.createElement('canvas').getContext('2d');
    written.forEach(function (w, s) {
      if (!w.c.isConnected || !(performance.now() - w.at < 1500 || lastDraw(w))) return;
      ruler.font = w.font; ruler.textAlign = w.align; ruler.textBaseline = w.base;
      var k = ruler.measureText(s), b = w.c.getBoundingClientRect();
      var p = w.m.inverse().transformPoint(new DOMPoint((x - b.left) * w.c.width / b.width, (y - b.top) * w.c.height / b.height));
      if (p.x >= w.x - k.actualBoundingBoxLeft - 4 && p.x <= w.x + k.actualBoundingBoxRight + 4 && p.y >= w.y - k.actualBoundingBoxAscent - 4 && p.y <= w.y + k.actualBoundingBoxDescent + 4) hit = s;
    });
    return hit;
  }

  // ---------- where things are, in page points ----------
  function quad2d(d, m) {
    var b = d.c.getBoundingClientRect();
    var kx = b.width / (d.c.width || 1), ky = b.height / (d.c.height || 1);
    m = m || d.m;
    return [[d.x, d.y], [d.x + d.w, d.y], [d.x + d.w, d.y + d.h], [d.x, d.y + d.h]].map(function (p) {
      return [b.left + (m.a * p[0] + m.c * p[1] + m.e) * kx, b.top + (m.b * p[0] + m.d * p[1] + m.f) * ky];
    });
  }
  function inside(q, x, y) {
    var s = 0;
    for (var i = 0; i < 4; i++) {
      var a = q[i], b = q[(i + 1) % 4];
      var z = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
      if (Math.abs(z) < 1e-6) continue;
      if (!s) s = z > 0 ? 1 : -1;
      else if ((z > 0 ? 1 : -1) !== s) return false;
    }
    return s !== 0;
  }
  function area(q) {
    return Math.abs((q[1][0] - q[0][0]) * (q[3][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[3][0] - q[0][0]));
  }
  // how a 3D point lands on the page
  function lens(v) {
    var c = v.r.domElement && v.r.domElement.isConnected ? v.r.domElement : bigCanvas();
    if (!c) return null;
    var b = c.getBoundingClientRect();
    var W = v.r.domElement ? v.r.domElement.width : c.width, Hh = v.r.domElement ? v.r.domElement.height : c.height;
    var p = v.view && v.view.z ? v.view : { x: 0, y: 0, z: W, w: Hh };
    return { left: b.left + (p.x / W) * b.width, top: b.top + ((Hh - p.y - p.w) / Hh) * b.height, w: (p.z / W) * b.width, h: (p.w / Hh) * b.height };
  }
  function mul(e, x, y, z, w) {
    return [e[0] * x + e[4] * y + e[8] * z + e[12] * w, e[1] * x + e[5] * y + e[9] * z + e[13] * w, e[2] * x + e[6] * y + e[10] * z + e[14] * w, e[3] * x + e[7] * y + e[11] * z + e[15] * w];
  }
  function project(v, L, x, y, z) {
    var a = mul(v.camera.matrixWorldInverse.elements, x, y, z, 1);
    var b = mul(v.camera.projectionMatrix.elements, a[0], a[1], a[2], 1);
    if (b[3] <= 0.001) b[3] = 0.001; // behind the eye: far off that side of the picture
    return [L.left + (b[0] / b[3] * 0.5 + 0.5) * L.w, L.top + (0.5 - b[1] / b[3] * 0.5) * L.h, b[3]];
  }
  function boxOf(o) {
    var g = o.geometry;
    if (o.isInstancedMesh && o.computeBoundingBox) {
      if (!o.boundingBox) o.computeBoundingBox();
      return o.boundingBox;
    }
    if (o.isSprite) return { min: { x: -0.5, y: -0.5, z: 0 }, max: { x: 0.5, y: 0.5, z: 0 } };
    if (!g || !g.computeBoundingBox) return null;
    if (!g.boundingBox) g.computeBoundingBox();
    return g.boundingBox;
  }
  function rect3d(v, o) {
    var L = lens(v);
    if (!L) return null;
    var r = [Infinity, Infinity, -Infinity, -Infinity], n = 0, any = false;
    o.traverse(function (m) {
      if (n > 400 || !(m.isMesh || m.isSprite || m.isPoints || m.isLine)) return;
      var b = boxOf(m);
      if (!b || !isFinite(b.min.x)) return;
      n++;
      for (var i = 0; i < 8; i++) {
        var w = mul(m.matrixWorld.elements, i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z, 1);
        var p = project(v, L, w[0], w[1], w[2]);
        if (!p) continue;
        any = true;
        r[0] = Math.min(r[0], p[0]); r[1] = Math.min(r[1], p[1]); r[2] = Math.max(r[2], p[0]); r[3] = Math.max(r[3], p[1]);
      }
    });
    if (!any) return null;
    r = [Math.max(r[0], L.left - 9), Math.max(r[1], L.top - 9), Math.min(r[2], L.left + L.w + 9), Math.min(r[3], L.top + L.h + 9)];
    if (r[0] >= r[2] || r[1] >= r[3]) return null;
    return [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
  }

  // ---------- words for things ----------
  function label(key) {
    if (key[0] === '2') return key.slice(3).split('#')[0].split('/').pop().replace(/\.\w+$/, '').replace(/[-_]+/g, ' ');
    var road = key.slice(3).split('/').slice(1);
    for (var i = road.length - 1; i >= 0; i--) {
      var s = decodeURIComponent(road[i].replace(/~\d+$/, ''));
      if (!/^(Mesh|Group|Object3D|Sprite|Points|Line|InstancedMesh|SkinnedMesh|Bone)$/.test(s)) return s.replace(/[-_]+/g, ' ') + (i < road.length - 1 ? ' · part' : '');
    }
    var t = (road[road.length - 1] || 'thing').split('~');
    return { Group: 'group', Mesh: 'object', Sprite: 'sprite', Points: 'particles', InstancedMesh: 'many objects', SkinnedMesh: 'character', Object3D: 'group', Line: 'line' }[t[0]] + ' ' + (Number(t[1] || 0) + 1);
  }
  // a thing the maker gave no name is called by what it is made of
  function called(o, key) {
    var words = label(key);
    if (!/^(object|group|sprite|particles|many objects|character|line) \d+$/.test(words)) return words;
    var m = o, many = 0;
    if (!m.geometry && !m.isSprite) o.traverse(function (c) { if (c.name && many++ === 0) m = c; });
    if (m !== o && m.name) return m.name.replace(/[-_.]+/g, ' ').toLowerCase() + ' · group';
    var map = o.material && o.material.map, src = map && map.image && nameFrom(map.image);
    if (src) return src;
    var g = o.geometry && String(o.geometry.type || '').replace(/(Buffer)?Geometry$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
    return g ? words.replace(/^object/, g) : words;
  }
  function nameFrom(img) {
    var u = img.currentSrc || img.src || '';
    return /^(data|blob):/.test(u) || !u ? '' : decodeURIComponent(u.split('?')[0].split('/').pop()).replace(/\.\w+$/, '').replace(/[-_]+/g, ' ');
  }
  function view2d(d, usePart) {
    var key = usePart ? d.part : d.key;
    var uses = 0;
    for (var i = 0; i < last.length; i++) if ((usePart ? last[i].part : last[i].key) === key) uses++;
    return { key: key, kind: '2d', label: label(key), quad: quad2d(d), uses: uses, whole: d.key, part: d.part, place: H.places[key] || null };
  }
  function view3d(v, o) {
    var key = H.keyOf(o);
    if (!key) return null;
    var q = rect3d(v, o);
    var up = o.parent && !o.parent.isScene ? H.keyOf(o.parent) : null;
    return { key: key, kind: '3d', label: called(o, key), quad: q, uses: 1, up: up, fixed: o.matrixAutoUpdate === false, at: [o.position.x, o.position.y, o.position.z], place: H.places[key] || null, poses: mayPose(o) };
  }

  // one file holding many different pieces (a sheet of props), rather than one figure's frames
  function sheet(key) {
    var first = null;
    for (var i = 0; i < last.length; i++) {
      if (last[i].key !== key || !last[i].part) continue;
      if (first === null) first = last[i].part;
      else if (first !== last[i].part) return true;
    }
    return false;
  }

  // ---------- posing ----------
  // has this the look of someone standing, or bones of its own? asked once per thing, it is not cheap
  var able = new WeakMap();
  function mayPose(o) {
    if (able.has(o)) return able.get(o);
    var roots = [], pts = 0, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], odd = false;
    o.traverse(function (m) {
      if (m.isSkinnedMesh && m.skeleton && m.skeleton.bones.length > 8) {
        var b = m.skeleton.bones[0];
        while (b.parent && b.parent.isBone) b = b.parent;
        if (roots.indexOf(b) < 0) roots.push(b);
      }
      if (m.isInstancedMesh) odd = true;
      if (!m.isMesh || !m.geometry || !m.geometry.attributes || !m.geometry.attributes.position) return;
      var x = boxOf(m);
      if (!x) return;
      pts += m.geometry.attributes.position.count;
      for (var i = 0; i < 8; i++) {
        var w = mul(m.matrixWorld.elements, i & 1 ? x.max.x : x.min.x, i & 2 ? x.max.y : x.min.y, i & 4 ? x.max.z : x.min.z, 1);
        for (var c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], w[c]); hi[c] = Math.max(hi[c], w[c]); }
      }
    });
    var tall = hi[1] - lo[1];
    var ok = roots.length ? roots.length === 1 : !odd && pts > 400 && pts < 400000 && tall > (hi[0] - lo[0]) * 0.75 && tall > (hi[2] - lo[2]) * 0.75;
    able.set(o, ok);
    return ok;
  }
  // of what lies between a clicked part and the whole it belongs to, the largest piece that is one person
  function someone(leaf, top) {
    var got = null;
    for (var o = leaf; o && !o.isScene; o = o.parent) { if (mayPose(o)) got = o; if (o === top) break; }
    return got ? H.keyOf(got) : null;
  }
  var KIT = window.__poseKit, grip = null, told = 0;
  var PARTS = ['head', 'chest', 'hips', 'handL', 'handR', 'footL', 'footR', 'elbowL', 'elbowR', 'kneeL', 'kneeR'];
  var FIX = ['neck', 'chest', 'hips'];
  ['L', 'R'].forEach(function (s) { ['arm', 'elbow', 'wrist', 'hip', 'knee', 'ankle'].forEach(function (k) { FIX.push(k + s); }); });
  function fetchMoves() {
    for (var k in H.places) {
      var id = H.places[k].body && H.places[k].body.move;
      if (!id || H.moves.list[id] || fetchMoves[id]) continue;
      fetchMoves[id] = 1;
      (function (id) { fetch('/__stage/moves/' + id + '.json').then(function (r) { return r.json(); }).then(function (m) { H.moves.list[id] = m; }).catch(function () { delete fetchMoves[id]; }); })(id);
    }
  }
  function spotOf(F, k) {
    var p = H.fixing ? (grip && grip.at && grip.part === k ? grip.at : F.body.J[k]) : F.body.spot(k, F.r);
    return H.pose.at(F.W, p);
  }
  function poseNow() {
    var F = H.pose.figures.get(H.trying), v = mainView();
    if (!F || !F.body || !F.W || !F.r || !v) return { is: 'pose', key: H.trying, why: (F && F.why) || null, wait: !F || !F.why };
    var L = lens(v), m = { is: 'pose', key: H.trying, rig: F.kind === 'rig', dots: {}, moving: F.move, pose: F.goal };
    (H.fixing ? FIX : PARTS).forEach(function (k) { var w = spotOf(F, k), p = project(v, L, w[0], w[1], w[2]); if (p[2] > 0.01) m.dots[k] = [p[0], p[1]]; });
    if (performance.now() - told > 100 && !F.move && !H.fixing) { told = performance.now(); m.strain = F.body.strain(F.goal); }
    return m;
  }
  function onScreen(F, k) { // how a point as deep as this one moves with the pointer
    var v = mainView(), L = lens(v), w = spotOf(F, k), cam = mul(v.camera.matrixWorldInverse.elements, w[0], w[1], w[2], 1), P = v.camera.projectionMatrix.elements;
    var deep = P[11] === -1 ? -cam[2] : 1, c = v.camera.matrixWorld.elements, x = (2 * deep) / (P[0] * L.w), y = (2 * deep) / (P[5] * L.h);
    var ax = KIT.vec.turn(KIT.vec.inv(F.WQ), KIT.vec.unit([-c[8], -c[9], -c[10]])), Wi = F.Wi, at = H.pose.at;
    return { axis: ax, to: function (dx, dy) { return at(Wi, [w[0] + c[0] * dx * x - c[4] * dy * y, w[1] + c[1] * dx * x - c[5] * dy * y, w[2] + c[2] * dx * x - c[6] * dy * y]); } };
  }
  function poseOp(d) {
    var F = H.pose && H.pose.figures.get(d.key);
    if (!F || !F.body) return null;
    var B = F.body, p = Object.assign({ p: [0, 0, 0], s: 1, r: 0 }, H.places[d.key]), b = Object.assign({}, p.body), goal = structuredClone(b.pose || F.first), pose = null;
    if (d.op === 'grab') {
      if (!F.W) return null;
      grip = { part: d.part, was: goal, on: onScreen(F, d.part), at: null };
      F.held = true;
      return { place: H.places[d.key] || null };
    }
    if (d.op === 'drop') {
      F.held = false;
      var g = grip;
      grip = null;
      if (!H.fixing || !g || !g.at) return { place: H.places[d.key] || null };
      b.joints = Object.assign({}, b.joints);
      b.joints[g.part] = g.at.map(round);
    } else if (d.op === 'pull') {
      if (!grip) return null;
      var to = grip.on.to(d.dx, d.dy);
      if (H.fixing) return (grip.at = to), { place: H.places[d.key] || null };
      pose = B.pull(/elbow|knee/.test(grip.part) ? goal : grip.was, grip.part, to);
    } else if (d.op === 'turn') {
      if (!grip) return null;
      pose = B.rotate(grip.was, grip.part, grip.on.axis, d.deg);
    } else if (d.op === 'nudge') pose = B.pull(goal, d.part, onScreen(F, d.part).to(d.dx, d.dy));
    else if (d.op === 'twist') pose = B.rotate(goal, d.part, onScreen(F, d.part).axis, d.deg);
    else if (d.op === 'start') { pose = d.name ? KIT.start(B, d.name) : structuredClone(F.first); if (goal.loose) pose.loose = true; }
    else if (d.op === 'flip') pose = B.flip(goal);
    else if (d.op === 'loose') { pose = goal; if (d.on) pose.loose = true; else delete pose.loose; }
    else if (d.op === 'set') { pose = goal; if (d.i === undefined) pose[d.field] = d.v; else (pose[d.field] = (pose[d.field] || [0, 0, 0]).slice()), (pose[d.field][d.i] = d.v); }
    else if (d.op === 'still') { if (d.on) b.still = true; else delete b.still; if (!b.pose) b.pose = goal; }
    else if (d.op === 'move') { b.move = d.move; if (!b.move) delete b.move; }
    else if (d.op === 'speed') { b.speed = d.v; }
    else if (d.op === 'joints') delete b.joints;
    if (pose) {
      b.pose = {};
      for (var k in pose) b.pose[k] = Array.isArray(pose[k]) ? pose[k].map(round) : typeof pose[k] === 'number' ? round(pose[k]) : pose[k];
      delete b.move;
      delete b.speed;
    }
    p.body = b;
    H.places[d.key] = p;
    fetchMoves();
    return { place: p };
  }

  // ---------- picking ----------
  var three = null;
  function under2d(x, y) {
    var full = innerWidth * innerHeight;
    var out = [], seen = {};
    for (var i = last.length - 1; i >= 0; i--) {
      var d = last[i];
      if (d.a < 0.03) continue;
      var q = quad2d(d);
      if (!inside(q, x, y)) continue;
      var id = d.key + '|' + Math.round(q[0][0]) + '|' + Math.round(q[0][1]);
      if (seen[id]) continue;
      seen[id] = 1;
      out.push({ d: d, big: area(q) > full * 0.55 });
      d.big = out[out.length - 1].big;
    }
    // backdrops come last: a click means the thing in front of them
    return out.filter(function (o) { return !o.big; }).concat(out.filter(function (o) { return o.big; })).map(function (o) { return o.d; });
  }
  function under3d(x, y) {
    var v = mainView();
    if (!v) return Promise.resolve([]);
    three = three || import('/__stage/three.js');
    return three.then(function (T) {
      var L = lens(v);
      if (!L) return [];
      var ray = new T.Raycaster();
      ray.params.Points.threshold = 0.2;
      ray.setFromCamera({ x: ((x - L.left) / L.w) * 2 - 1, y: 1 - ((y - L.top) / L.h) * 2 }, v.camera);
      ray.camera = v.camera;
      var hits = [], eye = ray.ray.origin;
      var gone = [];
      for (var k in H.places) if (k[0] === '3' && H.places[k].hide) gone.push(H.find(k));
      v.scene.traverseVisible(function (o) {
        for (var u = gone.length ? o : null; u; u = u.parent) if (gone.indexOf(u) >= 0) return;
        if (!o.raycast || !(o.isMesh || o.isSprite || o.isPoints)) return;
        var one = [];
        try { o.raycast(ray, one); } catch (e) {}
        if (!one.length) return;
        // a sky or a room the eye is inside of is not what was clicked
        var b = boxOf(o), e = null;
        try { e = b && o.worldToLocal(eye.clone()); } catch (x2) {}
        var around = e && e.x > b.min.x && e.x < b.max.x && e.y > b.min.y && e.y < b.max.y && e.z > b.min.z && e.z < b.max.z;
        one.sort(function (a, c) { return a.distance - c.distance; });
        hits.push({ o: o, d: one[0].distance + (around ? 1e6 : 0) });
      });
      hits.sort(function (a, b) { return a.d - b.d; });
      return hits.map(function (h) { return { v: v, o: h.o, back: h.d > 1e6 }; });
    }).catch(function () { return []; });
  }
  // the whole thing a mesh belongs to: climb while the parent holds little else than this thing
  function wholeOf(o) {
    var top = o;
    while (top.parent && !top.parent.isScene && top.parent.children.length <= 24 && weighIn(top.parent) <= 60) top = top.parent;
    return top;
  }
  function weighIn(o) {
    var n = 0;
    o.traverse(function (m) { if (m.isMesh || m.isSprite) n++; });
    return n;
  }

  // ---------- moving ----------
  function inv3(e) {
    var a = e[0], b = e[4], c = e[8], d = e[1], f = e[5], g = e[9], h = e[2], i = e[6], j = e[10];
    var A = f * j - g * i, B = g * h - d * j, C = d * i - f * h, det = a * A + b * B + c * C || 1e-9;
    return function (x, y, z) {
      return [(A * x + (c * i - b * j) * y + (b * g - c * f) * z) / det, (B * x + (a * j - c * h) * y + (c * d - a * g) * z) / det, (C * x + (b * h - a * i) * y + (a * f - b * d) * z) / det];
    };
  }
  var held = null;
  function grab(key) {
    held = null;
    if (key[0] === '2') {
      var d = newest(key);
      if (d) {
        var b = d.c.getBoundingClientRect();
        var tall = Math.hypot(d.base.c * d.h, d.base.d * d.h) || 1;
        held = { key: key, from: Object.assign({}, H.places[key]), tx: (d.c.width / b.width) / tall, ty: (d.c.height / b.height) / tall };
      }
    } else {
      var v = mainView(), o = H.find(key);
      if (v && o) {
        var L = lens(v), w = o.matrixWorld.elements;
        var cam = mul(v.camera.matrixWorldInverse.elements, w[12], w[13], w[14], 1);
        var P = v.camera.projectionMatrix.elements;
        var deep = P[11] === -1 ? -cam[2] : 1;
        held = { key: key, from: Object.assign({}, H.places[key]), sx: (2 * deep) / (P[0] * L.w), sy: (2 * deep) / (P[5] * L.h), cam: v.camera.matrixWorld.elements.slice(), into: inv3(o.parent.matrixWorld.elements), far: deep / L.h };
      }
    }
    return !!held;
  }
  function drag(dx, dy, away) {
    if (!held) return null;
    var p = Object.assign({}, held.from);
    if (held.key[0] === '2') {
      p.x = round((held.from.x || 0) + dx * held.tx);
      p.y = round((held.from.y || 0) + dy * held.ty);
    } else {
      var c = held.cam, X = away ? 0 : dx * held.sx, Y = away ? 0 : -dy * held.sy, Z = away ? dy * held.far * 2 : 0;
      var q = held.into(c[0] * X + c[4] * Y + c[8] * Z, c[1] * X + c[5] * Y + c[9] * Z, c[2] * X + c[6] * Y + c[10] * Z);
      var f = held.from.p || [0, 0, 0];
      p.p = [round(f[0] + q[0]), round(f[1] + q[1]), round(f[2] + q[2])];
    }
    H.places[held.key] = p;
    return p;
  }
  function round(n) {
    return Math.round(n * 1e4) / 1e4;
  }
  function newest(key, near) {
    var best = null, far = Infinity;
    for (var i = last.length - 1; i >= 0; i--) {
      if (last[i].key !== key && last[i].part !== key) continue;
      if (!near) return last[i];
      var q = quad2d(last[i]), d = Math.hypot((q[0][0] + q[2][0]) / 2 - near[0], (q[0][1] + q[2][1]) / 2 - near[1]);
      if (d < far) { far = d; best = last[i]; }
    }
    return best;
  }
  var watched = null;
  var near = null; // the one of many alike that was clicked: the box stays on it
  function whereNow() {
    if (!watched) return null;
    if (watched[0] === '2') {
      var d = newest(watched, near);
      if (!d) return null;
      var q = quad2d(d);
      near = [(q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2];
      return q;
    }
    var v = mainView(), o = H.find(watched);
    return v && o ? rect3d(v, o) : null;
  }

  // everything on screen, for the list beside the picture
  function list() {
    var out = [], seen = {};
    for (var i = last.length - 1; i >= 0; i--) {
      if (seen[last[i].key]) continue;
      seen[last[i].key] = 1;
      out.push(view2d(last[i]));
    }
    var v = mainView();
    if (v) {
      var tops = v.scene.children;
      while (tops.length === 1 && tops[0].children.length) tops = tops[0].children;
      tops.slice(0, 300).forEach(function (o) {
        if (o.isLight || o.isCamera || !weighIn(o)) return;
        var x = view3d(v, o);
        if (x) out.push(x);
      });
    }
    return out;
  }

  var errors = 0;
  addEventListener('error', function (e) { if (e.message && errors++ < 20) tell({ is: 'error', text: String(e.message).slice(0, 300), file: String(e.filename || '').split('?')[0].split('/').slice(3).join('/'), line: e.lineno }); });
  addEventListener('unhandledrejection', function (e) { if (errors++ < 20) tell({ is: 'error', text: String((e.reason && e.reason.message) || e.reason).slice(0, 300) }); });

  addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== window.parent || e.origin !== HOST || !d || d.stage !== 1) return;
    var answer = function (m) { m.re = d.id; tell(m); };
    if (d.do === 'pick') {
      var flat = under2d(d.x, d.y).map(function (x) { return Object.assign(view2d(x, sheet(x.key)), { back: x.big }); });
      return under3d(d.x, d.y).then(function (deep) {
        var solid = [];
        deep.forEach(function (h) {
          var w = view3d(h.v, wholeOf(h.o));
          if (w && !solid.some(function (s) { return s.key === w.key; })) solid.push(Object.assign(w, { leaf: H.keyOf(h.o), back: h.back, someone: someone(h.o, wholeOf(h.o)) }));
        });
        near = [d.x, d.y];
        answer({ things: flat.concat(solid).slice(0, 20), words: wordsAt(d.x, d.y) });
      });
    }
    if (d.do === 'look') {
      var o = d.key[0] === '3' && H.find(d.key), v = mainView(), n = d.key[0] === '2' && newest(d.key, near);
      return answer({ thing: o && v ? view3d(v, o) : n ? view2d(n, n.key !== d.key) : null });
    }
    if (d.do === 'watch') { if (watched !== d.key && !d.keep) near = d.at || null; watched = d.key; return; }
    if (d.do === 'grab') return answer({ ok: grab(d.key) });
    if (d.do === 'drag') return answer({ place: drag(d.dx, d.dy, d.away) });
    if (d.do === 'place') { if (d.place) H.places[d.key] = d.place; else delete H.places[d.key]; fetchMoves(); return; }
    if (d.do === 'try') { H.trying = d.key || null; H.fixing = !!d.fixing; grip = null; return; }
    if (d.do === 'pose') return answer(poseOp(d) || { place: undefined });
    if (d.do === 'places') { for (var k in H.places) delete H.places[k]; Object.assign(H.places, d.places); H.forget(); fetchMoves(); return; }
    if (d.do === 'tune') {
      if (typeof d.slot === 'number') {
        window.__playmcp_v[d.slot] = d.hex ? parseInt(d.value.slice(1), 16) : d.value;
        return answer({ live: 'maybe' });
      }
      var l = tunes.get(d.key), did = 0;
      (l || []).forEach(function (set) { try { set(d.value); did++; } catch (x) {} });
      return answer({ live: did > 0 });
    }
    if (d.do === 'list') return answer({ things: list() });
    if (d.do === 'words') return answer({ words: wordsNow() });
  });

  // ---------- once a frame ----------
  var raf = window.requestAnimationFrame.bind(window), said = 0;
  function frame() {
    if (now.length) { last = now; now = []; }
    if (views.length) { lastViews = views; views = []; }
    if (watched) tell({ is: 'box', key: watched, quad: whereNow() });
    if (H.trying && H.pose) tell(poseNow());
    var t = performance.now();
    if (t - said > 120) {
      said = t;
      var P = window.PlayMCP, s = null;
      try { s = P && P.state && P.state(); } catch (e) {}
      tell({ is: 'state', t: s ? s.t : null, duration: s ? s.duration : null, playing: s ? !!s.playing : null, ready: s ? s.ready !== false : null, pictures: last.length, solid: lastViews.length ? weigh(mainView() ? mainView().scene : lastViews[0].scene) : 0, tunes: tunes.size, w: innerWidth, h: innerHeight });
    }
    raf(frame);
  }
  raf(frame);
  tell({ is: 'hello' });
})();
