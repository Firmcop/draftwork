// Benchmark STEP files, written to the folder given (default: tests/bench/fixtures, not committed):
//   container20.step  Draftwork's 20 ft container (corrugated side/end walls, doors, posts, rails, floor, roof: 19 solids)
//   parts300.step     300 parts: plates with holes, bolts, filleted brackets (12 MB)
// Usage: node tests/bench/make-fixtures.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadKernels } from '../load-kernels.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), BIG = process.argv.includes('--big'), out = process.argv.slice(2).find(a => !a.startsWith('--')) || path.join(here, 'fixtures');
fs.mkdirSync(out, { recursive: true });
const K = await loadKernels({ exact: true }), RC = K.getRC();
const save = async (name, items) => { const f = path.join(out, name); fs.writeFileSync(f, Buffer.from(await K.brepSTEP(items).arrayBuffer())); console.log(name, items.length, 'solids', (fs.statSync(f).size / 1e6).toFixed(2), 'MB'); };

if (BIG) {
  // parts1000.step: 40 plates with 24 holes each and their 960 bolts (35 MB), like an assembly full of fasteners
  const items = [];
  for (let k = 0; k < 40; k++) { let s = RC.makeBaseBox(600, 400, 6).translate((k % 8) * 700, Math.floor(k / 8) * 500, 0); for (let i = 0; i < 24; i++) s = s.cut(RC.makeCylinder(5, 20, [(k % 8) * 700 - 275 + (i % 6) * 110, Math.floor(k / 8) * 500 - 150 + Math.floor(i / 6) * 100, -5])); items.push({ shape: s, name: 'Plate ' + k }); }
  const bolt = RC.drawPolysides(8, 6).sketchOnPlane('XY').extrude(5).fuse(RC.makeCylinder(4.5, 25, [0, 0, 5]));
  for (let k = 0; k < 40; k++) for (let i = 0; i < 24; i++) items.push({ shape: bolt.clone().translate((k % 8) * 700 - 275 + (i % 6) * 110, Math.floor(k / 8) * 500 - 150 + Math.floor(i / 6) * 100, 6), name: 'Bolt ' + (k * 24 + i) });
  await save('parts1000.step', items);
  process.exit(0);
}
const src = fs.readFileSync(path.join(here, '../../src/container.js'), 'utf8');
const containerFeatures = (0, eval)('(' + src.slice(src.indexOf('function containerFeatures')) + ')');
const feats = containerFeatures(), r = K.regenerateBrep(K.resolveFeatures(feats, {}));
const names = new Map(feats.map(f => [f.id, f.name]));
await save('container20.step', [...r.bodies.values()].map(b => ({ shape: b.shape, name: names.get(b.feature) || b.name })));

const items = [];
for (let k = 0; k < 300; k++) {
  const x = (k % 20) * 120, y = Math.floor(k / 20) * 120;
  let s;
  if (k % 3 === 0) { s = RC.makeBaseBox(100, 80, 8).translate(x, y, 0); for (let i = 0; i < 4; i++) s = s.cut(RC.makeCylinder(4, 20, [x - 35 + (i % 2) * 70, y - 25 + Math.floor(i / 2) * 50, -5])); }
  else if (k % 3 === 1) s = RC.drawPolysides(9, 6).sketchOnPlane('XY', [x, y, 0]).extrude(6).fuse(RC.makeCylinder(5, 40, [x, y, 6]));
  else { s = RC.makeBaseBox(60, 10, 60).translate(x, y, 0).fuse(RC.makeBaseBox(60, 60, 10).translate(x, y + 25, 0)); try { s = s.fillet(3, e => e.inDirection('X')); } catch (e) { } }
  items.push({ shape: s, name: 'Part ' + k });
}
await save('parts300.step', items);
