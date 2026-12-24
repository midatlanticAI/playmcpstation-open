/* The hands of the canvas screen: moves, turns, sizes and hides things in a game without touching its code.
 *
 * This file is shipped inside a game (as stage-places.js, with the saved places written on its first line)
 * and is also what the canvas screen runs while you arrange. It must load before the game's own scripts.
 *
 *   window.__PLACES__ = { "2d:art/lamp.png": { x: 0.4, y: -0.1, s: 1.2, r: 0, hide: false }, "3d:0/Boat": { p: [0, 1, 0], s: 1, r: 0 } }
 *
 * 2D: every picture a game draws is known by its file. x and y are in heights of the thing itself, so a move
 *     holds on a phone, on a desktop and under any camera zoom. s is size, r is degrees.
 * 3D: three.js tells the page about each scene it makes. The move is added just before a frame is drawn and taken
 *     off right after, so an object the game animates keeps its animation, and carries the move with it.
 */
(function () {
  if (window.__hands) return;
  var H = (window.__hands = { places: window.__PLACES__ || {}, record: null, scenes: [], render: null });

  // ---------- names: which file a picture came from ----------
  var named = new WeakMap(); // bitmap, blob or canvas -> name
  var files = new Map(); // address -> name
  function shortName(url) {
    try {
      var u = new URL(url, document.baseURI);
      if (u.protocol === 'data:') return 'inline-' + url.length;
      if (u.protocol === 'blob:') return null;
      var base = new URL('.', document.baseURI);
      var p = decodeURIComponent(u.pathname);
      if (u.origin === base.origin && p.indexOf(base.pathname) === 0) return p.slice(base.pathname.length);
      return p.split('/').slice(-2).join('/');
    } catch (e) {
      return null;
    }
  }
  var blobUrls = new Map();
  var makeUrl = URL.createObjectURL;
  URL.createObjectURL = function (b) {
    var u = makeUrl.apply(URL, arguments);
    if (b && typeof b === 'object' && named.has(b)) blobUrls.set(u, named.get(b));
    return u;
  };
  if (window.Response) {
    var toBlob = Response.prototype.blob;
    Response.prototype.blob = function () {
      var n = this.url && shortName(this.url);
      return toBlob.apply(this, arguments).then(function (b) {
        if (n) named.set(b, n);
        return b;
      });
    };
  }
  if (window.createImageBitmap) {
    var toBitmap = window.createImageBitmap;
    window.createImageBitmap = function (src) {
      var n = nameOf(src);
      return toBitmap.apply(window, arguments).then(function (b) {
        if (n) named.set(b, n);
        return b;
      });
    };
  }
  function nameOf(src) {
    if (!src || typeof src !== 'object') return null;
    if (src instanceof HTMLImageElement || src instanceof HTMLVideoElement) {
      // by its address, not by the element: a game may show another picture in the same one
      var url = src.currentSrc || src.src;
      if (!url) return null;
      if (!files.has(url)) files.set(url, blobUrls.get(url) || shortName(url));
      return files.get(url);
    }
    return named.get(src) || null;
  }

  // ---------- 2D ----------
  // a piece cut from a picture file carries the move of the whole file and its own
  function both(a, b) {
    if (!a || !b) return a || b;
    return { x: (a.x || 0) + (b.x || 0), y: (a.y || 0) + (b.y || 0), s: (a.s || 1) * (b.s || 1), r: (a.r || 0) + (b.r || 0), hide: a.hide || b.hide };
  }
  // A canvas that is not on the page is one of two things. One picture prepared there (tinted, cut out) keeps its
  // name, and is moved when that canvas is drawn. Several pictures make it a stage of its own: they are moved on
  // it, and what was drawn there is passed on to where the canvas is shown.
  var hidden = new WeakMap(); // canvas -> { stage, used, list }
  function prepares(c, n, m, dw, dh) {
    var h = hidden.get(c);
    if (!h) hidden.set(c, (h = { stage: false, used: true, list: [] }));
    if (h.stage) return false;
    var fills = Math.hypot(m.a, m.b) * Math.abs(dw) >= c.width / 2 && Math.hypot(m.c, m.d) * Math.abs(dh) >= c.height / 2;
    if (fills) {
      if (h.used) named.set(c, n);
      h.used = false;
      return true;
    }
    h.stage = true;
    named.delete(c);
    return false;
  }
  function keep(ctx, key, part, x, y, w, h, m, base, gone) {
    var o = hidden.get(ctx.canvas);
    if (o.used) (o.list = []), (o.used = false); // the next frame starts
    if (o.list.length < 6000) o.list.push([key, part, x, y, w, h, m, base, gone]);
  }
  function passOn(ctx, a) {
    var h = hidden.get(a[0]), c = a[0];
    if (!h || !h.stage || !h.list.length) return;
    h.used = true;
    var cut = a.length >= 9, sx = cut ? +a[1] : 0, sy = cut ? +a[2] : 0, sw = cut ? +a[3] : c.width, sh = cut ? +a[4] : c.height;
    var dx = +a[cut ? 5 : 1], dy = +a[cut ? 6 : 2], dw = cut ? +a[7] : a.length >= 5 ? +a[3] : c.width, dh = cut ? +a[8] : a.length >= 5 ? +a[4] : c.height;
    var to = ctx.getTransform().translate(dx, dy).scale(dw / sw, dh / sh).translate(-sx, -sy);
    h.list.forEach(function (r) {
      H.record(ctx, r[0], r[1], r[2], r[3], r[4], r[5], to.multiply(r[6]), to.multiply(r[7]), r[8]);
    });
  }
  function hook(proto) {
    if (!proto || !proto.drawImage) return;
    var draw = proto.drawImage;
    proto.drawImage = function (img) {
      var n = nameOf(img);
      var shown = this.canvas && this.canvas.isConnected;
      var from = img && hidden.get(img);
      if (from && from.stage && H.record && shown) passOn(this, arguments);
      else if (from) from.used = true;
      if (!n) return draw.apply(this, arguments);
      var a = arguments, dx, dy, dw, dh, part = null;
      if (a.length >= 9) {
        dx = +a[5]; dy = +a[6]; dw = +a[7]; dh = +a[8];
        part = '2d:' + n + '#' + Math.round(a[1]) + ',' + Math.round(a[2]) + ',' + Math.round(a[3]) + ',' + Math.round(a[4]);
      } else {
        dx = +a[1]; dy = +a[2];
        dw = a.length >= 5 ? +a[3] : img.naturalWidth || img.videoWidth || img.width;
        dh = a.length >= 5 ? +a[4] : img.naturalHeight || img.videoHeight || img.height;
      }
      var key = '2d:' + n;
      var p = both(H.places[key], part && H.places[part]);
      if (!p && shown && !H.record) return draw.apply(this, a);
      var m = this.getTransform();
      if (!shown && this.canvas && prepares(this.canvas, n, m, dw, dh)) return draw.apply(this, a);
      var tell = !H.record ? null : shown ? H.record : keep;
      if (!p) {
        if (tell) tell(this, key, part, dx, dy, dw, dh, m, m);
        return draw.apply(this, a);
      }
      var cx = m.a * (dx + dw / 2) + m.c * (dy + dh / 2) + m.e;
      var cy = m.b * (dx + dw / 2) + m.d * (dy + dh / 2) + m.f;
      var tall = Math.hypot(m.c * dh, m.d * dh) || 1;
      var t = new DOMMatrix()
        .translateSelf(cx + (p.x || 0) * tall, cy + (p.y || 0) * tall)
        .rotateSelf(p.r || 0)
        .scaleSelf(p.s || 1)
        .translateSelf(-cx, -cy)
        .multiplySelf(m);
      if (tell) tell(this, key, part, dx, dy, dw, dh, t, m, p.hide);
      if (p.hide) return;
      this.setTransform(t);
      try {
        return draw.apply(this, a);
      } finally {
        this.setTransform(m);
      }
    };
  }
  hook(window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype);
  hook(window.OffscreenCanvasRenderingContext2D && OffscreenCanvasRenderingContext2D.prototype);

  // ---------- 3D ----------
  // An object is known by its road from the scene: names where the maker gave them, otherwise its kind and its
  // place among the unnamed ones of that kind.
  function segment(o) {
    var kin = o.parent ? o.parent.children : [], i = 0, k = 0;
    for (; i < kin.length && kin[i] !== o; i++) if (o.name ? kin[i].name === o.name : !kin[i].name && kin[i].type === o.type) k++;
    return (o.name ? encodeURIComponent(o.name) : o.type) + (o.name && !k ? '' : '~' + k);
  }
  H.keyOf = function (o) {
    var road = [];
    while (o && !o.isScene) {
      road.unshift(segment(o));
      o = o.parent;
    }
    return o ? '3d:' + H.scenes.indexOf(o) + '/' + road.join('/') : null;
  };
  H.find = function (key) {
    var road = key.slice(3).split('/');
    var o = H.scenes[Number(road.shift())];
    for (var i = 0; o && i < road.length; i++) {
      var next = null;
      for (var c = 0; c < o.children.length; c++)
        if (segment(o.children[c]) === road[i]) {
          next = o.children[c];
          break;
        }
      o = next;
    }
    return o || null;
  };
  var found = new Map(); // key -> { o, wait }
  H.forget = function () {
    found.clear();
  };
  function sceneOf(o) {
    while (o.parent) o = o.parent;
    return o;
  }
  function lookup(key, scene) {
    var f = found.get(key);
    if (f && f.o && sceneOf(f.o) === H.scenes[f.i]) return f.i === H.scenes.indexOf(scene) ? f.o : null;
    if (f && !f.o && f.wait-- > 0) return null;
    var o = H.find(key);
    found.set(key, { o: o, i: parseInt(key.slice(3), 10), wait: 20 });
    return o && sceneOf(o) === scene ? o : null;
  }
  function put(scene) {
    var undo = [];
    if (H.pose) H.pose.begin();
    for (var key in H.places) {
      if (key.charCodeAt(0) !== 51) continue; // "3d:"
      var p = H.places[key];
      if (!p) continue;
      var o = lookup(key, scene);
      if (!o) continue;
      var q = p.p || [0, 0, 0];
      if (o.matrixAutoUpdate === false) {
        var e = o.matrix.elements;
        undo.push([o, null, e.slice(), o.visible]);
        e[12] += q[0]; e[13] += q[1]; e[14] += q[2];
        o.matrixWorldNeedsUpdate = true;
      } else {
        undo.push([o, [o.position.x, o.position.y, o.position.z, o.scale.x, o.scale.y, o.scale.z, o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w], null, o.visible]);
        o.position.set(o.position.x + q[0], o.position.y + q[1], o.position.z + q[2]);
        if (p.s) o.scale.set(o.scale.x * p.s, o.scale.y * p.s, o.scale.z * p.s);
        if (p.r) o.rotateY((p.r * Math.PI) / 180);
      }
      if (p.hide) o.visible = false;
      if (p.body && H.pose) H.pose.on(key, o, p.body, scene);
    }
    if (H.pose) H.pose.end(scene);
    return undo;
  }
  function takeOff(undo) {
    if (H.pose) H.pose.off();
    for (var i = undo.length - 1; i >= 0; i--) {
      var o = undo[i][0], v = undo[i][1], e = undo[i][2];
      o.visible = undo[i][3];
      if (e) {
        for (var k = 0; k < 16; k++) o.matrix.elements[k] = e[k];
        o.matrixWorldNeedsUpdate = true;
      } else {
        o.position.set(v[0], v[1], v[2]);
        o.scale.set(v[3], v[4], v[5]);
        o.quaternion.set(v[6], v[7], v[8], v[9]);
      }
    }
  }
  function wrap(r) {
    if (r.__hands) return;
    r.__hands = true;
    var deep = 0;
    ['render', 'renderAsync'].forEach(function (name) {
      var was = r[name];
      if (typeof was !== 'function') return;
      r[name] = function (scene, camera) {
        if (deep || !scene || !scene.isScene) return was.apply(this, arguments);
        if (H.scenes.indexOf(scene) < 0) H.scenes.push(scene);
        var undo = put(scene);
        deep++;
        try {
          var out = was.apply(this, arguments);
          if (H.render) H.render(r, scene, camera);
          return out;
        } finally {
          deep--;
          takeOff(undo);
        }
      };
    });
  }
  var ears = (window.__THREE_DEVTOOLS__ = window.__THREE_DEVTOOLS__ || new EventTarget());
  ears.addEventListener('observe', function (e) {
    var o = e.detail;
    if (!o) return;
    if (o.isScene) {
      if (H.scenes.indexOf(o) < 0) H.scenes.push(o);
    } else if (typeof o.render === 'function' && o.domElement) wrap(o);
  });
})();
