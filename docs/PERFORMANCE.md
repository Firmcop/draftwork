# Performance: findings and measurements

## Where import time goes

Opening a STEP file runs these stages, in order:

1. **Reading the file** (OpenCascade's STEP reader, in the engine worker). This is the largest single cost and
   cannot be split up; it runs once per file, after which the solids are cached in the engine's own format.
2. **Building the timeline** (fast: the import step only places the solids).
3. **Display meshes** for every body, plus mass properties.
4. **Picking data** (face/edge signatures) for clicking faces and edges.
5. **Geometry check** of each solid (and repair where possible).

Before v0.48 the page waited for stages 1–3 for *all* bodies before showing any, and stage 5 ran inside stage 1.

## What changed (v0.43–v0.48)

| Change | Effect |
|---|---|
| Parts appear right after reading; meshes stream in batches | the model is visible and usable seconds earlier on large files |
| Helper engines on spare cores (browser: cores − 2, Windows app: cores − 1, up to 6) | meshing and picking data run in parallel |
| Display tolerance from the model's size (1/20000 of it) | small parts of a large model are meshed several times faster; exact geometry unchanged |
| Geometry check and picking data after the view is complete | they no longer delay the first view |
| Compiled engine kept between launches | STEP reading about 2× faster from the second launch |
| Parsed solids and inserted designs cached | reopening and re-inserting skip reading/rebuilding |
| Runs of holes and cuts as one boolean | 96 holes: 8.4 s → 0.6 s |

## Measurements (test machine: 2 cores, software graphics)

300-part STEP file (12 MB: plates with holes, bolts, filleted brackets):

| | v0.47 | v0.48 |
|---|---|---|
| First parts on screen | 6.6 s | 4.2–4.4 s |
| All parts shown | 7.3–7.6 s | about 6.9 s |

Reading the file takes about 4.2 s of that on this machine and is now the dominant cost; on a real PC with a graphics
card and more cores the remaining stages shrink further (they run on the helper engines and the GPU).

Fusion 360 is a native program using all cores for every stage, including reading the file; Draftwork's engine is
OpenCascade compiled to WebAssembly, so reading a large STEP file is the stage where the gap remains.

## v0.49: STEP import benchmark (before → after)

Procedure: `npm run bench:import` (`tests/bench/make-fixtures.mjs`, then `tests/bench/bench-import.mjs --trials 3`).
The built app in Chromium (software graphics, 2 cores, no helper engines); same machine, build mode and procedure
before and after. Medians of 3 trials (ranges in `tests/bench` output); ms from file selection (reopen: from page
start). *First frame*: a frame drawn with the model. *Edit-ready*: every part drawn and selectable (picking data in),
so a wall can be clicked for a sketch and cut.

**container20.step** (Draftwork's 20 ft container, 19 solids, 1.8 MB):

| Workflow | First frame | Edit-ready |
|---|---|---|
| Cold upload (fresh profile, nothing cached) | 1781 → 1948 (ranges overlap: unchanged) | 2576 → 2590 (unchanged) |
| Same file again (new design) | 581 → 328 | 1094 → 751 |
| Reopen the project | 1374 → 1403 (unchanged) | 1569 → 1599 (unchanged) |
| Insert into a populated project (19 parts) | 649 → 348 | 1936 → 687 |

**parts300.step** (300 parts, 12 MB):

| Workflow | First frame | Edit-ready |
|---|---|---|
| Cold upload | 4389 → 4706 (ranges overlap) | 9866 → 8773 |
| Same file again | 2583 → 539 | 7468 → 4464 |
| Reopen | 1491 → 1404 | 5483 → 5054 |
| Insert into a populated project | 2514 → 352 | 9192 → 6035 |

Cold phases (after; engine worker): parse 1079 ms, transfer to exact B-Rep 2512 ms, serialization 152 ms; then
meshes 2.5 s and picking data 2.0 s (300 parts). For the container: parse 375 ms, transfer 616 ms.

### What the measurements showed, and the changes

1. **Re-reading files already read** (repeat import, insert of a file used before): the cache was keyed by a random
   per-import id, so every upload parsed the STEP again (2.2 s for 300 parts even warm). Now keyed by the file's
   SHA-256, length and importer/kernel version (`step:` payloads); the checked/repaired solids are cached too, so the
   geometry check is not repeated.
2. **Inserting rebuilt the whole project**: a new import cleared the engine's timeline cache, so every existing part
   was rebuilt and re-meshed (19 → 38 meshes for the container insert). Now only steps from the import that changed
   are rebuilt.
3. **Picking data one body at a time, behind the geometry check**: 300 engine round trips after the meshes, queued
   behind the check (1.0 s for the container, 3.6 s for 300 parts between "all drawn" and "selectable"). Now in
   batches of 48 right after the meshes; the check runs after the model is selectable.

Not changed: the cold STEP parse and B-Rep transfer (OpenCascade's reader, in the worker). It is now the largest
cold cost; replacing it would mean a different kernel, which the measurements do not justify yet.

## v0.50: faster uploads of part-heavy files

Ideas taken from how SketchUp, Fusion 360 and Rhino handle large imports; each was measured before it was kept.

### Kept

1. **Identical parts are read once** (like component definitions in SketchUp/Rhino blocks). After a STEP read, parts
   with the same face/edge counts and size are compared: either OpenCascade reports them as the same shape at another
   location, or every vertex matches at one fixed offset. The first part is meshed and its picking data computed; the
   copies reuse both, moved into place. Copies stay ordinary bodies (each can be moved, cut or edited on its own).
2. **Import options** in the Import dialog (like Fusion's and Rhino's import settings):
   - *Leave out parts smaller than* (mm): skips fasteners and small hardware; the dialog says how many were left out.
   - *Display quality* Coarse / Normal / Fine: coarse uses 3× the meshing tolerance; geometry stays exact.
3. **No 25 MB limit**: files up to 400 MB are read (a note above 50 MB); above 300 parts a note points to the options.
4. **The engine warms up** its STEP reader 2.5 s after start, so the first upload does not pay for loading it
   (about −0.45 s on 300 parts).

### Measured and dropped

- **A native converter in the Windows app** (OpenCascade 7.6 and 7.8 compiled natively): 300 parts took parse
  0.8–2.0 s + transfer 1.5–1.6 s, the same as the warm wasm engine. It adds an install step for no gain.
- **Reading one file on several engines at once** (each helper reads a share of the top-level parts): on 4 cores the
  parse is repeated on every engine, so the total did not drop (1000 parts: 6.66 s one engine, 6.54 s three).
  Helpers still mesh unrelated parts of normal imports.

### Before → after (ms, medians)

Test machine (2 cores, software graphics), edit-ready:

| File | Cold upload | Same file again | Reopen | Insert into a project |
|---|---|---|---|---|
| 300 parts | 8773 → 4700 | 4464 → 830 | 5054 → 1600 | 6035 → 870 |
| 1000 parts (35 MB) | 19300 → 9800 | — | — | — |

4-core runner (GitHub Actions, one engine), after: container 1457 / 582 / 1006 / 631;
300 parts 2758 / 499 / 1018 / 518; 1000 parts 6664 / 1293 / 1746 / 1389.

What remains in a cold upload is OpenCascade's STEP parse and transfer (1000 parts: 1.6 s + 3.2 s on 4 cores).
The next step is to show a light preview of the file while that runs (idea 2 in the roadmap).

## v0.51: a real 40 ft container (SolidWorks STEP, 21.6 MB, 219 parts)

Measured on the 2-core test machine, edit-ready (every part drawn and selectable), medians of 3:

| Workflow | v0.50 | v0.51 |
|---|---|---|
| First upload | 33.8 s | 20.9 s |
| Same file again | 25.8 s | 2.5 s |
| Reopen the project | 24.2 s | 2.8 s |
| Insert into a populated project | 24.7 s | 2.2 s |

What the file showed:

1. **replicad lists faces and edges quadratically**: `shape.faces` / `shape.edges` drop duplicates by comparing each
   item with every earlier one (`IsSame`). Parts with thousands of edges made this 7.2 s for the file. Draftwork
   now replaces both getters with a hash-bucket version (same items, same order): 0.16 s.
2. **Finding identical parts** used those lists and replicad's optimal bounding box (8.2 s). It now groups by plain
   topology counts and the vertices' extent: 0.3 s, and finds 111 copies.
3. **Meshes and picking data are kept with the cached solids** (`stepmesh1:` payloads, one entry per distinct part,
   with the display tolerance it was made at). Reopening or importing the file again places them instead of meshing
   (6.8 s) and computing picking data and mass properties (8.5 s). A changed display quality or model tolerance
   rebuilds the affected parts.

Still in a first upload: OpenCascade's STEP transfer (6.4 s), mass properties of each distinct part (4.2 s), picking
data (4.4 s) and meshing (2.3 s).
