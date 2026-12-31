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
#dvp{position:fixed;right:10px;top:calc(10px + env(safe-area-inset-top,0px));width:216px;z-index:2147483646;
 font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:#d8fff0;background:rgba(5,16,11,.93);
 border:1px solid #1d5b40;border-radius:12px;box-shadow:0 10px 34px rgba(0,0,0,.6);user-select:none;
 -webkit-user-select:none;touch-action:manipulation}
#dvp-h{display:flex;align-items:center;gap:7px;padding:9px 10px;border-bottom:1px solid #14402d;cursor:pointer}
#dvp.min #dvp-h{border-bottom:0}
#dvp-h b{font-weight:700;letter-spacing:.08em;font-size:11px}
#dvp-h em{color:#39d98a;font-style:normal;font-weight:700;font-size:10px}
#dvp-dot{width:8px;height:8px;border-radius:50%;background:#5b6b62;flex:0 0 auto}
#dvp-dot.on{background:#39d98a;box-shadow:0 0 9px #39d98a}
#dvp-min{margin-left:auto;color:#7fe0b5;font-size:15px;padding:0 6px}
#dvp-b{max-height:62vh;overflow:auto;-webkit-overflow-scrolling:touch;padding:8px 10px 10px}
#dvp.min #dvp-b{display:none}
#dvp .g{color:#4fb98a;font-size:9.5px;letter-spacing:.14em;text-transform:uppercase;margin:9px 0 5px}
#dvp .r{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 2px;min-height:34px}
#dvp .sw{width:38px;height:21px;border-radius:11px;background:#20342a;border:1px solid #2f5a45;position:relative;flex:0 0 auto}
#dvp .sw:after{content:'';position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;background:#89a99a;transition:transform .14s}
#dvp .r.on .sw{background:#1c6b45;border-color:#39d98a}
#dvp .r.on .sw:after{transform:translateX(17px);background:#d8fff0}
#dvp .st{display:flex;gap:7px;flex-wrap:wrap;color:#8fd9b8;font-size:10px;margin:2px 0 4px}
#dvp .st b{color:#fff}
#dvp input[type=range]{width:100%;height:26px;-webkit-appearance:none;background:transparent}
#dvp input[type=range]::-webkit-slider-runnable-track{height:4px;background:#1b3a2c;border-radius:2px}
#dvp input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:19px;height:19px;border-radius:50%;background:#39d98a;margin-top:-7px}
#dvp .q{display:flex;gap:6px;margin-top:9px}
#dvp .q button{flex:1;min-height:38px;border-radius:9px;border:1px solid #2f5a45;background:#0d271b;color:#d8fff0;font:inherit;font-size:11px}
#dvp .q button.on{background:#1c6b45;border-color:#39d98a;color:#fff}
#dvp .n{color:#78b497;font-size:10px;line-height:1.5;margin-top:6px}
#dvp .w{color:#ffb3ac}
#dvp-fab{position:fixed;left:8px;top:44%;width:42px;height:42px;border-radius:50%;z-index:2147483645;
 display:flex;align-items:center;justify-content:center;font:700 15px/1 ui-monospace,monospace;color:#c9ffe6;
 background:rgba(5,16,11,.88);border:1px solid #1d5b40;box-shadow:0 6px 18px rgba(0,0,0,.55);
 user-select:none;-webkit-user-select:none;touch-action:none}
#dvp-fab.on{border-color:#39d98a;color:#fff;box-shadow:0 0 14px rgba(57,217,138,.45)}
#dvp-fab i{position:absolute;right:3px;top:3px;width:8px;height:8px;border-radius:50%;background:#5b6b62}
#dvp-fab.on i{background:#39d98a;box-shadow:0 0 8px #39d98a}
`;
  (document.head || document.documentElement).appendChild(css);

  const T = [
    ['ESP', [['esp', 'ESP overlay'], ['box', 'Boxes'], ['health', 'Health bars'], ['name', 'Names'],
      ['dist', 'Distance'], ['skeleton', 'Skeleton'], ['radar', 'Radar'], ['teamCheck', 'Hide mates']]],
    ['AIMBOT', [['aim', 'Aimbot + aimlock'], ['aimHead', 'Skull, not chest'], ['anyAimHead', 'Body shot → head'],
      ['autoKill', 'Auto kill (no fire)']]],
    ['RECOIL', [['noRecoil', 'No recoil'], ['lead', 'Lead moving targets']]],
    ['AMMO', [['infAmmo', 'Pin magazine'], ['noReload', 'No reload']]]
  ];
  const SL = [
    ['headHeight', 'Aim height', 0, 100, 1, (v) => v + '%', (v) => v / 100, (v) => v * 100],
    ['aimFov', 'Aim FOV °', 5, 180, 5, (v) => v + '°', (v) => v, (v) => v],
    ['aimSmooth', 'Snap speed', 5, 100, 5, (v) => v + '%', (v) => v / 100, (v) => v * 100],
    ['headBias', 'Head bias', 0, 60, 5, (v) => v + '%', (v) => v / 100, (v) => v * 100],
    ['fireRange', 'Range m', 20, 500, 10, (v) => v + 'm', (v) => v, (v) => v],
    ['fireHold', 'Lock hold ms', 80, 900, 20, (v) => v + 'ms', (v) => v, (v) => v],
    ['autoKillRate', 'Auto kill rate', 60, 500, 10, (v) => v + 'ms', (v) => v, (v) => v]
  ];

  const el = document.createElement('div');
  el.id = 'dvp';
  let html = `<div id="dvp-h"><span id="dvp-dot"></span><b>DURNITI</b><em>v4</em><span id="dvp-min">—</span></div>
   <div id="dvp-b"><div class="st"><span>src <b id="dvp-src">—</b></span><span>en <b id="dvp-en">0</b></span><span>you <b id="dvp-you">—</b></span><span id="dvp-lock">idle</span></div>
   <div class="st"><span>hp <b id="dvp-hp">—</b></span><span>ammo <b id="dvp-am">—</b></span><span>host <b id="dvp-sa">—</b></span></div>
   <div class="st"><span>shots <b id="dvp-sh">0</b></span><span>heads <b id="dvp-hd">0</b></span><span>in/act <b id="dvp-ia">0/0</b></span></div>\n   <div class="n" id="dvp-verdict" style="color:#ffd23f;margin-top:2px"></div>`;
  for (const [grp, rows] of T) {
    html += `<div class="g">${grp}</div>`;
    for (const [k, label] of rows) html += `<div class="r" data-k="${k}"><span>${label}</span><span class="sw"></span></div>`;
  }
  html += '<div class="g">TUNE</div>';
  for (const [k, label, mn, mx, st, fmt] of SL) {
    const val = Math.round((k === 'headHeight' || k === 'aimSmooth' ? S.settings[k] * 100 : S.settings[k]));
    html += `<div><span style="color:#9fd9bf">${label} <b id="v-${k}">${fmt(val)}</b></span>
      <input type="range" data-s="${k}" min="${mn}" max="${mx}" step="${st}" value="${val}"></div>`;
  }
  html += `<div class="q"><button data-q="aim">AIM</button><button data-q="esp">ESP</button><button data-q="noRecoil">NR</button></div>
   <div class="n" id="dvp-note"></div>
   <div class="n">Aim height 0% = jaw bone, 55% = skull centre (headshot), 100% = crown. Ammo pin is
     client-side only: if <b>host</b> drops to 0 and kills stop, the server is validating.</div>
   <div class="n" id="dvp-dev" style="color:#6fc79b;letter-spacing:.04em;border-top:1px solid #14402d;padding-top:7px">Developer: <b style="color:#39d98a">Tofazzal Hossain</b></div>`;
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

