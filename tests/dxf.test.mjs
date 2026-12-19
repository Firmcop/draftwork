// DXF reading: entities, blocks placed with INSERT (moved, rotated, scaled, mirrored, arrayed, nested), units
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../src/insert.js', import.meta.url), 'utf8');
const part = src.slice(src.indexOf('// ---- 2D geometry collector'), src.indexOf('// ---- SVG ----')) + src.slice(src.indexOf('// ---- DXF ----'), src.indexOf('function startInsert2D'));
let n = 0;
const ctx = vm.createContext({ uid: () => 'u' + (n++), emptyGeo: () => ({ points: [], curves: [], constraints: [], dims: [] }), Math });
vm.runInContext(part + '\nthis.dxfToGeo = dxfToGeo;', ctx);
const dxf = (ents, blocks = '', units = 4) => ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', String(units), '0', 'ENDSEC',
  ...(blocks ? ['0', 'SECTION', '2', 'BLOCKS', ...blocks, '0', 'ENDSEC'] : []), '0', 'SECTION', '2', 'ENTITIES', ...ents, '0', 'ENDSEC', '0', 'EOF'].join('\n');
const line = (x1, y1, x2, y2) => ['0', 'LINE', '8', '0', '10', x1, '20', y1, '11', x2, '21', y2].map(String);
const pts = r => { const P = new Map(r.geo.points.map(p => [p.id, p])); return r.geo.curves.map(c => c.kind === 'circle' ? ['circle', P.get(c.c).x, P.get(c.c).y, c.r] : [c.kind, P.get(c.a).x, P.get(c.a).y, P.get(c.b).x, P.get(c.b).y]); };
const close = (a, b) => a.forEach((v, i) => typeof v === 'number' ? assert.ok(Math.abs(v - b[i]) < 1e-6, `${a} vs ${b}`) : assert.equal(v, b[i]));
const block = (name, bx, by, ents) => ['0', 'BLOCK', '8', '0', '2', name, '70', '0', '10', bx, '20', by, '3', name, ...ents, '0', 'ENDBLK', '8', '0'].map(String);
const insert = (name, x, y, extra = []) => ['0', 'INSERT', '8', '0', '2', name, '10', x, '20', y, ...extra].map(String);

test('lines, circles and units', () => {
  const r = ctx.dxfToGeo(dxf([...line(0, 0, 1, 0), '0', 'CIRCLE', '8', '0', '10', '2', '20', '3', '40', '0.5'], '', 1));
  close(pts(r)[0], ['line', 0, 0, 25.4, 0]); close(pts(r)[1], ['circle', 50.8, 76.2, 12.7]);
});
test('a block placed with INSERT: base point, move, rotation, scale', () => {
  const r = ctx.dxfToGeo(dxf(insert('B', 100, 50, ['41', 2, '42', 2, '50', 90]), block('B', 1, 0, line(1, 0, 11, 0))));
  close(pts(r)[0], ['line', 100, 50, 100, 70]);
});
test('a mirrored block keeps arcs going the right way round', () => {
  const arc = ['0', 'ARC', '8', '0', '10', '0', '20', '0', '40', '10', '50', '0', '51', '90'];
  const r = ctx.dxfToGeo(dxf(insert('A', 0, 0, ['41', -1]), block('A', 0, 0, arc)));
  close(pts(r)[0], ['arc', 0, 10, -10, 0]);   // the quarter from +y round to -x (counterclockwise) mirrors the one from +x to +y
});
test('arrays and nested blocks', () => {
  const r = ctx.dxfToGeo(dxf(insert('OUTER', 0, 0, ['70', 3, '71', 2, '44', 10, '45', 20]), [...block('IN', 0, 0, line(0, 0, 1, 0)), ...block('OUTER', 0, 0, insert('IN', 5, 0))]));
  assert.equal(r.geo.curves.length, 6);
  const xs = pts(r).map(p => p[1] + ',' + p[2]).sort();
  assert.deepEqual(xs, ['15,0', '15,20', '25,0', '25,20', '5,0', '5,20']);
});
test('a circle drawn with its extrusion pointing down is mirrored in x', () => {
  const r = ctx.dxfToGeo(dxf(['0', 'CIRCLE', '8', '0', '10', '5', '20', '1', '40', '2', '210', '0', '220', '0', '230', '-1']));
  close(pts(r)[0], ['circle', -5, 1, 2]);
});
test('text only: says what was left out', () => {
  assert.throws(() => ctx.dxfToGeo(dxf(['0', 'TEXT', '8', '0', '1', 'hi'])), /1 text, hatch or dimension items/);
});
