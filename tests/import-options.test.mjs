// Import options and identical parts: small parts left out (body names unchanged), coarse display, instances found.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadKernels } from './load-kernels.mjs';
const K = await loadKernels({ exact: true }), RC = K.getRC();
const items = [
  { shape: RC.makeBaseBox(200, 100, 10), name: 'Plate' },
  ...[0, 1, 2].map(i => ({ shape: RC.makeCylinder(4, 20, [-60 + i * 60, 0, 10]), name: 'Pin ' + i })),
  { shape: RC.makeCylinder(30, 80, [0, 300, 0]), name: 'Drum' },
];
await K.brepImportSTEP('opt', await K.brepSTEP(items).text());

test('leave out parts smaller than a size; the other bodies keep their names', () => {
  const all = K.regenerateBrep([{ id: 'i', type: 'import', file: 'opt' }]);
  assert.equal(all.bodies.size, 5);
  const r = K.regenerateBrep([{ id: 'i', type: 'import', file: 'opt', skipSmaller: 25 }]);
  assert.deepEqual([...r.bodies.keys()], ['i', 'i:4'], 'plate and drum kept under their own names');
  assert.deepEqual(r.status.get('i').info, { parts: 5, skipped: 3 });
  const none = K.regenerateBrep([{ id: 'i', type: 'import', file: 'opt', skipSmaller: 1000 }]);
  assert.equal(none.status.get('i').state, 'error');
});

test('coarse display draws curved faces with fewer triangles; exact geometry unchanged', () => {
  const tris = q => { const r = K.regenerateBrep([{ id: 'i' + q, type: 'import', file: 'opt', quality: q }]); const b = r.bodies.get('i' + q + ':4'); return [K.brepMeshOf({ shape: b.shape }).display.index.count / 3, RC.measureVolume(b.shape)]; };
  const [coarse, v1] = tris('coarse'), [normal, v2] = tris('normal');
  assert.ok(coarse < normal, `coarse ${coarse} < normal ${normal} triangles`);
  assert.equal(v1, v2);
});

test('identical parts are found: the three pins are one part placed three times', () => {
  assert.equal(K.getImportPhases().instances, 2);
});
