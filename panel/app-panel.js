// Part 2 app-panel.js (touch UI, localStorage). Contract: postMessage settings in, durniti-telemetry out.
'use strict';

(() => {
  if (window.__durnitiUi) return;
  window.__durnitiUi = true;

  const KEY = 'durnitiSettings';
  const S = {
    settings: {
      esp: true, box: true, skeleton: false, health: true, name: true, dist: true,
      radar: true, tracers: false, teamCheck: true,
      aim: true, aimHead: true, headHeight: 0.55, aimFov: 90, aimSmooth: 0.9,
      autoFire: true, fireRange: 260, aimOnFire: false, fireHold: 300,
      autoKill: true, autoKillRate: 130,
      infAmmo: false, noReload: false, noRecoil: true, lead: true
    },
    tele: {}
  };
  const UIKEY = 'durnitiUI';
  try { Object.assign(S.settings, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  // one-time migration: older saves carry the gated aimbot + pixel cone that never locked
  S.settings.__v = S.settings.__v || 0;
  if (S.settings.__v < 12) {                      // the aimbot is the product: it starts on
    S.settings.aim = true; S.settings.aimFov = Math.max(120, S.settings.aimFov || 90);
    S.settings.__v = 12; save0();
  }
  if (S.settings.__v < 7) {
    S.settings.aimOnFire = false; S.settings.aimFov = 90; S.settings.aimSmooth = 0.9;
    S.settings.fireRange = 260; S.settings.fireHold = 300;
    S.settings.noRecoil = true; S.settings.lead = true; S.settings.__v = 7;
  }
  function save0() { try { localStorage.setItem(KEY, JSON.stringify(S.settings)); } catch (e) {} }
  const save = () => { S.settings.__v = 12; save0(); };
  const push = () => { try { window.postMessage({ __durniti: true, type: 'settings', settings: S.settings }, '*'); } catch (e) {} };

  const css = document.createElement('style');
  css.textContent = `
#dvp{position:fixed;right:12px;top:calc(12px + env(safe-area-inset-top,0px));width:266px;z-index:2147483646;
 font:13px/1.45 system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#e8fff5;
 background:linear-gradient(180deg,rgba(13,24,19,.97),rgba(8,15,12,.97));
 border:1px solid rgba(57,217,138,.22);border-radius:16px;
 box-shadow:0 18px 50px rgba(0,0,0,.62),inset 0 1px 0 rgba(255,255,255,.05);
 -webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);
 user-select:none;-webkit-user-select:none;touch-action:manipulation;overflow:hidden}
#dvp-h{display:flex;align-items:center;gap:10px;padding:12px 13px;cursor:pointer}
#dvp-h .ttl{display:flex;flex-direction:column;line-height:1.2;min-width:0}
#dvp-h b{font-size:12px;font-weight:700;letter-spacing:.18em}
#dvp-h i{font-style:normal;font-size:10.5px;color:#7fae9b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:172px}
#dvp-dot{width:9px;height:9px;border-radius:50%;background:#3c5348;flex:0 0 auto;transition:background .2s,box-shadow .2s}
#dvp-dot.on{background:#39d98a;box-shadow:0 0 10px rgba(57,217,138,.85)}
#dvp-min{margin-left:auto;width:23px;height:23px;flex:0 0 auto;display:flex;align-items:center;justify-content:center;
 border-radius:8px;background:rgba(255,255,255,.07);color:#b6e6d1;font-size:14px;line-height:1}
#dvp-b{max-height:66vh;overflow:auto;padding:0 12px 12px;-webkit-overflow-scrolling:touch}
#dvp-b::-webkit-scrollbar{width:6px}
#dvp-b::-webkit-scrollbar-thumb{background:rgba(57,217,138,.25);border-radius:3px}
#dvp .stats{display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin:0 0 9px}
#dvp .pill{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.05);border-radius:11px;padding:7px 4px;text-align:center}
#dvp .pill s{display:block;text-decoration:none;font-size:9px;letter-spacing:.11em;text-transform:uppercase;color:#77a594;margin-bottom:1px}
#dvp .pill b{font-size:14px;font-weight:700;color:#fff}
#dvp-verdict{font-size:11px;color:#ffd23f;background:rgba(255,210,63,.07);border:1px solid rgba(255,210,63,.16);
 border-radius:10px;padding:6px 9px;margin-bottom:6px}
#dvp .g{font-size:9.5px;letter-spacing:.17em;text-transform:uppercase;color:#5f9b83;font-weight:600;margin:11px 2px 3px}
#dvp .r{display:flex;align-items:center;gap:10px;padding:8px 2px;border-top:1px solid rgba(255,255,255,.05)}
#dvp .g+.r{border-top:0}
#dvp .r .lb{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
#dvp .r .lb b{font-weight:500;font-size:12.5px;color:#dff7ec}
#dvp .r .lb s{text-decoration:none;font-size:10.5px;color:#6d9a89;line-height:1.3}
#dvp .sw{width:40px;height:23px;border-radius:12px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.09);
 position:relative;flex:0 0 auto;transition:background .16s,border-color .16s}
#dvp .sw:after{content:'';position:absolute;top:2px;left:2px;width:17px;height:17px;border-radius:50%;
 background:#93b3a5;transition:transform .16s,background .16s}
#dvp .r.on .sw{background:linear-gradient(180deg,#2bd07f,#189f5d);border-color:#39d98a}
#dvp .r.on .sw:after{transform:translateX(17px);background:#fff}
#dvp .sl{padding:9px 2px 3px;border-top:1px solid rgba(255,255,255,.05)}
#dvp .sl .hd{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12.5px;color:#dff7ec}
#dvp .sl .hd em{font-style:normal;font-size:11px;font-weight:600;color:#8be3ba;background:rgba(57,217,138,.13);
 border-radius:7px;padding:1px 8px;min-width:38px;text-align:center}
#dvp input[type=range]{width:100%;height:24px;-webkit-appearance:none;appearance:none;background:transparent;outline:none}
#dvp input[type=range]::-webkit-slider-runnable-track{height:5px;border-radius:3px;background:rgba(255,255,255,.13)}
#dvp input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:17px;height:17px;border-radius:50%;
 background:#39d98a;margin-top:-6px;box-shadow:0 1px 5px rgba(0,0,0,.45)}
#dvp input[type=range]::-moz-range-track{height:5px;border-radius:3px;background:rgba(255,255,255,.13)}
#dvp input[type=range]::-moz-range-thumb{width:17px;height:17px;border:0;border-radius:50%;background:#39d98a}
#dvp .foot{display:flex;flex-wrap:wrap;gap:4px 10px;font-size:10px;color:#6d9a89;margin-top:10px;padding-top:8px;
 border-top:1px solid rgba(255,255,255,.06)}
#dvp .foot b{color:#bfe9d6;font-weight:600}
#dvp .made{margin-top:5px;font-size:10px;color:#5f8d7b;border:0;padding:0}
#dvp .made b{color:#39d98a}
#dvp-note{font-size:10.5px;color:#7fae9b;margin-top:6px}
#dvp-note .w{color:#ffb3ac}
#dvp-fab{position:fixed;left:8px;top:44%;width:46px;height:46px;border-radius:50%;z-index:2147483645;
 display:flex;align-items:center;justify-content:center;font:700 15px/1 system-ui,sans-serif;color:#c9ffe6;
 background:linear-gradient(180deg,rgba(13,24,19,.95),rgba(8,15,12,.95));
 border:1px solid rgba(57,217,138,.3);box-shadow:0 8px 22px rgba(0,0,0,.55);
 user-select:none;-webkit-user-select:none;touch-action:none}
#dvp-fab.on{border-color:#39d98a;color:#fff;box-shadow:0 0 16px rgba(57,217,138,.45)}
#dvp-fab i{position:absolute;right:4px;top:4px;width:8px;height:8px;border-radius:50%;background:#3c5348}
#dvp-fab.on i{background:#39d98a;box-shadow:0 0 8px #39d98a}
`;
  (document.head || document.documentElement).appendChild(css);

  // friendly names only: no product jargon in the panel
  const T = [
    ['Visuals', [
      ['esp', 'See enemies', 'Highlight players through walls'],
      ['box', 'Boxes', 'Frame around each enemy'],
      ['health', 'Health bar', 'How much HP they have left'],
      ['name', 'Names', 'Name on the tag'],
      ['dist', 'Distance', 'Metres to the enemy'],
      ['skeleton', 'Bones', 'Skeleton lines on the body'],
      ['radar', 'Mini radar', 'Nearby enemies in the corner'],
      ['teamCheck', 'Only enemies', 'Teammates stay hidden']
    ]],
    ['Aim', [
      ['aim', 'Aim assist', 'Locks on while you shoot'],
      ['aimHead', 'Head shots', 'Always lands on the skull'],
      ['anyAimHead', 'Chest counts as head', 'Body shots snap up to the head'],
      ['autoKill', 'Hands-free kills', 'Fires by itself at anyone in front']
    ]],
    ['Recoil', [
      ['noRecoil', 'No recoil', 'The gun stays on target'],
      ['lead', 'Follow runners', 'Aims ahead of moving targets']
    ]],
    ['Ammo', [
      ['infAmmo', 'Endless ammo', 'Keeps the magazine full'],
      ['noReload', 'No reload', 'Skips the reload wait']
    ]]
  ];
  const SL = [
    ['headHeight', 'Where it hits', 0, 100, 1, (v) => v + '%', (v) => v / 100, (v) => v * 100],
    ['aimSmooth', 'Snap speed', 5, 100, 5, (v) => v + '%', (v) => v / 100, (v) => v * 100],
    ['aimFov', 'Aim window', 5, 180, 5, (v) => v + '°', (v) => v, (v) => v],
    ['headBias', 'Head offset', 0, 60, 5, (v) => v + '%', (v) => v / 100, (v) => v * 100],
    ['fireRange', 'Max distance', 20, 500, 10, (v) => v + 'm', (v) => v, (v) => v],
    ['fireHold', 'Lock hold', 80, 900, 20, (v) => v + 'ms', (v) => v, (v) => v],
    ['autoKillRate', 'Firing pace', 60, 500, 10, (v) => v + 'ms', (v) => v, (v) => v]
  ];

  const el = document.createElement('div');
  el.id = 'dvp';
  let html = `<div id="dvp-h"><span id="dvp-dot"></span>
     <div class="ttl"><b>DURNITI</b><i id="dvp-lock">starting…</i></div>
     <span id="dvp-min">—</span></div>
   <div id="dvp-b">
     <div class="stats">
       <div class="pill"><s>Enemies</s><b id="dvp-en">0</b></div>
       <div class="pill"><s>Health</s><b id="dvp-hp">—</b></div>
       <div class="pill"><s>Ammo</s><b id="dvp-am">—</b></div>
     </div>
     <div id="dvp-verdict">connecting…</div>`;
  for (const [grp, rows] of T) {
    html += `<div class="g">${grp}</div>`;
    for (const [k, label, hint] of rows) {
      html += `<div class="r" data-k="${k}"><span class="lb"><b>${label}</b><s>${hint}</s></span><span class="sw"></span></div>`;
    }
  }
  html += '<div class="g">Fine tuning</div>';
  for (const [k, label, mn, mx, st, fmt] of SL) {
    const val = Math.round((k === 'headHeight' || k === 'aimSmooth' ? S.settings[k] * 100 : S.settings[k]));
    html += `<div class="sl"><div class="hd"><span>${label}</span><em id="v-${k}">${fmt(val)}</em></div>
      <input type="range" data-s="${k}" min="${mn}" max="${mx}" step="${st}" value="${val}"></div>`;
  }
  html += `<div class="foot">
      <span>link <b id="dvp-src">—</b></span><span>you <b id="dvp-you">—</b></span>
      <span>mag <b id="dvp-sa">—</b></span><span>shots <b id="dvp-sh">0</b></span>
      <span>heads <b id="dvp-hd">0</b></span><span>sync <b id="dvp-ia">0/0</b></span>
    </div>
   <div id="dvp-note"></div>
   <div class="foot made">made by <b>Tofazzal Hossain</b></div>`;
  el.innerHTML = html;
  // ---- floating button (drag it anywhere, tap to open the panel) --------------
  const fab = document.createElement('div');
  fab.id = 'dvp-fab';
  fab.innerHTML = 'D<i></i>';
  fab.style.display = 'none';
  {
    let dragging = false, dx = 0, dy = 0, moved = 0;
    const clampTo = (v, max) => Math.max(0, Math.min(max, v));
    fab.addEventListener('pointerdown', (e) => {
      dragging = true; moved = 0;
      const r = fab.getBoundingClientRect();
      dx = e.clientX - r.left; dy = e.clientY - r.top;
      try { fab.setPointerCapture(e.pointerId); } catch (err) {}
      e.stopPropagation();
    }, { passive: true });
    fab.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      moved += Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0);
      const l = clampTo(e.clientX - dx, innerWidth - 44), t = clampTo(e.clientY - dy, innerHeight - 44);
      fab.style.left = l + 'px'; fab.style.top = t + 'px';
    }, { passive: true });
    fab.addEventListener('pointerup', (e) => {
      dragging = false;
      try { const u = JSON.parse(localStorage.getItem(UIKEY) || '{}'); u.fx = fab.style.left; u.fy = fab.style.top; localStorage.setItem(UIKEY, JSON.stringify(u)); } catch (err) {}
      if (moved < 6) { e.preventDefault(); setMin(false); }
    }, { passive: false });
  }

  const mount = () => {
    const top = document.fullscreenElement || document.webkitFullscreenElement;
    const p = top || document.body || document.documentElement;
    p.appendChild(el);
    if (fab && !fab.isConnected) p.appendChild(fab);
  };
  mount();
  setInterval(() => { if (!el.isConnected) mount(); }, 600);

  // ---- interactions ----------------------------------------------------------
  el.querySelectorAll('[data-k]').forEach((row) => {
    const k = row.getAttribute('data-k');
    row.classList.toggle('on', !!S.settings[k]);
    row.addEventListener('click', () => {
      S.settings.aimExplicit = true; S.settings[k] = !S.settings[k]; row.classList.toggle('on', S.settings[k]); save(); push(); }, { passive: true });
  });
  el.querySelectorAll('[data-s]').forEach((inp) => {
    const k = inp.getAttribute('data-s');
    const spec = SL.find((x) => x[0] === k);
    inp.addEventListener('input', () => {
      const raw = +inp.value;
      S.settings[k] = spec[6](raw);
      const v = el.querySelector('#v-' + k); if (v) v.textContent = spec[5](raw);
      save(); push();
    }, { passive: true });
  });
  el.querySelectorAll('[data-q]').forEach((b) => {
    const k = b.getAttribute('data-q');
    const sync = () => b.classList.toggle('on', !!S.settings[k]);
    sync();
    b.addEventListener('click', () => {
      S.settings[k] = !S.settings[k]; sync(); save(); push();
      const row = el.querySelector(`[data-k="${k}"]`); if (row) row.classList.toggle('on', S.settings[k]);
    }, { passive: true });
    b.__sync = sync;
  });
  // tap the header to close the panel and leave the floating D button; drag the header to move it.
  const setMin = (v) => {
    el.classList.toggle('min', !!v);
    el.style.display = v ? 'none' : '';
    if (fab) fab.style.display = v ? 'flex' : 'none';
    const g = el.querySelector('#dvp-min'); if (g) g.textContent = v ? '+' : '—';
    try { const u = JSON.parse(localStorage.getItem(UIKEY) || '{}'); u.min = !!v; localStorage.setItem(UIKEY, JSON.stringify(u)); } catch (e) {}
  };
  const isMin = () => el.classList.contains('min');
  let lastDragAt = 0;
  el.querySelector('#dvp-h').addEventListener('click', () => {
    if (Date.now() - lastDragAt < 350) return;      // this was a drag, not a tap
    setMin(!isMin());
  });
  try {
    const u = JSON.parse(localStorage.getItem(UIKEY) || '{}');
    if (u.fx) fab.style.left = u.fx;
    if (u.fy) fab.style.top = u.fy;
    if (u.px) { el.style.right = 'auto'; el.style.left = u.px; }
    if (u.py) el.style.top = u.py;
    setMin(!!u.min);
  } catch (e) { setMin(true); }

  // drag by header — touch and mouse
  const head = el.querySelector('#dvp-h');
  let drag = null;
  let moved = 0;
  const down = (x, y) => { const r = el.getBoundingClientRect(); drag = { dx: x - r.left, dy: y - r.top, ox: x, oy: y }; moved = 0; };
  const end = () => {
    if (drag && moved >= 9) {
      lastDragAt = Date.now();
      try { const u = JSON.parse(localStorage.getItem(UIKEY) || '{}'); u.px = el.style.left; u.py = el.style.top; localStorage.setItem(UIKEY, JSON.stringify(u)); } catch (e) {}
    }
    drag = null;
  };
  const move = (x, y) => {
    if (!drag) return;
    moved = Math.max(moved, Math.hypot(x - drag.ox, y - drag.oy));
    el.style.left = Math.max(0, Math.min(innerWidth - 90, x - drag.dx)) + 'px';
    el.style.top = Math.max(0, Math.min(innerHeight - 46, y - drag.dy)) + 'px';
    el.style.right = 'auto';
  };
  head.addEventListener('touchstart', (e) => { const t = e.touches[0]; down(t.clientX, t.clientY); }, { passive: true });
  head.addEventListener('touchmove', (e) => { const t = e.touches[0]; move(t.clientX, t.clientY); }, { passive: true });
  head.addEventListener('touchend', end, { passive: true });
  head.addEventListener('touchcancel', end, { passive: true });
  head.addEventListener('mousedown', (e) => down(e.clientX, e.clientY));
  addEventListener('mousemove', (e) => move(e.clientX, e.clientY));
  addEventListener('mouseup', end);

  // ---- telemetry from page-hook.js ------------------------------------------
  addEventListener('durniti-telemetry', (e) => {
    const d = e.detail || {};
    S.tele = d;
    const t = (id, v) => { const n = el.querySelector('#' + id); if (n) n.textContent = v; };
    const dot = el.querySelector('#dvp-dot'); dot.className = d.snapReady ? 'on' : '';
    if (fab) fab.classList.toggle('on', !!d.snapReady && (d.enemies || 0) >= 0);
    t('dvp-src', d.src ? d.src + ':' + (d.fireSrc || '-') : (d.snapReady ? 'ok' : 'waiting'));
    t('dvp-you', (d.you >= 0 ? d.you : '—') + '/' + (d.rows || 0) + (d.side ? ' ' + d.side : ''));
    t('dvp-en', d.enemies || 0);
    t('dvp-hp', Number.isFinite(d.hp) ? Math.round(d.hp) : '—');
    t('dvp-am', Number.isFinite(d.ammo) ? d.ammo : '—');
    t('dvp-sa', Number.isFinite(d.serverAmmo) ? d.serverAmmo : '—');
    t('dvp-sh', (d.shots || 0) + (d.akShots ? '·ak' + d.akShots : ''));
    t('dvp-hd', (d.heads || 0) + (d.hits ? '/' + d.hits : ''));
    t('dvp-ia', (d.inSeen || 0) + '/' + (d.actSeen || 0));
    t('dvp-verdict', d.verdict || '');
    const lk = el.querySelector('#dvp-lock');
    lk.textContent = d.locked ? 'LOCKED' : (d.reason || 'no target');
    lk.style.color = d.locked ? '#ffd23f' : '#8fd9b8';
    el.querySelectorAll('[data-q]').forEach((b) => b.__sync && b.__sync());
    const note = el.querySelector('#dvp-note');
    if (!d.snapReady) note.textContent = 'waiting';
    else if (!d.overlayOn) note.innerHTML = '<span class="w">overlay gone</span>';
    else if (!d.draws) note.innerHTML = '<span class="w">no draw</span>';
    else note.textContent = '';
  });

  push();
  setInterval(push, 4000);            // survive a page reload that re-created the hook
  setInterval(() => window.postMessage({ __durniti: true, type: 'ping' }, '*'), 3000);
})();

