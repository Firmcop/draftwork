// End-to-end: File › Open files (Ctrl+O) and drag and drop take every type Draftwork reads, several at once: a STEP
// assembly, an STL mesh, a DXF drawn with blocks (as a sketch with its real coordinates), an SVG and a picture.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { loadKernels } from './load-kernels.mjs';

let failed = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) failed++; };
const K = await loadKernels({ exact: true }), RC = K.getRC();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-open-'));
const put = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, data); return f; };
const step = put('two parts.step', Buffer.from(await K.brepSTEP([{ shape: RC.makeBaseBox(20, 20, 10), name: 'A' }, { shape: RC.makeBaseBox(20, 20, 10).translate(40, 0, 0), name: 'B' }]).arrayBuffer()));
const tris = [[0,0,0, 10,0,0, 0,10,0], [0,0,0, 0,10,0, 0,0,10], [0,0,0, 0,0,10, 10,0,0], [10,0,0, 0,0,10, 0,10,0]];
const stlBuf = Buffer.alloc(84 + tris.length * 50); stlBuf.writeUInt32LE(tris.length, 80); tris.forEach((t, i) => t.forEach((v, k) => stlBuf.writeFloatLE(v, 84 + i * 50 + 12 + k * 4)));
const stl = put('wedge.stl', stlBuf);
// a plate outline and a hole placed three times as a block (INSERT with a 3-column array)
const dxf = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '8', '0', '2', 'HOLE', '70', '0', '10', '0', '20', '0', '0', 'CIRCLE', '8', '0', '10', '0', '20', '0', '40', '4', '0', 'ENDBLK', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES', '0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '1', '10', '0', '20', '0', '10', '120', '20', '0', '10', '120', '20', '40', '10', '0', '20', '40',
  '0', 'INSERT', '8', '0', '2', 'HOLE', '10', '20', '20', '20', '70', '3', '71', '1', '44', '40', '45', '0', '0', 'ENDSEC', '0', 'EOF'].join('\n');
const dxfFile = put('plate.dxf', dxf);
const svg = put('logo.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20"><rect x="0" y="0" width="40" height="20"/></svg>');
// a 1x1 PNG
const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c >>> 1 ^ (c & 1 ? 0xEDB88320 : 0); } return ~c >>> 0; };
const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc(b)); return Buffer.concat([l, b, c]); };
const png = put('photo.png', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 200, 80, 40]))), chunk('IEND', Buffer.alloc(0))]));

const PORT = 5267, server = serve(PORT);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message));
const W = ms => page.waitForTimeout(ms);
const idle = async () => { await W(250); await page.waitForFunction(() => document.querySelector('#busy').hidden, null, { timeout: 120000, polling: 50 }); };
const docNow = () => page.evaluate(() => window.__dw.doc());
await page.goto(`http://localhost:${PORT}/?engine-helpers=0`);
await page.waitForFunction(() => /Exact engine/.test(document.querySelector('#engineBadge')?.textContent || ''), null, { timeout: 120000 });
await page.click('#abFile'); await page.click('text=New design'); await W(800);

// Ctrl+O opens the file chooser, which takes several files of different types
const chooser = page.waitForEvent('filechooser'); await page.mouse.click(700, 450); await page.keyboard.press('Control+o');
const fc = await chooser;
check(fc.isMultiple(), 'Ctrl+O opens a chooser that takes several files');
const files = [step, dxfFile, svg, png, stl];
await fc.setFiles(files);
await page.waitForFunction(n => window.__dw.doc().features.length >= n, files.length, { timeout: 180000 }); await W(1500); await idle(); await W(800);
const d = await docNow(), types = d.features.map(f => f.type);
check(types.includes('import'), 'the STEP file is imported');
const sk = d.features.find(f => f.type === 'sketch' && f.name === 'plate');
check(!!sk && sk.plane === 'XY', 'the DXF is a sketch on the XY plane');
const P = new Map((sk?.geo.points || []).map(p => [p.id, p])), circles = (sk?.geo.curves || []).filter(c => c.kind === 'circle').map(c => [P.get(c.c).x, P.get(c.c).y, c.r]);
check(circles.length === 3 && [20, 60, 100].every(x => circles.some(c => Math.abs(c[0] - x) < 1e-6 && Math.abs(c[1] - 20) < 1e-6 && Math.abs(c[2] - 4) < 1e-6)), `the DXF's block of holes is placed 3 times at its real coordinates: ${JSON.stringify(circles)}`);
check((sk?.geo.curves || []).filter(c => c.kind === 'line').length === 4, 'the DXF outline has its 4 lines');
check(d.features.some(f => f.type === 'sketch' && f.name === 'logo'), 'the SVG is a sketch');
check(d.features.some(f => f.type === 'canvas' && f.name === 'photo'), 'the picture is a canvas');
check(types.includes('meshinsert'), 'the STL is a mesh body');
check((await page.evaluate(() => window.__dw.state())).bodies.length >= 2, 'the STEP parts are bodies');

// dropping a DXF onto the window opens it too
await page.evaluate(async t => { const dt = new DataTransfer(); dt.items.add(new File([t], 'dropped.dxf')); document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); }, dxf);
await page.waitForFunction(() => window.__dw.doc().features.some(f => f.name === 'dropped'), null, { timeout: 30000 });
check(true, 'a DXF dropped onto the window becomes a sketch');
// an IGES file says what to do instead of failing silently
await page.evaluate(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'part.igs')); document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); });
await W(500);
check(/IGES cannot be read yet/.test(await page.evaluate(() => document.querySelector('#toast')?.textContent || document.body.innerText)), 'an IGES file explains that STEP is needed');
check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close(); server.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed'); process.exit(failed ? 1 : 0);
