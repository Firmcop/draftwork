// Automatic updates: the installed app checks the desktop-latest release on GitHub at start and every 4 hours,
// downloads a newer installer in the background and offers a restart; otherwise it installs when Draftwork closes.
// (Only in the installed app: running from the repository or in the smoke test never checks.)
const { app, dialog, ipcMain } = require('electron');

function setupUpdates(getWin) {
  if (!app.isPackaged || process.env.DRAFTWORK_SMOKE || process.env.DRAFTWORK_NO_UPDATES) return;
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); } catch (e) { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  let asked = false;
  autoUpdater.on('error', e => console.log('Draftwork update check failed:', e?.message || e));
  autoUpdater.on('update-downloaded', async info => {
    const win = getWin();
    if (asked || !win) return;
    asked = true;
    const r = await dialog.showMessageBox(win, {
      type: 'info', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1, title: 'Draftwork update',
      message: `Draftwork ${info.version} is ready to install`,
      detail: 'Restart now to use it (your open design is kept), or it installs the next time you close Draftwork.',
    });
    if (r.response !== 0) return;
    // the page keeps the open design first (it normally does so half a second after a change)
    await new Promise(res => { const t = setTimeout(res, 3000); ipcMain.once('saved', () => { clearTimeout(t); res(); }); win.webContents.send('save-now'); });
    autoUpdater.quitAndInstall(true, true);
  });
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 10000);
  setInterval(check, 4 * 3600 * 1000);
}
module.exports = { setupUpdates };
