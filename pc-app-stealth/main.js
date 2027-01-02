// Call of Durniti — stealth overlay launcher (PC).
//
// No panel source lives inside this app: the bookmarked loader (panel-script.js,
// same encoded blob the repo/Android app uses) is injected 2s after the game
// loads, it fetches durniti-panel.js from GitHub at runtime, so every panel
// update posted to the repo is picked up online (F5 for a hard reload).
//
// Three windows:
//   game window    : loads the game, injects the loader. harness.js redirects
//                    the payload's ESP canvas + panel, so this window contains
//                    NO cheat pixels and stays clean for every screen recorder.
//   overlay window : transparent, click-through, always-on-top, pinned to the
//                    game window; replays the recorded ESP draw commands.
//                    setContentProtection(true) => Windows WDA_EXCLUDEFROMCAPTURE
//                    (Win 10 2004+): visible on the monitor, absent from
//                    captures (OBS, Game Bar, DXGI desktop duplication).
//   panel window   : the payload's own menu UI, mirrored into a small
//                    capture-excluded window; clicks/inputs are forwarded back
//                    into the real in-page panel nodes.
//
// Hotkeys: F5 / Ctrl+R hard reload (fresh payload), F1 toggle capture shield,
//          Ctrl+Shift+Q quit.
'use strict';

const { app, BrowserWindow, shell, ipcMain, globalShortcut } = require('electron');
const path = require('path');
const { PANEL_B64 } = require('./panel-script.js');
const { HARNESS_JS } = require('./harness.js');

const GAME_URL = 'https://callofdurniti.com/';
const INJECT_DELAY_MS = 2000;
const VERSION = require('./package.json').version;

let win = null;
let overlay = null;
let panelWin = null;
let injectTimer = null;
let shield = true;
let panelSize = { w: 282, h: 380 };
let lastPanelRaw = null;

function hardReload() {
  if (!win || win.isDestroyed()) return;
  try { win.webContents.session.clearCache().catch(() => {}); } catch (e) {}
  try { win.webContents.reloadIgnoringCache(); } catch (e) {}
}

function injectPanel() {
  if (!win || win.isDestroyed()) return;
  try {
    const loaderCode = Buffer.from(PANEL_B64, 'base64').toString('utf8');
    win.webContents.executeJavaScript(loaderCode).catch(() => {});
  } catch (e) {}
}

function injectHarness() {
  if (!win || win.isDestroyed()) return;
  try { win.webContents.executeJavaScript(HARNESS_JS).catch(() => {}); } catch (e) {}
}

function sendPanelInfo() {
  if (!panelWin || panelWin.isDestroyed()) return;
  try { panelWin.webContents.send('durniti:info', { ver: VERSION, allowed: true }); } catch (e) {}
}

// ---------------------------------------------------------------------------
function createOverlay() {
  overlay = new BrowserWindow({
    width: 400, height: 300, x: -32000, y: -32000,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    show: false,
    enableLargerThanScreen: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  overlay.setIgnoreMouseEvents(true);
  overlay.setAlwaysOnTop(true, 'screen-saver');
  try { overlay.setContentProtection(shield); } catch (e) {}
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.loadFile(path.join(__dirname, 'overlay.html'));
  overlay.on('closed', () => { overlay = null; });
}

function createPanelWindow() {
  panelWin = new BrowserWindow({
    width: panelSize.w, height: panelSize.h, x: 40, y: 60,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  panelWin.setAlwaysOnTop(true, 'screen-saver');
  try { panelWin.setContentProtection(shield); } catch (e) {}
  panelWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  panelWin.loadFile(path.join(__dirname, 'panel.html'));
  panelWin.webContents.on('did-finish-load', sendPanelInfo);
  panelWin.on('closed', () => { panelWin = null; });
}

function snapOverlay() {
  if (!overlay || overlay.isDestroyed() || !win || win.isDestroyed()) return;
  try {
    const b = win.getContentBounds();
    if (b.width && b.height) {
      overlay.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
    }
  } catch (e) {}
}

function panelWanted() {
  if (!lastPanelRaw) return false;
  try { return !!JSON.parse(lastPanelRaw).v; } catch (e) { return false; }
}

function refreshVisibility() {
  if (!win || win.isDestroyed()) return;
  const on = !win.isMinimized();
  if (overlay && !overlay.isDestroyed()) {
    if (on && !overlay.isVisible()) overlay.showInactive();
    if (!on && overlay.isVisible()) overlay.hide();
  }
  if (panelWin && !panelWin.isDestroyed()) {
    const want = on && panelWanted();
    if (want && !panelWin.isVisible()) panelWin.showInactive();
    if (!want && panelWin.isVisible()) panelWin.hide();
  }
}

function toggleShield() {
  shield = !shield;
  for (const w of [overlay, panelWin]) {
    try { if (w && !w.isDestroyed()) w.setContentProtection(shield); } catch (e) {}
  }
  try { if (win) win.setTitle(shield ? 'Call of Durniti — STEALTH ON' : 'Call of Durniti — STEALTH OFF'); } catch (e) {}
}

// ---------------------------------------------------------------------------
function createGameWindow() {
  win = new BrowserWindow({
    width: 1600, height: 900,
    minWidth: 1024, minHeight: 600,
    title: 'Call of Durniti — STEALTH ON',
    backgroundColor: '#0b1410',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  win.webContents.on('before-input-event', (event, input) => {
    try {
      if (input.type !== 'keyDown') return;
      const key = String(input.key || '').toLowerCase();
      if (key === 'f5' || ((input.control || input.meta) && key === 'r')) {
        event.preventDefault();
        hardReload();
      }
    } catch (e) {}
  });

  win.webContents.on('dom-ready', () => { injectHarness(); });
  win.webContents.on('did-finish-load', () => {
    injectHarness();
    if (injectTimer) clearTimeout(injectTimer);
    injectTimer = setTimeout(injectPanel, INJECT_DELAY_MS);
  });

  win.on('move', snapOverlay);
  win.on('resize', snapOverlay);
  win.on('maximize', () => { snapOverlay(); refreshVisibility(); });
  win.on('unmaximize', () => { snapOverlay(); refreshVisibility(); });
  win.on('enter-full-screen', snapOverlay);
  win.on('leave-full-screen', snapOverlay);
  win.on('minimize', refreshVisibility);
  win.on('restore', () => { refreshVisibility(); snapOverlay(); });
  win.on('show', () => { refreshVisibility(); snapOverlay(); });
  win.on('focus', () => { try { if (overlay) overlay.moveTop(); } catch (e) {} });
  win.on('closed', () => {
    if (injectTimer) clearTimeout(injectTimer);
    win = null;
    app.quit();
  });

  win.loadURL(GAME_URL);
}

// ---------------------------------------------------------------------------
ipcMain.on('durniti:boot', () => {
  // a fresh harness boot means the page (and therefore a freshly fetched
  // payload) loaded again: clear the stale panel mirror
  lastPanelRaw = null;
});

ipcMain.on('durniti:ops', (_event, raw) => {
  if (!overlay || overlay.isDestroyed()) return;
  try { overlay.webContents.send('durniti:ops', raw); } catch (e) {}
});

ipcMain.on('durniti:panel', (_event, raw) => {
  lastPanelRaw = raw;
  if (panelWin && !panelWin.isDestroyed()) {
    try { panelWin.webContents.send('durniti:panel', raw); } catch (e) {}
  }
  if (panelWanted()) refreshVisibility();
  else if (panelWin && panelWin.isVisible()) panelWin.hide();
});

ipcMain.on('durniti:cmd', (_event, raw) => {
  if (!win || win.isDestroyed()) return;
  try { win.webContents.send('durniti:cmd', raw); } catch (e) {}
});

ipcMain.on('durniti:panel-move', (_event, dx, dy) => {
  if (!panelWin || panelWin.isDestroyed()) return;
  try {
    const [x, y] = panelWin.getPosition();
    panelWin.setPosition(Math.round(x + (+dx || 0)), Math.round(y + (+dy || 0)));
  } catch (e) {}
});
ipcMain.on('durniti:panel-size', (_event, w, h) => {
  if (!panelWin || panelWin.isDestroyed()) return;
  try {
    const nw = Math.max(220, Math.min(420, Number(w) || 282));
    const nh = Math.max(120, Math.min(900, Number(h) || 380));
    if (nw !== panelSize.w || nh !== panelSize.h) {
      panelSize = { w: nw, h: nh };
      panelWin.setContentSize(nw, nh);
    }
  } catch (e) {}
});

// ---------------------------------------------------------------------------
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

app.whenReady().then(() => {
  createOverlay();
  createPanelWindow();
  createGameWindow();

  globalShortcut.register('F1', () => toggleShield());
  globalShortcut.register('CommandOrControl+Shift+Q', () => app.quit());
  setInterval(() => { snapOverlay(); refreshVisibility(); }, 400);
}).catch(() => {});

app.on('window-all-closed', () => app.quit());
