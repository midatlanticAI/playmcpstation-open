// stands in for /lib/playmcp.js: a clock that answers the same messages
var T = parseFloat(new URLSearchParams(location.search).get('seek') || 0), on = false, at = performance.now();
function clock() { var n = performance.now(); if (on) T += (n - at) / 1000; at = n; return T; }
window.PlayMCP = { state: function () { return { t: clock(), duration: 60, playing: on, ready: true }; } };
addEventListener('message', function (e) { var d = e.data; if (d.playmcp !== 1) return; clock(); if (d.cmd === 'play') on = true; if (d.cmd === 'pause') on = false; if (d.cmd === 'seek') T = d.t; });
