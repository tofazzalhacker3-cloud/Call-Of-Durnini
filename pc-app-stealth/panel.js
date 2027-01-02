// panel.js — renders the payload's own menu (#cod-esp-ui) inside this
// capture-excluded window and forwards every user action to the real in-page
// panel nodes (so the payload's own listeners update its config).
//
// It never talks to the payload directly: main relays the serialized UI on each
// meaningful change (same markup the payload re-rendered) and relays our
// actions back as {act:'click'|'set'|'hotkey'}.
'use strict';

(function () {
  var host = document.getElementById('host');
  var cssEl = document.createElement('style');
  document.head.appendChild(cssEl);

  var lastHtml = '';
  var bridge = window.durnitiOvl || null;
  var info = { ver: '', allowed: true };

  var badge = document.createElement('div');
  badge.id = 'dn-stealth-badge';
  badge.style.cssText = 'position:fixed;left:8px;bottom:8px;font:600 10px system-ui,sans-serif;color:#3be8b0;opacity:.85;pointer-events:none;z-index:5;text-shadow:0 1px 3px #000;';
  document.body.appendChild(badge);
  function paintBadge() {
    badge.textContent = 'STEALTH v' + (info.ver || '?') + (info.allowed ? '' : ' · EXPIRED');
    badge.style.color = info.allowed ? '#3be8b0' : '#ff3b4e';
  }
  paintBadge();
  if (bridge && typeof bridge.onInfo === 'function') {
    bridge.onInfo(function (i) {
      if (i && typeof i === 'object') { info = { ver: i.ver || info.ver, allowed: i.allowed !== false }; paintBadge(); }
    });
  }

  function send(action) {
    if (!bridge || typeof bridge.cmd !== 'function') return;
    try { bridge.cmd(JSON.stringify(action)); } catch (e) {}
  }

  function render(msg) {
    if (!msg || typeof msg.html !== 'string') return;
    if (msg.css && msg.css !== cssEl.textContent) cssEl.textContent = msg.css + '\n#cod-esp-ui{position:static !important;max-height:none !important;}';
    if (msg.html !== lastHtml) {
      lastHtml = msg.html;
      host.innerHTML = msg.html;
    }
    // size the window to the menu
    try {
      var el = host.querySelector('#cod-esp-panel');
      var w = el ? Math.ceil(el.offsetWidth + 24) : 282;
      var h = Math.ceil(Math.max(120, (el ? el.offsetHeight : 360) + 24));
      if (bridge && typeof bridge.panelSize === 'function') bridge.panelSize(w, h);
    } catch (e) {}
  }

  if (bridge && typeof bridge.onPanel === 'function') {
    bridge.onPanel(function (raw) {
      try { render(JSON.parse(raw)); } catch (e) {}
    });
  }

  // --- user actions ---------------------------------------------------------
  host.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var tab = t.closest('[data-tab]');
    if (tab) { e.preventDefault(); e.stopPropagation(); return send({ act: 'click', tab: tab.getAttribute('data-tab') }); }
    var act = t.closest('[data-action]');
    if (act) {
      e.preventDefault(); e.stopPropagation();
      var a = act.getAttribute('data-action');
      if (a === 'minimize') return send({ act: 'click', action: 'minimize' });
      if (a === 'reset') return send({ act: 'click', action: 'reset' });
      if (a === 'bind-key') return; // key binding is not mirrored (needs the page)
      return send({ act: 'click', action: a });
    }
    var launch = t.closest('#cod-esp-panel');
    if (launch && t === e.target && !t.closest('[data-k]')) {
      // clicking the panel body must not pass through to the game
      e.stopPropagation();
    }
  }, true);

  function isText(e) {
    return e.target && (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT');
  }
  host.addEventListener('input', function (e) {
    if (!isText(e)) return;
    var t = e.target, k = t.getAttribute('data-k');
    if (!k) return;
    if (t.type === 'checkbox') return send({ act: 'set', k: k, checked: t.checked, done: true });
    if (t.type === 'range') return send({ act: 'set', k: k, value: Number(t.value), done: false });
    return send({ act: 'set', k: k, value: t.value, done: true });
  });
  host.addEventListener('change', function (e) {
    if (!isText(e)) return;
    var t = e.target, k = t.getAttribute('data-k');
    if (!k) return;
    if (t.type === 'checkbox') return;
    if (t.type === 'range') return send({ act: 'set', k: k, value: Number(t.value), done: true });
    return send({ act: 'set', k: k, value: t.value, done: true });
  });

  // --- window dragging (frameless window) -----------------------------------
  var dragging = null;
  host.addEventListener('pointerdown', function (e) {
    if (e.button !== 0) return;
    var handle = e.target && e.target.closest && e.target.closest('[data-role="drag-handle"]');
    if (!handle) return;
    dragging = { x: e.screenX, y: e.screenY };
    try { handle.style.cursor = 'grabbing'; } catch (err) {}
    e.preventDefault();
  });
  window.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    var dx = e.screenX - dragging.x, dy = e.screenY - dragging.y;
    dragging.x = e.screenX; dragging.y = e.screenY;
    if (bridge && typeof bridge.panelMove === 'function') bridge.panelMove(dx, dy);
  });
  var endDrag = function () { dragging = null; };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  window.addEventListener('blur', endDrag);
})();
