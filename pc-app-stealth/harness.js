// DurnitiHarness — runs inside the game page (main world) BEFORE the payload is
// evaluated. It redirects everything the payload paints so that the game window
// itself stays clean for screen recorders:
//
//   1. hijacks the 2D context of the payload's ESP canvas (class "op-gl") and
//      records every draw call as a command list instead of painting pixels.
//      The transcript is shipped to main -> overlay window (capture-excluded).
//
//   2. captures the payload's closed shadow root by patching attachShadow(),
//      mirrors the panel markup (#cod-esp-ui) to the capture-excluded panel
//      window and forwards user actions back into the real in-page panel nodes
//      (so the payload's own listeners do the work, config stays in sync).
//
//   3. hides the in-page host (G: fixed, inset 0, z-index 2147483640) so neither
//      the canvas nor the menu exist in the captured game window.
'use strict';

function DurnitiHarness() {
  if (window.__dnHarness) return;
  var hook = window.durnitiOvl;
  if (!hook || typeof hook.ops !== 'function') return;

  var SETTERS = {
    fillStyle: 1, strokeStyle: 1, font: 1, globalAlpha: 1, lineWidth: 1,
    lineCap: 1, lineJoin: 1, miterLimit: 1, textAlign: 1, textBaseline: 1,
    shadowBlur: 1, shadowColor: 1, shadowOffsetX: 1, shadowOffsetY: 1,
    globalCompositeOperation: 1, filter: 1, imageSmoothingEnabled: 1,
    lineDashOffset: 1, letterSpacing: 1, direction: 1
  };
  var origGetContext = HTMLCanvasElement.prototype.getContext;
  var origCreateElement = Document.prototype.createElement;
  var origAttachShadow = Element.prototype.attachShadow;

  // --- 1. capture canvas context -------------------------------------------
  var spyCtx = null;
  try {
    var spyCanvas = origCreateElement.call(document, 'canvas');
    spyCtx = origGetContext.call(spyCanvas, '2d');
  } catch (e) { spyCtx = null; }

  var state = {};
  var ops = [];
  var dpr = 1;
  var frame = 0;
  var lastSend = 0;
  var host = null;
  var hijacked = 0;

  function n(v) { var x = +v; if (!isFinite(x)) x = 0; return Math.round(x * 100) / 100; }
  function nm(v, d) { var p = Math.pow(10, d == null ? 3 : d); return Math.round((+v || 0) * p) / p; }
  function push(op, args) {
    ops.push([op].concat(args));
    if (ops.length > 20000) ops.splice(0, ops.length - 20000);
  }
  function syncFont() {
    if (!spyCtx) return;
    try { spyCtx.font = state.font || '600 11px sans-serif'; } catch (e) {}
  }
  function pOf(v) { var x = +v; return isFinite(x) && x > 0 ? x : 1; }

  function makeCtx(canvas) {
    var api = {
      get canvas() { return canvas; },
      measureText: function (text) {
        syncFont();
        var s = String(text);
        try {
          if (spyCtx && spyCtx.measureText) return spyCtx.measureText(s);
        } catch (e) {}
        var m = /(\d+(?:\.\d+)?)px/.exec(state.font || '');
        var px = m ? +m[1] : 11;
        return { width: s.length * px * 0.58, actualBoundingBoxAscent: px * 0.75, actualBoundingBoxDescent: px * 0.25 };
      },
      save: function () { push('sv', []); },
      restore: function () { push('rs', []); },
      beginPath: function () { push('bp', []); },
      closePath: function () { push('cp', []); },
      moveTo: function (x, y) { push('mt', [n(x), n(y)]); },
      lineTo: function (x, y) { push('lt', [n(x), n(y)]); },
      arc: function (x, y, r, a0, a1, ccw) { push('ar', [n(x), n(y), n(r), nm(a0, 4), nm(a1, 4), ccw ? 1 : 0]); },
      fillRect: function (x, y, w, h) { push('fr', [n(x), n(y), n(w), n(h)]); },
      strokeRect: function (x, y, w, h) { push('sr', [n(x), n(y), n(w), n(h)]); },
      clearRect: function (x, y, w, h) { push('cl', [n(x), n(y), n(w), n(h)]); },
      fill: function () { push('fi', []); },
      stroke: function () { push('sk', []); },
      clip: function () { push('clp', []); },
      fillText: function (s, x, y) { push('ft', [String(s).slice(0, 80), n(x), n(y)]); },
      strokeText: function (s, x, y) { push('stx', [String(s).slice(0, 80), n(x), n(y)]); },
      setTransform: function (a, b, c, d, e, f) {
        if (a && typeof a === 'object') { dpr = Math.round(pOf(a.a !== undefined ? a.a : a.m11) * 100) / 100; push('tr', [1, 0, 0, 1, 0, 0]); return; }
        if (b === undefined) { dpr = Math.round(pOf(a) * 100) / 100; push('tr', [n(a), 0, 0, n(pOf(a)), 0, 0]); return; }
        if (a) dpr = Math.round(a * 100) / 100;
        push('tr', [nm(a, 4), nm(b, 4), nm(c, 4), nm(d, 4), n(e), n(f)]);
      },
      resetTransform: function () { dpr = 1; push('tr', [1, 0, 0, 1, 0, 0]); },
      translate: function (x, y) { push('tl', [n(x), n(y)]); },
      rotate: function (a) { push('rt', [nm(a, 5)]); },
      scale: function (x, y) { push('sc', [nm(x, 4), nm(y, 4)]); }
    };
    return new Proxy(api, {
      get: function (t, prop) {
        if (prop in t) return t[prop];
        if (prop in state) return state[prop];
        if (prop === 'then') return undefined;
        if (typeof prop === 'string' && SETTERS[prop]) return state[prop];
        return function () {};
      },
      set: function (t, prop, value) {
        if (SETTERS[prop]) {
          state[prop] = value;
          push('p', [String(prop), typeof value === 'number' ? nm(value, 4) : String(value).slice(0, 120)]);
        }
        return true;
      },
      has: function () { return true; }
    });
  }

  function isEspCanvas(canvas) {
    try {
      if (/op-gl/.test(String(canvas.className || ''))) return true;
      var rn = canvas.getRootNode && canvas.getRootNode();
      var h = rn && rn.host;
      if (h && h.style && h.style.position === 'fixed' && String(h.style.zIndex) === '2147483640') return true;
    } catch (e) {}
    return false;
  }

  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    var t = String(type || '').toLowerCase();
    if (t === '2d' && !this.__dnCtx && isEspCanvas(this)) {
      try {
        var ctx = makeCtx(this);
        this.__dnCtx = ctx;
        hijacked++;
        return ctx;
      } catch (e) {}
    }
    return origGetContext.call(this, type, attrs);
  };

  // --- 2. capture the closed shadow root (panel) ---------------------------
  var panelRoot = null;
  var panelHost = null;
  var lastPanelKey = '';
  var lastPanelAt = 0;

  Element.prototype.attachShadow = function (init) {
    var root = origAttachShadow.call(this, init);
    try {
      if (init && init.mode === 'closed' && !panelRoot) {
        // the payload's host is the fixed, huge-z-index div; grab that one
        var el = this;
        setTimeout(function () {
          try {
            if (panelRoot) return;
            if (el.style && el.style.position === 'fixed') {
              panelRoot = root;
              panelHost = el;
              syncPanel(true);
              hideInPageHost();
            }
          } catch (e) {}
        }, 0);
      }
    } catch (e) {}
    return root;
  };

  function serializePanel() {
    if (!panelRoot) return null;
    var css = '';
    var ui = null;
    try {
      var kids = panelRoot.children || [];
      for (var i = 0; i < kids.length; i++) {
        var k = kids[i];
        if (k.tagName === 'STYLE') css += k.textContent || '';
        else if (k.id === 'cod-esp-ui') ui = k;
      }
    } catch (e) {}
    if (!ui) return null;
    var vis = true;
    try {
      var ae = ui.querySelector('#cod-esp-panel');
      vis = !ae || ae.style.display !== 'none';
    } catch (e) {}
    return { t: 'panel', css: css, html: ui.outerHTML, v: vis ? 1 : 0 };
  }

  function syncPanel(force) {
    try {
      if (!panelRoot) return;
      var now = Date.now();
      if (!force && now - lastPanelAt < 60) return;
      var s = serializePanel();
      if (!s) return;
      var key = s.v + '|' + s.html.length + '|' + s.html;
      if (!force && key === lastPanelKey) return;
      lastPanelKey = key;
      lastPanelAt = now;
      if (typeof hook.panel === 'function') hook.panel(JSON.stringify(s));
    } catch (e) {}
  }

  function hideInPageHost() {
    try {
      var all = document.querySelectorAll('div');
      for (var i = 0; i < all.length; i++) {
        var d = all[i];
        if (!d.style || d.children.length || d.shadowRoot) continue;
        if (d.style.position === 'fixed' && String(d.style.zIndex) === '2147483640') {
          d.style.visibility = 'hidden';
          host = d;
        }
      }
    } catch (e) {}
  }

  // fallback: no shadow root captured -> blur the in-page menu instead of
  // hiding it (stealth kept, menu less readable but still usable on monitor)
  function fallbackBlur() {
    if (panelRoot) return;
    try {
      var all = document.querySelectorAll('div');
      for (var i = 0; i < all.length; i++) {
        var d = all[i];
        if (!d.style || d.children.length) continue;
        if (d.style.position === 'fixed' && String(d.style.zIndex) === '2147483640') {
          if (d.style.filter) continue;
          d.style.filter = 'blur(13px)';
          host = d;
        }
      }
    } catch (e) {}
  }

  // --- 3. actions coming from the panel window -----------------------------
  function findInPanel(sel) {
    if (!panelRoot) return null;
    try { return panelRoot.querySelector(sel); } catch (e) { return null; }
  }

  function applyAction(a) {
    try {
      if (!a || !panelRoot) return;
      if (a.act === 'noop') return;
      var ui = null;
      try { ui = panelRoot.querySelector('#cod-esp-ui'); } catch (e) {}
      if (!ui) return;
      if (a.act === 'click') {
        var el = null;
        if (a.tab) el = ui.querySelector('[data-tab="' + a.tab + '"]');
        else if (a.action) el = ui.querySelector('[data-action="' + a.action + '"]');
        if (el && el.dispatchEvent) {
          el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        }
      } else if (a.act === 'set' && a.k) {
        var inp = ui.querySelector('[data-k="' + a.k + '"]');
        if (!inp) return;
        if (inp.type === 'checkbox') {
          inp.checked = !!a.checked;
          // keep the attribute in sync too: the mirror is built from outerHTML,
          // which serializes attributes, not live properties
          if (a.checked) inp.setAttribute('checked', ''); else inp.removeAttribute('checked');
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (inp.type === 'range') {
          inp.value = String(a.value);
          inp.setAttribute('value', String(a.value));
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          if (a.done) inp.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (inp.tagName === 'SELECT') {
          var opts = inp.options || [];
          for (var oi = 0; oi < opts.length; oi++) {
            if (opts[oi].value === String(a.value)) opts[oi].setAttribute('selected', '');
            else opts[oi].removeAttribute('selected');
          }
          inp.value = String(a.value);
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          inp.value = String(a.value);
          inp.setAttribute('value', String(a.value));
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        }
        syncPanel(true);
      } else if (a.act === 'hotkey') {
        // page-level hotkeys the payload listens to (F8 menu, F9 overlay)
        window.dispatchEvent(new KeyboardEvent('keydown', { code: a.code, key: a.key || a.code, bubbles: true }));
      }
    } catch (e) {}
  }

  try {
    if (typeof hook.onCmd === 'function') {
      hook.onCmd(function (raw) {
        try { applyAction(JSON.parse(raw)); } catch (e) {}
      });
    }
  } catch (e) {}

  // keep the mirrored panel in sync (payload re-renders innerHTML on changes)
  setInterval(function () { syncPanel(false); fallbackBlur(); }, 180);

  // --- 4. transcript flush --------------------------------------------------
  var sentOnce = false;
  var MIN_INTERVAL = 30; // ~33 Hz max over IPC, overlay still draws every frame
  function flush() {
    try {
      var now = Date.now();
      if (now - lastSend < MIN_INTERVAL) { raf(flush); return; }
      var w = window.innerWidth || 0, h = window.innerHeight || 0;
      var batch = null;
      if (ops.length) {
        batch = ops;
        ops = [];
      } else if (sentOnce && now - lastSend > 90) {
        batch = []; // heartbeat keeps the recorder-window detection alive
      }
      if (batch) {
        frame++;
        lastSend = now;
        sentOnce = true;
        hook.ops(JSON.stringify({ t: 'ops', f: frame, w: w, h: h, d: dpr, ops: batch }));
      }
    } catch (e) {}
    raf(flush);
  }
  var raf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window)
    : function (fn) { return setTimeout(fn, 16); };
  raf(flush);

  // boot signal to main (lets it detect a reload = fresh payload version)
  try { if (typeof hook.boot === 'function') hook.boot('1'); } catch (e) {}

  window.__dnHarness = {
    flush: flush,
    state: state,
    syncPanel: syncPanel,
    get hijacked() { return hijacked; },
    get panelCaptured() { return !!panelRoot; }
  };
}

module.exports = {
  HARNESS_JS: '(' + DurnitiHarness.toString() + ')();'
};
