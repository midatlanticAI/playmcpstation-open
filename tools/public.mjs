// Makes the copy anyone may have, in dist/public: only what is on the list below, and only if nothing
// private is found in it. The download and the open source repository both come from this one folder.
//   node tools/public.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist', 'public');
const LIST = ['bin', 'src', 'web', 'hosted', 'test', 'samples', 'tools/build-site.mjs', 'tools/public.mjs', 'tools/pack.py', 'tools/build_catalog.py', 'tools/moves.mjs', 'catalog/audience.json', 'catalog/stages.json', 'catalog/tools.json', 'package.json', 'package-lock.json', 'playmcp.cmd', 'README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'LICENSE', '.gitignore'];
const SKIP = /own-game\.txt$|\.(before\.css|bak|log)$|(^|\/)(node_modules|cache|feedback)(\/|$)/;
const TEXT = /\.(m?js|json|css|html|md|py|cmd|txt|ps1|sh)$|(^|\/)(LICENSE|\.gitignore)$/;

// what must never be in it. words that are themselves private are kept in a file that is not on the list.
const words = path.join(root, 'tools', 'private-words.txt');
const BAD = [
  ['a folder of somebody’s own', /[A-Z]:[\\/]+Users[\\/]+(?!(you|me|name)\b)[\w.-]+/i],
  ['an account id', /\bu_mcp_[0-9a-f]{12,}/],
  ['a project, job, site or game id', /\b[pjsgc]_(?=[A-Za-z0-9]*[A-Z])(?=[A-Za-z0-9]*[a-z0-9])[A-Za-z0-9]{8}\b/],
  ['a key or token', /\b(sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|xox[abpr]-[\w-]{10,}|eyJ[\w-]{15,}\.[\w-]{15,})|-----BEGIN [A-Z ]*PRIVATE KEY|[?&]key=[\w-]{12,}/],
  ['a signed link', /X-(Goog|Amz)-Signature=/],
  ['an email address', /\b[\w.+-]+@(?!example\.)[\w-]+\.(com|net|org|io|ai|dev)\b/i],
  ...(fs.existsSync(words) ? fs.readFileSync(words, 'utf8').split('\n').map((w) => w.trim()).filter((w) => w && !w.startsWith('#')).map((w) => ['a private word', new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')]) : []),
];

fs.rmSync(out, { recursive: true, force: true });
const files = [];
const walk = (rel) => {
  const full = path.join(root, rel);
  if (SKIP.test(rel)) return;
  if (fs.statSync(full).isDirectory()) return fs.readdirSync(full).forEach((f) => walk(`${rel}/${f}`));
  files.push(rel);
};
LIST.forEach(walk);
const found = [];
for (const rel of files) {
  const to = path.join(out, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  let body = fs.readFileSync(path.join(root, rel));
  // the sample song carries its own recordings: which project they came from is nobody's business
  if (/^samples\/[^/]+\/source\.json$/.test(rel)) body = Buffer.from('{}\n');
  fs.writeFileSync(to, body);
  if (TEXT.test(rel)) body.toString('utf8').split('\n').forEach((line, i) => BAD.forEach(([what, re]) => { const m = line.match(re); if (m) found.push(`${rel}:${i + 1}: ${what}`); }));
  else if (!/\.(mp3|png|ico|jpe?g|glb)$/i.test(rel)) found.push(`${rel}: a kind of file that is not expected here`);
  else if (/\bExif\b|<x:xmpmeta/.test(body.subarray(0, 4096).toString('latin1'))) found.push(`${rel}: may carry details about where it was made`);
}
if (found.length) {
  fs.rmSync(out, { recursive: true, force: true });
  console.error(`stopped, nothing was made. found:\n  ${found.join('\n  ')}`);
  process.exit(1);
}
console.log(`${files.length} files, nothing private found: ${out}`);
