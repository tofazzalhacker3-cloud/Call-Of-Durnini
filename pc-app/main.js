// language: JavaScript, file: main.js
// Call of Durniti Hack - PC launcher.
// Loads the game first; about 2 seconds after each page load finishes, the encoded
// bookmarklet loader is injected (same behaviour as the Android app), which fetches
// the current panel payload from GitHub and boots it inside the game page.
// A floating reload button (plus F5 / Ctrl+R) reloads the page with a cleared cache,
// so a newly pushed payload is picked up without restarting the app.
'use strict';

const { app, BrowserWindow, shell } = require('electron');
const { PANEL_B64 } = require('./panel-script.js');

const GAME_URL = 'https://callofdurniti.com/';
const INJECT_DELAY_MS = 2000;

let win = null;
let injectTimer = null;

// small floating reload button, injected in a closed shadow root so the game page
// (and its DOM scans) never see it. Click = reload with the HTTP cache cleared.
const RELOAD_BUTTON_JS = `(function(){
  if (window.__durnitiReloadBtn) { try { window.__durnitiReloadBtn(); } catch (e) {} return; }
  window.__durnitiReloadBtn = function () {
    try {
      if (document.getElementById('dvp-reload-host')) return;
      var host = document.createElement('div');
      host.id = 'dvp-reload-host';
      host.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;pointer-events:auto;';
      var sh = host.attachShadow({ mode: 'closed' });
      var b = document.createElement('button');
      b.type = 'button';
      b.title = 'Reload game + panel (F5)';
      b.innerHTML = '<span style="font-size:16px;line-height:1">\\u21bb</span><span style="font-size:10px;font-weight:700;letter-spacing:.04em">RELOAD</span>';
      b.style.cssText = [
        'display:flex','align-items:center','gap:6px','padding:8px 12px','border-radius:999px',
        'border:1px solid rgba(59,232,176,.55)','background:rgba(9,23,18,.94)','color:#3be8b0',
        'font:700 11px system-ui,-apple-system,sans-serif','cursor:pointer',
        'box-shadow:0 6px 20px rgba(0,0,0,.55)','backdrop-filter:blur(8px)',
        'user-select:none','-webkit-user-select:none'
      ].join(';');
      b.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        try { window.location.reload(); } catch (err) {}
      }, true);
      sh.appendChild(b);
      (document.body || document.documentElement).appendChild(host);
    } catch (e) {}
  };
  window.__durnitiReloadBtn();
})();`;

function injectReloadButton() {
  if (!win || win.isDestroyed()) return;
  try { win.webContents.executeJavaScript(RELOAD_BUTTON_JS).catch(() => {}); } catch (e) {}
}

function injectPanel() {
  if (!win || win.isDestroyed()) return;
  try {
    const loaderCode = Buffer.from(PANEL_B64, 'base64').toString('utf8');
    win.webContents.executeJavaScript(loaderCode).catch(() => {});
  } catch (e) {}
}

// reload = fresh page + empty cache, so the newest payload from GitHub is used
function hardReload() {
  if (!win || win.isDestroyed()) return;
  try { win.webContents.session.clearCache().catch(() => {}); } catch (e) {}
  try { win.webContents.reloadIgnoringCache(); } catch (e) {}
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

  // keyboard: F5 / Ctrl+R / Ctrl+Shift+R = hard reload (fresh cache + panel)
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

  // the button goes in as soon as the DOM exists, and again after every load
  win.webContents.on('dom-ready', () => { injectReloadButton(); });
  win.webContents.on('did-finish-load', () => {
    injectReloadButton();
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
