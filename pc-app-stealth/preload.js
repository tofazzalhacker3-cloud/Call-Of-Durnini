// preload for all windows (page, overlay, panel).
// contextBridge only — the game page never gets Node, just a handful of tiny
// IPC verbs:
//   durnitiOvl.boot(tag)    page  -> main    : harness installed (boot signal)
//   durnitiOvl.ops(str)     page  -> main    : ESP draw-command transcript
//   durnitiOvl.panel(str)   page  -> main    : mirrored panel {t:'panel',css,html,v}
//   durnitiOvl.onCmd(cb)    main  -> page    : user actions from the panel window
//   durnitiOvl.onOps(cb)    main  -> overlay : same transcript
//   durnitiOvl.onPanel(cb)  main  -> panel   : same mirror data
//   durnitiOvl.onInfo(cb)   main  -> panel   : {ver, allowed}
//   durnitiOvl.cmd(str)     panel -> main -> page : one user action
//   durnitiOvl.panelSize / panelMove : panel window geometry
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const api = {
  // page side
  boot(tag) { try { ipcRenderer.send('durniti:boot', String(tag || '1')); } catch (e) {} },
  ops(payload) { try { ipcRenderer.send('durniti:ops', String(payload)); } catch (e) {} },
  panel(payload) { try { ipcRenderer.send('durniti:panel', String(payload)); } catch (e) {} },
  onCmd(cb) {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('durniti:cmd', (_e, raw) => { try { cb(raw); } catch (e) {} });
  },
  // overlay side
  onOps(cb) {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('durniti:ops', (_e, raw) => { try { cb(raw); } catch (e) {} });
  },
  // panel window side
  onPanel(cb) {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('durniti:panel', (_e, raw) => { try { cb(raw); } catch (e) {} });
  },
  onInfo(cb) {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('durniti:info', (_e, info) => { try { cb(info); } catch (e) {} });
  },
  cmd(action) { try { ipcRenderer.send('durniti:cmd', String(action)); } catch (e) {} },
  // panel window chrome
  panelSize(w, h) { try { ipcRenderer.send('durniti:panel-size', Number(w) || 0, Number(h) || 0); } catch (e) {} },
  panelMove(dx, dy) { try { ipcRenderer.send('durniti:panel-move', Number(dx) || 0, Number(dy) || 0); } catch (e) {} }
};

try {
  contextBridge.exposeInMainWorld('durnitiOvl', api);
} catch (e) {}
