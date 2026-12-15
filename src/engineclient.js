// Page side of the exact engine. The kernel runs in a Web Worker (engineFactory, see enginehost.js) so long
// rebuilds don't freeze the interface; when the page may not start workers it runs the same code here.
// Bodies arrive as records whose `shape` is a token; their meshes, signatures and properties come with them.
const FACE_PICK = new Set(['fullround', 'offsetface', 'shell', 'draft', 'presspull', 'thicken', 'replaceface', 'thread', 'emboss', 'splitface', 'soffset', 'untrim', 'deleteface', 'lip']);
let engineMode = null;                 // 'worker' | 'inline'
let engineWorker = null, engineInline = null;
const engineCalls = new Map(); let engineCallId = 0;
const shapeData = new Map();           // token -> { p: payload, built?, fsig?, esig?, props?, ni? }
const meshWanted = new Set();
const importsRead = new Set();         // STEP files parsed by the engine
let proxyPool = new Map();

function occMsg(e) {
  if (typeof e === 'number') return 'The geometry engine could not build this. Try different values.';
  const m = e?.message || String(e);
  return /^\d+$/.test(m) ? 'The geometry engine could not build this. Try different values.' : m;
}
function libURLs() {
  const map = JSON.parse(document.querySelector('script[type="importmap"]').textContent).imports;
  const abs = k => new URL(map[k], location.href).href;
  return { three: abs('three'), replicad: abs('replicad'), occ: abs('replicad-occ') };
}
// what the engine is doing, shown in the busy indicator with a count and elapsed time
function engineProgress(p) {
  const labels = { build: ['Rebuilding the model', 'features'], derive: ['Building inserted design' + (p.name ? ' “' + p.name + '”' : ''), 'features'], view: ['Preparing the view', 'bodies'], import: ['Reading the STEP file', ''], cache: ['Loading saved geometry', ''] };
  const [label, unit] = labels[p.stage] || ['Computing', ''];
  if (p.stage === 'import' && busyState().info?.label?.startsWith(label)) return;   // keeps the file size shown by the upload
  busyProgress({ label, unit, done: p.done || 0, total: p.total || 0 });
}
function engineCall(op, args) {
  if (engineMode === 'inline') return engineInline.handle(op, args);
  return new Promise((resolve, reject) => {
    const id = ++engineCallId;
    engineCalls.set(id, { resolve, reject });
    engineWorker.postMessage({ id, op, args });
  });
}
function engineWorkerSrc(urls) {
  return `const factory = ${engineFactory.toString()};
const hostP = factory(${JSON.stringify(urls)});
let lastProg = 0;
self.brepProgressPost = p => { const t = performance.now(); if (t - lastProg < 120 && p.done) return; lastProg = t; self.postMessage({ progress: p }); };
self.onmessage = async e => {
  const { id, op, args } = e.data;
  try { const host = await hostP; const r = await host.handle(op, args); self.postMessage({ id, ok: true, r }, host.transfers(r)); }
  catch (err) { self.postMessage({ id, ok: false, err: (err && err.message) || String(err) }); }
};`;
}
// ---------- helper engines: more engine workers that mesh bodies on other processor cores ----------
// One per spare core, up to 3 (each holds its own copy of the engine, ~150 MB). Started quietly after the main
// engine is ready; set with ?engine-helpers=N (0 turns them off).
const enginePool = { helpers: [], wanted: 0 };
function helperCount() {
  const q = new URLSearchParams(location.search).get('engine-helpers');
  if (q != null && isFinite(+q)) return Math.max(0, Math.min(8, Math.round(+q)));
  if (typeof globalThis.DRAFTWORK_DESKTOP?.helpers === 'number') return globalThis.DRAFTWORK_DESKTOP.helpers;   // the Windows app: one per spare core
  const cores = navigator.hardwareConcurrency || 2;
  return Math.max(0, Math.min(3, cores - 2));
}
function spawnHelper(urls, wasm, wasmPlain) {
  return new Promise((resolve, reject) => {
    let w; try { w = new Worker(URL.createObjectURL(new Blob([engineWorkerSrc(urls)], { type: 'text/javascript' })), { type: 'module' }); } catch (e) { reject(e); return; }
    const calls = new Map(); let seq = 0;
    const helper = { busy: 0, call(op, args) { return new Promise((res, rej) => { const id = ++seq; calls.set(id, { res, rej }); helper.busy++; w.postMessage({ id, op, args }); }).finally(() => { helper.busy--; }); }, terminate: () => w.terminate() };
    w.onerror = e => { e.preventDefault?.(); reject(new Error(e.message || 'helper could not start')); };
    w.onmessage = e => { if (e.data.progress) return; const { id, ok, r, err } = e.data, c = calls.get(id); if (!c) return; calls.delete(id); ok ? c.res(r) : c.rej(new Error(err)); };
    helper.call('init', { urls, wasm, wasmPlain }).then(() => resolve(helper), err => { w.terminate(); reject(err); });
  });
}
async function startHelpers(urls, wasm, wasmPlain) {
  enginePool.wanted = engineMode === 'worker' ? helperCount() : 0;
  for (let i = 0; i < enginePool.wanted; i++) {
    try { enginePool.helpers.push(await spawnHelper(urls, wasm, wasmPlain)); }
    catch (e) { console.warn('Helper engine unavailable:', e); break; }
  }
}
// mesh the bodies the main engine handed out, spread over the helpers by size; any failure falls back to the main engine
async function meshOnHelpers(items) {
  const hs = enginePool.helpers; if (!items?.length) return [];
  const groups = hs.map(() => ({ items: [], size: 0 }));
  for (const x of items.slice().sort((a, b) => b.brep.length - a.brep.length)) { const g = groups.reduce((m, g) => g.size < m.size ? g : m); g.items.push(x); g.size += x.brep.length; }
  const parts = await Promise.all(groups.map((g, i) => g.items.length ? hs[i].call('meshbrep', { items: g.items }).then(r => r.meshes, () => null) : []));
  const out = [];
  for (let i = 0; i < groups.length; i++) {
    if (parts[i]) { out.push(...parts[i]); continue; }
    for (const x of groups[i].items) { try { out.push(await engineCall('mesh', { tok: x.tok })); } catch (e) { } }
  }
  return out;
}
// ---------- streaming display meshes: the bodies of a big import appear together and fill in batch by batch,
// on the main engine and every helper at once, while the model can already be used ----------
let streamGen = 0;
const streamPending = new Set();
const streamState = { total: 0, done: 0, running: false };
async function streamMeshes(toks, inst = []) {
  // identical parts first, on the main engine only (it places copies of one mesh); helpers take the other parts
  const instSet = new Set(inst), mainQueue = toks.filter(t => instSet.has(t)), gen = ++streamGen, queue = toks.filter(t => !instSet.has(t)), total = toks.length;
  streamPending.clear(); toks.forEach(t => streamPending.add(t));
  streamState.total = total; streamState.done = 0; streamState.running = true;
  const BATCH = toks.length > 200 ? 16 : 8;
  let tolFloor;
  // the view is refreshed at most ~3 times a second while parts arrive (each refresh draws every part)
  let lastShow = 0, showTimer = null;
  const showNow = () => { showTimer = null; lastShow = performance.now(); if (gen !== streamGen) return; fillShownMeshes(); if (typeof requestRender === 'function') requestRender(); };
  const show = () => { if (showTimer) return; const wait = Math.max(0, 350 - (performance.now() - lastShow)); showTimer = setTimeout(showNow, wait); };
  const worker = async (h) => {
    while ((queue.length || (!h && mainQueue.length)) && gen === streamGen) {
      const chunk = !h && mainQueue.length ? mainQueue.splice(0, BATCH * 4) : queue.splice(0, BATCH);
      try {
        let meshes;
        if (!h) { const r = await engineCall('meshbatch', { toks: chunk }); meshes = r.meshes; tolFloor ??= r.tolFloor; }
        else { const breps = await engineCall('serialize', { toks: chunk }); meshes = (await h.call('meshbrep', { items: chunk.map((t, i) => ({ tok: t, brep: breps[i] })).filter(x => x.brep), tolFloor })).meshes; }
        if (gen !== streamGen) return;
        meshes.forEach(ingestMesh); chunk.forEach(t => streamPending.delete(t)); streamState.done += chunk.length;
        if ($('#busy').hidden) $('#busy').hidden = false;
        engineProgress({ stage: 'view', done: streamState.done, total });
        show();
      } catch (e) { if (gen !== streamGen) return; for (const t of chunk) { streamPending.delete(t); wantMesh(t); } }
    }
  };
  // the main engine starts (it also sets the model's display tolerance), then the helpers join in
  const first = worker(null);
  await new Promise(r => setTimeout(r, 0));
  await Promise.all([first, ...enginePool.helpers.map(h => worker(h))]);
  if (gen !== streamGen) return;
  clearTimeout(showTimer); showNow();
  streamState.running = false;
  setTimeout(traceProgress, 0);
  if (typeof mpCache !== 'undefined') mpCache = null;   // totals include the streamed parts
  // every part still without picking data, including ones that arrived from another rebuild while this one streamed
  for (const [t, d] of shapeData) if (!d.p.fsig && !sigQueue.includes(t)) sigQueue.push(t);
  pumpSigs();
  if (typeof renderInfo === 'function') renderInfo();
  if (typeof $ === 'function' && !regenRunning) { $('#busy').hidden = true; busyRender(); }
}
// bodies drawn before their mesh arrived get it now
function fillShownMeshes() {
  if (typeof shownBodies === 'undefined') return;
  traceProgress();
  for (const [, s] of shownBodies) {
    if (s.mesh.geometry !== EMPTY_MESH.display || !s.rec.shape || !shapeData.get(s.rec.shape)) continue;
    const m = brepMeshOf(s.rec);
    s.mesh.geometry = m.display; s.cap.geometry = m.display; s.edges.geometry = m.edgeGeom;
  }
}
function startWorker(urls, wasm, wasmPlain) {
  return new Promise((resolve, reject) => {
    const src = `const factory = ${engineFactory.toString()};
const hostP = factory(${JSON.stringify(urls)});
let lastProg = 0;
self.brepProgressPost = p => { const t = performance.now(); if (t - lastProg < 120 && p.done) return; lastProg = t; self.postMessage({ progress: p }); };
self.onmessage = async e => {
  const { id, op, args } = e.data;
  try { const host = await hostP; const r = await host.handle(op, args); self.postMessage({ id, ok: true, r }, host.transfers(r)); }
  catch (err) { self.postMessage({ id, ok: false, err: (err && err.message) || String(err) }); }
};`;
    let w;
    try { w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), { type: 'module' }); }
    catch (e) { reject(e); return; }
    let started = false;
    w.onerror = e => { e.preventDefault?.(); if (!started) reject(new Error(e.message || 'worker could not start')); };
    w.onmessage = e => {
      if (e.data.progress) { engineProgress(e.data.progress); return; }
      const { id, ok, r, err } = e.data, c = engineCalls.get(id); if (!c) return;
      engineCalls.delete(id); ok ? c.resolve(r) : c.reject(new Error(err));
    };
    engineWorker = w; engineMode = 'worker';
    engineCall('init', { urls, wasm, wasmPlain }).then(() => { started = true; resolve(); }, e => { w.terminate(); engineWorker = null; reject(e); });
  });
}
// Starts the exact engine: worker first, then on the page. Rejects when neither works.
async function startEngine() {
  if (typeof WebAssembly !== 'object') throw new Error('WebAssembly is not available');
  const urls = libURLs(), wasm = new URL('engine/occ-gz.wasm', location.href).href, wasmPlain = new URL('engine/occ.wasm', location.href).href;
  if (typeof Worker === 'function' && !/[?&]inline-engine\b/.test(location.search)) {
    try { await startWorker(urls, wasm, wasmPlain); setTimeout(() => startHelpers(urls, wasm, wasmPlain), 1500); setTimeout(() => { if (!importTrace.active || importTrace.marks.checked != null || importTrace.kind === 'reopen') engineCall('warmup', {}).catch(() => { }); }, 2500); return 'worker'; }
    catch (e) { console.warn('Engine worker unavailable, running on the page:', e); }
  }
  globalThis.brepProgressPost = engineProgress; engineInline = await engineFactory(urls); engineMode = 'inline';
  await engineInline.handle('init', { urls, wasm, wasmPlain });
  return 'inline';
}

// ---- results ----
function ingestMesh(p) { if (p) { shapeData.set(p.tok, { p }); meshWanted.delete(p.tok); if (!p.fsig && !streamState.running) sigQueue.push(p.tok), pumpSigs(); } }   // while streaming, picking data waits until the view is complete
const sigQueue = [], sigWanted = new Set(); let sigBusy = false, sigWaiters = [];
function sigsNeededNow() { return typeof doc !== 'undefined' && !!(doc.joints?.length || doc.drawing || doc.cam); }
function sigsDrained() { return !sigBusy && !sigQueue.length ? Promise.resolve() : new Promise(res => sigWaiters.push(res)); }
// ---------- import timeline: milliseconds from the start of an import (or of the page, for a reopen) to each stage ----------
// fileRead → engineImport (STEP parsed, bodies exact) → regenDone (timeline rebuilt) → firstFrame (first part drawn)
// → meshesIn (every part drawn) → editReady (every part selectable: picking data in) → checked (geometry check)
const importTrace = { t0: 0, kind: '', marks: {}, data: {}, active: false };
function traceStart(kind, t0 = performance.now()) { Object.assign(importTrace, { t0, kind, marks: {}, data: {}, active: true }); }
function traceMark(name) { if (importTrace.active && importTrace.marks[name] == null) importTrace.marks[name] = Math.round(performance.now() - importTrace.t0); }
function traceData(k, v) { if (importTrace.active) importTrace.data[k] = v; }
function traceFrame() { if (importTrace.active && importTrace.marks.firstFrame == null && !traceFrame.wait) { traceFrame.wait = true; requestAnimationFrame(() => requestAnimationFrame(() => { traceFrame.wait = false; traceMark('firstFrame'); })); } }
// all bodies drawn and selectable?
function traceProgress() {
  if (!importTrace.active || typeof result === 'undefined' || !result?.bodies?.size) return;
  const recs = [...result.bodies.values()].filter(b => b.shape), ds = recs.map(b => shapeData.get(b.shape));
  if (ds.some(d => d?.p?.idx?.length)) traceFrame();
  if (!ds.every(Boolean) || streamState.running) return;
  if (importTrace.marks.meshesIn == null) {
    traceMark('meshesIn');
    let tris = 0, bytes = 0; for (const d of ds) { tris += (d.p.idx?.length || 0) / 3; for (const k of ['pos', 'idx', 'nrm', 'edges', 'triFace']) bytes += d.p[k]?.byteLength || 0; }
    traceData('triangles', Math.round(tris)); traceData('meshMB', +(bytes / 1e6).toFixed(2)); traceData('bodies', recs.length);
  }
  if (ds.every(d => d.p.fsig)) traceMark('editReady');
}
async function pumpSigs() {
  if (sigBusy) return; sigBusy = true;
  try {
    // batches of up to 48 bodies per engine call (one call per body cost a round trip each: seconds on big imports)
    while (sigQueue.length) {
      const toks = [];
      while (sigQueue.length && toks.length < 48) { const t = sigQueue.shift(), d = shapeData.get(t); if (d && !d.p.fsig && !sigWanted.has(t) && !toks.includes(t)) toks.push(t); }
      if (!toks.length) continue;
      toks.forEach(t => sigWanted.add(t));
      try { const r = await engineCall('sigsbatch', { toks }); for (const x of r.sigs) { const d2 = shapeData.get(x.tok); if (d2) { d2.p.fsig = x.fsig; d2.p.esig = x.esig; delete d2.fsigM; delete d2.esigM; } } } catch (e) { }
      toks.forEach(t => sigWanted.delete(t));
      traceProgress();
    }
  } finally { sigBusy = false; const w = sigWaiters; sigWaiters = []; w.forEach(f => f()); traceProgress(); }
}
function proxy(b) {
  const k = `${b.id}|${b.shape}|${b.name}|${b.feature}`;
  return proxyPool.get(k) || b;
}
async function engineRegen(features, rollback) {
  await loadDerivedResults(features);
  const progressive = !sigsNeededNow();
  const r = await engineCall('regen', { features, rollback, helpers: enginePool.helpers.length, progressive });
  for (const t of r.freed) shapeData.delete(t);
  if (r.derived?.length) engineCall('derived', { keys: r.derived }).then(list => { for (const [k, brep] of list) if (brep.length) { payloadSave('res:' + k, brep); derivedLoaded.add(k); } }).catch(() => { });
  r.meshes.forEach(ingestMesh);
  if (r.deferred?.length) (await meshOnHelpers(r.deferred)).forEach(ingestMesh);
  if (r.pending?.length) streamMeshes(r.pending, r.pendingInst || []);   // many new bodies: shown at once, filled in batch by batch
  if (features.every(f => f.type !== 'import' || importsRead.has(f.file))) { traceMark('regenDone'); setTimeout(traceProgress, 0); }   // the rebuild that has the imported bodies
  // joints, drawing references and CAM setups read face/edge data as soon as the rebuild finishes: fetch it first for those
  if (sigsNeededNow()) await sigsDrained();
  for (const [t, pos, idx, groups] of r.meshData || []) {
    const flat = new Float32Array(idx.length * 3); for (let i = 0; i < idx.length; i++) { flat[3 * i] = pos[3 * idx[i]]; flat[3 * i + 1] = pos[3 * idx[i] + 1]; flat[3 * i + 2] = pos[3 * idx[i] + 2]; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(flat, 3)); g.computeVertexNormals();
    meshGeoms.set(t, { geom: g, groups });
  }
  const pool = new Map(), keep = b => { const p = proxy(b); pool.set(`${p.id}|${p.shape}|${p.name}|${p.feature}`, p); return p; };
  const out = {
    bodies: new Map(r.bodies.map(([id, b]) => [id, keep(b)])),
    bodyCount: r.bodyCount, lastBody: r.lastBody,
    status: new Map(r.status), before: new Map(r.before),
    beforeBodies: new Map(r.beforeBodies.map(([fid, list]) => [fid, new Map(list.map(([id, b]) => [id, keep(b)]))])),
    tools: new Map(r.tools), planes: new Map(r.planes), axes: new Map(r.axes || []), points: new Map(r.points || []), sheets: new Map(r.sheets || []),
    sketches: new Map(r.sketches.map(([id, s]) => [id, { matrix: new THREE.Matrix4().fromArray(s.matrix), feature: s.feature }])),
  };
  for (const [id, m] of r.mbodies || []) {
    const k = `${id}|m${m.tok}|${m.name}|${m.feature}`, d = meshGeoms.get(m.tok); if (!d) continue;
    const rec = proxyPool.get(k) || { id, name: m.name, feature: m.feature, geom: d.geom, mesh: true, groups: d.groups, groupCount: m.groupCount, stats: m.stats };
    pool.set(k, rec); out.bodies.set(id, rec);
  }
  const live = new Set((r.mbodies || []).map(([, m]) => m.tok)); for (const t of meshGeoms.keys()) if (!live.has(t)) meshGeoms.delete(t);
  proxyPool = pool;
  return out;
}
function engineReset() { return engineCall('reset'); }
function brepFlat(body) { return engineCall('flat', { body }); }
const meshGeoms = new Map();   // mesh token -> { geom (non-indexed), groups }
function engineMeshFile(fileId, name, data, binary) { return engineCall('meshfile', { fileId, name, data, binary }); }
function brepSection(items, o) { return engineCall('section', { items: items.map(({ shape, place }) => ({ tok: shape, place })), ...o }); }
function brepProject(items, kinds, cams) { return engineCall('project', { items: items.map(({ id, shape, place }) => ({ id, tok: shape, place })), kinds, cams: cams || {} }); }
// STEP is parsed once per file content; the solids are then kept in the engine's own format, so reopening, importing
// the same file again or inserting it into another project skips parsing. The key is the file's SHA-256 plus the
// importer and kernel versions (a change to either parses afresh).
const STEP_IMPORTER = 'step2-occt-replicad-1.1.0';
async function stepContentKey(text) {
  try { const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))); return 'step:' + [...d.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('') + ':' + text.length + ':' + STEP_IMPORTER; }
  catch (e) { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return 'step:fnv' + (h >>> 0).toString(16) + ':' + text.length + ':' + STEP_IMPORTER; }
}
async function brepImportSTEP(fileId, text, key) {
  const r = await engineCall('import', { fileId, text, wantBrep: true }); importsRead.add(fileId);
  traceMark('engineImport'); traceData('engine', r?.phases ? Object.fromEntries(Object.entries(r.phases).map(([k, v]) => [k, Math.round(v)])) : null);
  let t = performance.now();
  if (r?.brep?.length) payloadSave(key || 'brep:' + fileId, key ? { brep: r.brep, info: r.info } : r.brep);
  traceData('cacheWriteMs', Math.round(performance.now() - t));
  brepImportSTEP.info = r?.info || null;
  return r?.n ?? r;
}
async function brepImportCached(fileId, brep, info, key) {
  const saved = key ? await cachedPayload(meshCacheKey(key)) : null;
  const n = await engineCall('importbrep', { fileId, brep, info, meshes: saved?.meshes?.length === brep.length ? saved.meshes : null });
  importsRead.add(fileId); traceMark('cacheLoaded'); traceData('meshCache', saved ? 'hit' : key ? 'miss' : 'no key'); return n;
}
// display meshes and picking data of an import's parts, kept next to its cached solids (reopening or importing the
// same file again then skips meshing: Fusion and SketchUp keep display data with the file the same way). Saved
// once every part is drawn and selectable after the geometry check; placed copies are left out (made from the first).
const meshCacheKey = key => key.replace(/^step:/, 'stepmesh1:');
async function saveImportMeshes(fileId, key) {
  if (!key || await cachedPayload(meshCacheKey(key))) return;
  for (let tries = 0; tries < 600; tries++) {
    await new Promise(r => setTimeout(r, 500));
    let r; try { r = await engineCall('importtoks', { fileId }); } catch (e) { return; }
    if (!r?.parts?.length) return;
    const ds = r.parts.map(([i, t]) => [i, shapeData.get(t)?.p]);
    if (!ds.every(([, p]) => p?.idx && p.fsig && p.esig)) continue;
    const meshes = new Array(r.n).fill(null);
    for (const [i, p] of ds) if (p.tol > 0) meshes[i] = { p: { tol: p.tol, pos: p.pos, nrm: p.nrm, idx: p.idx, triFace: p.triFace, seg: p.seg, segEdge: p.segEdge, props: p.props, fsig: p.fsig, esig: p.esig } };
    payloadSave(meshCacheKey(key), { meshes });
    return;
  }
}
async function cachedPayload(key) {
  if (payloadMap().has(key)) return payloadMap().get(key);
  try { const rec = await libTx('payloads', 'readonly', st => st ? st.get(key) : null); if (rec) { payloadMap().set(key, rec.v); return rec.v; } } catch (e) { }
  return null;
}
// results of inserted designs: load saved ones into the engine before a rebuild, keep new ones
const derivedLoaded = new Set();
async function loadDerivedResults(features) {
  for (const f of features) {
    if (f.type !== 'derive' || !f.resKey || derivedLoaded.has(f.resKey)) continue;
    derivedLoaded.add(f.resKey);
    const brep = await cachedPayload('res:' + f.resKey);
    if (brep?.length) { try { await engineCall('derivebrep', { key: f.resKey, brep }); } catch (e) { derivedLoaded.delete(f.resKey); } }
  }
}
function brepSTEP(items) { return engineCall('step', { items: items.map(({ shape, name, color, place }) => ({ tok: shape, name, color, place })) }); }

// ---- per-body data for display and picking ----
const EMPTY_MESH = { display: new THREE.BufferGeometry(), edgeGeom: new THREE.BufferGeometry(), triFace: new Float64Array(0), segEdge: new Float64Array(0) };
function wantMesh(t) {
  if (meshWanted.has(t)) return;
  meshWanted.add(t);
  engineCall('mesh', { tok: t }).then(p => { if (p) { ingestMesh(p); updateScene(); } else meshWanted.delete(t); }, () => meshWanted.delete(t));
}
function brepMeshOf(rec) {
  const d = shapeData.get(rec.shape);
  if (!d) { if (!streamPending.has(rec.shape)) wantMesh(rec.shape); return EMPTY_MESH; }   // streamed bodies arrive in batches
  if (d.built) return d.built;
  const { p } = d, display = new THREE.BufferGeometry();
  display.setAttribute('position', new THREE.BufferAttribute(p.pos, 3));
  display.setAttribute('normal', new THREE.BufferAttribute(p.nrm, 3));
  display.setIndex(new THREE.BufferAttribute(p.idx, 1));
  const edgeGeom = new THREE.BufferGeometry(); edgeGeom.setAttribute('position', new THREE.BufferAttribute(p.seg, 3));
  return (d.built = { display, edgeGeom, triFace: p.triFace, segEdge: p.segEdge });
}
function brepGeomNI(rec) { const d = shapeData.get(rec.shape); if (!d) return brepMeshOf(rec).display; return d.ni || (d.ni = brepMeshOf(rec).display.toNonIndexed()); }
function brepSigMap(rec, kind) {
  const d = shapeData.get(rec.shape); if (!d) return new Map();
  if (!d.p.fsig) { if (!sigQueue.includes(rec.shape)) sigQueue.unshift(rec.shape); pumpSigs(); return new Map(); }   // arriving in a moment
  const k = kind === 'face' ? 'fsig' : 'esig';
  return d[k + 'M'] || (d[k + 'M'] = unpackSigs(d.p[k]));
}
// signatures arrive packed (see enginehost.js packSigs); objects are made only when a body is first picked
function unpackSigs(P) {
  if (!P?.packed) return new Map(P || []);
  const out = new Map();
  for (let i = 0; i < P.h.length; i++) {
    const s = { type: P.types[P.t[i]] }; let o = i * P.width;
    for (const [k, len] of P.keys) { const v0 = P.d[o]; if (!Number.isNaN(v0)) s[k] = len === 1 ? v0 : Array.from(P.d.subarray(o, o + len)); o += len; }
    out.set(P.h[i], s);
  }
  return out;
}
function brepProps(rec) {
  const d = shapeData.get(rec.shape), pr = d?.p.props;
  if (!pr) return { volume: 0, area: 0, com: new THREE.Vector3() };
  return d.props || (d.props = { volume: pr.volume, area: pr.area, com: new THREE.Vector3(...pr.com), surface: !!pr.surface });
}
// same matching rule as the kernel (brep.js matchRefs), on the signatures shipped with the body
function brepRefHashes(rec, refs, kind) {
  if (!refs?.length) return new Set();
  const m = brepSigMap(rec, kind), key = kind === 'face' ? 'c' : 'p', items = [...m], used = new Set(), hashes = new Set();
  const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  for (const r of refs) {
    let best = -1, bestD = Infinity;
    items.forEach(([, s], i) => {
      if (used.has(i) || (r.type && s.type !== r.type)) return;
      let d = d3(s[key], r[key]);
      if (key === 'p') d += Math.abs((s.len || 0) - (r.len || 0)) * 0.5; else d += d3(s.n, r.n) * 2;
      if (d < bestD) { bestD = d; best = i; }
    });
    const tol = key === 'p' ? Math.max(0.6, (r.len || 0) * 0.2) : 1.5;
    if (best >= 0 && bestD <= tol) { used.add(best); hashes.add(items[best][0]); }
  }
  return hashes;
}
