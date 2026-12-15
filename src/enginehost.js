// Engine host: the exact kernel behind a message interface. The build wraps solver + kernel + brep + this file
// in one function (engineFactory) that runs inside a Web Worker, or on the page when workers are blocked.
// Everything that crosses the boundary is plain data: OCC shapes stay here and are named by integer tokens.
// Outline of a planar face seen square-on in a standard view, as one SVG path (one closed loop per wire), in the
// same page coordinates the projections use: front (X, −Z), top (X, −Y), right (Y, −Z).
const VIEW_MAP = { front: p => [p[0], -p[2]], top: p => [p[0], -p[1]], right: p => [p[1], -p[2]], left: p => [-p[1], -p[2]], back: p => [-p[0], -p[2]], bottom: p => [p[0], p[1]] };
// axes of cylindrical faces, as 2D segments in a view (skipped when the axis points at the viewer)
function axesOf(shapes, map) {
  const out = [], seen = new Set();
  for (const sh of shapes) for (const fc of sh.faces) {
    try {
      if (fc.geomType !== 'CYLINDRE') continue;
      const sig = faceSig(fc); if (!sig.ax || !sig.ap) continue;
      const ax = sig.ax, ap = sig.ap, [lo, hi] = fc.boundingBox.bounds;
      let t0 = Infinity, t1 = -Infinity;
      for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) { const t = (x - ap[0]) * ax[0] + (y - ap[1]) * ax[1] + (z - ap[2]) * ax[2]; t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
      const A = map(ap.map((v, i) => v + ax[i] * t0)), B = map(ap.map((v, i) => v + ax[i] * t1));
      if (Math.hypot(B[0] - A[0], B[1] - A[1]) < 1e-6) continue;
      const k = [A, B].map(p => p.map(v => v.toFixed(3)).join(',')).sort().join('|'); if (seen.has(k)) continue; seen.add(k);
      out.push([A[0], A[1], B[0], B[1], sig.r || 0]);
    } finally { fc.delete?.(); }
  }
  return out;
}
function faceOutline(face, kind) {
  const map = VIEW_MAP[kind], wires = [face.clone().outerWire(), ...face.clone().innerWires()];   // both consume the face they are called on
  let d = '';
  for (const w of wires) {
    const segs = w.edges.map(e => { const n = e.geomType === 'LINE' ? 1 : 32, seg = []; for (let i = 0; i <= n; i++) { const v = e.pointAt(i / n); seg.push(map([v.x, v.y, v.z])); } return seg; });
    // chain edges by matching end points (wires do not promise order or direction)
    const close = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-5;
    let pts = segs.shift() || [];
    while (segs.length) {
      const end = pts[pts.length - 1];
      let k = segs.findIndex(sg => close(sg[0], end) || close(sg[sg.length - 1], end));
      if (k < 0) { pts.reverse(); k = segs.findIndex(sg => close(sg[0], pts[pts.length - 1]) || close(sg[sg.length - 1], pts[pts.length - 1])); if (k < 0) break; }
      let sg = segs.splice(k, 1)[0]; if (!close(sg[0], pts[pts.length - 1])) sg = sg.reverse();
      pts.push(...sg.slice(1));
    }
    if (pts.length > 2) d += 'M ' + pts.map(p => p[0].toFixed(4) + ' ' + p[1].toFixed(4)).join(' L ') + ' Z ';
  }
  return d.trim();
}
// Face and edge signatures cross to the page as packed numbers (one row per face / edge), not thousands of objects:
// copying objects between threads blocked the page for over a second on big imports.
const FACE_SIG_KEYS = [['c', 3], ['n', 3], ['ax', 3], ['ap', 3], ['r', 1]];
const EDGE_SIG_KEYS = [['p', 3], ['len', 1], ['a', 3], ['b', 3], ['cc', 3], ['ax', 3]];
function packSigs(map, keys) {
  const width = keys.reduce((a, [, n]) => a + n, 0), n = map.size, h = new Float64Array(n), d = new Float64Array(n * width).fill(NaN), t = new Uint8Array(n), types = [];
  let i = 0;
  for (const [hash, s] of map) {
    h[i] = hash; let ti = types.indexOf(s.type); if (ti < 0) { ti = types.length; types.push(s.type); } t[i] = ti;
    let o = i * width;
    for (const [k, len] of keys) { const v = s[k]; if (v != null) { if (len === 1) d[o] = v; else for (let j = 0; j < len; j++) d[o + j] = v[j]; } o += len; }
    i++;
  }
  return { packed: true, keys, width, h, d, t, types };
}
const TRUE_VIEW = { front: 'front', back: 'back', top: 'bottom', bottom: 'top', right: 'left', left: 'right' };
function engineHost(RCmod) {
  let cacheArr = [];
  // a file's solids changed (new import, loaded from the cache, repaired): rebuilds from the step that reads that file
  // on; the steps before it (the rest of a populated project) keep their results and meshes
  function dropCacheFrom(fileId) {
    const tag = '"file":' + JSON.stringify(fileId);
    const i = cacheArr.findIndex(c => c && c.key.includes(tag));
    if (i >= 0) cacheArr.length = i;
  }
  const tokOf = new Map(), shapeOf = new Map(), shipped = new Set();
  let nextTok = 1, lastRes = null, nextMTok = 1;
  const mTokOf = new WeakMap(), mStatOf = new WeakMap(), mShipped = new Set();
  const mtok = m => { let t = mTokOf.get(m); if (!t) { t = nextMTok++; mTokOf.set(m, t); } return t; };
  const mstat = m => { let s = mStatOf.get(m); if (!s) { s = { ...meshStats(m), volume: meshVolume(m) }; mStatOf.set(m, s); } return s; };
  const tok = s => { if (!s) return 0; let t = tokOf.get(s); if (!t) { t = nextTok++; tokOf.set(s, t); shapeOf.set(t, s); } return t; };

  function meshPayload(t, full) {
    const shape = shapeOf.get(t), orig = shape && cloneOrigin.get(shape), inst = orig && instanceOf.get(orig);
    if (inst && full) { const p = instancePayload(inst, t); if (p) return p; }
    if (orig && full) { const c = cachedImportPayload(orig, shape, t); if (c) { tAdd('meshFromCache', 1); return c; } }
    if (orig && full && (protoUsers.has(orig) || instanceProtos.has(orig))) return keepProto(orig, meshPayloadShape(shape, t, full, true));
    return meshPayloadShape(shape, t, full);
  }
  // identical parts: the first one's mesh and picking data, placed with the instance's transform
  const protoCache = new WeakMap(), protoUsers = new WeakSet();
  const copySig = S => S && { ...S, h: S.h.slice(), d: S.d.slice(), t: S.t.slice() };
  const copyPayload = p => ({ ...p, pos: p.pos.slice(), nrm: p.nrm.slice(), idx: p.idx.slice(), triFace: p.triFace.slice(), seg: p.seg.slice(), segEdge: p.segEdge.slice(),
    props: p.props && { ...p.props, com: p.props.com.slice() }, fsig: copySig(p.fsig), esig: copySig(p.esig) });
  function keepProto(orig, p) {
    if (p) protoCache.set(orig, copyPayload(p));
    return p;
  }
  // meshes and picking data of imported parts saved by the page with the file's cached solids (reopen, the same file
  // again): used while the display tolerance they were made with still applies
  const importCache = new WeakMap();   // import shape → { tol, p }
  function cachedImportPayload(orig, shape, t) {
    const C = importCache.get(orig); if (!C) return null;
    if (Math.abs(C.p.tol - meshTolOf(shape).tolerance) > 1e-12) { importCache.delete(orig); return null; }
    return { ...copyPayload(C.p), tok: t };
  }
  function instancePayload(inst, t) {
    let P = protoCache.get(inst.proto);
    if (!P) { const c = cachedImportPayload(inst.proto, inst.proto, 'proto'); if (c) { protoCache.set(inst.proto, c); P = c; } }
    if (!P) { protoUsers.add(inst.proto); keepProto(inst.proto, meshPayloadShape(inst.proto, 'proto', true, true)); P = protoCache.get(inst.proto); }
    if (!P) return null;
    let t1 = performance.now();
    const m = inst.m, pt = (a, o) => { const x = a[o], y = a[o + 1], z = a[o + 2]; a[o] = m[0] * x + m[4] * y + m[8] * z + m[12]; a[o + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; a[o + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]; };
    const dir = (a, o) => { const x = a[o], y = a[o + 1], z = a[o + 2]; a[o] = m[0] * x + m[4] * y + m[8] * z; a[o + 1] = m[1] * x + m[5] * y + m[9] * z; a[o + 2] = m[2] * x + m[6] * y + m[10] * z; };
    const pos = P.pos.slice(), nrm = P.nrm.slice(), seg = P.seg.slice();
    for (let i = 0; i < pos.length; i += 3) pt(pos, i);
    for (let i = 0; i < nrm.length; i += 3) dir(nrm, i);
    for (let i = 0; i < seg.length; i += 3) pt(seg, i);
    const sig = (S, points, dirs) => {
      if (!S) return S; const d = S.d.slice(); let o = 0; const off = {}; for (const [k, n] of S.keys) { off[k] = o; o += n; }
      for (let i = 0; i < S.h.length; i++) { const b = i * S.width; for (const k of points) if (off[k] != null && !isNaN(d[b + off[k]])) pt(d, b + off[k]); for (const k of dirs) if (off[k] != null && !isNaN(d[b + off[k]])) dir(d, b + off[k]); }
      return { ...S, h: S.h.slice(), d, t: S.t.slice() };
    };
    const props = P.props && { ...P.props, com: (() => { const c = P.props.com.slice(); pt(c, 0); return c; })() };
    const p = { tok: t, pos, nrm, idx: P.idx.slice(), triFace: P.triFace.slice(), seg, segEdge: P.segEdge.slice(), props,
      fsig: sig(P.fsig, ['c', 'ap'], ['n', 'ax']), esig: sig(P.esig, ['p', 'a', 'b', 'cc'], ['ax']) };
    tAdd('instances', performance.now() - t1);
    return p;
  }
  function meshPayloadShape(shape, t, full, withSigs = false) {
    const rec = { shape };
    if (!rec.shape) return null;
    let t1 = performance.now();
    const m = brepMeshOf(rec);
    tAdd('mesh', performance.now() - t1);
    const idx = m.display.index.array;
    const p = {
      tok: t,
      pos: Float32Array.from(m.display.attributes.position.array),
      nrm: Float32Array.from(m.display.attributes.normal.array),
      idx: idx instanceof Uint32Array ? idx.slice() : Uint32Array.from(idx),
      triFace: Float64Array.from(m.triFace),
      seg: Float32Array.from(m.edgeGeom.attributes.position.array),
      segEdge: Float64Array.from(m.segEdge),
      tol: meshTolOf(shape).tolerance,   // the display tolerance it was made with (saved meshes are reused only at the same)
    };
    if (full) {
      t1 = performance.now();
      const pr = brepProps(rec);
      tAdd('props', performance.now() - t1);
      p.props = { volume: pr.volume, area: pr.area, com: [pr.com.x, pr.com.y, pr.com.z], surface: pr.surface };
    }
    // a helper engine's face numbering is its own: its picking data must come from the same copy
    if (withSigs) { t1 = performance.now(); p.fsig = packSigs(brepSigMap(rec, 'face'), FACE_SIG_KEYS); p.esig = packSigs(brepSigMap(rec, 'edge'), EDGE_SIG_KEYS); tAdd('signatures', performance.now() - t1); }
    m.display.dispose?.(); m.edgeGeom.dispose?.();
    return p;
  }

  function aliveShapes(res) {
    const alive = new Set();
    const addOut = o => { if (!o) return; for (const b of o.bodies.values()) alive.add(b.shape); for (const t of o.tools.values()) alive.add(t.shape); for (const m of (o.beforeBodies || new Map()).values()) for (const b of m.values()) alive.add(b.shape); };
    for (const c of cacheArr) addOut(c?.out);
    addOut(res);
    return alive;
  }

  function regen(a) {
    const { features, rollback } = a;
    const res = regenerateBrep(features, rollback, cacheArr);
    lastRes = res;
    brepCollect(cacheArr, res);
    const alive = aliveShapes(res), freed = [];
    for (const [t, s] of shapeOf) if (!alive.has(s)) { shapeOf.delete(t); tokOf.delete(s); shipped.delete(t); freed.push(t); }
    const pr = b => ({ id: b.id, name: b.name, feature: b.feature, shape: tok(b.shape), surface: !!b.surface });
    const out = {
      bodies: [...res.bodies].map(([id, b]) => [id, pr(b)]),
      bodyCount: res.bodyCount, lastBody: res.lastBody,
      status: [...res.status], before: [...res.before],
      beforeBodies: [...res.beforeBodies].map(([fid, m]) => [fid, [...m].map(([id, b]) => [id, pr(b)])]),
      tools: [...res.tools].map(([fid, t]) => [fid, { ...t, shape: tok(t.shape) }]),
      planes: [...res.planes], axes: [...res.axes], points: [...res.points],
      mbodies: [...res.mbodies].map(([id, m]) => [id, { name: m.name, feature: m.feature, tok: mtok(m), stats: mstat(m), groupCount: m.groupCount || 0 }]),
      sheets: [...res.sheet].filter(([id]) => res.bodies.has(id)).map(([id, r]) => [id, { t: r.t, R: r.R, k: r.k, unfolded: !!r.unfolded }]),
      sketches: [...res.sketches].map(([id, s]) => [id, { matrix: Array.from(s.matrix.elements), feature: s.feature }]),
      freed, derived: res.derivedNew || [],
    };
    // bodies get their display mesh, signatures and mass properties right away; tool previews are fetched on demand
    const need = [];
    for (const [, b] of out.bodies) if (b.shape && !shipped.has(b.shape)) { shipped.add(b.shape); need.push(b.shape); }
    for (const [, list] of out.beforeBodies) for (const [, b] of list) if (b.shape && !shipped.has(b.shape)) { shipped.add(b.shape); need.push(b.shape); }
    // with helper engines on other cores, most bodies are sent to them in the engine's own format and meshed in
    // parallel; this engine meshes its own share meanwhile (the page splits the rest)
    // a display tolerance for the model as a whole: small parts of a large model don't need finer triangles than the
    // big ones (display only; exact geometry, measurements and exports are unchanged)
    brepTolFloor = modelTolFloor(res);
    let mine = need;
    // identical parts are placed copies of one mesh here: they stay on this engine (a helper would mesh each again)
    const isInst = t => { const o = cloneOrigin.get(shapeOf.get(t)); return !!(o && (instanceOf.get(o) || protoUsers.has(o) || instanceProtos.has(o) || importCache.has(o))); };
    if (a.progressive && need.length > 24) { out.pending = need; out.pendingInst = need.filter(isInst); mine = []; }
    else if (a.helpers > 0 && need.length >= 4) {
      let t1 = performance.now();
      const local = need.filter(isInst), rest = need.filter(t => !isInst(t));
      const items = rest.map(t => ({ tok: t, brep: shapeOf.get(t).serialize() }));
      tAdd('serialize', performance.now() - t1);
      const total = items.reduce((s, x) => s + x.brep.length, 0), share = total / (a.helpers + 1);
      items.sort((x, y) => y.brep.length - x.brep.length);
      const keep = [], away = []; let acc = 0;
      for (const x of items) { if (acc + x.brep.length / 2 <= share) { keep.push(x.tok); acc += x.brep.length; } else away.push(x); }
      mine = [...local, ...keep]; out.deferred = away;
    }
    out.meshes = mine.map((t, k) => { if (mine.length > 3) brepProgress({ stage: 'view', done: k, total: mine.length }); return meshPayload(t, true); }).filter(Boolean);
    out.meshData = [];
    const live = new Set();
    for (const [, m] of res.mbodies) { const t = mtok(m); live.add(t); if (mShipped.has(t)) continue; out.meshData.push([t, m.pos, m.idx, m.groups || null]); }
    mShipped.clear(); live.forEach(t => mShipped.add(t));   // the page keeps exactly the live meshes
    return out;
  }

  // time spent per operation (and inside them: meshing, signatures), read with the 'timings' op
  const timing = {}, tAdd = (k, ms) => { timing[k] = (timing[k] || 0) + ms; };
  async function handle(op, a) {
    if (op === 'timings') { const t = { ...timing }; for (const k in timing) delete timing[k]; return t; }
    const t0 = performance.now();
    try { return await handleOp(op, a); } finally { tAdd(op, performance.now() - t0); }
  }
  async function handleOp(op, a) {
    try {
      if (op === 'init') {
        const glue = await import(a.urls.occ);
        // preferred: compile while downloading from the plain engine file; the browser then keeps the compiled
        // (optimised) code between launches, so later starts skip compiling 23 MB and run at full speed at once
        if (a.wasmPlain && WebAssembly.instantiateStreaming && !globalThis.DW_NO_STREAM) {
          let mod = null;
          try { const r = await fetch(a.wasmPlain); if (r.ok && /wasm/.test(r.headers.get('content-type') || '')) mod = await WebAssembly.compileStreaming(r); } catch (e) { mod = null; }
          if (mod) {
            const oc = await glue.default({ instantiateWasm(imports, done) { WebAssembly.instantiate(mod, imports).then(inst => done(inst, mod)); return {}; } });
            RCmod.setOC(oc); RC = RCmod; fastTopology(RCmod);
            return { ok: true, streamed: true };
          }
        }
        const res = await fetch(a.wasm);
        if (!res.ok) throw new Error('engine file missing (' + res.status + ')');
        let buf = new Uint8Array(await res.arrayBuffer());
        if (buf[0] === 0x1f && buf[1] === 0x8b) {
          if (typeof DecompressionStream === 'undefined') throw new Error('this browser cannot unpack the engine');
          buf = new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
        }
        const oc = await glue.default({ wasmBinary: buf.buffer });
        RCmod.setOC(oc); RC = RCmod; fastTopology(RCmod);
        return { ok: true };
      }
      if (op === 'regen') return regen(a);
      if (op === 'reset') { cacheArr = []; return true; }
      if (op === 'meshfile') { const bin = a.binary ? Uint8Array.from(atob(a.data), c => c.charCodeAt(0)) : null; importMeshes.set(a.fileId, /\.obj$/i.test(a.name) ? parseOBJ(a.data) : parseSTL(bin || new TextEncoder().encode(a.data))); cacheArr = []; return importMeshes.get(a.fileId).idx.length / 3; }
      if (op === 'flat') { const r = lastRes?.sheet.get(a.body); return r ? sheetFlatData(r) : null; }
      // helper engine: mesh bodies sent in the engine's own format, with their picking data (same face numbering)
      if (op === 'meshbrep') { if (a.tolFloor != null) brepTolFloor = a.tolFloor; } if (op === 'meshbrep') return { meshes: a.items.map(x => {
        const s = RC.deserializeShape(x.brep);
        try { return meshPayloadShape(s, x.tok, true, true); }
        finally { try { s.delete(); } catch (e) { } }
      }) };
      // a batch of display meshes (streamed after a rebuild with many new bodies)
      if (op === 'meshbatch') { brepTolFloor = a.tolFloor ?? brepTolFloor; return { meshes: a.toks.map(t => { const p = meshPayload(t, true); if (p) shipped.add(t); return p; }).filter(Boolean), tolFloor: brepTolFloor }; }
      if (op === 'mesh') { const t = a.tok; const p = meshPayload(t, true); if (p) shipped.add(t); return p; }
      if (op === 'import') brepProgress({ stage: 'import' });
      if (op === 'import') {
        const n = await brepImportSTEP(a.fileId, a.text); dropCacheFrom(a.fileId);
        if (!a.wantBrep) return n;
        let t1 = performance.now(); const brep = (importShapes.get(a.fileId) || []).map(s => s.serialize());
        const phases = { ...importPhases, serialize: performance.now() - t1 };
        return { n, info: importInfo.get(a.fileId), brep, phases };
      }
      // cached geometry: an import or an inserted design's result, in the engine's own format (no STEP parsing, no rebuild)
      if (op === 'checkimport') { const r = brepCheckImport(a.fileId); if (r?.changed) dropCacheFrom(a.fileId); return r ? { info: r.info, brep: r.changed ? importShapes.get(a.fileId).map(s => s.serialize()) : null } : null; }
      // warm-up while the app is idle after start: reading a small STEP file once lets the engine optimise its STEP
      // reader before the first real upload (measured: about 15% faster conversion of the first file)
      if (op === 'warmup') {
        const items = Array.from({ length: 12 }, (_, i) => ({ shape: i % 2 ? RC.makeCylinder(5, 20, [i * 30, 0, 0]) : RC.makeBaseBox(20, 20, 20).translate(i * 30, 0, 0).cut(RC.makeCylinder(4, 30, [i * 30, 0, -5])), name: 'w' + i }));
        const text = await brepSTEP(items).text();
        for (let k = 0; k < 2; k++) await brepImportSTEP('__warmup', text);
        importShapes.delete('__warmup'); importInfo.delete('__warmup');
        return true;
      }
      if (op === 'importbrep') brepProgress({ stage: 'cache' });
      if (op === 'importbrep') {
        const shapes = a.brep.map(s => RC.deserializeShape(s)); importShapes.set(a.fileId, shapes); findInstances(shapes); dropCacheFrom(a.fileId); if (a.info) importInfo.set(a.fileId, a.info);
        if (a.meshes?.length === shapes.length) a.meshes.forEach((e, i) => { if (e?.p?.fsig && e.p.tol > 0 && !instanceOf.get(shapes[i])) importCache.set(shapes[i], e); });
        return a.brep.length;
      }
      // the live, unchanged parts of an import (not placed copies): [part index, token]
      if (op === 'importtoks') {
        const shapes = importShapes.get(a.fileId) || [], at = new Map(shapes.map((s, i) => [s, i])), seen = new Set(), out = [];
        for (const [t, s] of shapeOf) { const o = cloneOrigin.get(s), i = o && at.get(o); if (i == null || seen.has(i) || instanceOf.get(o)) continue; seen.add(i); out.push([i, t]); }
        return { n: shapes.length, parts: out };
      }
      if (op === 'derivebrep') brepProgress({ stage: 'cache' });
      if (op === 'derivebrep') { deriveShapes.set(a.key, a.brep.map(s => RC.deserializeShape(s))); return a.brep.length; }
      if (op === 'derived') return a.keys.map(k => [k, (deriveShapes.get(k) || []).map(s => s.serialize())]);
      if (op === 'serialize') return a.toks.map(t => shapeOf.get(t)?.serialize() || null);
      // picking data for many bodies in one call (after their meshes are shown)
      if (op === 'sigsbatch') { let t1 = performance.now(); const out = a.toks.map(t => { const rec = { shape: shapeOf.get(t) }; return rec.shape ? { tok: t, fsig: packSigs(brepSigMap(rec, 'face'), FACE_SIG_KEYS), esig: packSigs(brepSigMap(rec, 'edge'), EDGE_SIG_KEYS) } : null; }).filter(Boolean); tAdd('signatures', performance.now() - t1); return { sigs: out }; }
      if (op === 'sigs') { const rec = { shape: shapeOf.get(a.tok) }; if (!rec.shape) return null; let t1 = performance.now(); const r = { fsig: packSigs(brepSigMap(rec, 'face'), FACE_SIG_KEYS), esig: packSigs(brepSigMap(rec, 'edge'), EDGE_SIG_KEYS) }; tAdd('signatures', performance.now() - t1); return r; }
      if (op === 'step') {
        if (a.items.some(x => !shapeOf.get(x.tok))) throw new Error('That body is no longer available. Try again after the rebuild.');
        const temp = [];
        const items = a.items.map(x => {
          let shape = shapeOf.get(x.tok);
          if (x.place) {   // assembled position of a jointed component
            shape = shape.clone();
            if (x.place.angle > 1e-9) shape = shape.rotate(x.place.angle, [0, 0, 0], x.place.axis);
            shape = shape.translate(x.place.move); temp.push(shape);
          }
          return { shape, name: x.name, color: x.color };
        });
        try { return new Uint8Array(await brepSTEP(items).arrayBuffer()); } finally { temp.forEach(t => t.delete?.()); }
      }
      if (op === 'project') {
        // 2D drawing views with exact hidden-line removal: SVG paths (y down, model millimeters) per view kind
        const temp = [];
        const ids = [];
        const shapes = a.items.map(x => {
          let sh = shapeOf.get(x.tok); if (!sh) return null;
          sh = sh.clone();
          if (x.place) { if (x.place.angle > 1e-9) sh = sh.rotate(x.place.angle, [0, 0, 0], x.place.axis); sh = sh.translate(x.place.move); }
          temp.push(sh); ids.push(x.id); return sh;
        }).filter(Boolean);
        if (!shapes.length) return {};
        const all = shapes.length === 1 ? shapes[0] : RC.makeCompound(shapes.map(x => x.clone()));
        if (shapes.length > 1) temp.push(all);
        const flat = p => (Array.isArray(p) ? p.flat(2) : []).filter(x => typeof x === 'string' && x.trim());
        const out = {};
        try {
          for (const kind of a.kinds) {
            // replicad names views by the direction it looks along and its camera direction points toward the viewer,
            // so the true top view (X right, Y up) is its 'bottom', the true right view (Y right, Z up) its 'left'
            // auxiliary views: a camera direction (toward the viewer) and an x axis given by the page
            const aux = kind.startsWith('aux:') ? a.cams?.[kind] : null;
            const cam = aux ? new RC.ProjectionCamera([0, 0, 0], aux.dir, aux.x) : kind === 'iso' ? new RC.ProjectionCamera([0, 0, 0], [1, -1, 1], [1, 1, 0]) : (TRUE_VIEW[kind] || kind);
            const { visible, hidden } = RC.drawProjection(all, cam);
            let bb = null; try { bb = visible.boundingBox.bounds; } catch (e) { }
            out[kind] = { vis: flat(visible.toSVGPaths()), hid: flat(hidden.toSVGPaths()), bbox: bb };
            const map = VIEW_MAP[kind];
            if (map) {
              // per-body extents (for balloons) and hole / shaft axes seen from the side (for centrelines), in view coordinates
              out[kind].boxes = shapes.map((sh, k) => { const [lo, hi] = sh.boundingBox.bounds, P = []; for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) P.push(map([x, y, z])); return { id: ids[k], b: [Math.min(...P.map(p => p[0])), Math.min(...P.map(p => p[1])), Math.max(...P.map(p => p[0])), Math.max(...P.map(p => p[1]))] }; });
              out[kind].axes = axesOf(shapes, map);
            }
          }
        } finally { temp.forEach(t => t.delete?.()); }
        return out;
      }
      if (op === 'interfere') {
        // pairwise overlap volumes between solids (in their assembled positions), with a display mesh of each overlap
        const temp = [], items = a.items.map(x => {
          let sh = shapeOf.get(x.tok); if (!sh) return null;
          if (x.place) { sh = sh.clone(); if (x.place.angle > 1e-9) sh = sh.rotate(x.place.angle, [0, 0, 0], x.place.axis); sh = sh.translate(x.place.move); temp.push(sh); }
          return { id: x.id, sh };
        }).filter(Boolean);
        const res = [];
        try {
          for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
            if (!bboxOverlap(items[i].sh, items[j].sh)) continue;
            let inter; try { inter = items[i].sh.clone().intersect(items[j].sh.clone()); } catch (e) { continue; }
            temp.push(inter);
            let v = 0; try { v = RC.measureVolume(inter); } catch (e) { }
            if (!(v > 1e-6)) continue;
            const m = brepMeshOf({ shape: inter }), ni = m.display.toNonIndexed();
            res.push({ a: items[i].id, b: items[j].id, volume: v, pos: Float32Array.from(ni.attributes.position.array) });
          }
        } finally { temp.forEach(t => t.delete?.()); }
        return res;
      }
      if (op === 'section') {
        // Section view: remove the material between the viewer and the cutting plane, project the rest, and return
        // the outlines of the faces lying on the plane (to be hatched).
        const temp = [], ax = { X: 0, Y: 1, Z: 2 }[a.axis];
        const shapes = a.items.map(x => {
          let sh = shapeOf.get(x.tok); if (!sh) return null;
          sh = sh.clone();
          if (x.place) { if (x.place.angle > 1e-9) sh = sh.rotate(x.place.angle, [0, 0, 0], x.place.axis); sh = sh.translate(x.place.move); }
          temp.push(sh); return sh;
        }).filter(Boolean);
        if (!shapes.length) return null;
        try {
          let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
          for (const sh of shapes) { const [b0, b1] = sh.boundingBox.bounds; for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], b0[i]); hi[i] = Math.max(hi[i], b1[i]); } }
          lo = lo.map(v => v - 10); hi = hi.map(v => v + 10);
          const c0 = [...lo], c1 = [...hi];
          if (a.removeAbove) c0[ax] = a.value; else c1[ax] = a.value;
          const cuts = [];
          for (const sh of shapes) { const box = RC.makeBox(c0, c1); temp.push(box); let r; try { r = sh.cut(box); } catch (e) { continue; } temp.push(r); if (RC.measureVolume(r) > 1e-9) cuts.push(r); }
          if (!cuts.length) return { vis: [], hid: [], bbox: null, cut: [] };
          const all = cuts.length === 1 ? cuts[0] : RC.makeCompound(cuts.map(x => x.clone())); if (cuts.length > 1) temp.push(all);
          const cam = TRUE_VIEW[a.kind] || a.kind, flat = p => (Array.isArray(p) ? p.flat(2) : []).filter(x => typeof x === 'string' && x.trim());
          const { visible, hidden } = RC.drawProjection(all, cam);
          let bb = null; try { bb = visible.boundingBox.bounds; } catch (e) { }
          const cut = [];
          for (const r of cuts) for (const f of r.faces) {
            try {
              if (f.geomType !== 'PLANE') continue;
              const c = f.center, n = f.normalAt(), cv = [c.x, c.y, c.z][ax], nv = [n.x, n.y, n.z], l = Math.hypot(...nv);
              if (Math.abs(cv - a.value) < 1e-5 && Math.abs(Math.abs(nv[ax]) / (l || 1) - 1) < 1e-6) cut.push(faceOutline(f, a.kind));
            } catch (e) { }
          }
          return { vis: flat(visible.toSVGPaths()), hid: flat(hidden.toSVGPaths()), bbox: bb, cut };
        } finally { temp.forEach(t => t.delete?.()); }
      }
      throw new Error('Unknown engine request ' + op);
    } catch (e) { throw new Error(occMsg(e)); }
  }
  // buffers that can move to the page without copying
  function transfers(r) {
    const out = [];
    const add = p => { if (!p) return; for (const k of ['pos', 'nrm', 'idx', 'triFace', 'seg', 'segEdge']) if (p[k]?.buffer) out.push(p[k].buffer); for (const s of [p.fsig, p.esig]) if (s?.packed) out.push(s.h.buffer, s.d.buffer, s.t.buffer); };
    if (r?.meshes) r.meshes.forEach(add); else if (r?.tok) add(r);
    if (r?.sigs) for (const x of r.sigs) for (const s of [x.fsig, x.esig]) if (s?.packed) out.push(s.h.buffer, s.d.buffer, s.t.buffer);
    if (r instanceof Uint8Array) out.push(r.buffer);
    if (r?.fsig?.packed && !r.tok) for (const s of [r.fsig, r.esig]) out.push(s.h.buffer, s.d.buffer, s.t.buffer);
    return [...new Set(out)];
  }
  return { handle, transfers };
}
