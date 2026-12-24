const GAP = 0.5; // seconds between waves
const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const load = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = src; });
const [lamp, back] = await Promise.all(['lamp.png', 'back.png'].map(load));
const chart = await (await fetch('chart.json')).json();
const song = await (await fetch('song.json')).json();
window.probe = { chart, song, GAP };
(function frame() {
  canvas.width = innerWidth; canvas.height = innerHeight;
  const W = canvas.width, H = canvas.height;
  ctx.globalAlpha = 0.3; ctx.drawImage(back, 0, 0, W, H); ctx.globalAlpha = 1;
  ctx.drawImage(lamp, W * 0.25 - 40, H * 0.5 - 40, 80, 80);
  ctx.fillStyle = '#fff'; ctx.font = '28px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('press to row', W * 0.6, H * 0.8);
  requestAnimationFrame(frame);
})();
