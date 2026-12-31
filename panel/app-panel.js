// Part 2 app-panel.js (touch UI, localStorage). Contract: postMessage settings in, durniti-telemetry out.
'use strict';

(() => {
  if (window.__durnitiUi) return;
  window.__durnitiUi = true;

  const KEY = 'durnitiSettings';
  // the floating button wears the game's own mark (webp, 3.9 KB, no network needed)
  const LOGO = 'data:image/webp;base64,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';
  const S = {
    settings: {
      esp: true, box: true, skeleton: false, health: true, name: true, dist: true,
      radar: true, tracers: false, teamCheck: true,
      aim: true, aimHead: true, headHeight: 0.55, aimFov: 90, aimSmooth: 0.9,
      autoFire: true, fireRange: 260, aimOnFire: false, fireHold: 300,
      autoKill: true, autoKillRate: 130, fireLock: true,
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
#dvp-diag{font-size:10px;color:#8be3ba;background:rgba(57,217,138,.08);border:1px solid rgba(57,217,138,.14);
 border-radius:9px;padding:5px 8px;margin-top:8px;letter-spacing:.02em}
#dvp-test{width:100%;margin-top:6px;min-height:32px;border-radius:9px;border:1px solid rgba(57,217,138,.28);
 background:rgba(57,217,138,.1);color:#bff3d8;font:inherit;font-size:11.5px}
#dvp-note .w{color:#ffb3ac}
#dvp-fab{position:fixed;left:10px;top:44%;width:68px;height:68px;border-radius:20px;z-index:2147483645;
 display:flex;align-items:center;justify-content:center;
 background:#0a1310 url(${LOGO}) center/88% no-repeat;
 border:1px solid rgba(57,217,138,.35);
 box-shadow:0 8px 22px rgba(0,0,0,.55),inset 0 0 0 1px rgba(255,255,255,.04);
 user-select:none;-webkit-user-select:none;touch-action:none;transition:box-shadow .18s,border-color .18s}
#dvp-fab.on{border-color:#39d98a;box-shadow:0 0 18px rgba(57,217,138,.45),0 8px 22px rgba(0,0,0,.55)}
#dvp-fab i{position:absolute;right:5px;top:5px;width:9px;height:9px;border-radius:50%;background:#3c5348;
 border:1px solid rgba(0,0,0,.55)}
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
      ['fireLock', 'Lock on fire', 'Every bullet snaps to the head'],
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
     <div id="dvp-verdict">connecting…</div>
     <div id="dvp-diag">aim engine warming up…</div>
     <button id="dvp-test">Test shot — prove the lock</button>`;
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
  fab.innerHTML = '<i></i>';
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
      const l = clampTo(e.clientX - dx, innerWidth - 70), t = clampTo(e.clientY - dy, innerHeight - 70);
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
    const diag = el.querySelector('#dvp-diag');
    if (diag) {
      const seen = d.fireSeen || 0, rew = d.fireRewritten || 0, cam = d.camLock || 0, hit = d.hits || 0;
      diag.textContent = 'shots ' + rew + '/' + seen + ' onto the head · pulled ' + (d.aimDelta || 0) + '°'
        + ' · view ' + (cam ? 'locked' : 'free') + ' · hits ' + hit;
      diag.style.color = rew && !hit ? '#ffd23f' : '#8be3ba';
      const tp = (d.types || []).slice(0, 3).map((t) => t[0] + ' ' + t[1]).join(' · ');
      if (tp) diag.textContent += ' · wire: ' + tp;
    }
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

  const testBtn = el.querySelector('#dvp-test');
  if (testBtn) testBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    try {
      const api = window.__durnitiApi;
      const ok = api && api.testShot ? api.testShot() : false;
      testBtn.textContent = ok ? 'shot sent to the head ✓' : 'no enemy in the aim window';
      setTimeout(() => { testBtn.textContent = 'Test shot — prove the lock'; }, 1600);
    } catch (err) { testBtn.textContent = 'test shot failed'; }
  }, { passive: true });

  push();
  setInterval(push, 4000);            // survive a page reload that re-created the hook
  setInterval(() => window.postMessage({ __durniti: true, type: 'ping' }, '*'), 3000);
})();

