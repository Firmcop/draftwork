// ===== Commands, picking, sketching, measuring, view cube, navigation, boot =====
const NAMES = { sketch: 'Sketch', plane: 'Plane', axis: 'Axis', point: 'Point', splitbody: 'Split Body', scale: 'Scale', thicken: 'Thicken', replaceface: 'Replace Face', align: 'Align', patpath: 'Pattern on Path', boundary: 'Boundary Fill', coil: 'Coil', splitface: 'Split Face', sextrude: 'Extrude Surface', srevolve: 'Revolve Surface', patch: 'Patch', soffset: 'Offset Surface', sloft: 'Loft Surface', ssweep: 'Sweep Surface', ruled: 'Ruled Surface', trim: 'Trim', untrim: 'Untrim', sextend: 'Extend', stitch: 'Stitch', unstitch: 'Unstitch', reverse: 'Reverse Normal', deleteface: 'Delete Face', flange: 'Flange', contourflange: 'Contour Flange', unfold: 'Unfold', refold: 'Refold', boss: 'Boss', snapfit: 'Snap Fit', lip: 'Lip', rest: 'Rest', meshinsert: 'Mesh', tessellate: 'Tessellate', facegroups: 'Face Groups', meshrepair: 'Repair', remesh: 'Remesh', reduce: 'Reduce', smooth: 'Smooth', meshplane: 'Plane Cut', meshconvert: 'Convert Mesh', opening: 'Opening', canvas: 'Canvas', form: 'Form', decal: 'Decal', derive: 'Derive', thread: 'Thread', rib: 'Rib', web: 'Web', emboss: 'Emboss', extrude: 'Extrude', revolve: 'Revolve', box: 'Box', cylinder: 'Cylinder', sphere: 'Sphere', torus: 'Torus', hole: 'Hole', pattern: 'Pattern', mirror: 'Mirror', move: 'Move', combine: 'Combine', remove: 'Remove', fillet: 'Fillet', chamfer: 'Chamfer', shell: 'Shell', draft: 'Draft', loft: 'Loft', import: 'Import', sweep: 'Sweep' };
function nextName(type) {
  let n = doc.features.filter(f => f.type === type).length + 1;
  while (doc.features.some(f => f.name === NAMES[type] + ' ' + n)) n++;
  return NAMES[type] + ' ' + n;
}
const insertIndex = () => doc.rollback == null ? doc.features.length : doc.rollback + 1;
function bodiesAtInsert() {
  const i = insertIndex();
  return i < doc.features.length ? (result.before.get(doc.features[i].id) || []) : [...result.bodies.keys()];
}
function insertFeature(f) {
  const i = insertIndex();
  doc.features.splice(i, 0, f);
  if (doc.rollback != null) doc.rollback = i >= doc.features.length - 1 ? null : i;
  selFeature = f.id; selBody = null;
}
function deleteFeature(id) {
  const i = featIndex(id); if (i < 0) return;
  const f = doc.features[i];
  if (dlg?.fid === id) closeDialog(true, true);
  checkpoint();
  doc.features.splice(i, 1);
  if (doc.rollback != null) { if (doc.rollback >= i) doc.rollback--; if (doc.rollback >= doc.features.length - 1) doc.rollback = null; }
  if (sketchId === id) exitSketch(true);
  selFeature = null; scheduleRegen(0);
  toast(`Deleted ${f.name}. Undo brings it back.`);
}
function setHint(t) { $('#hint').textContent = t || ''; }
function defaultHint() {
  if (workspace === 'drawing') return setHint(drawingHint());
  if (workspace === 'manufacture' && !pick) return setHint(camHint());
  if (workspace === 'simulation' && !pick) return setHint(simHint());
  if (pick) return setHint(pick.prompt + ' · Esc cancels');
  if (jointHint()) return setHint(jointHint());
  if (combMode) return setHint('Click curved edges to show or hide their curvature comb · Esc ends');
  if (constructHint()) return setHint(constructHint());
  if (measure) return setHint('Click points on the model to measure between them · Esc closes');
  if (mode === 'sketch') {
    const t = { select: geoSel.size ? geoSel.size + ' selected · apply a constraint, press D to dimension, Delete to remove' : 'Click geometry to select it (Shift adds). Drag points and lines to reshape.',
      line: lineDraft ? 'Click to add the next point. Click the first point to close; Enter or Esc ends the line.' : 'Click to place the first point. Points snap to existing points.',
      fillet2d: 'Click a corner where two lines meet, then type the radius',
      trim: 'Click the piece of a curve to remove; it is cut back to where it crosses other curves',
      extend: 'Click near the end of a line or arc to lengthen it to the next curve it meets',
      spline: lineDraft ? 'Click to add fit points. Click the last point again, or press Enter, to finish; click the first point to close.' : 'Click to place the first fit point',
      arc3: !gdraw?.pts?.length ? 'Click the arc start' : gdraw.pts.length === 1 ? 'Click the arc end' : 'Click a point the arc passes through',
      ...(gdraw?.kind === 'shape' && gdraw.waiting ? { [sketchTool]: 'Click to finish, or type the size (Tab moves between values, Enter places it)' } : {
      rect2: 'Click the first corner (or drag corner to corner)', rectc: 'Click the center (or drag center to corner)', circle: 'Click the center (or drag outward)', polygon: 'Click the center (or drag to a corner; 6 equal sides)', slot: 'Click the first end center (or drag to the other)' }),
      ...(lineDraft && sketchTool === 'line' ? { line: 'Click the next point, or type the length (Tab: angle, Enter places it). Click the first point to close; Esc ends.' } : {}), ...sketchHints2() }[sketchTool];
    return setHint(t);
  }
  setHint('');
}

// ---------- selection & editing ----------
function selectFeature(id) {
  if (mode === 'sketch' && id !== sketchId) finishSketch(true);
  if (dlg) closeDialog(true);
  selFeature = id; selBody = null;
  updateScene(); renderTimeline(); renderBrowser();
}
function selectBody(id) {
  if (dlg && !dlg.custom) closeDialog(true);
  selBody = id; selFeature = null;
  updateScene(); renderTimeline(); renderBrowser();
}
function editFeature(id) {
  const f = featById(id); if (!f) return;
  const i = featIndex(id);
  if (doc.rollback != null && i > doc.rollback) { doc.rollback = i >= doc.features.length - 1 ? null : i; scheduleRegen(0); }
  if (f.type === 'sketch') enterSketch(id); else openFeatureDialog(id, false);
}

// ---------- create commands ----------
let lastSketchId = null;
function activeSketch() {
  const end = insertIndex();
  const ok = s => s && s.type === 'sketch' && profCount(s) && featIndex(s.id) < end && statusOf(s.id).state === 'ok';
  const sel = selFeature && featById(selFeature);
  if (ok(sel)) return sel;
  if (lastSketchId && ok(featById(lastSketchId))) return featById(lastSketchId);
  for (let i = end - 1; i >= 0; i--) if (ok(doc.features[i])) return doc.features[i];
  return null;
}
function newProfileFeature(type) {
  const sk = activeSketch();
  if (!sk) { toast('Create a sketch with a closed profile first'); return; }
  const snap = leanJSON(doc); checkpoint();
  const op = bodiesAtInsert().length ? 'join' : 'new';
  const f = type === 'extrude'
    ? { id: uid(), type, name: nextName(type), sketch: sk.id, distance: 10, direction: 'one', op, target: null }
    : { id: uid(), type, name: nextName(type), sketch: sk.id, axis: 'v', angle: 360, op, target: null };
  if (doc.sketchShown?.[sk.id]) doc.sketchShown[sk.id] = false;   // like Fusion: the sketch hides once a feature uses it
  insertFeature(f); openFeatureDialog(f.id, true, snap); scheduleRegen(0);
}
var pendingSketchTool = null;
function startCreateSketch() {
  startPick({ prompt: 'Select a plane or flat face to sketch on', planes: true, faces: true, then: c => {
    checkpoint();
    const f = { id: uid(), type: 'sketch', name: nextName('sketch'), plane: c.plane, offset: c.offset || 0, flip: !!c.flip, profiles: [], ...(c.face ? { onFace: true } : {}), ...(c.body && compOfBody(c.body) ? { body: c.body } : {}) };
    insertFeature(f); lastSketchId = f.id;
    doRegen(); enterSketch(f.id); setSketchTool(pendingSketchTool || 'rect2'); pendingSketchTool = null;
  } });
}
const PLACED_DEFAULTS = {
  hole: { diameter: 6, depth: 10, cbore: false, cbDiameter: 11, cbDepth: 4, tip: true, tipAngle: 118 },
  form: { prim: 'box', w: 40, d: 40, h: 40, nx: 2, ny: 2, nz: 2, level: 2, edits: {}, output: 'mesh', symmetric: true },
  boss: { diameter: 8, holeDiameter: 3, height: 10, holeDepth: 0, holeBelow: 0, draftAngle: 'pl_draft', ribs: 0, ribThickness: 'pl_wall*0.6', ribLength: 4, ribHeight: 7, ribAngle: 0, reverse: false },
  snapfit: { length: 12, thickness: 'pl_wall*0.75', width: 6, hookDepth: 1, insertAngle: 30, draftAngle: 0, orient: 0, reverse: false },
  rest: { shape: 'rect', w: 10, d: 6, r: 0, diameter: 10, height: 3, draftAngle: 'pl_draft', orient: 0, reverse: false },
  coil: { diameter: 30, mode: 'revs-height', revolutions: 5, height: 40, pitch: 8, section: 'circle', position: 'center', section_size: 4, lefthand: false },
  box: { w: 40, d: 30, h: 20 }, cylinder: { diameter: 30, h: 30 }, sphere: { diameter: 30 }, torus: { major: 40, minor: 10 },
};
function startPlaced(type) {
  startPick({ prompt: type === 'hole' ? 'Click a flat face or plane where the hole goes' : `Click a plane or flat face to place the ${TYPE[type].label.toLowerCase()}`, planes: true, faces: true, then: c => {
    const snap = leanJSON(doc); checkpoint();
    const f = { id: uid(), type, name: nextName(type), plane: c.plane, offset: c.offset || 0, flip: !!c.flip, cx: c.local ? c.local.x : 0, cy: c.local ? c.local.y : 0, ...PLACED_DEFAULTS[type] };
    if (type !== 'hole') { f.op = bodiesAtInsert().length && c.face ? 'join' : 'new'; f.target = null; }
    insertFeature(f); openFeatureDialog(f.id, true, snap); scheduleRegen(0);
  } });
}
function repositionPlaced(f) {
  startPick({ prompt: 'Click the new face and point', planes: true, faces: true, then: c => {
    checkpoint(); Object.assign(f, { plane: c.plane, offset: c.offset || 0, flip: !!c.flip, cx: c.local ? c.local.x : f.cx, cy: c.local ? c.local.y : f.cy });
    rerenderDialog(); scheduleRegen(0);
  } });
}
function startOffsetPlane() {
  startPick({ prompt: 'Select a plane or flat face to offset from', planes: true, faces: true, then: c => {
    const snap = leanJSON(doc); checkpoint();
    const f = { id: uid(), type: 'plane', name: nextName('plane'), base: c.plane, offset: fmt((c.offset || 0) + (c.flip ? -10 : 10)) * 1, flip: !!c.flip };
    insertFeature(f); openFeatureDialog(f.id, true, snap); scheduleRegen(0);
  } });
}
function lastSolidBefore() {
  const end = insertIndex(), sel = selFeature && featById(selFeature);
  if (sel && SOLIDS.has(sel.type) && featIndex(sel.id) < end) return sel;
  for (let i = end - 1; i >= 0; i--) if (SOLIDS.has(doc.features[i].type) && !doc.features[i].suppressed) return doc.features[i];
  return null;
}
function newRepeat(type, kind) {
  const src = lastSolidBefore();
  if (!src) { toast('Create a solid feature first, then pattern or mirror it'); return; }
  const snap = leanJSON(doc); checkpoint();
  const f = type === 'pattern'
    ? { id: uid(), type, name: nextName(type), kind, source: src.id, axis: kind === 'circular' ? 'Z' : 'X', count: kind === 'circular' ? 4 : 3, angle: 360, spacing: 20, axis2: 'Y', count2: 1, spacing2: 20 }
    : { id: uid(), type, name: nextName(type), source: src.id, plane: 'YZ' };
  insertFeature(f); openFeatureDialog(f.id, true, snap); scheduleRegen(0);
}
function newMove() {
  const bodies = bodiesAtInsert();
  if (!bodies.length) { toast('There is no body to move yet'); return; }
  let body = selBody && bodies.includes(selBody) ? selBody : bodies[bodies.length - 1];
  // a body of an imported (or other multi-body) model moves the whole model: its bodies stay together
  const fid = String(result.bodies.get(body)?.feature || '').split(':')[0], sib = bodies.filter(id => String(result.bodies.get(id)?.feature || '').split(':')[0] === fid);
  if (fid && sib.length > 1 && ['import', 'derive', 'meshinsert'].includes(featById(fid)?.type)) body = 'feat:' + fid;
  const snap = leanJSON(doc); checkpoint();
  const f = { id: uid(), type: 'move', name: nextName('move'), body, copy: false, dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0 };
  f.pivot = bodiesCenter(moveBodyIds(f));
  insertFeature(f); openFeatureDialog(f.id, true, snap); scheduleRegen(0);
}
function newCombine() {
  const bodies = bodiesAtInsert();
  if (bodies.length < 2) { toast('Combine needs at least two bodies. Use New Body when you extrude or add a box.'); return; }
  const target = selBody && bodies.includes(selBody) ? selBody : bodies[0];
  const snap = leanJSON(doc); checkpoint();
  const f = { id: uid(), type: 'combine', name: nextName('combine'), target, tools: bodies.filter(b => b !== target).slice(0, 1), op: 'join', keep: false };
  insertFeature(f); openFeatureDialog(f.id, true, snap); scheduleRegen(0);
}
function newEdgeFeature(type) {
  if (!isBrep()) { toast(engineState === 'loading' ? 'The exact geometry engine is still loading. Try again in a moment.' : `${TYPE[type].label} needs the exact geometry engine, which could not start here: ${engineMsg}`); return; }
  if (!bodiesAtInsert().length) { toast('There is no body yet'); return; }
  const snap = leanJSON(doc); checkpoint();
  const f = { id: uid(), type, name: nextName(type), edges: [], ...(type === 'fillet' ? { radius: 2 } : type === 'chamfer' ? { distance: 1 } : type === 'draft' ? { angle: 3, neutral: 'XY', neutralOffset: 0, flipPull: false } : type === 'presspull' ? { distance: 5 } : type === 'offsetface' ? { distance: 2 } : type === 'fullround' ? {} : type === 'thicken' ? { thickness: 2, side: 'out', op: 'new' } : type === 'thread' ? { modeled: false, pitch: 0, full: true, lefthand: false } : type === 'replaceface' ? { target: 'XY' } : type === 'splitface' ? { tool: 'YZ' } : type === 'lip' ? { mode: 'lip', width: 'pl_wall/2', height: 2, clearance: 'pl_clearance' } : { thickness: 2 }) };
  insertFeature(f); openFeatureDialog(f.id, true, snap); scheduleRegen(0);
  toast(type === 'fullround' ? 'Click the face to round over, between two parallel side faces (for example the top of a rib)' : type === 'offsetface' ? 'Click the faces to offset' : type === 'presspull' ? 'Click a face to push or pull' : type === 'thread' ? 'Click the cylindrical face of a hole or shaft' : type === 'splitface' ? 'Click the faces to split, then choose the splitting plane' : type === 'lip' ? 'Click the flat rim face around the opening' : type === 'thicken' ? 'Click the faces to thicken' : type === 'replaceface' ? 'Click the flat face to replace' : type === 'shell' ? 'Click the faces to open' : type === 'draft' ? 'Click the faces to taper' : 'Click the edges to ' + (type === 'fillet' ? 'round' : 'bevel'));
}
// ---- edge / face picking for fillet, chamfer, shell ----
function mmPerPx() { const r = renderer.domElement.getBoundingClientRect(); return camera.position.distanceTo(controls.target) * 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / r.height; }
function brepEdgeHit(e) {
  raycaster.setFromCamera(ndcOf(e), camera);
  raycaster.params.Line.threshold = mmPerPx() * 6;
  const objs = []; for (const [, s] of shownBodies) if (s.edges.visible !== false && s.rec.shape && s.mesh.visible) objs.push(s.edges);
  scene.updateMatrixWorld();
  const hit = raycaster.intersectObjects(objs, false)[0];
  if (!hit) return null;
  const s = shownBodies.get(hit.object.userData.body); if (!s) return null;
  const m = brepMeshOf(s.rec), hash = m.segEdge[Math.floor(hit.index / 2)];
  return hash == null ? null : { body: s.rec.id, rec: s.rec, hash, sig: brepSigMap(s.rec, 'edge').get(hash) };
}
function brepFaceHit(e) {
  raycaster.setFromCamera(ndcOf(e), camera);
  const objs = []; for (const [, s] of shownBodies) if (s.rec.shape && s.mesh.visible) objs.push(s.mesh);
  if (!objs.length) return null;
  scene.updateMatrixWorld();
  const hit = raycaster.intersectObjects(objs, false)[0];
  if (!hit) return null;
  const s = shownBodies.get(hit.object.userData.body); const m = brepMeshOf(s.rec), hash = m.triFace[hit.faceIndex];
  return { body: s.rec.id, rec: s.rec, hash, sig: brepSigMap(s.rec, 'face').get(hash) };
}
function toggleRef(f, hit) {
  if (!hit?.sig) return;
  checkpoint();
  const key = f.type === 'shell' ? 'c' : 'p';
  const kind = FACE_PICK.has(f.type) ? 'face' : 'edge';
  const cur = brepRefHashes(hit.rec, f.edges || [], kind);
  if (cur.has(hit.hash)) {
    // remove the stored reference that resolves to this item
    f.edges = (f.edges || []).filter(r => !brepRefHashes(hit.rec, [r], kind).has(hit.hash));
  } else f.edges = [...(f.edges || []), JSON.parse(JSON.stringify(hit.sig))];
  void key;
  rerenderDialog(); drawToolsOverlay(); scheduleRegen(60);
}
function sketchPathCount(s) {
  if (!s?.geo?.curves?.length) return 0;
  try { const sol = solveSketch(resolvedGeo(s.geo)); return sol.ok ? geoPaths(resolvedGeo(s.geo), sol).paths.length : 0; } catch (e) { return 0; }
}
function newSweep(pipe) {
  if (!isBrep()) { toast(engineState === 'loading' ? 'The exact geometry engine is still loading. Try again in a moment.' : 'Sweep needs the exact geometry engine, which could not start here: ' + engineMsg); return; }
  const end = insertIndex();
  const paths = doc.features.slice(0, end).filter(g => g.type === 'sketch' && sketchPathCount(g) && statusOf(g.id).state === 'ok');
  if (!paths.length) { toast('Sketch a path first: lines and arcs joined end to end (it can stay open)'); return; }
  const sel = selFeature && featById(selFeature);
  const path = paths.includes(sel) ? sel : paths[paths.length - 1];
  const profileSk = doc.features.slice(0, end).filter(g => g.type === 'sketch' && g.id !== path.id && profCount(g) === 1).pop();
  const snap = leanJSON(doc); checkpoint();
  const f = { id: uid(), type: 'sweep', name: nextName('sweep'), path: path.id, pathIndex: 0, profileKind: pipe || !profileSk ? 'circle' : 'sketch', profile: profileSk?.id || null, diameter: 8, wall: pipe ? 1 : 0, op: bodiesAtInsert().length ? 'join' : 'new', target: null };
  insertFeature(f); openFeatureDialog(f.id, true, snap); scheduleRegen(0);
}
function newLoft() {
  if (!isBrep()) { toast(engineState === 'loading' ? 'The exact geometry engine is still loading. Try again in a moment.' : 'Loft needs the exact geometry engine, which could not start here: ' + engineMsg); return; }
  const end = insertIndex();
  const cands = doc.features.slice(0, end).filter(g => g.type === 'sketch' && profCount(g) === 1 && statusOf(g.id).state === 'ok');
  if (cands.length < 2) { toast('Loft needs two sketches with one closed profile each, on different planes'); return; }
  const snap = leanJSON(doc); checkpoint();
  const f = { id: uid(), type: 'loft', name: nextName('loft'), sketches: cands.slice(-2).map(s => s.id), ruled: false, op: bodiesAtInsert().length ? 'join' : 'new', target: null };
  insertFeature(f); openFeatureDialog(f.id, true, snap); scheduleRegen(0);
}
// ---- STEP import ----
const importPending = new Set();
function ensureImports() {
  ensureMeshImports();
  for (const f of doc.features) {
    if (f.type !== 'import' || !f.file || importsRead.has(f.file) || importPending.has(f.file)) continue;
    const file = doc.files?.[f.file]; if (!file) continue;
    importPending.add(f.file);
    Promise.resolve(payloadsReady).then(async () => {
      // parsed before (this file's content, or this import): no STEP parsing
      const byContent = file.src ? await cachedPayload(file.src) : null;
      if (byContent?.brep?.length) { const n = await brepImportCached(f.file, byContent.brep, byContent.info, file.src); saveImportMeshes(f.file, file.src); return n; }
      const brep = await cachedPayload('brep:' + f.file);
      if (brep?.length) return brepImportCached(f.file, brep);
      if (typeof file.text !== 'string') throw new Error('the file contents were not saved with this design; import it again');
      const key = file.src || await stepContentKey(file.text), n = await brepImportSTEP(f.file, file.text, key); saveImportMeshes(f.file, key); return n;
    }).catch(e => { importsRead.add(f.file); toast('Could not read ' + file.name + ': ' + occMsg(e)); })
      .finally(() => { importPending.delete(f.file); scheduleRegen(0); });
  }
}
function startImportSTEP() {
  if (!isBrep()) { toast(engineState === 'loading' ? 'The exact geometry engine is still loading. Try again in a moment.' : 'STEP import needs the exact geometry engine, which could not start here: ' + engineMsg); return; }
  $('#stepInput').click();
}
$('#stepInput').addEventListener('change', e => { const files = [...(e.target.files || [])]; e.target.value = ''; openFiles(files); });
// the geometry check of an import runs once the model is on screen; repaired solids replace the originals
function checkImportLater(fileId, key) {
  const go = () => engineCall('checkimport', { fileId }).then(async r => {
    traceMark('checked');
    if (!r) return; const file = doc.files?.[fileId]; if (file) file.info = r.info;
    // the checked (and repaired) solids go back into the content cache: the next import of this file skips the check too
    if (key) { const prev = await cachedPayload(key); const brep = r.brep || prev?.brep; if (brep?.length) payloadSave(key, { brep, info: r.info }); }
    if (r.brep) { if (!key) payloadSave('brep:' + fileId, r.brep); scheduleRegen(0); }
    saveImportMeshes(fileId, key);
    if (r.info.repaired || r.info.invalid) toast(`Geometry check of ${file?.name || 'the import'}: ${r.info.repaired ? r.info.repaired + ' solid' + (r.info.repaired === 1 ? '' : 's') + ' repaired' : ''}${r.info.repaired && r.info.invalid ? ', ' : ''}${r.info.invalid ? r.info.invalid + ' still failing (cuts on them may not work)' : ''}`);
    if (dlg && typeof rerenderDialog === 'function') rerenderDialog();
  }).catch(() => { });
  whenRebuilt().then(() => sigsDrained()).then(() => setTimeout(go, 100));   // after every part is selectable
}
function importStepFile(file) {
  traceStart('upload'); traceData('fileMB', +(file.size / 1e6).toFixed(2));
  // the engine has up to 4 GB to work in; very large files are read too, with a warning that it takes a while
  if (file.size > 400e6) { toast('That file is over 400 MB, more than the engine can read in one go. Export the assembly in parts.'); return; }
  if (file.size > 50e6) toast(`${(file.size / 1e6).toFixed(0)} MB: reading a file this size takes a while. The model appears part by part when it is read.`);
  const rd = new FileReader(), mb = (file.size / 1e6).toFixed(1) + ' MB';
  // the busy indicator follows the upload: loading the file, reading the STEP data, building, preparing the view
  busyState().hold++; busyState().shown = 0; $('#busy').hidden = false; busyProgress({ label: 'Loading ' + file.name + ' (' + mb + ')', done: 0, total: 0 });
  rd.onprogress = ev => { if (ev.lengthComputable && ev.total > 2e6) busyProgress({ label: 'Loading ' + file.name, unit: 'MB', done: Math.round(ev.loaded / 1e6), total: Math.max(1, Math.round(ev.total / 1e6)) }); };
  let finished; const whenDone = new Promise(r => finished = r);   // resolves when this file is in (several files open one after another)
  rd.onerror = () => { busyState().hold--; $('#busy').hidden = true; busyRender(); toast('Could not open ' + file.name); finished(); };
  rd.onload = async () => { try { await readIt(); } finally { finished(); } };
  const readIt = async () => {
    const text = String(rd.result);
    traceMark('fileRead');
    let held = true;
    const done = () => { if (held) { held = false; busyState().hold--; } if (!streamState.running) { $('#busy').hidden = true; busyRender(); } };
    // (IGES needs a reader the engine's OpenCascade build does not include)
    if (!/ISO-10303-21/.test(text.slice(0, 2000))) { done(); toast(/\.(iges|igs)$/i.test(file.name) ? 'IGES files cannot be read yet: export STEP from the source program' : file.name + ' is not a STEP file'); return; }
    const fileId = uid();
    toast('Reading ' + file.name + '…');
    try {
      // the same file read before (any project): its solids come from the cache, no STEP parsing
      const key = await stepContentKey(text), hit = await cachedPayload(key);
      traceData('cache', hit?.brep?.length ? 'hit' : 'miss');
      let n;
      if (hit?.brep?.length) { busyProgress({ label: 'Loading ' + file.name + ' (read before)', done: 0, total: 0 }); n = await brepImportCached(fileId, hit.brep, hit.info, key); brepImportSTEP.info = hit.info || null; traceMark('engineImport'); }
      else {
        busyProgress({ label: 'Reading the STEP file (' + mb + ')', done: 0, total: 0 });
        n = await brepImportSTEP(fileId, text, key);   // (reading on several engines at once was measured on 4 cores: no gain, so one engine reads)
      }
      if (!n) { done(); toast('No solid bodies found in ' + file.name); return; }
      checkpoint();
      doc.files ||= {}; doc.files[fileId] = { name: file.name, text, src: key, ...(brepImportSTEP.info ? { info: brepImportSTEP.info } : {}) };
      const f = { id: uid(), type: 'import', name: file.name.replace(/\.(step|stp)$/i, ''), file: fileId };
      insertFeature(f); await doRegen(); done(); whenRebuilt().then(() => setView('fit'));   // fit once every part has its mesh
      const k = stepKind(brepImportSTEP.info);
      toast(`Imported ${n} bod${n === 1 ? 'y' : 'ies'} from ${file.name}` + (k ? `: ${k.text}. ${k.next}` : '') + (n > 300 ? ' Many parts: double-click the import step to leave out small parts or use coarse display.' : ''));
      if (brepImportSTEP.info?.checked) { traceMark('checked'); saveImportMeshes(fileId, key); } else checkImportLater(fileId, key);
      const first = [...result.bodies.keys()].find(id => String(result.bodies.get(id)?.feature).split(':')[0] === f.id);
      if (first) { selBody = first; updateScene(); setHint('Imported. Press M (or Modify › Move/Copy) to move or rotate it: drag the arrows and rings, or type exact values.'); }
    } catch (err) { done(); toast('Could not read ' + file.name + ': ' + occMsg(err)); }
  };
  rd.readAsText(file);
  return whenDone;
}
function deleteSelection() {
  if (selFeature) return deleteFeature(selFeature);
  if (selBody) {
    checkpoint();
    const f = { id: uid(), type: 'remove', name: 'Remove ' + bodyName(selBody), body: selBody };
    insertFeature(f); selFeature = null; selBody = null; scheduleRegen(0);
    toast('Body removed. The Remove step is in the timeline.');
    return;
  }
  toast('Select a body or a timeline step first');
}

// ---------- material & appearance (not in the timeline) ----------
function bodyTargetSelect(state) {
  const s = h('select', { id: 'mt-body' }, h('option', { value: '' }, 'All bodies (default)'), [...result.bodies.keys()].map(id => h('option', { value: id, selected: state.body === id }, bodyName(id))));
  s.addEventListener('change', () => { state.body = s.value || null; rerenderDialog(); });
  return row('Bodies', s, 'mt-body');
}
function openMaterialDialog() {
  const before = JSON.stringify({ m: doc.bodyMeta, d: doc.material });
  const st = { body: selBody };
  let changed = false;
  openPanelDialog({ title: 'Physical Material', icon: 'material', help: 'Material sets density for mass and the default color.',
    body: () => {
      const cur = st.body ? bodyMaterial(st.body) : doc.material;
      const list = h('div', { class: 'picklist', style: 'max-height:260px' });
      for (const [name, m] of Object.entries(MATERIALS)) {
        list.append(h('button', { class: 'mi', style: name === cur ? 'background:var(--hover)' : '', 'aria-pressed': String(name === cur), onclick: () => {
          if (!changed) { checkpoint(); changed = true; }
          if (st.body) { meta(st.body).material = name; delete meta(st.body).color; } else { doc.material = name; for (const k in doc.bodyMeta) { delete doc.bodyMeta[k].material; delete doc.bodyMeta[k].color; } }
          mpCache = null; updateScene(); renderBrowser(); renderInfo(); rerenderDialog(); persist();
        }, html: `<span class="swatch" style="background:${m.color};width:14px;height:14px"></span><span class="lab">${name}</span><span class="key">${m.density} g/cm³</span>` }));
      }
      return [section_('Apply to', bodyTargetSelect(st)), section_('Library', list)];
    },
    onOK: () => { },
    onCancel: () => { if (changed) { const b = JSON.parse(before); doc.bodyMeta = b.m; doc.material = b.d; history.undo.pop(); updateUndoButtons(); mpCache = null; updateScene(); renderBrowser(); renderInfo(); } },
  });
}
function openAppearanceDialog() {
  const before = JSON.stringify(doc.bodyMeta);
  const st = { body: selBody || [...result.bodies.keys()][0] || null };
  if (!st.body) { toast('There is no body to color yet'); return; }
  let changed = false;
  openPanelDialog({ title: 'Appearance', icon: 'appearance', help: 'Appearance changes color only. Mass still comes from the physical material.',
    body: () => {
      const s = h('select', { id: 'ap-body' }, [...result.bodies.keys()].map(id => h('option', { value: id, selected: st.body === id }, bodyName(id))));
      s.addEventListener('change', () => { st.body = s.value; rerenderDialog(); });
      const c = h('input', { type: 'color', id: 'ap-color', value: bodyColor(st.body), style: 'width:100%;height:32px;border:1px solid var(--line);border-radius:3px;background:var(--raised)' });
      c.addEventListener('input', () => { if (!changed) { checkpoint(); changed = true; } meta(st.body).color = c.value; updateScene(); renderBrowser(); persist(); });
      const sw = h('div', { style: 'display:flex;flex-wrap:wrap;gap:4px' }, ['#D24D3E', '#E58A2E', '#E8C547', '#4DA463', '#3F8FD6', '#7559C7', '#2F3640', '#F2F2EE'].map(col => h('button', { class: 'iconbtn', 'aria-label': 'Color ' + col, style: `background:${col};border:1px solid var(--line)`, onclick: () => { if (!changed) { checkpoint(); changed = true; } meta(st.body).color = col; updateScene(); renderBrowser(); rerenderDialog(); persist(); } })));
      return [section_('Body', row('Body', s, 'ap-body')), section_('Color', row('Custom', c, 'ap-color'), h('div', { class: 'row' }, h('span', { class: 'rl' }, 'Swatches'), sw),
        h('div', { class: 'row' }, h('span', { class: 'rl' }), h('button', { class: 'btn', onclick: () => { if (!changed) { checkpoint(); changed = true; } delete meta(st.body).color; updateScene(); renderBrowser(); rerenderDialog(); } }, 'Use material color')))];
    },
    onOK: () => { },
    onCancel: () => { if (changed) { doc.bodyMeta = JSON.parse(before); history.undo.pop(); updateUndoButtons(); updateScene(); renderBrowser(); } },
  });
}

// ---------- inspect ----------
function startMeasure() {
  if (measure) { closeDialog(false); return; }
  cancelPick();
  measure = { pts: [] };
  openPanelDialog({ title: 'Measure', icon: 'measure', cancelLabel: 'Close', help: 'Points snap to nearby corners.',
    body: () => {
      const [a, b] = measure?.pts || [];
      const kids = [h('p', { class: 'note' }, a && b ? 'Click again to start a new measurement.' : a ? 'Click the second point.' : 'Click the first point on the model.')];
      if (a && b) {
        const d = b.clone().sub(a);
        kids.push(h('dl', { class: 'stat' }, ...[['Distance', uLen(d.length())], ['ΔX', uLen(d.x)], ['ΔY', uLen(d.y)], ['ΔZ', uLen(d.z)],
          ['Point 1', `${fix(a.x, 2)}, ${fix(a.y, 2)}, ${fix(a.z, 2)}`], ['Point 2', `${fix(b.x, 2)}, ${fix(b.y, 2)}, ${fix(b.z, 2)}`]].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
      }
      return [section_('Result', ...kids), section_(null, h('button', { class: 'btn', onclick: () => { measure.pts = []; drawToolsOverlay(); rerenderDialog(); } }, 'Clear'))];
    },
    onCancel: () => { measure = null; drawToolsOverlay(); defaultHint(); renderRibbon(); },
  });
  defaultHint(); renderRibbon();
}
function openSectionDialog() {
  const prev = section ? { ...section } : null;
  if (!section) { const b = visibleBox(false); section = { axis: 'Z', offset: +fix(b.getCenter(new THREE.Vector3()).z, 1).replace(/,/g, ''), flip: false }; }
  section.hidden = false;
  const apply = () => { updateScene(); renderBrowser(); };
  openPanelDialog({ title: 'Section Analysis', icon: 'section', help: 'Cuts the view, not the model.',
    body: () => {
      const b = visibleBox(false), lo = b.min[section.axis.toLowerCase()], hi = b.max[section.axis.toLowerCase()];
      const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Section plane' });
      for (const [v, t] of [['X', 'YZ (X)'], ['Y', 'XZ (Y)'], ['Z', 'XY (Z)']]) seg.append(h('button', { type: 'button', 'aria-pressed': String(section.axis === v), onclick: () => { section.axis = v; const bb = visibleBox(false); section.offset = +((bb.min[v.toLowerCase()] + bb.max[v.toLowerCase()]) / 2).toFixed(1); apply(); rerenderDialog(); } }, t));
      const num = h('input', { type: 'number', id: 'sec-off', step: '0.5', value: String(section.offset), style: 'width:100%;height:28px;border:1px solid var(--line);border-radius:3px;background:var(--raised);padding:0 6px;font-family:var(--font-data)' });
      const rng = h('input', { type: 'range', id: 'sec-rng', min: String(Math.floor(lo - 1)), max: String(Math.ceil(hi + 1)), step: '0.5', value: String(section.offset), style: 'width:100%', 'aria-label': 'Section position' });
      num.addEventListener('input', () => { if (isFinite(+num.value)) { section.offset = +num.value; rng.value = num.value; apply(); } });
      rng.addEventListener('input', () => { section.offset = +rng.value; num.value = rng.value; apply(); });
      const fl = h('input', { type: 'checkbox', id: 'sec-flip', checked: section.flip });
      fl.addEventListener('change', () => { section.flip = fl.checked; apply(); });
      return [section_('Plane', h('div', { class: 'row' }, h('span', { class: 'rl' }, 'Cut along'), seg), row('Position (mm)', num, 'sec-off'), h('div', { class: 'row' }, h('span', { class: 'rl' }), rng),
        h('div', { class: 'row' }, h('span', { class: 'rl' }), h('label', { class: 'chk', for: 'sec-flip' }, fl, 'Flip side')))];
    },
    onOK: () => { apply(); renderRibbon(); },
    onCancel: () => { section = prev; apply(); renderRibbon(); },
  });
  apply();
}
function applySectionVisibility() { updateScene(); renderBrowser(); }
function toggleCOM() {
  if (showCOM) { showCOM = false; if (dlg?.custom?.title === 'Center of Mass') closeDialog(false); drawToolsOverlay(); renderRibbon(); return; }
  showCOM = true; drawToolsOverlay();
  openPanelDialog({ title: 'Center of Mass', icon: 'com', cancelLabel: 'Close', help: 'Uses each body\'s physical material.',
    body: () => { const mp = massProps(), c = mp.total.com; return [section_('Visible bodies', h('dl', { class: 'stat' }, ...[['X', uLen(c.x)], ['Y', uLen(c.y)], ['Z', uLen(c.z)], ['Mass', fix(mp.total.mass, 2) + ' g']].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])))]; },
    onCancel: () => { showCOM = false; drawToolsOverlay(); renderRibbon(); },
  });
}

// ---------- files ----------
let downloadsNS = null;
try { window.claude?.use?.('downloads')?.then(ns => { downloadsNS = ns; }).catch(() => { }); } catch (e) { }
async function saveFile(filename, data, mime = 'application/octet-stream') {
  if (downloadsNS) {
    try { await downloadsNS.save({ filename, data }); toast('Saved ' + filename); }
    catch (e) { toast(e?.code === 'declined' ? 'Save cancelled' : 'This view cannot save files (' + (e?.code || 'unavailable') + ')'); }
    return;
  }
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: mime }));
  const a = h('a', { href: url, download: filename }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast('Saved ' + filename);
}
const slug = () => (doc.name || 'design').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'design';
function saveProject() { saveFile(slug() + '.draftwork.json', JSON.stringify(doc, null, 2), 'application/json'); dirty = false; $('#dirty').hidden = true; }
function openExportDialog(only) {
  const ids = [...result.bodies.keys()];
  if (!ids.length) { toast('There is no body to export yet'); return; }
  const st = { pick: new Set(only || ids.filter(id => !bodyHidden(id))), separate: false, format: isBrep() ? 'step' : 'stl' };
  openPanelDialog({ title: 'Export', icon: 'exportstl', okLabel: 'Export', help: 'Files are packed in a .zip together with the project file.',
    body: () => {
      const list = h('div', { class: 'picklist' });
      for (const id of ids) {
        const cid = 'ex-' + id.replace(/[^a-z0-9]/gi, '_');
        const c = h('input', { type: 'checkbox', id: cid, checked: st.pick.has(id) });
        c.addEventListener('change', () => { c.checked ? st.pick.add(id) : st.pick.delete(id); });
        list.append(h('label', { class: 'chk', for: cid }, c, h('span', { class: 'swatch', style: `background:${bodyColor(id)}` }), bodyName(id)));
      }
      const sep = h('input', { type: 'checkbox', id: 'ex-sep', checked: st.separate });
      sep.addEventListener('change', () => { st.separate = sep.checked; });
      const fmtSel = h('select', { id: 'ex-fmt' }, h('option', { value: 'step', selected: st.format === 'step', disabled: !isBrep() }, 'STEP (exact solids, for CAD and CAM)'), h('option', { value: 'stl', selected: st.format === 'stl' }, 'STL (mesh, for 3D printing)'));
      fmtSel.addEventListener('change', () => { st.format = fmtSel.value; });
      return [section_('Format', row('Format', fmtSel, 'ex-fmt'), isBrep() ? null : h('p', { class: 'note' }, 'STEP needs the exact engine, which is not running.')), section_('Bodies', list),
        section_('Options', h('label', { class: 'chk', for: 'ex-sep' }, sep, 'One file per body'), h('p', { class: 'note' }, 'Units: millimeters.'))];
    },
    onOK: () => {
      const chosen = ids.filter(id => st.pick.has(id));
      if (!chosen.length) { toast('Choose at least one body'); return; }
      const niOf = id => { const b = result.bodies.get(id), g = b.shape ? brepGeomNI(b) : b.geom, m = bodyXf(id); return m === IDENT ? g : g.clone().applyMatrix4(m); };   // assembled position
      const fname = id => bodyName(id).replace(/[^a-z0-9]+/gi, '-') || 'body';
      (async () => {
        let files;
        if (st.format === 'step' && isBrep()) {
          const item = id => ({ shape: result.bodies.get(id).shape, name: bodyName(id), color: bodyColor(id), place: bodyXf(id) === IDENT ? null : xfParts(bodyXf(id)) });
          const solidIds = chosen.filter(id => result.bodies.get(id)?.shape); if (solidIds.length < chosen.length) toast('Mesh bodies are left out of STEP files; export them as STL');
          const groups = st.separate ? solidIds.map(id => [fname(id), [item(id)]]) : [[slug(), solidIds.map(item)]];
          files = [];
          for (const [n, items] of groups) files.push({ name: n + '.step', data: await brepSTEP(items) });
        } else {
          files = st.separate ? chosen.map(id => ({ name: fname(id) + '.stl', data: toBinarySTL(niOf(id), bodyName(id)) }))
            : [{ name: slug() + '.stl', data: toBinarySTL(mergeBodies(chosen.map(niOf)), doc.name) }];
        }
        files.push({ name: slug() + '.draftwork.json', data: JSON.stringify(doc, null, 2) });
        saveFile(slug() + '-' + st.format + '.zip', makeZip(files), 'application/zip');
      })().catch(err => toast('Export failed: ' + occMsg(err)));
    },
  });
}
// Build timelapse: hands the visible bodies (assembled, mm) to apps/timelapse, which films them going up from site to handover.
function makeTimelapse() {
  const ids = [...result.bodies.keys()].filter(id => !bodyHidden(id));
  if (!ids.length) { toast('There is no body to film yet'); return; }
  const bodies = [];
  for (const id of ids) {
    const b = result.bodies.get(id); let g = b.shape ? brepGeomNI(b) : b.geom; if (!g?.attributes?.position) continue;
    if (g.index) g = g.toNonIndexed();
    const m = bodyXf(id); if (m !== IDENT) g = g.clone().applyMatrix4(m);
    const f = featById(String(id).split(':')[0]);
    bodies.push({ name: bodyName(id), role: f?.role || null, color: doc.bodyMeta[id]?.color || null, pos: new Float32Array(g.attributes.position.array) });
  }
  if (!bodies.length) { toast('There is no body to film yet'); return; }
  const payload = { type: 'draftwork-timelapse', name: doc.name || 'Design', units: 'mm', up: prefs.up === 'Y' ? 'y' : 'z', bodies };
  const w = window.open('timelapse/index.html', 'draftwork-timelapse');
  if (!w) { toast('Allow pop-ups for Draftwork to open the timelapse'); return; }
  const onMsg = e => {
    if (e.source !== w || e.origin !== location.origin || e.data?.type !== 'timelapse-ready') return;
    removeEventListener('message', onMsg);
    w.postMessage(payload, location.origin, bodies.map(x => x.pos.buffer));
  };
  addEventListener('message', onMsg); setTimeout(() => removeEventListener('message', onMsg), 120000);
  toast(`Opening the build timelapse with ${bodies.length} bod${bodies.length === 1 ? 'y' : 'ies'}…`);
}
cmd('timelapse', 'Make Build Timelapse', 'motion', { run: () => makeTimelapse() });
function loadDoc(d, msg) {
  if (dlg) closeDialog(true, true);
  if (mode === 'sketch') exitSketch(true);
  cancelPick(); measure = null; section = null; showCOM = false;
  checkpoint(); doc = d; cache = []; selFeature = null; selBody = null; lastSketchId = null;
  afterDocReplace(); defaultHint(); renderRibbon(); setTimeout(() => setView('iso'), 80); if (msg) toast(msg);
}
$('#fileInput').addEventListener('change', e => { const files = [...(e.target.files || [])]; e.target.value = ''; openFiles(files); });

// ---------- sketch mode ----------
function enterSketch(id) {
  const sk = featById(id); if (!sk) return;
  if (dlg) closeDialog(true);
  cancelPick();
  mode = 'sketch'; sketchId = id; selFeature = id; selBody = null; selProfile = null; lineDraft = null; drag = null; gdraw = null; geoSel.clear(); geoHover = null; geoCache = null; activeTab = 'SKETCH';
  lastSketchId = id;
  renderRibbon(); renderPalette(); updateScene(); renderTimeline(); renderBrowser();
  lookAtMatrix(sketchMatrix(sk));
  setSketchTool('select');
}
function exitSketch(silent) {
  mode = 'model'; sketchId = null; drag = null; lineDraft = null; gdraw = null; geoSel.clear(); geoHover = null; selProfile = null; sketchTool = 'select';
  viewport.classList.remove('drawing', 'moving'); activeTab = 'SOLID';
  renderRibbon(); renderPalette(); defaultHint();
  if (!silent) { updateScene(); renderTimeline(); renderBrowser(); }
}
function finishSketch(silent) {
  const sk = featById(sketchId);
  const M = sk ? sketchMatrix(sk) : null;
  exitSketch(false);
  if (!sk) return;
  const used = doc.features.some(f => f.sketch === sk.id);
  if (!used && (sk.geo?.curves?.length || sk.profiles?.length)) { doc.sketchShown ||= {}; doc.sketchShown[sk.id] = true; }
  if (!silent && profCount(sk) && !used) toast('Sketch finished. Press E to extrude it.');
  else if (!silent && sk.geo?.curves.length && !profCount(sk)) toast('Sketch finished. It has no closed profile yet, so it cannot be extruded.');
  const n = new THREE.Vector3(0, 0, 1).transformDirection(M), view = camera.position.clone().sub(controls.target).normalize();
  if (!silent && Math.abs(n.dot(view)) > 0.97) setView('iso');
  scheduleRegen(0);
}
function setSketchTool(t) {
  sketchTool = t; if (t !== 'mirror' && t !== 'cpattern') skOp = null; lineDraft = null; drag = null; gdraw = null; trimHover = null; snapShow = null;
  viewport.classList.toggle('drawing', mode === 'sketch' && t !== 'select');
  renderRibbon(); defaultHint(); refreshOverlays();
}
function deleteProfile(id) {
  const sk = featById(sketchId); if (!sk) return;
  checkpoint();
  sk.profiles = sk.profiles.filter(p => p.id !== id);
  if (selProfile === id) selProfile = null;
  renderPalette(); refreshOverlays(); scheduleRegen(0);
}

// ---------- picking ----------
const raycaster = new THREE.Raycaster();
function ndcOf(e) { const r = renderer.domElement.getBoundingClientRect(); return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); }
function startPick(o) {
  if (measure) closeDialog(false);
  pick = o; pickHover = null;
  viewport.classList.add('picking');
  updateScene(); defaultHint();
}
function pickTip(e, text) {
  let t = $('#picktip');
  if (!text) { t?.remove(); return; }
  if (!t) { t = h('div', { id: 'picktip', class: 'picktip', role: 'status' }); document.body.append(t); }
  t.textContent = text; t.style.left = (e.clientX + 18) + 'px'; t.style.top = (e.clientY + 20) + 'px';
}
function cancelPick() {
  if (!pick) return;
  $('#picktip')?.remove();
  pick = null; pickHover = null; viewport.classList.remove('picking');
  updateScene(); defaultHint();
}
function completePick(c) {
  $('#picktip')?.remove();
  const p = pick; pick = null; pickHover = null;
  viewport.classList.remove('picking'); defaultHint();
  updateScene();
  p.then(c);
}
const snapHalf = v => Math.round(v * 2) / 2;
function pickAt(e) {
  raycaster.setFromCamera(ndcOf(e), camera);
  const targets = [];
  if (pick.planes) { originGroup.traverse(o => { if (o.isMesh && o.userData.pickable) targets.push(o); }); planesGroup.traverse(o => { if (o.isMesh && o.userData.pickable) targets.push(o); }); }
  if (pick.faces) for (const [id, s] of shownBodies) if (s.mesh.visible) targets.push(s.mesh);
  scene.updateMatrixWorld();
  let hits = raycaster.intersectObjects(targets, false);
  // A face beats a plane at (nearly) the same depth: origin planes often slice through parts.
  const firstBody = hits.find(x => x.object.userData.body);
  if (firstBody) hits = hits.filter(x => x.object.userData.body || (!PLANES[x.object.userData.plane] && x.distance < firstBody.distance - Math.max(0.05, firstBody.distance * 1e-3)));   // over a body its faces win over the translucent origin planes
  for (let hit of hits) {
    const ud = hit.object.userData;
    if (ud.plane) {
      const M = PLANES[ud.plane] ? planeMatrix(ud.plane, 0) : planeMatrixOf(ud.plane);
      const l = hit.point.clone().applyMatrix4(M.clone().invert());
      return { plane: ud.plane, offset: 0, flip: false, M, local: { x: snapHalf(l.x), y: snapHalf(l.y) }, label: PLANES[ud.plane] ? ud.plane + ' plane' : featById(ud.plane)?.name };
    }
    if (ud.body) {
      const fh = (() => { const s0 = shownBodies.get(ud.body); return s0?.rec.shape ? brepMeshOf(s0.rec).triFace[hit.faceIndex] : null; })();
      const tag = r => (r && !r.invalid ? { ...r, faceHash: fh } : r);
      // work in the body's as-modeled coordinates (its component may be moved by joints)
      hit = { ...hit, point: hit.point.clone().applyMatrix4(bodyXf(ud.body).clone().invert()) };
      const n = hit.face.normal.clone(), a = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
      const ax = a.indexOf(Math.max(...a));
      if (a[ax] < 0.999) {
        const s = shownBodies.get(ud.body);
        let nn = n.clone();
        if (s?.rec.shape) {
          const sig = brepSigMap(s.rec, 'face').get(brepMeshOf(s.rec).triFace[hit.faceIndex]);
          if (sig && sig.type !== 'PLANE') return { invalid: true, msg: 'Curved faces cannot hold a sketch. Pick a flat face or a plane.' };
          if (sig) { const sn = new THREE.Vector3(...sig.n); if (sn.lengthSq() > 0.5) nn = sn.dot(n) < 0 ? sn.negate() : sn; }
        }
        const frame = frameFromPoint(hit.point, nn);
        const M = planeMatrix(frame, 0, false);
        return tag({ plane: frame, offset: 0, flip: false, face: true, body: ud.body, M, local: { x: 0, y: 0 }, label: `Angled face of ${bodyName(ud.body)}` });
      }
      const p = hit.point; let base, offset, flip;
      if (ax === 2) { base = 'XY'; offset = p.z; flip = n.z < 0; }
      else if (ax === 1) { base = 'XZ'; offset = -p.y; flip = n.y > 0; }
      else { base = 'YZ'; offset = p.x; flip = n.x < 0; }
      offset = Math.round(offset * 1000) / 1000;
      const M = planeMatrix(base, offset, flip);
      const l = p.clone().applyMatrix4(M.clone().invert());
      return tag({ plane: base, offset, flip, face: true, body: ud.body, M, local: { x: snapHalf(l.x), y: snapHalf(l.y) }, label: `Face of ${bodyName(ud.body)} (${base} at ${fmt(offset)} mm${flip ? ', facing back' : ''})` });
    }
  }
  return null;
}
function bodyHit(e) {
  raycaster.setFromCamera(ndcOf(e), camera);
  const meshes = []; for (const [, s] of shownBodies) if (s.mesh.visible && (measure || passesFilter(s.rec))) meshes.push(s.mesh);
  const hit = raycaster.intersectObjects(meshes, false)[0];
  if (!hit) return null;
  // snap to the nearest corner of the triangle when close on screen
  const r = renderer.domElement.getBoundingClientRect();
  const pos = hit.object.geometry.attributes.position;
  let best = hit.point.clone(), bestD = 10;
  for (const k of [hit.face.a, hit.face.b, hit.face.c]) {
    const v = new THREE.Vector3().fromBufferAttribute(pos, k), s = v.clone().project(camera);
    const d = Math.hypot((s.x + 1) / 2 * r.width - (e.clientX - r.left), (1 - s.y) / 2 * r.height - (e.clientY - r.top));
    if (d < bestD) { bestD = d; best = v; }
  }
  return { point: best, body: hit.object.userData.body };
}

// ---------- viewport pointer handling ----------
let downAt = null;
viewport.addEventListener('pointerdown', e => { downAt = { x: e.clientX, y: e.clientY, b: e.button }; });
viewport.addEventListener('pointerdown', partDragStart, true);   // dragging a jointed part (assembly.js)
viewport.addEventListener('pointerup', e => {
  if (!downAt || downAt.b !== 0 || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) { downAt = null; return; }
  downAt = null;
  if (e.target.closest('.dim')) return;
  if (pick) {
    const c = pickAt(e);
    if (!c) return;
    if (c.invalid) { toast(c.msg); return; }
    completePick(c); return;
  }
  if (dwFacePick && dwFacePickAt(e)) return;
  if (jointEdit?.stage && jointPickAt(e)) return;
  if (cpick && constructPickAt(e)) return;
  if (combPickAt(e)) return;
  if (camPickAt(e)) return;
  if (simPickAt(e)) return;
  if (formPickAt(e)) return;
  const rf = regionDialogFeature();
  if (rf && toggleRegion(rf, regionAt(e, rf))) return;
  const ef = edgeDialogFeature();
  if (ef) { toggleRef(ef, FACE_PICK.has(ef.type) ? brepFaceHit(e) : brepEdgeHit(e)); return; }
  if (measure) {
    const hit = bodyHit(e); if (!hit) return;
    if (measure.pts.length >= 2) measure.pts = [];
    measure.pts.push(hit.point); drawToolsOverlay(); rerenderDialog(); return;
  }
  if (mode === 'model') {
    const hit = bodyHit(e);
    if (hit) { if (e.shiftKey || e.ctrlKey || e.metaKey) { multiSel.has(hit.body) ? multiSel.delete(hit.body) : multiSel.add(hit.body); if (selBody) multiSel.add(selBody); selBody = null; updateScene(); renderSelectionBar(); } else { multiSel.clear(); renderSelectionBar(); selectBody(hit.body); } }
    else if (selBody || selFeature) { selBody = null; selFeature = null; updateScene(); renderTimeline(); renderBrowser(); }
  }
});
let hoverRaf = 0;
viewport.addEventListener('pointermove', e => {
  if (hoverRaf) return;
  hoverRaf = requestAnimationFrame(() => {
    hoverRaf = 0;
    if (pick && !e.buttons) {
      const c = pickAt(e);
      pickHover = c && !c.invalid ? c : null;
      setHint(c ? (c.invalid ? 'This face cannot be used yet' : c.label) : pick.prompt + ' · Esc cancels');
      pickTip(e, c ? (c.invalid ? c.msg || 'Cannot use this' : c.label) : null);
      drawToolsOverlay();
    } else if (edgeDialogFeature() && !e.buttons) {
      const ef = edgeDialogFeature(), hit = FACE_PICK.has(ef.type) ? brepFaceHit(e) : brepEdgeHit(e);
      const nh = hit ? { body: hit.body, hash: hit.hash } : null;
      if (JSON.stringify(nh) !== JSON.stringify(edgeHover)) { edgeHover = nh; drawToolsOverlay(); }
    } else if (mode === 'sketch' && !e.buttons) sketchHover(e);
  });
});

// sketch input
function planeHit(e) {
  const sk = featById(sketchId); if (!sk) return null;
  const M = sketchMatrix(sk);
  raycaster.setFromCamera(ndcOf(e), camera);
  const n = new THREE.Vector3(0, 0, 1).transformDirection(M), o = new THREE.Vector3().setFromMatrixPosition(M);
  const p = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, o), p)) return null;
  p.applyMatrix4(M.clone().invert());
  const r = renderer.domElement.getBoundingClientRect();
  const mmPerPx = camera.position.distanceTo(controls.target) * 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / r.height;
  // Ctrl / Cmd held: no snapping or inference (temporary override)
  return { x: p.x, y: p.y, tol: mmPerPx * 8, noSnap: !!(e.ctrlKey || e.metaKey) };
}
const snap = v => sketchOpts.snap ? Math.round(v) : Math.round(v * 100) / 100;
function distToPoly(p, poly) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L));
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}
function pickProfile(sk, hit) {
  let best = null, bestArea = Infinity;
  const pt = new THREE.Vector2(hit.x, hit.y);
  const live = liveProfiles(sk);
  sk.profiles.forEach((pr, i) => {
    let poly; try { poly = profilePolygon(live[i]); } catch (e) { return; }
    const near = distToPoly(pt, poly) < hit.tol;
    if (near || polyContains(poly, pt)) { const a = near ? 0 : polyArea(poly); if (a < bestArea) { best = pr; bestArea = a; } }
  });
  return best;
}
function cancelModes(toSelect) {
  closeMenus(); cancelPick();
  if (measure) closeDialog(false);
  if (mode === 'sketch' && toSelect) setSketchTool('select');
}

// ---------- view cube ----------
const vcEl = $('#viewcube');
const vcRenderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
vcRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
vcEl.append(vcRenderer.domElement);
vcRenderer.domElement.setAttribute('role', 'img'); vcRenderer.domElement.setAttribute('aria-label', 'View cube. Click a face to look from that side.');
const vcScene = new THREE.Scene();
const vcCam = new THREE.OrthographicCamera(-1.75, 1.75, 1.75, -1.75, 0.1, 30);
const vcGeo = new THREE.BoxGeometry(1.5, 1.5, 1.5); vcGeo.rotateX(Math.PI / 2);
const VC_FACES = ['right', 'left', 'top', 'bottom', 'front', 'back'];
const vcMats = VC_FACES.map(() => new THREE.MeshBasicMaterial({ color: 0xffffff }));
const vcCube = new THREE.Mesh(vcGeo, vcMats); vcScene.add(vcCube);
const vcEdges = new THREE.LineSegments(new THREE.EdgesGeometry(vcGeo), new THREE.LineBasicMaterial({ color: 0x8a939c })); vcScene.add(vcEdges);
const vcTriad = new THREE.Group(); vcScene.add(vcTriad);
for (const [d, c] of [[[1, 0, 0], 0xd9534a], [[0, 1, 0], 0x3faa5b], [[0, 0, 1], 0x3d7be0]]) {
  const o = new THREE.Vector3(-0.78, -0.78, -0.78);
  vcTriad.add(line([o, o.clone().add(new THREE.Vector3(...d).multiplyScalar(1.95))], c));
}
let vcHover = -1;
function drawViewCubeFaces() {
  if (!colors.panel) return;
  VC_FACES.forEach((name, i) => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const g = cv.getContext('2d');
    g.fillStyle = '#' + colors.panel.getHexString(); g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#' + colors.line.getHexString(); g.lineWidth = 4; g.strokeRect(2, 2, 124, 124);
    g.fillStyle = '#' + colors.fg.getHexString(); g.font = '600 24px "IBM Plex Sans Condensed", "Arial Narrow", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(name.toUpperCase(), 64, 66);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    vcMats[i].map?.dispose(); vcMats[i].map = tex; vcMats[i].needsUpdate = true;
  });
  requestRender();
}
function renderViewCube() {
  const dir = camera.position.clone().sub(controls.target).normalize();
  vcCam.position.copy(dir.multiplyScalar(8)); vcCam.up.copy(camera.up); vcCam.lookAt(0, 0, 0);
  vcMats.forEach((m, i) => m.color.set(i === vcHover ? 0xbcd3fa : 0xffffff));
  vcRenderer.render(vcScene, vcCam);
}
new ResizeObserver(() => { const s = vcEl.clientWidth; vcRenderer.setSize(s, s); requestRender(); }).observe(vcEl);
function vcFaceAt(e) {
  const r = vcRenderer.domElement.getBoundingClientRect();
  const rc = new THREE.Raycaster(); rc.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), vcCam);
  const hit = rc.intersectObject(vcCube)[0];
  return hit ? hit.face.materialIndex : -1;
}
vcRenderer.domElement.addEventListener('pointermove', e => { const f = vcFaceAt(e); if (f !== vcHover) { vcHover = f; requestRender(); } });
vcRenderer.domElement.addEventListener('pointerleave', () => { vcHover = -1; requestRender(); });
vcRenderer.domElement.addEventListener('click', e => { const f = vcFaceAt(e); if (f >= 0) setView(VC_FACES[f]); });
$('#vcHome').innerHTML = icon('home');
$('#vcHome').addEventListener('click', () => setView('iso'));

// ---------- navigation bar ----------
function renderNavbar() {
  const nb = $('#navbar'); nb.replaceChildren();
  const b = (ic, label, fn, o = {}) => h('button', { class: 'nbtn' + (o.cls ? ' ' + o.cls : ''), title: label, 'aria-label': label, 'aria-pressed': o.pressed != null ? String(o.pressed) : null, onclick: fn, html: icon(ic) });
  const setNav = m => { navMode = m; controls.mouseButtons.LEFT = m === 'pan' ? THREE.MOUSE.PAN : m === 'zoom' ? THREE.MOUSE.DOLLY : THREE.MOUSE.ROTATE; renderNavbar(); };
  nb.append(b('orbit', 'Orbit', () => setNav('orbit'), { pressed: navMode === 'orbit' }), b('pan', 'Pan', () => setNav('pan'), { pressed: navMode === 'pan' }), b('zoom', 'Zoom', () => setNav('zoom'), { pressed: navMode === 'zoom' }),
    b('fit', 'Fit', () => setView('fit')), h('span', { class: 'nsep hide-narrow' }),
    b('lookat', 'Look At', () => {
      if (mode === 'sketch') return lookAtMatrix(sketchMatrix(featById(sketchId)));
      const f = selFeature && featById(selFeature);
      if (f?.type === 'sketch') return lookAtMatrix(sketchMatrix(f));
      if (f?.type === 'plane' && result.planes.has(f.id)) { const p = result.planes.get(f.id); return lookAtMatrix(planeMatrix(p.base, p.offset, p.flip)); }
      toast('Select a sketch or plane to look at');
    }, { cls: 'hide-narrow' }), h('span', { class: 'nsep' }));
  const disp = b('display', 'Display settings', e => {
    e.stopPropagation();
    openMenu(disp, [{ head: 'Visual style' }, ...[['shaded', 'Shaded'], ['edges', 'Shaded with visible edges'], ['wire', 'Wireframe']].map(([k, l]) => ({ label: l, icon: 'display', checked: visualStyle === k, action: () => { visualStyle = k; updateScene(); } })),
      '-', { label: 'Show origin', icon: 'axis', checked: !!doc.showOrigin, action: () => { doc.showOrigin = !doc.showOrigin; updateScene(); renderBrowser(); } }]);
  });
  disp.setAttribute('aria-haspopup', 'true');
  nb.append(disp, b('grid', 'Layout grid', () => { showGrid = !showGrid; updateScene(); renderNavbar(); }, { pressed: showGrid }));
}

// ---------- keyboard ----------
window.addEventListener('keydown', e => {
  const tag = e.target.tagName, typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === 's') { e.preventDefault(); saveProject(); toast('Recovery copy downloaded'); return; }
  if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); saveCmd(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && k === 'o' && !typing) { e.preventDefault(); $('#fileInput').click(); return; }
  if ((e.ctrlKey || e.metaKey) && !typing && systemKey(e, k)) { e.preventDefault(); return; }
  if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) { if (typing) return; e.preventDefault(); (k === 'y' || e.shiftKey) ? redo() : undo(); return; }
  if (e.key === 'Escape') {
    if ($('#menus').children.length) return closeMenus();
    if (!$('#modalBack').hidden) return closeModal();
    if (cancelConstructPick()) return;
    if (combMode) { toggleCombMode(); return; }
    if (winSel) { winSel = null; viewport.classList.remove('picking'); defaultHint(); return; }
    if (multiSel.size) { multiSel.clear(); updateScene(); renderSelectionBar(); return; }
    if (pick) return cancelPick();
    document.querySelectorAll('.dimedit').forEach(x => x.remove());
    if (lineDraft) { lineDraft = null; hudHide(); refreshOverlays(); defaultHint(); return; }
    if (gdraw) { window.removeEventListener('pointermove', onGeoMove); gdraw = null; hudHide(); refreshOverlays(); defaultHint(); return; }
    if (drag) { drag = null; refreshOverlays(); return; }
    if (mode === 'sketch' && sketchTool !== 'select') return setSketchTool('select');
    if (dlg) return closeDialog(false);
    if (mode === 'sketch' && (selProfile || geoSel.size)) { selProfile = null; geoSel.clear(); refreshOverlays(); renderPalette(); defaultHint(); return; }
    if (selBody || selFeature) { selBody = null; selFeature = null; updateScene(); renderTimeline(); renderBrowser(); }
    return;
  }
  if (e.key === 'Enter') {
    if (lineDraft) { e.preventDefault(); endLineChain(); return; }
    if (dlg && $('#modalBack').hidden && tag !== 'SELECT' && tag !== 'BUTTON' && tag !== 'TEXTAREA') {
      if (dlg.custom && !dlg.custom.onOK && !dlg.custom.okLabel) return;
      e.preventDefault(); closeDialog(true); return;
    }
  }
  if (typing || e.ctrlKey || e.metaKey || e.altKey || !$('#modalBack').hidden) return;
  if (k === 's' && !e.shiftKey) { e.preventDefault(); openToolbox(); return; }
  if (k === 's' && e.shiftKey) { e.preventDefault(); toast('Scripts and add-ins are not available in this version'); return; }
  if (workspace === 'simulation') { const m = { n: 'sim.study', e: 'sim.mesh', c: simKind(simStudy()) === 'thermal' ? 'sim.temp' : 'sim.fixed', l: 'sim.force', f: 'sim.force', h: 'sim.heat' }; if (m[k]) { e.preventDefault(); runCmd(m[k]); } return; }
  if (workspace === 'manufacture') return;
  if (mode === 'sketch') {
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (geoSel.size) deleteGeoSelection(); else if (selProfile) deleteProfile(selProfile); return; }
    // Fusion: L line, R rectangle, C circle, T trim, O offset, P project, X construction, D dimension, I measure
    const map = { l: 'k.line', r: 'k.rect2', c: 'k.circle', a: 'k.arc', p: 'k.project', d: 'k.dimension', x: 'k.construction', t: 'k.trim', o: 'k.offset', h: 'k.c.horizontal', i: 'measure', v: 'k.select' };
    if (map[k]) { runCmd(map[k]); return; }
    if (k === 'e') { runCmd('extrude'); return; }
    return;
  }
  if (e.shiftKey && k === 'j') { e.preventDefault(); runCmd('asbuilt'); return; }
  if (e.shiftKey && k === 'n') { e.preventDefault(); toggleComponentColors(); return; }
  if (k === 'v') { e.preventDefault(); toggleSelectionVisibility(); return; }
  if (k === '1') { e.preventDefault(); runCmd('window'); return; }
  if (k === '2' || k === '3') { e.preventDefault(); runCmd('window'); toast((k === '2' ? 'Freeform' : 'Paint') + ' selection is not available yet; using window selection'); return; }
  // sketch tools from the model start a sketch: pick a plane, then draw
  const sk = { l: 'line', r: 'rect2', c: 'circle' };
  if (sk[k] && workspace === 'design') { e.preventDefault(); pendingSketchTool = sk[k]; startCreateSketch(); return; }
  const map = { e: 'extrude', h: 'hole', m: 'move', i: 'measure', a: 'appearance', q: 'presspull', f: 'fillet', j: 'joint', d: 'k.dimension', x: null };
  if (map[k]) { e.preventDefault(); if (k === 'd') { toast('Sketch Dimension works inside a sketch'); return; } runCmd(map[k]); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); }
});

// ---------- chrome wiring ----------
$('#abFile').innerHTML = icon('file') + icon('caret'); $('#abFile').addEventListener('click', e => { e.stopPropagation(); openFileMenu(); });
$('#abUndo').innerHTML = icon('undo'); $('#abUndo').addEventListener('click', undo);
$('#abRedo').innerHTML = icon('redo'); $('#abRedo').addEventListener('click', redo);
$('#abHelp').innerHTML = icon('help'); $('#abHelp').addEventListener('click', openHelpModal);
$('#wsBtn').insertAdjacentHTML('beforeend', icon('caret')); $('#wsBtn').addEventListener('click', e => { e.stopPropagation(); openWorkspaceMenu(); });
$('#bMin').addEventListener('click', () => { const b = $('#browser'); b.classList.toggle('min'); $('#bMin').setAttribute('aria-expanded', String(!b.classList.contains('min'))); $('#bMin').textContent = b.classList.contains('min') ? '+' : '–'; });
for (const [id, ic, fn] of [['#tlStart', 'start', () => setRollback(-1)], ['#tlPrev', 'prev', () => stepMarker(-1)], ['#tlNext', 'next', () => stepMarker(1)], ['#tlEnd', 'end', () => setRollback(null)]]) { $(id).innerHTML = icon(ic); $(id).addEventListener('click', fn); }
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => readTheme());
new MutationObserver(() => readTheme()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
document.fonts?.ready?.then(() => drawViewCubeFaces());
if (window.innerWidth < 820) { $('#browser').classList.add('min'); $('#bMin').textContent = '+'; $('#bMin').setAttribute('aria-expanded', 'false'); }

// ---------- exact geometry engine ----------
function setEngineBadge() {
  const b = $('#engineBadge');
  const txt = { loading: 'Loading exact engine…', ready: 'Exact engine', failed: 'Mesh engine' }[engineState];
  b.className = 'engine ' + engineState; b.innerHTML = '<span class="dot"></span><span class="et">' + txt + '</span>';
  b.title = engineState === 'ready' ? 'OpenCascade B-rep kernel: exact solids, fillets, chamfers, shells, STEP export. ' + (engineMode === 'worker' ? 'Runs in the background, so long rebuilds do not pause the interface.' : 'Runs on the page (this browser would not start a background worker).')
    : engineState === 'loading' ? 'Downloading the OpenCascade kernel. You can keep working meanwhile.' : 'The exact engine could not start (' + engineMsg + '). Modeling continues with the mesh engine; fillet, chamfer, shell and STEP are unavailable.';
}
$('#engineBadge').addEventListener('click', () => toast($('#engineBadge').title));
async function loadEngine() {
  engineState = 'loading'; setEngineBadge();
  try {
    if (typeof WebAssembly !== 'object') throw new Error('WebAssembly is not available');
    await startEngine();
    traceMark('engineReady');
    engine = 'brep'; engineState = 'ready'; cache = []; mpCache = null;
    setEngineBadge(); scheduleRegen(0);
  } catch (e) {
    console.warn('Exact engine unavailable:', e);
    engine = 'mesh'; engineState = 'failed'; engineMsg = (e && e.message) || String(e);
    setEngineBadge(); scheduleRegen(0);
  }
}

// ---------- boot ----------
function start(data) {
  doc = upgradeDoc(data?.doc) || loadStored() || sampleDoc();
  if (doc.features.some(f => f.type === 'import')) traceStart('reopen', 0);   // a design with imports: time its reopening from page start
  setInterval(busyRender, 250);   // elapsed time and counts in the busy indicator
  payloadsReady = Promise.resolve().then(() => hydrateDoc(doc)).then(() => { try { drawToolsOverlay(); requestRender(); } catch (e) { } });   // file contents and drawing views saved outside the document
  $('#docTitle').textContent = doc.name;
  readTheme(); updateUndoButtons(); renderRibbon(); renderNavbar(); renderBrowser(); renderTimeline(); defaultHint();
  $('#tlInfo').textContent = 'Building…';
  setTimeout(() => { doRegen(); setView('iso', true); setTimeout(loadEngine, 50); }, 30);
}
try { window.claude?.hot?.snapshot?.(() => ({ doc })); } catch (e) { }
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data ?? {});
// test hook (local development only)
if (location.hostname === 'localhost') window.__dw = {
  screen: (x, y, z) => { const v = new THREE.Vector3(x, y, z).project(camera), r = renderer.domElement.getBoundingClientRect(); return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }; },
  sketchScreen: (x, y) => { const v = new THREE.Vector3(x, y, 0).applyMatrix4(sketchMatrix(featById(sketchId))).project(camera), r = renderer.domElement.getBoundingClientRect(); return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }; },
  doc: () => JSON.parse(JSON.stringify(doc)),
  helpers: () => enginePool.helpers.length,
  // the first shown body a ray meets (to check that an opening goes all the way through)
  rayHit: (o, d) => { const rc = new THREE.Raycaster(new THREE.Vector3(...o), new THREE.Vector3(...d).normalize()); scene.updateMatrixWorld(); const ms = [...shownBodies].filter(([, s]) => s.mesh.visible).map(([id, s]) => (s.mesh.userData.bid = id, s.mesh)); const h = rc.intersectObjects(ms, false)[0]; return h ? { id: h.object.userData.bid, dist: Math.round(h.distance * 10) / 10 } : null; },
  bbox: () => { const b = new THREE.Box3(); for (const [, s] of shownBodies) if (s.mesh.visible) b.expandByObject(s.mesh); return [b.min.toArray().map(Math.round), b.max.toArray().map(Math.round)]; },
  importTrace: () => JSON.parse(JSON.stringify({ kind: importTrace.kind, marks: importTrace.marks, data: importTrace.data })),
  meshCacheInfo: () => { const k = [...payloadMap().keys()].find(x => x.startsWith('stepmesh1:')), v = k && payloadMap().get(k); return k ? { parts: v.meshes.length, saved: v.meshes.filter(Boolean).length } : null; },
  engineTimings: () => engineCall('timings', {}),
  sigsMissing: () => [...result.bodies].filter(([, b]) => b.shape && !shapeData.get(b.shape)?.p?.fsig).map(([id, b]) => [id, b.feature, !!shapeData.get(b.shape), b.shape]),
  gizmo: () => GZ.group?.visible ? { pos: GZ.group.position.toArray(), size: GZ.size } : null,
  gizmoHit: (x, y) => { raycaster.setFromCamera(ndcOf({ clientX: x, clientY: y }), camera); scene.updateMatrixWorld(); const h = GZ.group ? raycaster.intersectObjects(GZ.group.children, false)[0] : null; return { f: !!GZ.f, vis: GZ.group?.visible, hit: h?.object.userData.gz || null, n: GZ.group?.children.length }; },
  bodyCenter: ids => bodiesCenter(ids || [...result.bodies.keys()]),
  hint: () => $('#hint').textContent,
  pickData: () => [...result.bodies.values()].filter(b => shapeData.get(b.shape)?.p.fsig).length,
  engineTimings: () => engineCall('timings').then(t => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v)]))),
  sizes: () => ({ doc: JSON.stringify(doc).length, lean: leanJSON(doc).length, undoLast: history.undo.at(-1)?.length || 0, undoTotal: history.undo.reduce((a, x) => a + x.length, 0), stored: (localStorage.getItem(STORE_KEY) || '').length }),
  engine: () => engineMode,
  sheetPt: (X, Y) => { const r = sheetSvg.getBoundingClientRect(); return { x: r.left + (X - dwCam.x) / dwCam.w * r.width, y: r.top + (Y - dwCam.y) / dwCam.h * r.height }; },
  sheet: (kind, x, y) => { const v = dw()?.views.find(w => w.kind === kind); if (!v) return null; const P = viewXf(v).toSheet([x, y]), r = sheetSvg.getBoundingClientRect(); return { x: r.left + (P[0] - dwCam.x) / dwCam.w * r.width, y: r.top + (P[1] - dwCam.y) / dwCam.h * r.height }; },
  viewPt: (kind, x, y) => { const v = dw()?.views.find(w => w.kind === kind); if (!v) return null; const S = viewXf(v).toSheet([x, y]), r = sheetSvg.getBoundingClientRect(); return { x: r.left + (S[0] - dwCam.x) / dwCam.w * r.width, y: r.top + (S[1] - dwCam.y) / dwCam.h * r.height }; },
  dwChecks: () => drawingChecks().map(f => f.level + ': ' + f.msg),
  dwSel: () => dwSel,
  dwInfo: () => dw() && { size: sheetSize(), sheet: dw().sheet, projection: dw().projection || 'third', scale: dw().scale, source: doc.drawing.source || null, orient: !!doc.drawing.orient, title: dw().title, tb: [...sheetSvg.querySelectorAll('[data-tag^="tb:"]')].map(e => e.getAttribute('data-tag') + '=' + (e.textContent || '')).filter(x => !x.endsWith('=')), views: Object.fromEntries(dw().views.filter(v => dwData[vk(v)]).map(v => { const d = dwData[vk(v)], [x, y] = viewPos(v); return [v.kind, { x, y, w: d.w, h: d.h, bw: brokenWidth(v, d), brk: v.brk || null, label: v.label || null, cx: d.cx, cy: d.cy, dir: v.dir || null, circles: d.circles.map(c => [+c.c[0].toFixed(3), +c.c[1].toFixed(3), +c.r.toFixed(3), c.full ? 1 : 0]) }]; })), stale: dwStaleState, revs: doc.drawing.revs || [], flags: dw().dims.filter(m => m.flag).map(m => m.kind + ':' + m.flag.kind), explode: doc.drawing.explode || 0, symbols: (dw().symbols || []).map(x => x.type) },
  drawing: () => dw() && { sheets: dwSheets().map(x => x.name), axes: Object.fromEntries(dw().views.map(v => [v.kind, dwData[vk(v)]?.axes?.length || 0])), balloons: (dw().balloons || []).length, notes: (dw().notes || []).length, labels: dw().dims.map(m => dwDimLabel(m)), views: dw().views.map(v => v.kind + ':' + (dwData[vk(v)]?.vis.length || 0) + '/' + (dwData[vk(v)]?.hid.length || 0) + (v.kind === 'section' ? '/cut' + (dwData[vk(v)]?.cut.length || 0) : '')), centerMarks: sheetSvg.querySelectorAll('path[stroke-dasharray="4 1 0.6 1"]').length, hatches: sheetSvg.querySelectorAll('path[fill="url(#hatch45)"]').length, dims: dw().dims.map(m => m.kind + ':' + fmtDim(dimValue(m))), scale: dw().scale, size: sheetSize(), boxes: dw().views.filter(v => dwData[vk(v)]).map(v => { const X = viewXf(v), d = dwData[vk(v)]; return [X.x - X.s * d.w / 2, X.y - X.s * d.h / 2, X.x + X.s * d.w / 2, X.y + X.s * d.h / 2]; }), texts: [...sheetSvg.querySelectorAll('text')].map(t => t.textContent) },
  setDoc: d => { checkpoint(); doc = upgradeDoc(d); afterDocReplace(); },
  origin: () => ({ visible: originGroup.visible, show: doc.showOrigin, items: originGroup.children.map(o => (o.isMesh ? 'mesh:' : '') + (o.userData.plane || o.type) + (o.userData.pickable ? '*' : '')) }),
  refRaw: (x, y) => refHoverAt({ clientX: x, clientY: y }, true),
  refAt: (x, y) => { const r = refHoverAt({ clientX: x, clientY: y }); return r && { body: r.body, list: r.list.map(c => c.type + ':' + Math.round(c.d)) }; },
  refs: () => refHover ? { body: refHover.body, idx: refHover.idx, list: refHover.list.map(c => ({ type: c.type, d: Math.round(c.d * 10) / 10, p: c.p })) } : null,
  assembly: () => ({ comps: comps().map(c => ({ name: c.name, bodies: c.bodies.length, moved: compXf.has(c.id) && !compXf.get(c.id).equals(IDENT) })), joints: joints().map(j => j.name + ':' + (jointStatus.get(j.id)?.state || '?')), xf: Object.fromEntries([...compXf].map(([k, m]) => [compById(k)?.name, m.elements.map(v => Math.round(v * 1e4) / 1e4)])) }),
  props: () => [...result.bodies].map(([id, b]) => { const pr = b.shape ? brepProps(b) : {}; return { id, surface: !!pr.surface, area: Math.round(pr.area * 1e4) / 1e4, volume: Math.round(pr.volume * 1e4) / 1e4 }; }),
  meshes: () => [...result.bodies].filter(([, b]) => b.mesh).map(([id, b]) => ({ id, tris: b.stats.tris, closed: b.stats.closed, volume: Math.round(Math.abs(b.stats.volume) * 1e4) / 1e4, groups: b.groupCount })),
  inspect: () => ({ combMode, combEdges: combEdges.length, multi: multiSel.size, winSel: !!winSel }),
  cam: () => { const st = camSetup(); return st && { setups: cam().setups.length, ops: st.ops.map(o => { const r = camCache.get(o.id)?.res; return { type: o.type, name: o.name, moves: r?.moves.length || 0, warn: r?.warn || null, minutes: r?.stats?.minutes || 0, floors: (o.floors || []).length, holes: (o.holes || []).length }; }), sim: camSim && { at: camSim.at, total: camSim.moves.length, ...compareStock(camSim.ctx.G, camSim.S, 0.02) } }; },
  simAt: (x, y) => { if (!camSim) return null; const G = camSim.ctx.G, k = Math.round((y - G.y0) / G.g) * G.nx + Math.round((x - G.x0) / G.g); return [camSim.S[k], G.H[k]]; },
  camDbg: () => { const st = camSetup(), o = st.ops.find(x => x.type === 'pocket'), r = camCache.get(o.id)?.res, m = r.moves.filter(q => q[0] !== 0); return { n: m.length, zmin: Math.min(...m.map(q => q[3])), x: [Math.min(...m.map(q => q[1])), Math.max(...m.map(q => q[1]))], y: [Math.min(...m.map(q => q[2])), Math.max(...m.map(q => q[2]))], floors: floorsOf(o, camContext(st)), ops: camSim?.ops.map(q => q.name + ':' + q.moves.length), seq: camSim && [...new Set(camSim.moves.map(q => q[4]))] }; },
  print: () => printCache && { layers: printCache.sl.layers.length, minutes: printCache.stats.minutes, grams: printCache.stats.grams, size: printCache.size, shown: printGroup.children.length },
  view: name => setView(name, true),
  run: id => runCmd(id),
  camera: () => ({ near: camera.near, far: camera.far, dist: camera.position.distanceTo(controls.target), up: camera.up.toArray().map(v => Math.round(v * 1000) / 1000), dir: camera.position.clone().sub(controls.target).normalize().toArray().map(v => Math.round(v * 1000) / 1000), grid: gridGroup.rotation.x, theme: document.documentElement.getAttribute('data-theme'), ws: workspace, drawingBodies: doc.drawing?.bodies || null, jobs: jobs.map(j => j.label + (j.end ? ':done' : ':run')) }),
  edit: id => editFeature(id),
  mark: () => checkpoint(),
  tabs: () => ({ active: tabIdx, list: tabs.map((t, i) => { const d = i === tabIdx ? doc : t.doc; return { name: d.name, type: d.meta?.type || 'hybrid', id: d.meta?.id || null, version: d.meta?.version || 0, pn: d.meta?.partNumber || null, features: d.features.length, dirty: i === tabIdx ? dirty : !!t.dirty }; }) }),
  lib: async () => ({ projects: (await libProjects()).map(p => ({ name: p.name, folders: p.folders.map(f => f.name) })), designs: (await libAll('designs')).map(d => ({ name: d.name, type: d.type, version: d.version, pn: d.partNumber, folder: d.folder })) }),
  simSample: (x, y, z, f) => simRes ? sampleNodal(simRes.M, simRes[f || 'vmN'], [x, y, z]) : null,
  simBC: () => { const st = simStudy(), M = simRes?.M; if (!st || !M) return null; const surf = surfaceNodes(M); return [...st.constraints, ...st.loads].filter(b => b.faces?.length).map(b => { const r = nodesOnFaces(M, surf, b.faces); return { type: b.type, area: r.area, nodes: r.nodes.length, hs: M.grid.hs }; }); },
  simInfo: () => ({ study: !!simStudy(), bcs: simStudy() && [...simStudy().constraints, ...simStudy().loads].map(b => b.type + ':' + b.faces.length), kind: simStudy() && simKind(simStudy()), studies: sim().studies.length, tab: activeTab, anim: !!simAnimId, res: simRes && (simRes.kind === 'buckling' ? { kind: 'buckling', factors: simRes.factors, applied: simRes.applied, vmax: simRes.vmax, ne: simRes.M.ne, it: simRes.iterations, warn: simRes.warn } : simRes.kind === 'thermalstress' ? { kind: 'thermalstress', vmax: simRes.vmax, dmax: simRes.dmax, sfmin: simRes.sfmin, tmax: simRes.tmax, tmin: simRes.tmin, reaction: simRes.R.reaction, ne: simRes.M.ne, converged: simRes.R.converged, warn: simRes.warn } : simRes.kind === 'modal' ? { kind: 'modal', freqs: simRes.freqs, part: simRes.participation, rigid: simRes.rigid, ne: simRes.M.ne, it: simRes.iterations, mass: simRes.mass, warn: simRes.warn } : simRes.kind === 'thermal' ? { kind: 'thermal', tmax: simRes.tmax, tmin: simRes.tmin, fmax: simRes.fmax, heatIn: simRes.heatIn, heatOut: simRes.heatOut, heatFixed: simRes.heatFixed, ne: simRes.M.ne, it: simRes.RT.iterations, converged: simRes.RT.converged, warn: simRes.warn } : { kind: 'static', vmax: simRes.vmax, dmax: simRes.dmax, sfmin: simRes.sfmin, reaction: simRes.R.reaction, ne: simRes.M.ne, it: simRes.R.iterations, converged: simRes.R.converged, warn: simRes.warn }) }),
  regen: () => doRegen(),
  rebuild: async () => { if (isBrep()) await engineReset(); else cache = []; await doRegen(); },
  curveScreen: i => { const sk = featById(sketchId), c = sk.geo.curves[i]; const pts = curvePts(sk, c, id => geoPos(sk, id), cc => geoRadius(sk, cc)); const m = pts[Math.floor(pts.length / 2)], m2 = pts.length === 2 ? [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2] : m; return window.__dw.sketchScreen(m2[0], m2[1]); },
  geo: () => { const sk = featById(sketchId); const st = sk && geoState(sk); return st ? { dof: st.analysis.dof, ok: !!st.solved?.ok, loops: st.loops.profiles.length, regions: st.regions.length, filled: st.regions.filter(r => r.filled).length, sel: [...geoSel] } : null; },
  state: () => ({ mode, sketchTool, features: doc.features.map(f => f.type + ':' + statusOf(f.id).state + (statusOf(f.id).msg ? '(' + statusOf(f.id).msg + ')' : '') + (statusOf(f.id).warn ? '[warn: ' + statusOf(f.id).warn + ']' : '')), bodies: [...result.bodies.keys()].map(id => bodyName(id) + '=' + fix(massProps().bodies.find(b => b.id === id)?.volume || 0, 0)) }),
};
