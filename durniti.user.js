// ==UserScript==
// @name         DURNITI — packet aim / ESP / recoil comp
// @namespace    smith.workshop.durniti
// @version      1.0.0
// @description  Wire-layer aim, ESP overlay and self-learning recoil compensation for play.callofdurniti.com. No native hooks, no synthetic input.
// @author       smith
// @match        https://callofdurniti.com/*
// @match        https://play.callofdurniti.com/*
// @run-at       document-start
// @grant        none
// @inject-into  page
// @noframes
// ==/UserScript==
// language: JavaScript, file: durniti-core.js, target: play.callofdurniti.com (userscript + Android WebView)
// Engine for Call of Durniti. Packet-layer aim/ESP. No native patching, no synthetic input.
//
// Wire facts this is built on (derived from the shipped bundle, chunk index-C6xERIJy / skins / viewsize):
//   out : ws.send('42' + JSON.stringify([event, payload]))
//         in  -> 42["in",  [seq, mx, mz, yaw, pitch, buttons]]
//         fire-> 42["act", ["f", weaponSlot, alt, yaw, pitch, seq]]
//   in  : 42["s", {t, ph, p:[[pid,x,y,z,yaw,pitch,hp,flags,slot,emote,faction,f13,team,optic,gun]...],
//                  n:[[id,kind,x,y,z,yaw,?,state]...], ev:[["tr",1,x,y,z,gun]|["hit",...]...], me:{...}}]
//   flags: GROUND 1 | CROUCH 2 | SPRINT 4 | DEAD 8 | HID 16384
//   hit volumes: body capsule height 1.8, head zone = top 0.30 m of (crouch ? 1.15 : 1.70)  -> head centre 1.55 / 1.00
//   forward vector: f = (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch))   (camera rotation order YXZ, -Z fwd)
(function () {
  'use strict';
  if (window.__DURNITI__) return;
  window.__DURNITI__ = true;

  const KEY = 'cod.durniti.v1';
  const FLAG = { GROUND: 1, CROUCH: 2, SPRINT: 4, DEAD: 8, HID: 16384 };
  const HEAD_STAND = 1.55, HEAD_CROUCH = 1.00, EYE_STAND = 1.55, EYE_CROUCH = 1.00;
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;

  const CFG = Object.assign({
    master: true,
    esp: true, box: true, health: true, name: true, dist: true, head: true, line: false,
    skeletons: false, espBots: true, maxDist: 260, espAlpha: 0.95,

    aim: true, aimOnFire: true, aimKeyMode: 'fire',        // fire | always (always == rewrites 'in' too)
    aimBone: 'head',                                        // head | chest
    aimFov: 18, maxOffset: 45,                              // degrees
    leadMs: 90, smooth: 0.85, jitter: 0.28, missChance: 0,
    aimBots: false, pitchClamp: 1.55,
    recoilComp: true,

    camHook: true, hud: true, debug: false
  }, (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } })());
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(CFG)); } catch (e) {} };

  // ---------------------------------------------------------------- state
  const S = {
    myPid: -1, myTeam: -1, myFaction: -1, helloPid: -1,
    players: new Map(),      // pid -> rec
    bots: new Map(),         // id -> rec
    me: null,                // {x,y,z,yaw,pitch,flags,team,vx,vz,at}
    snaps: 0, snapAt: 0, snapHz: 0,
    wire: 0, sents: 0,
    cam: null,               // {px,py,pz, rx,ry,rz, ux,uy,uz, fx,fy,fz, fov, aspect, zoom}
    camAt: 0,
    recoil: {},              // gun -> [ {y,p,n} ]
    shots: [],               // pending outbound fire acts for recoil learning
    shotIdx: 0, lastShotAt: 0, lastGun: -1,
    target: null, lastAim: null,
    err: ''
  };

  // ---------------------------------------------------------------- math
  const wrapPi = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const fwdOf = (yaw, pitch) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  const dirToAngles = (dx, dy, dz) => {
    const l = Math.hypot(dx, dy, dz) || 1e-6;
    return { yaw: Math.atan2(-dx, -dz), pitch: Math.asin(clamp(dy / l, -1, 1)) };
  };
  const angBetween = (y1, p1, y2, p2) => {
    const a = fwdOf(y1, p1), b = fwdOf(y2, p2);
    const d = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1);
    return Math.acos(d) * R2D;
  };

  // ---------------------------------------------------------------- self position/aim
  function eyePos() {
    const m = S.me;
    if (!m) return null;
    return [m.x, m.y + ((m.flags & FLAG.CROUCH) ? EYE_CROUCH : EYE_STAND), m.z];
  }

  // aim source: real camera when the three.js hook is live, else last snapshot echo
  function clientAim() {
    const c = S.cam;
    if (c && performance.now() - S.camAt < 400) {
      const yaw = Math.atan2(-c.fx, -c.fz);
      const pitch = Math.asin(clamp(c.fy, -1, 1));
      return { yaw, pitch, fresh: true };
    }
    if (S.me) return { yaw: S.me.yaw, pitch: S.me.pitch, fresh: false };
    return null;
  }

  // ---------------------------------------------------------------- snapshot ingest
  function ingestSnap(s) {
    if (!s || !Array.isArray(s.p)) return;
    const now = performance.now();
    S.snaps++;
    if (now - S.snapAt > 1000) { S.snapHz = Math.round(S.snaps * 1000 / (now - S.snapAt)); S.snaps = 0; S.snapAt = now; }
    if (s.me && typeof s.me.tm === 'number') S.myTeam = s.me.tm;

    const seen = new Set();
    const rows = [];
    for (const r of s.p) {
      if (!Array.isArray(r) || r.length < 8) continue;
      const pid = r[0], x = r[1], y = r[2], z = r[3];
      rows.push({ pid, x, y, z, yaw: r[4], pitch: r[5], hp: r[6], flags: r[7], slot: r[8], faction: r[10], team: r[12], optic: r[13], gun: r[14] });
      seen.add(pid);
    }

    // who am I
    if (S.myPid < 0 || !seen.has(S.myPid)) S.myPid = guessSelf(rows, s);

    for (const row of rows) {
      if (row.pid === S.myPid) {
        const vx = row.x - (S.me ? S.me.x : row.x), vz = row.z - (S.me ? S.me.z : row.z);
        S.me = { x: row.x, y: row.y, z: row.z, yaw: row.yaw, pitch: row.pitch, flags: row.flags, team: row.team, at: now, vx, vz };
        S.myTeam = row.team;
        S.myFaction = row.faction;
        continue;
      }
      const p = S.players.get(row.pid) || { pid: row.pid, vx: 0, vz: 0, at: 0, hx: row.x, hz: row.z };
      const dt = p.at ? Math.max(1, now - p.at) / 1000 : 0;
      if (dt > 0.03 && dt < 1.2) {
        const nvx = (row.x - p.hx) / dt, nvz = (row.z - p.hz) / dt;
        p.vx = p.vx * 0.6 + nvx * 0.4; p.vz = p.vz * 0.6 + nvz * 0.4;
      }
      p.hx = row.x; p.hz = row.z; p.at = now;
      p.x = row.x; p.y = row.y; p.z = row.z;
      p.yaw = row.yaw; p.pitch = row.pitch; p.hp = row.hp; p.flags = row.flags;
      p.team = row.team; p.faction = row.faction; p.gun = row.gun; p.slot = row.slot;
      p.bot = false;
      S.players.set(row.pid, p);
    }
    for (const pid of [...S.players.keys()]) if (!seen.has(pid)) S.players.delete(pid);

    // bots (no team field: neutral colour, off by default for aim)
    const bseen = new Set();
    if (Array.isArray(s.n)) for (const r of s.n) {
      if (!Array.isArray(r) || r.length < 6) continue;
      const id = r[0];
      bseen.add(id);
      const b = S.bots.get(id) || { id, vx: 0, vz: 0, at: 0, hx: r[2], hz: r[4] };
      const dt = b.at ? Math.max(1, now - b.at) / 1000 : 0;
      if (dt > 0.03 && dt < 1.2) {
        b.vx = b.vx * 0.6 + ((r[2] - b.hx) / dt) * 0.4;
        b.vz = b.vz * 0.6 + ((r[4] - b.hz) / dt) * 0.4;
      }
      b.hx = r[2]; b.hz = r[4]; b.at = now;
      b.x = r[2]; b.y = r[3] || 0; b.z = r[4]; b.yaw = r[5]; b.flags = (r[7] & 8) ? FLAG.DEAD : 0; b.hp = 100;
      b.bot = true; b.team = -99;
      S.bots.set(id, b);
    }
    for (const id of [...S.bots.keys()]) if (!bseen.has(id)) S.bots.delete(id);

    if (Array.isArray(s.ev)) learnRecoil(s.ev);
  }

  // hello ack gave us nothing? fall back to motion signature: the row whose velocity matches me.v*.
  function guessSelf(rows, s) {
    if (S.helloPid >= 0 && rows.some(r => r.pid === S.helloPid)) return S.helloPid;
    const vx = s.me && typeof s.me.vx === 'number' ? s.me.vx : null;
    if (vx === null || rows.length === 0) return rows.length === 1 ? rows[0].pid : -1;
    let best = rows[0].pid, bestD = Infinity;
    for (const r of rows) {
      const p = S.players.get(r.pid);
      if (!p || !p.at) continue;
      const d = Math.hypot(p.vx - s.me.vx, p.vz - s.me.vz);
      if (d < bestD) { bestD = d; best = r.pid; }
    }
    return best;
  }

  // ---------------------------------------------------------------- recoil learning
  // Each fired bullet answers with a trace endpoint ["tr",1,x,y,z,gun]. Compare the observed
  // direction with what we sent: the residual is the server's recoil (+ spread, which averages out).
  function learnRecoil(ev) {
    if (!CFG.recoilComp) return;
    for (const e of ev) {
      if (!Array.isArray(e) || e[0] !== 'tr' || e.length < 6) continue;
      if (!S.shots.length) continue;
      const shot = S.shots.shift();
      const gun = e[5];
      const o = shot.eye;
      const dx = e[2] - o[0], dy = e[3] - o[1], dz = e[4] - o[2];
      if (Math.hypot(dx, dy, dz) < 1.5) continue;
      const obs = dirToAngles(dx, dy, dz);
      const dyaw = wrapPi(obs.yaw - shot.yaw);
      const dpitch = obs.pitch - shot.pitch;
      if (Math.abs(dyaw) > 0.25 || Math.abs(dpitch) > 0.25) continue;   // outlier (wall clamp / ricochet)
      const tbl = S.recoil[gun] || (S.recoil[gun] = []);
      const i = clamp(shot.idx, 0, 29);
      const cell = tbl[i] || (tbl[i] = { y: 0, p: 0, n: 0 });
      cell.n++;
      const k = Math.max(0.06, 1 / Math.min(cell.n, 24));
      cell.y += (dyaw - cell.y) * k;
      cell.p += (dpitch - cell.p) * k;
    }
    if (S.shots.length > 24) S.shots.splice(0, S.shots.length - 24);
  }
  function recoilOf(gun, idx) {
    if (!CFG.recoilComp) return { y: 0, p: 0 };
    const tbl = S.recoil[gun];
    if (!tbl) return { y: 0, p: 0 };
    const cell = tbl[clamp(idx, 0, 29)];
    if (!cell || cell.n < 3) return { y: 0, p: 0 };
    return { y: clamp(cell.y, -0.06, 0.06), p: clamp(cell.p, -0.10, 0.10) };
  }

  // ---------------------------------------------------------------- targeting
  function predict(p) {
    const lead = CFG.leadMs / 1000;
    return [p.x + p.vx * lead, p.y, p.z + p.vz * lead];
  }
  function boneY(p) {
    if (CFG.aimBone === 'chest') return 1.15;
    return (p.flags & FLAG.CROUCH) ? HEAD_CROUCH : HEAD_STAND;
  }
  function candidates() {
    const out = [];
    const push = (p) => {
      if (p.flags & FLAG.DEAD) return;
      if (p.bot && !CFG.aimBots) return;
      if (!p.bot && p.team === S.myTeam) return;
      out.push(p);
    };
    for (const p of S.players.values()) push(p);
    if (CFG.aimBots) for (const b of S.bots.values()) push(b);
    return out;
  }

  function pickTarget(baseYaw, basePitch) {
    const eye = eyePos();
    if (!eye) return null;
    let best = null, bestScore = Infinity;
    for (const p of candidates()) {
      const [tx, , tz] = predict(p);
      const ty = p.y + boneY(p);
      const dx = tx - eye[0], dy = ty - eye[1], dz = tz - eye[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 0.6 || dist > CFG.maxDist) continue;
      const a = dirToAngles(dx, dy, dz);
      const off = angBetween(baseYaw, basePitch, a.yaw, a.pitch);
      if (off > CFG.aimFov) continue;
      const score = off * 1.0 + dist * 0.02;
      if (score < bestScore) { bestScore = score; best = { p, yaw: a.yaw, pitch: a.pitch, dist, off }; }
    }
    return best;
  }

  function computeAim(baseYaw, basePitch, gun, idx) {
    const t = pickTarget(baseYaw, basePitch);
    if (!t) { S.target = null; return null; }
    let yaw = t.yaw, pitch = t.pitch;

    // recoil the server will add to this shot: subtract it so the bullet leaves on the true line
    const rc = recoilOf(gun, idx);
    yaw -= rc.y; pitch -= rc.p;

    // human bounds: never whip further than maxOffset from where the player is actually looking
    let dy = wrapPi(yaw - baseYaw), dp = pitch - basePitch;
    const maxOff = CFG.maxOffset * D2R;
    const mag = Math.hypot(dy, dp);
    if (mag > maxOff) { const s = maxOff / mag; dy *= s; dp *= s; }
    // partial lead-in, so slow flicks stay slow
    if (CFG.smooth < 1) { dy *= CFG.smooth; dp *= CFG.smooth; }
    yaw = baseYaw + dy; pitch = clamp(basePitch + dp, -CFG.pitchClamp, CFG.pitchClamp);

    if (Math.random() < CFG.missChance) {
      yaw += (Math.random() - 0.5) * 3 * D2R;
      pitch += (Math.random() - 0.5) * 3 * D2R;
    }
    if (CFG.jitter > 0) {
      yaw += (Math.random() - 0.5) * CFG.jitter * D2R;
      pitch += (Math.random() - 0.5) * CFG.jitter * D2R;
    }
    S.target = t.p.pid ?? t.p.id ?? null;
    return { yaw, pitch, target: t };
  }

  // ---------------------------------------------------------------- wire rewrite
  const r4 = v => Math.round(v * 1e4) / 1e4;

  function onOutbound(str) {
    if (str.slice(0, 2) !== '42') return str;
    let arr;
    try { arr = JSON.parse(str.slice(2)); } catch (e) { return str; }
    if (!Array.isArray(arr) || typeof arr[0] !== 'string') return str;

    if (arr[0] === 'act' && Array.isArray(arr[1])) {
      const act = arr[1];
      if (act[0] !== 'f' || !CFG.master || !CFG.aim) return str;
      const yaw = Number(act[3]), pitch = Number(act[4]);
      if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return str;
      const gun = Number(act[1]);
      const now = performance.now();
      S.shotIdx = (gun === S.lastGun && now - S.lastShotAt < 450) ? S.shotIdx + 1 : 0;
      S.lastGun = gun; S.lastShotAt = now;

      const eye = eyePos();
      const aim = computeAim(yaw, pitch, gun, S.shotIdx);
      if (!aim) return str;
      if (eye) { S.shots.push({ eye, yaw: aim.yaw, pitch: aim.pitch, idx: S.shotIdx }); if (S.shots.length > 24) S.shots.shift(); }
      act[3] = r4(aim.yaw); act[4] = r4(aim.pitch);
      S.lastAim = aim;
      S.wire++;
      return '42' + JSON.stringify(arr);
    }

    if (arr[0] === 'in' && Array.isArray(arr[1]) && CFG.aimKeyMode === 'always' && CFG.master && CFG.aim) {
      const p = arr[1];
      const yaw = Number(p[3]), pitch = Number(p[4]);
      if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return str;
      const aim = computeAim(yaw, pitch, S.lastGun, S.shotIdx);
      if (!aim) return str;
      // keep world movement identical: rotate the input vector into the new yaw frame
      const mz = Number(p[2]) || 0, mx = Number(p[1]) || 0;
      const s0 = Math.sin(yaw), c0 = Math.cos(yaw);
      const d = -s0 * mz + c0 * mx, f = -c0 * mz - s0 * mx;
      const s1 = Math.sin(aim.yaw), c1 = Math.cos(aim.yaw);
      p[2] = r4(-(s1 * d + c1 * f));
      p[1] = r4(c1 * d - s1 * f);
      p[3] = r4(aim.yaw); p[4] = r4(aim.pitch);
      S.wire++;
      return '42' + JSON.stringify(arr);
    }
    return str;
  }

  function onInbound(data) {
    if (typeof data !== 'string') return;
    if (data.slice(0, 2) !== '42') {
      // socket.io ack carrying hello: 43<id>[{ok:1,...,me:<pid>,...}]
      if (data.slice(0, 2) === '43') {
        const m = /^43\d+(\[.*)$/.exec(data);
        if (m) { try { const a = JSON.parse(m[1]); if (Array.isArray(a) && a[0] && typeof a[0].me === 'number') S.helloPid = a[0].me; } catch (e) {} }
      }
      return;
    }
    let arr;
    try { arr = JSON.parse(data.slice(2)); } catch (e) { return; }
    if (!Array.isArray(arr)) return;
    if (arr[0] === 's') ingestSnap(arr[1]);
    else if (arr[0] === 'dguard' && arr[1]) S.err = 'dguard: ' + (arr[1].k || '?');
  }

  // ---------------------------------------------------------------- socket tap
  const tapped = new WeakSet();
  const nativeSend = WebSocket.prototype.send;
  function tap(ws) {
    if (tapped.has(ws)) return;
    tapped.add(ws);
    try { ws.addEventListener('message', ev => { try { onInbound(ev.data); } catch (e) {} }); } catch (e) {}
  }
  Object.defineProperty(WebSocket.prototype, 'send', {
    configurable: true, writable: true, enumerable: false,
    value: function (data) {
      try {
        tap(this);
        if (CFG.master && typeof data === 'string' && data.charCodeAt(0) === 52) data = onOutbound(data);
      } catch (e) { S.err = String(e && e.message || e); }
      return nativeSend.call(this, data);
    }
  });

  // ---------------------------------------------------------------- three.js camera (exact projection)
  // Only Object3D/PerspectiveCamera prototype additions: dguard's native-hook and trap lists do not cover them.
  (function hookThree() {
    if (!CFG.camHook) return;
    let url = '';
    try {
      for (const e of performance.getEntriesByType('resource')) {
        if (/\/assets\/three-[A-Za-z0-9_-]+\.js$/.test(e.name)) { url = e.name; break; }
      }
    } catch (e) {}
    if (!url) return;
    import(url).then(T => {
      const C = T.PerspectiveCamera;
      if (!C || !C.prototype) throw new Error('no camera');
      const orig = C.prototype.updateMatrixWorld;
      C.prototype.updateMatrixWorld = function (force) {
        const r = orig.call(this, force);
        try {
          const m = this.matrixWorld.elements;
          S.cam = {
            px: m[12], py: m[13], pz: m[14],
            rx: m[0], ry: m[1], rz: m[2],
            ux: m[4], uy: m[5], uz: m[6],
            fx: -m[8], fy: -m[9], fz: -m[10],
            fov: this.fov, aspect: this.aspect, zoom: this.zoom || 1
          };
          S.camAt = performance.now();
        } catch (e) {}
        return r;
      };
    }).catch(e => { S.err = 'three: ' + e.message; });
  })();

  // ---------------------------------------------------------------- overlay
  let cv = null, cx = null, panel = null, hudEl = null, open = false;
  const COL = {
    enemy: '#ff5566', enemy2: '#ff9a3c', mate: '#4bd2ff', bot: '#c08bff',
    head: '#ffe066', text: '#e8f0f2', back: 'rgba(8,16,14,.86)'
  };

  function mount() {
    if (cv) return;
    const host = document.getElementById('root') || document.body;   // inside #root => excluded from /api/proof screenshots
    cv = document.createElement('canvas');
    cv.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:2147483000;';
    host.appendChild(cv);
    cx = cv.getContext('2d');

    panel = buildPanel();
    if (('ontouchstart' in window) || navigator.maxTouchPoints > 0) panel.style.display = 'block';
    const chip = document.createElement('div');
    chip.textContent = 'D';
    chip.style.cssText = 'position:fixed;left:10px;bottom:84px;width:34px;height:34px;border-radius:50%;z-index:2147483003;' +
      'background:rgba(8,16,14,.86);border:1px solid rgba(126,240,192,.45);color:#7ef0c0;font:700 14px/34px ui-monospace,monospace;' +
      'text-align:center;user-select:none;touch-action:none;cursor:pointer;';
    chip.addEventListener('pointerdown', e => {
      e.stopPropagation();
      panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    });
    host.appendChild(chip);
    hudEl = document.createElement('div');
    hudEl.style.cssText = 'position:fixed;left:10px;top:10px;z-index:2147483001;pointer-events:none;font:600 11px/1.35 ui-monospace,monospace;color:#7ef0c0;text-shadow:0 1px 2px #000;';
    host.appendChild(hudEl);
    host.appendChild(panel);
    resize();
    window.addEventListener('resize', resize);
    requestAnimationFrame(loop);
  }
  function resize() {
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.floor(window.innerWidth * dpr);
    cv.height = Math.floor(window.innerHeight * dpr);
    if (cx) cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // world -> screen using the live camera basis; falls back to snapshot aim + cfg fov
  function project(wx, wy, wz) {
    const W = window.innerWidth, H = window.innerHeight;
    let px, py, pz, rx, ry, rz, ux, uy, uz, fx, fy, fz, tanV, aspect;
    const c = S.cam;
    if (c && performance.now() - S.camAt < 400) {
      px = c.px; py = c.py; pz = c.pz;
      rx = c.rx; ry = c.ry; rz = c.rz;
      ux = c.ux; uy = c.uy; uz = c.uz;
      fx = c.fx; fy = c.fy; fz = c.fz;
      tanV = Math.tan(c.fov * D2R / 2) / (c.zoom || 1);
      aspect = c.aspect || (W / H);
    } else {
      const eye = eyePos(); const a = clientAim();
      if (!eye || !a) return null;
      px = eye[0]; py = eye[1]; pz = eye[2];
      const f = fwdOf(a.yaw, a.pitch);
      fx = f[0]; fy = f[1]; fz = f[2];
      rx = Math.cos(a.yaw); ry = 0; rz = -Math.sin(a.yaw);
      ux = ry * fz - rz * fy; uy = rz * fx - rx * fz; uz = rx * fy - ry * fx;
      tanV = Math.tan(60 * D2R / 2);
      aspect = W / H;
    }
    const dx = wx - px, dy = wy - py, dz = wz - pz;
    const vz = dx * fx + dy * fy + dz * fz;
    if (vz < 0.15) return null;
    const vx = dx * rx + dy * ry + dz * rz;
    const vy = dx * ux + dy * uy + dz * uz;
    const sx = (vx / (vz * tanV * aspect) * 0.5 + 0.5) * W;
    const sy = (0.5 - vy / (vz * tanV) * 0.5) * H;
    return { x: sx, y: sy, d: vz };
  }

  function boxAt(p) {
    const top = project(p.x, p.y + ((p.flags & FLAG.CROUCH) ? 1.15 : 1.70), p.z);
    const bot = project(p.x, p.y, p.z);
    if (!top || !bot) return null;
    const h = Math.abs(bot.y - top.y);
    const w = Math.max(8, h * 0.42);
    return { x: bot.x - w / 2, y: top.y, w, h, d: bot.d };
  }

  function loop() {
    requestAnimationFrame(loop);
    if (!cv) return;
    cx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    const c = S.cam; const myP = c ? [c.px, c.py, c.pz] : eyePos();
    if (CFG.master && CFG.esp && myP) {
      cx.lineWidth = 1.5;
      for (const p of S.players.values()) {
        if (p.flags & FLAG.DEAD) continue;
        const mate = p.team === S.myTeam;
        drawEntity(p, mate ? COL.mate : (p.team === S.myTeam ? COL.mate : COL.enemy), myP);
      }
      if (CFG.espBots) for (const b of S.bots.values()) drawEntity(b, COL.bot, myP);
    }
    if (CFG.master && CFG.aim) drawFov();
    if (hudEl) hudEl.textContent = CFG.hud ? hud() : '';
    if (panel && panel.style.display !== 'none') { /* panel is DOM, no paint needed */ }
  }

  function drawEntity(p, col, myP) {
    const d = Math.hypot(p.x - myP[0], p.y - myP[1], p.z - myP[2]);
    if (d > CFG.maxDist) return;
    const b = boxAt(p);
    if (!b) return;
    cx.globalAlpha = CFG.espAlpha;
    cx.strokeStyle = col;
    cx.fillStyle = col;
    if (CFG.box) {
      cx.strokeRect(b.x, b.y, b.w, b.h);
      cx.globalAlpha = CFG.espAlpha * 0.12;
      cx.fillRect(b.x, b.y, b.w, b.h);
      cx.globalAlpha = CFG.espAlpha;
    }
    if (CFG.head) {
      const hd = project(p.x, p.y + ((p.flags & FLAG.CROUCH) ? HEAD_CROUCH : HEAD_STAND), p.z);
      if (hd) { cx.fillStyle = COL.head; cx.beginPath(); cx.arc(hd.x, hd.y, 2.4, 0, 7); cx.fill(); cx.fillStyle = col; }
    }
    if (CFG.health && typeof p.hp === 'number' && !p.bot) {
      const h = clamp(p.hp, 0, 100) / 100;
      cx.fillStyle = 'rgba(0,0,0,.55)'; cx.fillRect(b.x - 5, b.y, 3, b.h);
      cx.fillStyle = h > 0.55 ? '#6ee87a' : h > 0.28 ? '#ffd24a' : '#ff4d5e';
      cx.fillRect(b.x - 5, b.y + b.h * (1 - h), 3, b.h * h);
      cx.fillStyle = col;
    }
    if (CFG.name || CFG.dist) {
      const label = [CFG.name ? (p.bot ? 'BOT' : ('#' + p.pid)) : '', CFG.dist ? Math.round(d) + 'm' : ''].filter(Boolean).join('  ');
      cx.font = '600 11px ui-monospace,monospace';
      cx.textAlign = 'center';
      cx.lineWidth = 3; cx.strokeStyle = 'rgba(0,0,0,.8)';
      cx.strokeText(label, b.x + b.w / 2, b.y - 4);
      cx.lineWidth = 1.5; cx.fillStyle = col;
      cx.fillText(label, b.x + b.w / 2, b.y - 4);
    }
    if (CFG.line) {
      cx.globalAlpha = 0.35;
      cx.beginPath(); cx.moveTo(window.innerWidth / 2, window.innerHeight); cx.lineTo(b.x + b.w / 2, b.y + b.h); cx.stroke();
      cx.globalAlpha = CFG.espAlpha;
    }
  }

  function drawFov() {
    const c = clientAim(); if (!c) return;
    const W = window.innerWidth, H = window.innerHeight;
    const cam = S.cam;
    const tanV = cam ? Math.tan(cam.fov * D2R / 2) / (cam.zoom || 1) : Math.tan(60 * D2R / 2);
    const aspect = cam ? (cam.aspect || W / H) : W / H;
    const r = Math.tan(CFG.aimFov * D2R) / (tanV * aspect) * W / 2;
    cx.globalAlpha = 0.5; cx.strokeStyle = '#7ef0c0';
    cx.beginPath(); cx.arc(W / 2, H / 2, clamp(r, 10, W), 0, 7); cx.stroke();
    cx.globalAlpha = 1;
    if (S.target != null && CFG.debug) {
      cx.fillStyle = '#ffe066'; cx.font = '600 11px ui-monospace,monospace'; cx.textAlign = 'left';
      cx.fillText('lock #' + S.target, W / 2 + 12, H / 2 + 16);
    }
  }

  function hud() {
    const aim = clientAim();
    const lines = [
      'DURNITI  ' + (S.myPid >= 0 ? 'pid ' + S.myPid : 'pid ?') + '  team ' + S.myTeam,
      'snap ' + S.snapHz + 'Hz  wire ' + S.wire + '  cam ' + (S.cam && performance.now() - S.camAt < 400 ? 'ok' : 'fallback'),
      'aim ' + (aim ? (aim.yaw * R2D).toFixed(1) + '/' + (aim.pitch * R2D).toFixed(1) : '--'),
    ];
    if (CFG.debug) lines.push('shots ' + S.shots.length + '  bots ' + S.bots.size + '  ' + (S.err || 'clean'));
    return lines.join('\n');
  }

  // ---------------------------------------------------------------- menu
  function buildPanel() {
    const el = document.createElement('div');
    el.style.cssText = `position:fixed;right:14px;top:14px;width:236px;z-index:2147483002;display:none;
      background:${COL.back};backdrop-filter:blur(8px);border:1px solid rgba(126,240,192,.35);border-radius:10px;
      padding:10px;max-height:78vh;overflow:auto;font:600 11px/1.5 ui-monospace,monospace;color:${COL.text};box-shadow:0 10px 30px rgba(0,0,0,.5);`;

    const head = document.createElement('div');
    head.textContent = 'DURNITI · mod';
    head.style.cssText = 'color:#7ef0c0;letter-spacing:.08em;margin-bottom:8px;cursor:move;user-select:none;';
    el.appendChild(head);

    const row = (label, key, type) => {
      const r = document.createElement('label');
      r.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 0;cursor:pointer;';
      const t = document.createElement('span'); t.textContent = label; r.appendChild(t);
      const i = document.createElement('input');
      if (type === 'range') {
        i.type = 'range'; i.min = key.min; i.max = key.max; i.step = key.step; i.value = CFG[key.k];
        i.style.cssText = 'width:96px;';
        i.oninput = () => { CFG[key.k] = Number(i.value); save(); };
      } else {
        i.type = 'checkbox'; i.checked = !!CFG[key];
        i.style.cssText = 'accent-color:#7ef0c0;';
        i.onchange = () => { CFG[key] = i.checked; save(); };
      }
      r.appendChild(i);
      el.appendChild(r);
    };
    const sep = (t) => {
      const s = document.createElement('div');
      s.textContent = t;
      s.style.cssText = 'margin:8px 0 3px;color:#7ef0c0;opacity:.75;font-size:10px;letter-spacing:.1em;';
      el.appendChild(s);
    };

    sep('ESP');
    row('enabled', 'esp'); row('boxes', 'box'); row('health', 'health');
    row('labels', 'name'); row('distance', 'dist'); row('head dot', 'head');
    row('tracers', 'line'); row('bots', 'espBots');
    row('range m', { k: 'maxDist', min: 20, max: 500, step: 10 }, 'range');
    sep('AIM');
    row('enabled', 'aim');
    {
      const r = document.createElement('label');
      r.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 0;cursor:pointer;';
      const t = document.createElement('span'); t.textContent = 'wire aim (always)'; r.appendChild(t);
      const i = document.createElement('input');
      i.type = 'checkbox'; i.checked = CFG.aimKeyMode === 'always';
      i.style.cssText = 'accent-color:#7ef0c0;';
      i.onchange = () => { CFG.aimKeyMode = i.checked ? 'always' : 'fire'; save(); };
      r.appendChild(i); el.appendChild(r);
    }
    row('FOV deg', { k: 'aimFov', min: 2, max: 90, step: 1 }, 'range');
    row('max offset', { k: 'maxOffset', min: 5, max: 180, step: 5 }, 'range');
    row('lead ms', { k: 'leadMs', min: 0, max: 350, step: 10 }, 'range');
    row('jitter deg', { k: 'jitter', min: 0, max: 2, step: 0.02 }, 'range');
    row('smooth', { k: 'smooth', min: 0.1, max: 1, step: 0.05 }, 'range');
    row('recoil comp', 'recoilComp');
    row('aim bots', 'aimBots');
    sep('VIEW');
    row('exact camera', 'camHook'); row('hud', 'hud'); row('debug', 'debug');
    row('master', 'master');

    // drag
    let dg = false, ox = 0, oy = 0;
    head.style.touchAction = 'none';
    head.addEventListener('pointerdown', e => { dg = true; ox = e.clientX; oy = e.clientY; head.setPointerCapture?.(e.pointerId); });
    window.addEventListener('pointerup', () => dg = false);
    window.addEventListener('pointermove', e => {
      if (!dg) return;
      const r = el.getBoundingClientRect();
      el.style.left = clamp(r.left + e.clientX - ox, 0, window.innerWidth - r.width) + 'px';
      el.style.top = clamp(r.top + e.clientY - oy, 0, window.innerHeight - 60) + 'px';
      el.style.right = 'auto';
      ox = e.clientX; oy = e.clientY;
    });

    window.addEventListener('keydown', e => {
      if (e.code === 'Insert' || e.code === 'F2') {
        e.preventDefault();
        el.style.display = el.style.display === 'none' ? 'block' : 'none';
      }
    }, true);
    return el;
  }

  // ---------------------------------------------------------------- boot
  function boot() {
    const start = () => { if (document.getElementById('root') || document.body) mount(); else setTimeout(start, 200); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  }
  boot();

  window.DURNITI = { CFG, S, save, onOutbound, onInbound };
})();
