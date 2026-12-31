# DURNITI panel — inside the Windows app

## Files

| File | What it does |
|---|---|
| `install-panel.bat` | Runs `install-panel.ps1` (auto-detects the game folder, closes the game, backs up, copies, verifies) |
| `install-panel.ps1` | The actual installer (English output) |
| `restore-panel.bat` / `.ps1` | Puts the original `app.asar` back |
| `app.asar` | Patched app (223 KB) — `main.js` + `durniti-panel.js` |
| `app.asar.orig` | Untouched original app (162 KB) |
| `durniti-panel.js` | The engine, as a standalone file (drop-in update) |

## Install

1. **Extract this zip first** (right-click → Extract All). Running the .bat from inside the zip preview always fails.
2. Close the game completely — check Task Manager for *Call of Durniti* (leftover Electron processes keep `app.asar` locked).
3. Double-click `install-panel.bat`.
   - It finds `%LOCALAPPDATA%\Programs\call-of-durniti` automatically.
   - If it does not, drop `Call of Durniti.exe` onto `install-panel.bat`, or run:
     `install-panel.bat "C:\Users\Tofazzal\AppData\Local\Programs\call-of-durniti"`
4. Start the game → small **D** button on the left edge → panel.

## Why "copy failed" happens

Windows keeps `resources\app.asar` open while the app runs, so the replace is refused. The new installer closes the game for you, retries 5 times, then verifies the SHA-256 of what landed on disk. If it still fails:

1. Task Manager → end every *Call of Durniti* / *electron* process.
2. Right-click `install-panel.bat` → **Run as administrator**.
3. If the game sits under `Program Files`, admin rights are required.

## How the injection works

`main.js` gained four lines:

```js
const injectPanel = (wc) => wc.executeJavaScript(PANEL_SRC, true).catch(() => {});
c.on('dom-ready',       () => injectPanel(c));
c.on('did-finish-load', () => injectPanel(c));
```

So the panel is re-injected on **every** page load. Pressing "ফ্রি খেলুন" navigates the site — a bookmarklet dies there, this does not.

Update later without repacking: copy a newer `durniti-panel.js` into
`C:\Users\Tofazzal\AppData\Local\Programs\call-of-durniti\resources\` — the loose file wins over the copy inside `app.asar`.

## What you should see in the panel

`src wire/ctl` · `en N` · `you pid/rows t…` · `in/act` · verdict (says why it is not locking) · `LOCKED pid X · Nm`.
`AIM` is on by default.

Undo everything: `restore-panel.bat`.
