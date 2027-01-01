// language: JavaScript, file: main.js
// Call of Durniti Hack - PC launcher.
// Loads the game first; about 2 seconds after each page load finishes, the encoded
// bookmarklet loader is injected (same behaviour as the Android app), which fetches
// the current panel payload from GitHub and boots it inside the game page.
'use strict';

const { app, BrowserWindow, shell } = require('electron');
const { PANEL_B64 } = require('./panel-script.js');

const GAME_URL = 'https://callofdurniti.com/';
const INJECT_DELAY_MS = 2000;

let win = null;
let injectTimer = null;

function injectPanel() {
  if (!win || win.isDestroyed()) return;
  try {
    const loaderCode = Buffer.from(PANEL_B64, 'base64').toString('utf8');
    win.webContents.executeJavaScript(loaderCode).catch(() => {});
  } catch (e) {}
}

function createWindow() {
  win = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 1024,
    minHeight: 600,
    title: 'Call of Durniti Hack',
    backgroundColor: '#0b1410',
    autoHideMenuBar: true,
    icon: __dirname + '/build/icon.png',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  // external links open in the system browser, never hijack the game window
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  // game first, panel ~2s after the page load completes (re-armed on every load)
  win.webContents.on('did-finish-load', () => {
    if (injectTimer) clearTimeout(injectTimer);
    injectTimer = setTimeout(injectPanel, INJECT_DELAY_MS);
  });

  win.on('closed', () => {
    if (injectTimer) clearTimeout(injectTimer);
    win = null;
  });

  win.loadURL(GAME_URL);
}

app.whenReady().then(createWindow).catch(() => {});

app.on('window-all-closed', () => {
  app.quit();
});
