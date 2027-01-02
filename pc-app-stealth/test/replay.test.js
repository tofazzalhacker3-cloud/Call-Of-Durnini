// End-to-end test of the stealth pipeline (no Electron needed):
//   1. boot a jsdom page for https://callofdurniti.com/
//   2. install harness.js exactly like main.js does
//   3. eval the REAL decoded Durniti payload (analysis/decoded.0.js)
//   4. feed it a fake three.js scene + presence map (test/mock-game.js)
//   5. assert the payload's ESP canvas was hijacked and that a non-empty draw
//      transcript reached our transport
//   6. replay the transcript through overlay.js onto a recording mock context
//      and assert the ESP actually draws (text, boxes, radar...)
//   7. assert the in-page panel host got the stealth blur
//
// Run: node test/replay.test.js
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const { HARNESS_JS } = require(path.join(ROOT, 'harness.js'));
const replay = require(path.join(ROOT, 'overlay.js'));
const { makeGame } = require('./mock-game.js');

// Payload source for the test: the repo's encrypted durniti-panel.js is decoded
// at test time, so the repo never carries plaintext panel code.
const PAYLOAD = (function () {
  const { decodeFile } = require('./decode.js');
  const os = require('os');
  if (process.env.DURNITI_PAYLOAD && fs.existsSync(process.env.DURNITI_PAYLOAD)) return process.env.DURNITI_PAYLOAD;
  const cands = [
    path.join(ROOT, '..', 'durniti-panel.js'),
    path.join(ROOT, '..', 'analysis', 'payload.b64'),
    path.join(ROOT, '..', 'analysis', 'decoded.0.js')
  ];
  for (const c of cands) {
    if (!fs.existsSync(c)) continue;
    const raw = fs.readFileSync(c, 'utf8');
    if (/^\s*!function/.test(raw)) return c;
    const src = decodeFile(c);
    if (src) {
      const tmp = path.join(os.tmpdir(), 'dn-payload-' + process.pid + '.js');
      fs.writeFileSync(tmp, src);
      return tmp;
    }
  }
  return path.join(ROOT, '..', 'analysis', 'decoded.0.js');
})();

function mockCtx() {
  const calls = [];
  const state = {};
  const ctx = {
    calls, state,
    canvas: { width: 0, height: 0, style: {} },
    set fillStyle(v) { state.fillStyle = v; }, get fillStyle() { return state.fillStyle; },
    set strokeStyle(v) { state.strokeStyle = v; }, get strokeStyle() { return state.strokeStyle; },
    set lineWidth(v) { state.lineWidth = v; }, get lineWidth() { return state.lineWidth; },
    set globalAlpha(v) { state.globalAlpha = v; }, get globalAlpha() { return state.globalAlpha; },
    set font(v) { state.font = v; }, get font() { return state.font; },
    set textAlign(v) { state.textAlign = v; }, get textAlign() { return state.textAlign; },
    set lineCap(v) { state.lineCap = v; }, get lineCap() { return state.lineCap; },
    set lineJoin(v) { state.lineJoin = v; }, get lineJoin() { return state.lineJoin; },
    set textBaseline(v) { state.textBaseline = v; }, get textBaseline() { return state.textBaseline; },
    beginPath() { calls.push(['beginPath']); },
    closePath() { calls.push(['closePath']); },
    moveTo(x, y) { calls.push(['moveTo', x, y]); },
    lineTo(x, y) { calls.push(['lineTo', x, y]); },
    arc(x, y, r, a0, a1) { calls.push(['arc', x, y, r, a0, a1]); },
    fill() { calls.push(['fill', state.fillStyle]); },
    stroke() { calls.push(['stroke', state.strokeStyle]); },
    clip() { calls.push(['clip']); },
    fillRect(x, y, w, h) { calls.push(['fillRect', x, y, w, h, state.fillStyle]); },
    strokeRect(x, y, w, h) { calls.push(['strokeRect', x, y, w, h]); },
    clearRect(x, y, w, h) { calls.push(['clearRect', x, y, w, h]); },
    fillText(t, x, y) { calls.push(['fillText', t, x, y, state.fillStyle]); },
    strokeText(t, x, y) { calls.push(['strokeText', t, x, y]); },
    setTransform() { calls.push(['setTransform']); },
    resetTransform() {},
    translate(x, y) { calls.push(['translate', x, y]); },
    rotate(a) { calls.push(['rotate', a]); },
    scale(x, y) { calls.push(['scale', x, y]); }
  };
  return ctx;
}

async function main() {
  assert.ok(fs.existsSync(PAYLOAD), 'decoded payload missing: ' + PAYLOAD);

  const vc = new VirtualConsole(); // swallow jsdom "not implemented" noise
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    runScripts: 'outside-only', pretendToBeVisual: true,
    url: 'https://callofdurniti.com/', virtualConsole: vc
  });
  const w = dom.window;
  w.innerWidth = 1600; w.innerHeight = 900;

  const batches = [];
  const panels = [];
  let cmdCb = null;
  w.durnitiOvl = {
    ops(s) { try { batches.push(JSON.parse(s)); } catch (e) {} },
    panel(s) { try { panels.push(JSON.parse(s)); } catch (e) {} },
    onCmd(cb) { cmdCb = cb; },
    onOps() {}, onPanel() {}, cmd() {}
  };

  // 1) harness (what main.js does at dom-ready)
  w.eval(HARNESS_JS);

  // 2) boot gate (newer payloads): seed a device record whose fingerprint
  //    matches this page and answer the gate's key lookup offline.
  {
    const fnv = (str, seed) => {
      let n = seed >>> 0;
      for (let i = 0; i < str.length; i++) { n ^= str.charCodeAt(i); n = Math.imul(n, 16777619) >>> 0; }
      return n.toString(16).padStart(8, '0');
    };
    const devId = 'dn-test-device';
    w.localStorage.setItem('durnitiDev', devId);
    const fp = [devId, w.navigator.userAgent, w.navigator.language,
      (w.screen.width || 0) + 'x' + (w.screen.height || 0),
      Intl.DateTimeFormat().resolvedOptions().timeZone || ''].join('|');
    const dev = fnv(fp, 2166136261) + fnv(fp.split('').reverse().join(''), 2654435769);
    w.localStorage.setItem('durnitiAuth', JSON.stringify({ key: 'TEST-KEY', dev, exp: 4102444800000 }));
    w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ device: dev, active: true, exp: 4102444800000 }) });
  }

  // 3) real payload
  w.eval(fs.readFileSync(PAYLOAD, 'utf8'));

  // 3) fake game: scene + camera + presences in the SAME realm so the payload's
  //    patched WeakMap/Map prototypes see the pokes
  const game = makeGame({ Map: w.Map, WeakMap: w.WeakMap });

  // The boot gate resolves asynchronously (key lookup), so the engine hooks
  // land after the first tick. A real game keeps touching these paths every
  // frame; keep poking for the whole window to match that.
  const t0 = Date.now();
  while (Date.now() - t0 < 2500) {
    game.poke();
    game.handshake();
    game.scene.updateMatrixWorld(true);
    game.camera.rotation.set(0, 0, 0);
    await new Promise((r) => setTimeout(r, 25));
  }

  // --- assertions: capture side -------------------------------------------
  const withOps = batches.filter((b) => Array.isArray(b.ops) && b.ops.length > 1);
  assert.ok(withOps.length >= 3, 'expected >=3 draw batches, got ' + withOps.length);
  const last = withOps[withOps.length - 1];
  assert.ok(last.w === 1600 && last.h === 900, 'batch carries viewport size');
  const opNames = new Set();
  for (const b of withOps) for (const op of b.ops) opNames.add(op[0]);
  for (const need of ['p', 'sv', 'mt', 'lt', 'sk', 'ar', 'ft', 'rs']) {
    assert.ok(opNames.has(need), 'transcript is missing "' + need + '" ops (has: ' + [...opNames].sort() + ')');
  }

  // the payload's ESP canvas lives in a closed shadow root, so the DOM query
  // cannot see it; the harness counter is the proof that its getContext("2d")
  // was hijacked instead of returning a real, paintable context.
  assert.ok(w.__dnHarness, 'harness did not install itself');
  assert.strictEqual(w.__dnHarness.hijacked, 1, 'expected exactly 1 hijacked ESP context, got ' + w.__dnHarness.hijacked);

  // --- assertions: replay side --------------------------------------------
  const ctx = mockCtx();
  const r = replay.createReplayer(ctx);
  // feed the last 40 batches (resize happens once)
  for (const b of withOps.slice(-40)) {
    try { replay.applyBatch(r, b); } catch (e) { throw new Error('replay threw: ' + e.message); }
  }
  assert.strictEqual(ctx.canvas.width, 1600, 'replayed canvas width = viewport * dpr');
  assert.strictEqual(ctx.canvas.height, 900, 'replayed canvas height = viewport * dpr');

  const texts = ctx.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
  assert.ok(ctx.calls.filter((c) => c[0] === 'stroke').length > 10, 'snaplines/boxes stroked');
  assert.ok(ctx.calls.filter((c) => c[0] === 'arc').length > 5, 'radar / head circles drawn');
  assert.ok(texts.some((t) => /RAKIB|TANVIR|BOT_/.test(String(t))), 'enemy name labels drawn, got: ' + JSON.stringify(texts.slice(0, 12)));
  assert.ok(ctx.calls.some((c) => c[0] === 'fill' && /#ff3b4e|rgb\(255, 59, 78\)/i.test(String(c[1]))), 'enemy color applied to fills');
  assert.ok(texts.some((t) => /^\d+m$/.test(String(t).trim()) || /\d+m/.test(String(t))), 'distance labels drawn');

  // --- assertions: panel mirroring + in-page host hidden -------------------
  assert.ok(w.__dnHarness.panelCaptured, 'closed shadow root (panel) was not captured');
  const withPanel = panels.filter((p) => p && typeof p.html === 'string' && p.html.length > 200);
  assert.ok(withPanel.length >= 1, 'no panel mirror message arrived');
  const pm = withPanel.reduce((a, b) => (b.html.length > a.html.length ? b : a), withPanel[0]);
  assert.ok(/cod-esp-panel/.test(pm.html), 'mirrored html is not the payload panel');
  assert.ok(/Snaplines/.test(pm.html) && /Master Overlay/.test(pm.html), 'mirrored html lacks ESP controls');
  assert.ok(/cod-esp-panel/.test(pm.css || ''), 'panel css not mirrored');

  const host = w.document.body.children && [...w.document.body.children]
    .find((d) => d.style && d.style.position === 'fixed' && String(d.style.zIndex) === '2147483640');
  assert.ok(host, 'in-page payload host not found in body');
  assert.strictEqual(host.style.visibility, 'hidden', 'in-page host must be hidden from capture, got ' + host.style.visibility);

  // --- assertions: panel actions reach the payload --------------------------
  assert.ok(typeof cmdCb === 'function', 'harness did not subscribe to panel commands');
  // toggle "Snaplines" off from the panel window
  cmdCb(JSON.stringify({ act: 'set', k: 'showLines', checked: false, done: true }));
  await new Promise((r) => setTimeout(r, 400));
  const cfg = JSON.parse(w.localStorage.getItem('cod_esp_cfg_v9') || '{}');
  assert.strictEqual(cfg.showLines, false, 'payload config did not follow the panel toggle: ' + JSON.stringify(cfg.showLines));
  assert.ok(panels.length >= 2, 'payload did not re-render the panel after the toggle');
  const lastPanel = panels[panels.length - 1];
  assert.ok(!/data-k="showLines"[^>]* checked/.test(lastPanel.html), 're-rendered panel still shows the old checkbox state');

  // master overlay switch via the payload's own DOM
  cmdCb(JSON.stringify({ act: 'set', k: 'enabled', checked: false, done: true }));
  await new Promise((r) => setTimeout(r, 300));
  const cfg2 = JSON.parse(w.localStorage.getItem('cod_esp_cfg_v9') || '{}');
  assert.strictEqual(cfg2.enabled, false, 'Master Overlay toggle did not reach payload config');

  console.log('PASS  batches=%d  ops/frame=%d  replayed_calls=%d  texts=%d  filter=%s',
    withOps.length, last.ops.length, ctx.calls.length, texts.length, host.style.filter);
  console.log('      sample labels:', JSON.stringify(texts.slice(0, 8)));
  dom.window.close();
}

main().then(() => process.exit(0)).catch((e) => { console.error('FAIL', e.message); process.exit(1); });
