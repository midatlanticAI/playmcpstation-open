import { SKY, WIND } from './look.js';
const LAMP = { x: 0.25, y: 0.5, size: 80 }; // where the lamp hangs
const SPEED = 0.5; // how fast the boat crosses
const ON = true;
let frames = 0;
const probe = (window.probe = { });
const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const load = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = src; });
const [lamp, boat, back] = await Promise.all(['lamp.png', 'boat.png', 'back.png'].map(load));
function frame() {
  canvas.width = innerWidth; canvas.height = innerHeight;
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = SKY; ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.4; ctx.drawImage(back, 0, 0, W, H); ctx.globalAlpha = 1;
  if (ON) ctx.drawImage(lamp, W * LAMP.x - LAMP.size / 2, H * LAMP.y - LAMP.size / 2, LAMP.size, LAMP.size);
  ctx.save(); ctx.translate(W * 0.7, H * 0.5); ctx.scale(-1, 1); ctx.drawImage(boat, 0, 0, 32, 32, -40, -40, 80, 80); ctx.restore();
  frames++;
  Object.assign(probe, { SKY, WIND, SPEED, size: LAMP.size, frames });
  requestAnimationFrame(frame);
}
frame();
