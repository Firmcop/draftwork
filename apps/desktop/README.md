# Draftwork for Windows

The Draftwork app in its own window, with the parts of a desktop program the browser version can't have:

- **All processor cores:** the geometry engine runs in background workers, one per spare core (up to 6). After a
  rebuild or an upload, bodies are meshed and their picking data prepared on all of them at once.
- **Graphics card always on:** the browser's GPU blocklist is ignored, so the 3D view never falls back to
  software drawing.
- **More memory** for large models (up to 8 GB for the app's working memory).
- **Compiled engine kept between launches**, and everything works offline: every library is inside the app
  (fonts fall back to Windows' own; the Build Timelapse page still loads its player from the internet).
- **Big imports show up fast:** parts appear as soon as the file is read and fill in on all cores.
- **Open with Draftwork:** double-click a `.step`, `.stp`, `.stl`, `.obj` or `.dxf` file, or select several files (also SVG, PNG, JPG and `.json` projects) and open them with Draftwork.

The geometry engine is the same OpenCascade engine as in the browser (compiled to WebAssembly), so results are
identical; the speed-up comes from using several cores, the GPU and the kept compiled code.

## Install

Download `Draftwork-Setup.exe` from the **desktop-latest** release on the repository's Releases page and run it.
Windows SmartScreen may warn because the installer is not code-signed: choose *More info → Run anyway*.

## Updates

The installed app updates itself. It checks the desktop-latest release 10 seconds after it starts and every 4 hours
(`latest.yml` there names the newest version and its checksum), downloads a newer installer in the background and
asks to restart; *Later* installs it the next time Draftwork closes. The open design is kept before the restart.
Each build of main gets a higher app version (Draftwork's major.minor, then patch × 100000 + the build number), so
every change on main reaches installed apps. Apps installed before v0.51.1 have no updater: install once more.
Running from source, or with `DRAFTWORK_NO_UPDATES=1`, never checks. `npm run update-test` checks the update feed
handling against a local server.

## Build it yourself

```
npm ci && npm run build          # in the repository root: builds dist/site
cd apps/desktop && npm install
npm start                        # run from source
npm run dist:win                 # Windows installer in apps/desktop/release (on Windows)
npm run smoke -- path\to\model.step   # starts the app, opens the file, prints timings
npm run update-test              # a newer version on a local feed is found, downloaded and verified
```
