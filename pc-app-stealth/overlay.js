// overlay.js — deterministic replay of the ESP draw-command transcript.
//
// Runs inside the capture-excluded overlay window. Every op is the exact Canvas
// 2D call the payload made (in the game page), so the panel looks the same on
// the monitor while nothing of it exists in the captured game window.
//
// Works both as a <script> (browser/renderer, window.__DurnitiReplay) and as a
// CommonJS module (tests + node smoke run).
'use strict';

(function (root) {

  var INIT = {
    fillStyle: '#ffffff', strokeStyle: '#ffffff', font: '600 11px sans-serif',
    globalAlpha: 1, lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', miterLimit: 10,
    textAlign: 'start', textBaseline: 'alphabetic', shadowBlur: 0, shadowColor: 'rgba(0,0,0,0)',
    shadowOffsetX: 0, shadowOffsetY: 0, globalCompositeOperation: 'source-over',
    filter: 'none', imageSmoothingEnabled: true, lineDashOffset: 0, direction: 'inherit'
  };

  function clone(s) { var o = {}; for (var k in s) o[k] = s[k]; return o; }

  function applyStyle(ctx, st) {
    ctx.fillStyle = st.fillStyle;
    ctx.strokeStyle = st.strokeStyle;
    ctx.lineWidth = st.lineWidth;
    ctx.globalAlpha = st.globalAlpha;
    ctx.lineCap = st.lineCap;
    ctx.lineJoin = st.lineJoin;
    ctx.textAlign = st.textAlign;
    ctx.textBaseline = st.textBaseline;
    ctx.font = st.font;
  }

  function walkSubpath(ctx, sub) {
    for (var i = 0; i < sub.length; i++) {
      var c = sub[i];
      if (c[0] === 'mt') ctx.moveTo(c[1], c[2]);
      else if (c[0] === 'lt') ctx.lineTo(c[1], c[2]);
      else if (c[0] === 'ar') ctx.arc(c[1], c[2], c[3], c[4], c[5], !!c[6]);
    }
  }

  function buildPath(ctx, subs) {
    ctx.beginPath();
    for (var i = 0; i < subs.length; i++) walkSubpath(ctx, subs[i]);
  }

  // Replayer: keeps per-overlay canvas state and path, applies a batch.
  function createReplayer(ctx) {
    var r = {
      ctx: ctx,
      state: clone(INIT),
      stack: [],
      subs: [],
      w: 0, h: 0, d: 1,
      opsApplied: 0
    };
    return r;
  }

  function onOp(r, op) {
    var ctx = r.ctx;
    switch (op[0]) {
      case 'p': {
        var k = op[1], v = op[2];
        if (k in INIT) r.state[k] = v;
        break;
      }
      case 'sv': r.stack.push(clone(r.state)); break;
      case 'rs': if (r.stack.length) r.state = r.stack.pop(); break;
      case 'bp': r.subs = []; break;
      case 'mt': case 'lt': case 'ar': {
        if (!r.subs.length) r.subs.push([]);
        r.subs[r.subs.length - 1].push(op);
        break;
      }
      case 'cp': {
        if (r.subs.length) r.subs.push([]); // closed, next seg is a new subpath
        break;
      }
      case 'fi': {
        buildPath(ctx, r.subs);
        applyStyle(ctx, r.state);
        ctx.fill();
        r.subs = [];
        break;
      }
      case 'sk': {
        buildPath(ctx, r.subs);
        applyStyle(ctx, r.state);
        ctx.stroke();
        r.subs = [];
        break;
      }
      case 'clp': {
        buildPath(ctx, r.subs);
        applyStyle(ctx, r.state);
        ctx.clip();
        r.subs = [];
        break;
      }
      case 'fr': {
        applyStyle(ctx, r.state);
        ctx.fillRect(op[1], op[2], op[3], op[4]);
        break;
      }
      case 'sr': {
        applyStyle(ctx, r.state);
        ctx.strokeRect(op[1], op[2], op[3], op[4]);
        break;
      }
      case 'cl': {
        applyStyle(ctx, r.state);
        ctx.clearRect(op[1], op[2], op[3], op[4]);
        break;
      }
      case 'ft': {
        applyStyle(ctx, r.state);
        ctx.fillText(op[1], op[2], op[3]);
        break;
      }
      case 'stx': {
        applyStyle(ctx, r.state);
        ctx.strokeText(op[1], op[2], op[3]);
        break;
      }
      case 'tr': {
        if (op[1] === 1 && op[2] === 0 && op[3] === 0 && op[4] === 1 && op[5] === 0 && op[6] === 0) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
        } else {
          if (ctx.setTransform) ctx.setTransform(op[1], op[2], op[3], op[4], op[5], op[6]);
          else if (ctx.resetTransform) { ctx.resetTransform(); ctx.transform(op[1], op[2], op[3], op[4], op[5], op[6]); }
        }
        break;
      }
      case 'tl': if (ctx.translate) ctx.translate(op[1], op[2]); break;
      case 'rt': if (ctx.rotate) ctx.rotate(op[1]); break;
      case 'sc': if (ctx.scale) ctx.scale(op[1], op[2]); break;
      default: break;
    }
    r.opsApplied++;
  }

  function resize(r, batch) {
    var d = +batch.d || 1;
    if (d < 0.5 || d > 4) d = 1;
    var w = Math.round((+batch.w || 0)), h = Math.round((+batch.h || 0));
    if (!w || !h) return false;
    if (r.w !== w || r.h !== h || r.d !== d) {
      var c = r.ctx.canvas;
      r.w = w; r.h = h; r.d = d;
      c.width = Math.round(w * d);
      c.height = Math.round(h * d);
      if (c.style) { c.style.width = w + 'px'; c.style.height = h + 'px'; }
      r.state = clone(INIT);
      r.stack = [];
      r.subs = [];
      return true;
    }
    return false;
  }

  // Apply one decoded batch {f,w,h,d,ops}. Returns number of ops applied.
  function applyBatch(r, batch) {
    if (!batch || !Array.isArray(batch.ops)) return 0;
    resize(r, batch);
    for (var i = 0; i < batch.ops.length; i++) onOp(r, batch.ops[i]);
    return batch.ops.length;
  }

  var api = { INIT: INIT, createReplayer: createReplayer, applyBatch: applyBatch };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.__DurnitiReplay = api;

  // ---- browser/renderer wiring ----
  if (typeof document !== 'undefined' && typeof window !== 'undefined' && window.durnitiOvl) {
    var boot = function () {
      var canvas = document.getElementById('esp');
      if (!canvas) return;
      var ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
      var r = createReplayer(ctx);
      var queue = [];
      window.durnitiOvl.onOps(function (raw) {
        try { queue.push(JSON.parse(raw)); } catch (e) {}
        if (queue.length > 30) queue.splice(0, queue.length - 30);
      });
      var loop = function () {
        var b = queue[queue.length - 1];
        if (b) {
          queue.length = 0;
          try { applyBatch(r, b); } catch (e) {}
        }
        window.requestAnimationFrame(loop);
      };
      window.requestAnimationFrame(loop);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})(typeof window !== 'undefined' ? window : globalThis);
