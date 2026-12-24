// Builds the hosted studio into ./site: the same screens as the local program, with the
// browser doing the sign-in and the calls. Nothing of the builder's own (cache, sign-in,
// samples, notes) goes in.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'site');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const write = (p, text) => {
  fs.mkdirSync(path.dirname(path.join(out, p)), { recursive: true });
  fs.writeFileSync(path.join(out, p), text);
};

fs.rmSync(out, { recursive: true, force: true });

// the screens
for (const f of ['studio.js', 'studio-music.js', 'studio-music-kit.js', 'studio-chat.js', 'studio-room.js', 'studio-stage.js', 'studio-parts.js', 'studio-pose.js', 'pose-dots.js', 'studio-people.js', 'studio-checks.js', 'studio-icons.js', 'studio-3d.js', 'studio.css']) write(f, read(`web/${f}`));
write('station.js', read('hosted/station.js'));
write(
  'index.html',
  read('web/studio.html')
    .replace('__PAGE_TOKEN__', 'hosted')
    .replace('<title>playmcp studio</title>', '<title>playmcp station</title>')
    .replace('<script type="module" src="/studio.js"></script>', '<script type="module" src="/station.js"></script>'),
);

// the 3D library: only the files the viewer asks for, with "three" pointed at the file
const three = path.join(root, 'node_modules', 'three');
for (const f of ['build/three.module.js', 'build/three.core.js', 'examples/jsm/loaders/GLTFLoader.js', 'examples/jsm/controls/OrbitControls.js', 'examples/jsm/utils/BufferGeometryUtils.js', 'examples/jsm/utils/SkeletonUtils.js'])
  write(`vendor/three/${f}`, fs.readFileSync(path.join(three, f), 'utf8').replace(/from\s+'three'/g, "from '/vendor/three/build/three.module.js'"));

// what the browser is allowed to do on this site
write(
  '_headers',
  `/*
  Content-Security-Policy: default-src 'self'; img-src 'self' https: data: blob: http://127.0.0.1:5220; media-src 'self' https: blob: http://127.0.0.1:5220; style-src 'self'; script-src 'self'; connect-src 'self' blob: http://127.0.0.1:5220; frame-src https: http://127.0.0.1:* http://localhost:* http://*.localhost:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: same-origin
  X-Robots-Tag: noindex, nofollow
/station.js
  Cache-Control: no-cache
/studio*
  Cache-Control: no-cache
/version.json
  Cache-Control: no-cache
/install.*
  Cache-Control: no-cache
  Content-Type: text/plain; charset=utf-8
/setup.md
  Cache-Control: no-cache
  Content-Type: text/plain; charset=utf-8
/playmcp-station.zip
  Cache-Control: no-cache
`,
);
// what the programs people run ask, to know when a newer one is out
// shared by link only for now: ask search engines to stay out
write('robots.txt', 'User-agent: *\nDisallow: /\n');
// the program people download, if it has been packed (python tools/pack.py)
const zip = path.join(root, 'dist', `playmcp-studio-${JSON.parse(read('package.json')).version}.zip`);
write('version.json', JSON.stringify({ version: JSON.parse(read('package.json')).version, ...(fs.existsSync(zip) ? { sha256: crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex') } : {}) }));
// how it is set up
for (const f of ['install.ps1', 'install.sh', 'setup.md', 'playmcp-station-setup.cmd']) write(f, read(`hosted/setup/${f}`));
if (fs.existsSync(zip)) fs.copyFileSync(zip, path.join(out, 'playmcp-station.zip'));
else console.log('no packed program yet: run python tools/pack.py first');

const n = fs.readdirSync(out, { recursive: true }).length;
console.log(`site built: ${out} (${n} entries)`);
