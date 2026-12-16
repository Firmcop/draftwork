// Test of the update feed (run with: xvfb-run electron update-test.js): a local server publishes latest.yml for a newer
// version and its installer, the same way the desktop-latest release does; the Windows updater must find it, download it
// and verify its checksum. (Installing is Windows-only and not run here.) Exits 0 when the update was downloaded.
const { app } = require('electron');
const http = require('node:http'), crypto = require('node:crypto'), os = require('node:os'), path = require('node:path'), fs = require('node:fs');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'dw-upd-')));
const exe = crypto.randomBytes(300000), sha512 = crypto.createHash('sha512').update(exe).digest('base64');
const yml = `version: 99.0.1\nfiles:\n  - url: Draftwork-Setup.exe\n    sha512: ${sha512}\n    size: ${exe.length}\npath: Draftwork-Setup.exe\nsha512: ${sha512}\nreleaseDate: '2026-12-16T00:00:00.000Z'\n`;
const seen = [];
// (Windows reads latest.yml; on Linux, where this test runs, the updater asks for latest-linux.yml)
const srv = http.createServer((req, res) => {
  seen.push(req.url);
  if (/^\/latest(-linux)?\.yml/.test(req.url)) { res.writeHead(200, { 'content-type': 'text/yaml' }); res.end(yml); }
  else if (req.url.startsWith('/Draftwork-Setup.exe')) { res.writeHead(200, { 'content-length': exe.length }); res.end(exe); }
  else { res.writeHead(404); res.end(); }
}).listen(0, '127.0.0.1');
app.whenReady().then(async () => {
  const { NsisUpdater } = require('electron-updater');
  const u = new NsisUpdater({ provider: 'generic', url: `http://127.0.0.1:${srv.address().port}` });
  // what electron-builder writes into the installed app (resources/app-update.yml)
  const cfg = path.join(app.getPath('userData'), 'app-update.yml');
  fs.writeFileSync(cfg, `provider: generic\nurl: http://127.0.0.1:${srv.address().port}\nupdaterCacheDirName: draftwork-desktop-updater-test\n`);
  u.updateConfigPath = cfg;
  u.forceDevUpdateConfig = true; u.autoInstallOnAppQuit = false; u.logger = null;
  const out = { current: app.getVersion() };
  const timer = setTimeout(() => { console.log('UPDATE timeout', JSON.stringify(out), seen); app.exit(1); }, 60000);
  u.on('update-available', i => { out.available = i.version; });
  u.on('error', e => { out.error = e.message; });
  u.on('update-downloaded', i => { clearTimeout(timer); out.downloaded = i.version; out.requests = seen; console.log('UPDATE', JSON.stringify(out)); app.exit(out.available === '99.0.1' ? 0 : 1); });
  await u.checkForUpdates().catch(e => { out.error = e.message; });
});
