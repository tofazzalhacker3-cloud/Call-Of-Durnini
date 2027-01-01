// ==UserScript==
// @name         DURNITI — Real Seam Silent Aim
// @namespace    smith.workshop.durniti
// @version      1.5.0
// @description  Direct ESM module hooks on the live Call of Durniti build: V.onSnap / V.onRoom / V.act / V.input + three.js camera/rig. Zero patched browser natives.
// @author       smith
// @match        https://callofdurniti.com/*
// @match        https://play.callofdurniti.com/*
// @match        https://*.callofdurniti.com/*
// @run-at       document-start
// @grant        none
// @inject-into  page
// ==/UserScript==

// language: JavaScript (ES2020), file: durniti-real-silent.user.js
// target: callofdurniti.com/assets/index-BATu3FRV.js + skins-5n187eCk.js + viewsize-hCWINONJ.js + three-4EBAGMsl.js
// Derived from the shipped bundle, not from guessed globals. No browser native is patched.
'use strict';

(() => {
  if (window.__durnitiReal) return;
  window.__durnitiReal = true;

  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const wrapPi = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  const now = () => performance.now();
  const FLAG = { GROUND: 1, CROUCH: 2, SPRINT: 4, DEAD: 8, HID: 16384 };
  const EYE_STAND = 1.55, EYE_CROUCH = 1.00, HEAD_FALLBACK = 1.62, HEAD_BONE_OFFSET = 0.085;
  const CHUNK = /\/assets\/(index|skins|viewsize|three)-[A-Za-z0-9_-]+\.js(?:\?|$)/;

  // ------------------------------------------------------------------ settings
  const KEY = 'durnitiRealCfg';
  const C = {
    silent: true, esp: true, teamCheck: true,
    aimFov: 140,          // screen pixels from center; 0 or >=360 = no circle
    aimDistance: 260,     // metres
    chestRate: 0,         // 0 = skull, 100 = chest
    targetSelection: 'screen', // "screen" | "world"
    aimOnFire: true,
    ignoreKnocked: true,
    updateIntervalMs: 2,
    maxSilentDeltaDeg: 45,
    jitterDeg: 0,
    missRate: 0,
    lead: true
  };
  try { Object.assign(C, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  const saveCfg = () => { try { localStorage.setItem(KEY, JSON.stringify(C)); } catch (e) {} };

  // ------------------------------------------------------------------ live state
  const W = {
    V: null, F: null, pid: -1, team: -1, rows: new Map(), names: new Map(),
    me: null, room: null, lastSnap: 0, snapN: 0, snapHz: 0, selfAt: 0,
    views: new Map(), cam: null, camAt: 0, bones: new Map(), bonesAt: 0,
    lastIn: null, guard: '',
    shots: 0, rewrites: 0, lastPid: -1, lastDelta: 0, reason: 'waiting for bundle',
    target: null, targetAt: 0, stick: { pid: -1, until: 0 }, vel: new Map(),
    seams: []
  };

  // ------------------------------------------------------------------ math / projection
  const viewBasis = () => {
    const t = now();
    let c = W.cam && t - W.camAt < 400 ? W.cam : null;
    if (!c) for (const [obj, v] of W.views) if (t - v.at < 400 && (!c || v.at > c.at)) c = v.c;
    if (c) {
      return {
        exact: true, pos: c.pos, right: c.right, up: c.up, fwd: c.fwd, pm: c.pm,
        w: innerWidth, h: innerHeight
      };
    }
    const me = W.pid >= 0 ? W.rows.get(W.pid) : null;
    const yaw = W.lastIn ? W.lastIn.yaw : (me ? me.yaw : 0);
    const pitch = W.lastIn ? W.lastIn.pitch : (me ? me.pitch : 0);
    const cy = Math.cos(pitch);
    return {
      exact: false,
      pos: [me ? me.x : 0, me ? me.y + (me.flags & FLAG.CROUCH ? EYE_CROUCH : EYE_STAND) : EYE_STAND, me ? me.z : 0],
      fwd: [-Math.sin(yaw) * cy, Math.sin(pitch), -Math.cos(yaw) * cy],
      right: [Math.cos(yaw), 0, -Math.sin(yaw)], up: [0, 1, 0], pm: null,
      w: innerWidth, h: innerHeight
    };
  };

  function projectWith(vb, wx, wy, wz) {
    const dx = wx - vb.pos[0], dy = wy - vb.pos[1], dz = wz - vb.pos[2];
    const z = dx * vb.fwd[0] + dy * vb.fwd[1] + dz * vb.fwd[2];
    if (!(z > 0.15)) return null;
    const x = dx * vb.right[0] + dy * vb.right[1] + dz * vb.right[2];
    const y = dx * vb.up[0] + dy * vb.up[1] + dz * vb.up[2];
    if (vb.pm) {
      const pm = vb.pm, vz = -z;
      const cw = pm[3] * x + pm[7] * y + pm[11] * vz + pm[15];
      if (!(cw > 1e-4)) return null;
      const nx = (pm[0] * x + pm[4] * y + pm[8] * vz + pm[12]) / cw;
      const ny = (pm[1] * x + pm[5] * y + pm[9] * vz + pm[13]) / cw;
      return { x: (nx * 0.5 + 0.5) * vb.w, y: (1 - (ny * 0.5 + 0.5)) * vb.h, d: Math.hypot(dx, dy, dz), z };
    }
    const tanV = Math.tan(35 * D2R);
    return { x: vb.w / 2 + (x / (z * tanV * (vb.w / vb.h))) * (vb.w / 2),
             y: vb.h / 2 - (y / (z * tanV)) * (vb.h / 2),
             d: Math.hypot(dx, dy, dz), z };
  }

  // ------------------------------------------------------------------ three.js hook
  function hookThree(THREE) {
    let bases = [];
    for (const v of Object.values(THREE)) {
      if (typeof v === 'function' && v.prototype &&
          Object.prototype.hasOwnProperty.call(v.prototype, 'updateMatrixWorld')) bases.push(v);
    }
    if (!bases.length) { W.reason = 'three: no Object3D export'; return; }
    for (const base of bases) {
      const orig = base.prototype.updateMatrixWorld;
      if (typeof orig !== 'function' || orig.__durnitiReal) continue;
      const wrapped = function (force) {
        const r = orig.call(this, force);
        try {
          if (this.isPerspectiveCamera) {
            const m = this.matrixWorld.elements;
            const pj = this.projectionMatrix && this.projectionMatrix.elements;
            const c = {
              pos: [m[12], m[13], m[14]], right: [m[0], m[1], m[2]],
              up: [m[4], m[5], m[6]], fwd: [-m[8], -m[9], -m[10]],
              pm: pj ? Array.from(pj) : null, fov: this.fov, aspect: this.aspect
            };
            const t = now();
            W.views.set(this, { c, at: t });
            if (W.views.size > 6) {
              let old = null, ot = Infinity;
              for (const [k, v] of W.views) if (v.at < ot) { ot = v.at; old = k; }
              if (old) W.views.delete(old);
            }
            W.cam = c; W.camAt = t;
          } else if (typeof this.name === 'string' && this.name.indexOf('mixamorig') === 0) {
            const m = this.matrixWorld.elements;
            const nm = this.name;
            const kind = /HeadTop/i.test(nm) ? 2 : /Head/i.test(nm) ? 1 : /Neck/i.test(nm) ? 3 :
                         /Spine2|Spine1|Spine/i.test(nm) ? 4 : /Hips|Pelvis/i.test(nm) ? 5 : 0;
            if (kind) {
              W.bones.set(this, { kind, x: m[12], y: m[13], z: m[14], at: now() });
              if (W.bones.size > 240) {
                for (const [k, v] of W.bones) if (now() - v.at > 600) W.bones.delete(k);
              }
            }
          }
        } catch (e) {}
        return r;
      };
      wrapped.__durnitiReal = true;
      base.prototype.updateMatrixWorld = wrapped;
    }
    W.seams.push('three:updateMatrixWorld x' + bases.length);
  }

  // ------------------------------------------------------------------ rig / aim point
  function rigFor(row) {
    if (!W.bones.size) return null;
    const t = now(), out = {};
    for (const b of W.bones.values()) {
      if (t - b.at > 400) continue;
      if (Math.hypot(b.x - row.x, b.z - row.z) > 1.45) continue;
      if (Math.abs(b.y - row.y) > 2.6) continue;
      const cur = out[b.kind];
      if (!cur || Math.abs(b.y - row.y) < Math.abs(cur.y - row.y)) out[b.kind] = b;
    }
    return out[1] ? out : null;
  }

  // Matches the live bundle's own head target: getObjectByName('mixamorigHead').getWorldPosition().y += .085
  function aimPoint(row, rig) {
    const crouch = !!(row.flags & FLAG.CROUCH);
    const chest = rig && (rig[4] || rig[3])
      ? { x: rig[4].x, y: rig[4].y, z: rig[4].z, bone: true }
      : { x: row.x, y: row.y + (crouch ? 1.02 : 1.28), z: row.z, bone: false };
    const head = rig && rig[1]
      ? (rig[2] && rig[2].y > rig[1].y + 0.02
          ? { x: rig[1].x, y: rig[1].y + (rig[2].y - rig[1].y) * 0.55, z: rig[1].z, bone: true }
          : { x: rig[1].x, y: rig[1].y + HEAD_BONE_OFFSET, z: rig[1].z, bone: true })
      : { x: row.x, y: row.y + HEAD_FALLBACK, z: row.z, bone: false };
    const t = clamp(C.chestRate, 0, 100) / 100;
    return {
      x: head.x + (chest.x - head.x) * t,
      y: head.y + (chest.y - head.y) * t,
      z: head.z + (chest.z - head.z) * t,
      bone: head.bone, head: t < 0.5
    };
  }

  function velOf(pid, vx, vz) {
    const x = clamp(vx || 0, -12, 12), z = clamp(vz || 0, -12, 12);
    let v = W.vel.get(pid);
    if (!v) { v = { x, z }; W.vel.set(pid, v); }
    else if (x * v.x < 0 || z * v.z < 0) { v.x = x * 0.5; v.z = z * 0.5; }
    else { v.x += (x - v.x) * 0.45; v.z += (z - v.z) * 0.45; }
    if (W.vel.size > 64) W.vel.delete(W.vel.keys().next().value);
    return v;
  }

  // ------------------------------------------------------------------ snapshot seam (V.onSnap)
  function onSnap(s) {
    if (!s || typeof s !== 'object') return;
    const t = now();
    if (W.lastSnap) {
      const hz = 1000 / Math.max(1, t - W.lastSnap);
      W.snapHz = Math.round(W.snapHz * 0.7 + Math.min(60, hz) * 0.3);
    }
    W.lastSnap = t; W.snapN++;
    const prev = new Map(W.rows);
    W.rows.clear();
    if (Array.isArray(s.p)) {
      const dt = W.snapHz > 0 ? 1 / W.snapHz : 0.06;
      for (const r of s.p) {
        if (!Array.isArray(r) || r.length < 8) continue;
        const pid = r[0] | 0;
        const row = {
          pid, x: +r[1], y: +r[2], z: +r[3], yaw: +r[4], pitch: +r[5],
          hp: +r[6], flags: r[7] | 0, weapon: r[8] | 0, fi: r[10] | 0,
          team: Number.isFinite(r[12]) ? r[12] | 0 : -1, gun: r[14] | 0, at: t
        };
        const p = prev.get(pid);
        if (p) { row.vx = (row.x - p.x) / dt; row.vz = (row.z - p.z) / dt; }
        W.rows.set(pid, row);
      }
    }
    if (s.me && typeof s.me === 'object') {
      W.me = s.me;
      if (Number.isFinite(s.me.tm) && s.me.tm >= 0) W.team = s.me.tm;
    }
    if (W.pid < 0 && W.rows.size) {
      // echo from our own input frame
      if (W.lastIn) {
        let best = -1, bd = 0.02;
        for (const r of W.rows.values()) {
          const dy = Math.abs(wrapPi(r.yaw - W.lastIn.yaw)), dp = Math.abs(r.pitch - W.lastIn.pitch);
          const e = dy + dp;
          if (e < bd) { bd = e; best = r.pid; }
        }
        if (best >= 0) { W.pid = best; W.selfAt = t; }
      }
    }
    if (Array.isArray(s.ev)) for (const e of s.ev) {
      if (Array.isArray(e) && e[0] === 'tr' && (e[1] | 0) === W.pid) W.lastTrace = e;
    }
    W.targetAt = 0;
  }

  function onRoom(r) {
    if (!r || typeof r !== 'object') return;
    W.room = r;
    if (typeof r.you === 'number' && r.you >= 0) W.pid = r.you;
    if (Array.isArray(r.roster)) {
      for (const e of r.roster) {
        if (!e) continue;
        const id = Number(e.pid ?? e.id ?? e.p);
        const nm = e.name ?? e.nm ?? e.n;
        if (Number.isFinite(id) && typeof nm === 'string' && nm) W.names.set(id, nm.slice(0, 18));
        if (id === W.pid && Number.isFinite(e.team)) W.team = e.team;
      }
    }
  }

  // ------------------------------------------------------------------ target resolver
  function resolveTarget(force) {
    if (!C.silent || W.guard) { W.target = null; return null; }
    const t = now();
    if (!force && W.target && t - W.targetAt < C.updateIntervalMs) return W.target;
    W.targetAt = t;
    const vb = viewBasis();
    const eye = vb.pos;
    const stick = W.stick.until > t ? W.stick.pid : -1;
    const fovPx = C.aimFov, useCircle = vb.exact && fovPx > 0 && fovPx < 360;
    let best = null, bestScore = Infinity;

    for (const row of W.rows.values()) {
      if (row.pid === W.pid) continue;
      if (row.flags & (FLAG.DEAD | FLAG.HID)) continue;
      if (C.ignoreKnocked && row.hp <= 0) continue;
      if (C.teamCheck && W.team >= 0 && row.team >= 0 && row.team === W.team) continue;
      const rig = rigFor(row);
      const ap = aimPoint(row, rig);
      const dx = ap.x - eye[0], dy = ap.y - eye[1], dz = ap.z - eye[2];
      const d = Math.hypot(dx, dy, dz);
      if (d < 0.6 || d > C.aimDistance) continue;
      const p = projectWith(vb, ap.x, ap.y, ap.z);
      if (!p) continue;
      if (p.x < 0 || p.x > vb.w || p.y < 0 || p.y > vb.h) continue;
      const sx = Math.abs(p.x - vb.w / 2), sy = Math.abs(p.y - vb.h / 2);
      const screenDist = Math.hypot(sx, sy);
      if (useCircle && screenDist > fovPx) continue;
      const offDeg = Math.acos(clamp((vb.fwd[0] * dx + vb.fwd[1] * dy + vb.fwd[2] * dz) / d, -1, 1)) * R2D;
      let score = C.targetSelection === 'world' ? d : screenDist;
      if (row.pid === stick) score -= C.targetSelection === 'world' ? 4 : 12;
      if (row.hp > 0 && row.hp < 45) score -= 2;
      if (score < bestScore) {
        bestScore = score;
        best = {
          pid: row.pid, dist: d, screenDist, offDeg, point: ap, head: ap.head,
          vx: velOf(row.pid, row.vx, row.vz).x, vz: velOf(row.pid, row.vx, row.vz).z
        };
      }
    }
    W.target = best;
    if (best) { W.stick.pid = best.pid; W.stick.until = t + 400; }
    else W.stick.pid = -1;
    return best;
  }

  // ------------------------------------------------------------------ fire seam (V.act)
  // V.act receives ["f", slot, alt, yaw, pitch, seq, onScreen?] built by G0.tryFire.
  // Rewriting a[3]/a[4] changes only the server's raycast; G0.yaw, G0.pitch, camera,
  // movement and V.input are never written.
  function silentFire(a) {
    W.shots++;
    if (!C.silent || W.guard) { W.reason = W.guard ? 'guard' : 'silent off'; return; }
    if (C.missRate > 0 && Math.random() < C.missRate) { W.reason = 'miss profile'; return; }
    const baseYaw = +a[3], basePitch = +a[4];
    if (!Number.isFinite(baseYaw) || !Number.isFinite(basePitch)) return;
    const target = resolveTarget(C.aimOnFire);
    if (!target) { W.reason = 'no target in FOV/range'; return; }

    const vb = viewBasis(), eye = vb.pos;
    let tx = target.point.x, ty = target.point.y, tz = target.point.z;
    if (C.lead) {
      const speed = Math.hypot(target.vx, target.vz);
      if (speed > 1.2) {
        const tof = clamp(target.dist / 340, 0, 0.22);
        tx += target.vx * tof; tz += target.vz * tof;
      }
    }
    let yaw = Math.atan2(-(tx - eye[0]), -(tz - eye[2]));
    let pitch = Math.atan2(ty - eye[1], Math.max(1e-6, Math.hypot(tx - eye[0], tz - eye[2])));
    let delta = wrapPi(yaw - baseYaw), clamped = false;
    const maxD = clamp(C.maxSilentDeltaDeg, 1, 180) * D2R;
    if (Math.abs(delta) > maxD) { delta = Math.sign(delta) * maxD; yaw = baseYaw + delta; clamped = true; }
    if (C.jitterDeg > 0) {
      const j = C.jitterDeg * D2R;
      yaw += (Math.random() * 2 - 1) * j;
      pitch += (Math.random() * 2 - 1) * j;
    }
    a[3] = +yaw.toFixed(4);
    a[4] = +clamp(pitch, -1.54, 1.54).toFixed(4);
    W.rewrites++; W.lastPid = target.pid;
    W.lastDelta = Math.round(Math.abs(wrapPi(a[3] - baseYaw)) * R2D * 10) / 10;
    W.reason = 'SILENT pid ' + target.pid + ' · ' + Math.round(target.dist) + 'm · Δ' + W.lastDelta + '°' + (clamped ? ' (cap)' : '');
  }

  // ------------------------------------------------------------------ attach real seams
  async function attach(urls) {
    try {
      const [skins, view, three] = await Promise.all([
        import(urls.skins), import(urls.viewsize), import(urls.three)
      ]);
      // importing the entry module waits until its top-level assignments (V.onSnap, V.onRoom) finish
      await import(urls.index);
      const V = skins.y;   // exact wire facade exported as `y` from skins chunk
      const F = view.o;    // exact input singleton exported as `o` from viewsize chunk
      if (!V || typeof V.act !== 'function' || !F || typeof F.aims !== 'function') {
        W.reason = 'seam mismatch: skins.y / viewsize.o'; return;
      }
      W.V = V; W.F = F;
      hookThree(three);

      const onSnap0 = V.onSnap;
      V.onSnap = function (s) { try { onSnap(s); } catch (e) {} return onSnap0.apply(this, arguments); };
      V.onSnap.__durnitiReal = true;

      const onRoom0 = V.onRoom;
      V.onRoom = function (r) { try { onRoom(r); } catch (e) {} return onRoom0.apply(this, arguments); };
      V.onRoom.__durnitiReal = true;

      const act0 = V.act;
      V.act = function (a) {
        try { if (Array.isArray(a) && a[0] === 'f') silentFire(a); } catch (e) {}
        return act0.apply(this, arguments);
      };
      V.act.__durnitiReal = true;

      const input0 = V.input;
      V.input = function (a) {
        if (Array.isArray(a) && a.length >= 5) {
          W.lastIn = { seq: a[0], mx: a[1], mz: a[2], yaw: +a[3], pitch: +a[4], at: now() };
        }
        return input0.apply(this, arguments);
      };
      V.input.__durnitiReal = true;

      W.seams.push('V.onSnap', 'V.onRoom', 'V.act', 'V.input(ro)', 'F(read)');
      W.reason = 'hooked: ' + W.seams.join(', ');
    } catch (e) {
      attaching = false;                 // let the next discovery poll retry
      W.reason = 'attach failed: ' + (e && e.message ? e.message : String(e));
    }
  }

  // ------------------------------------------------------------------ overlay (inside #root)
  let canvas = null, octx = null, ui = null, fab = null;
  const COL = { enemy: '#ff4d5e', head: '#ffd23f', text: '#e8fff5' };

  function mountOverlay() {
    if (canvas && canvas.isConnected) return;
    const host = document.getElementById('root') || document.body || document.documentElement;
    if (!host) return;
    canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:2147483000;';
    canvas.width = Math.max(1, Math.floor(innerWidth * (devicePixelRatio || 1)));
    canvas.height = Math.max(1, Math.floor(innerHeight * (devicePixelRatio || 1)));
    host.appendChild(canvas);
    octx = canvas.getContext('2d');
    if (octx) octx.scale(devicePixelRatio || 1, devicePixelRatio || 1);
  }
  addEventListener('resize', () => {
    if (!canvas) return;
    canvas.width = Math.max(1, Math.floor(innerWidth * (devicePixelRatio || 1)));
    canvas.height = Math.max(1, Math.floor(innerHeight * (devicePixelRatio || 1)));
    if (octx) { octx.setTransform(1, 0, 0, 1, 0, 0); octx.scale(devicePixelRatio || 1, devicePixelRatio || 1); }
  }, { passive: true });

  function drawOverlay() {
    mountOverlay();
    if (!octx) return;
    octx.clearRect(0, 0, innerWidth, innerHeight);
    if (!C.esp || W.guard) return;
    const vb = viewBasis();
    for (const row of W.rows.values()) {
      if (row.pid === W.pid || row.flags & (FLAG.DEAD | FLAG.HID)) continue;
      if (C.teamCheck && W.team >= 0 && row.team >= 0 && row.team === W.team) continue;
      const ap = aimPoint(row, rigFor(row));
      const feet = projectWith(vb, row.x, row.y, row.z), head = projectWith(vb, ap.x, ap.y, ap.z);
      if (!feet || feet.d > 400 || !head) continue;
      const h = Math.max(10, Math.abs(feet.y - head.y)), w = clamp(h * 0.42, 7, innerWidth);
      if (h > innerHeight * 4) continue;
      const x = head.x - w / 2, y = Math.min(feet.y, head.y);
      octx.strokeStyle = COL.enemy; octx.lineWidth = 1.3;
      octx.strokeRect(x, y, w, h);
      if (Number.isFinite(row.hp)) {
        octx.fillStyle = row.hp > 55 ? '#39d98a' : row.hp > 28 ? '#ffd23f' : COL.enemy;
        octx.fillRect(x - 4, y, 3, h * clamp(row.hp / 100, 0, 1));
      }
      octx.font = '600 11px ui-monospace,monospace'; octx.textAlign = 'center';
      octx.lineWidth = 3; octx.strokeStyle = 'rgba(0,0,0,.85)';
      const label = (W.names.get(row.pid) || '#' + row.pid) + '  ' + Math.round(feet.d) + 'm';
      octx.strokeText(label, x + w / 2, y - 5);
      octx.lineWidth = 1.2; octx.fillStyle = COL.text; octx.fillText(label, x + w / 2, y - 5);
    }
  }

  // ------------------------------------------------------------------ panel
  function mountUI() {
    if (ui && ui.isConnected) return;
    const css = document.createElement('style');
    css.textContent = `
#drs{position:fixed;right:12px;top:calc(12px + env(safe-area-inset-top,0px));width:252px;z-index:2147483646;
 font:13px/1.45 system-ui,-apple-system,sans-serif;color:#e8fff5;background:rgba(10,20,16,.96);
 border:1px solid rgba(57,217,138,.25);border-radius:14px;box-shadow:0 16px 44px rgba(0,0,0,.6);
 user-select:none;-webkit-user-select:none;touch-action:manipulation;overflow:hidden}
#drs-h{display:flex;align-items:center;gap:8px;padding:10px 12px;cursor:pointer}
#drs-h b{font-size:11px;letter-spacing:.16em}#drs-h i{font-style:normal;font-size:10px;color:#7fae9b;margin-left:auto}
#drs-b{padding:0 12px 11px}#drs .g{font-size:9px;letter-spacing:.16em;text-transform:uppercase;color:#5f9b83;margin:8px 0 3px}
#drs .r{display:flex;align-items:center;gap:8px;padding:6px 0;border-top:1px solid rgba(255,255,255,.06)}
#drs .r .lb{flex:1;font-size:12px}#drs .sw{width:38px;height:22px;border-radius:11px;background:rgba(255,255,255,.12);position:relative}
#drs .sw:after{content:'';position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#9ab7aa;transition:transform .15s}
#drs .r.on .sw{background:#22b873}#drs .r.on .sw:after{transform:translateX(16px);background:#fff}
#drs .sl{padding:5px 0;border-top:1px solid rgba(255,255,255,.06)}
#drs .sl .hd{display:flex;justify-content:space-between;font-size:11.5px}
#drs .sl em{font-style:normal;color:#8be3ba;font-weight:600}
#drs input[type=range]{width:100%;accent-color:#39d98a}
#drs .st{font-size:10px;color:#7fae9b;border-top:1px solid rgba(255,255,255,.08);padding-top:7px;margin-top:6px;word-break:break-word}
#drs-fab{position:fixed;left:10px;top:44%;width:56px;height:56px;border-radius:16px;z-index:2147483645;
 background:#0a1310;border:1px solid rgba(57,217,138,.45);color:#39d98a;font:700 20px system-ui;
 display:flex;align-items:center;justify-content:center;box-shadow:0 8px 22px rgba(0,0,0,.5)}
`;
    (document.head || document.documentElement).appendChild(css);
    ui = document.createElement('div'); ui.id = 'drs';
      const toggles = [
      ['silent', 'AimSilent', 'fire vector only · view still'],
      ['esp', 'ESP boxes', 'inside #root'],
      ['teamCheck', 'Only enemies', 'hide teammates']
    ];
    const sliders = [
      ['aimFov', 'FOV circle (px)', 0, 360, 10, v => (v === 0 || v >= 360 ? 'off' : v + 'px')],
      ['aimDistance', 'Range', 20, 500, 10, v => v + 'm'],
      ['chestRate', 'Chest blend', 0, 100, 5, v => v + '%'],
      ['maxSilentDeltaDeg', 'Max angle', 5, 180, 5, v => v + '°']
    ];
    let html = '<div id="drs-h"><b>DURNITI · REAL</b><i id="drs-mode">—</i></div><div id="drs-b">';
    for (const [k, label, hint] of toggles) {
      html += `<div class="r" data-k="${k}"><span class="lb">${label}<br><small style="color:#6d9a89">${hint}</small></span><span class="sw"></span></div>`;
    }
    html += '<div class="g">Fine tuning</div>';
    for (const [k, label, mn, mx, st, fmt] of sliders) {
      html += `<div class="sl"><div class="hd"><span>${label}</span><em id="drs-v-${k}">${fmt(C[k])}</em></div><input type="range" data-s="${k}" min="${mn}" max="${mx}" step="${st}" value="${C[k]}"></div>`;
    }
    html += '<div class="st" id="drs-st">waiting</div></div>';
    ui.innerHTML = html;
    fab = document.createElement('div'); fab.id = 'drs-fab'; fab.textContent = 'D'; fab.style.display = 'none';

    const host = document.getElementById('root') || document.body || document.documentElement;
    host.appendChild(ui); host.appendChild(fab);
    const setMin = v => { ui.style.display = v ? 'none' : ''; fab.style.display = v ? 'flex' : 'none'; };
    setMin(false);
    ui.querySelector('#drs-h').addEventListener('click', () => setMin(true));
    fab.addEventListener('click', () => setMin(false));

    ui.querySelectorAll('[data-k]').forEach(row => {
      const k = row.getAttribute('data-k');
      row.classList.toggle('on', !!C[k]);
      row.addEventListener('click', () => {
        C[k] = !C[k]; row.classList.toggle('on', C[k]); saveCfg();
      }, { passive: true });
    });
    ui.querySelectorAll('[data-s]').forEach(inp => {
      const k = inp.getAttribute('data-s');
      const spec = sliders.find(s => s[0] === k);
      inp.addEventListener('input', () => {
        const v = +inp.value; C[k] = v;
        const e = ui.querySelector('#drs-v-' + k); if (e) e.textContent = spec[5](v);
        W.targetAt = 0; saveCfg();
      }, { passive: true });
    });
  }

  function refreshUI() {
    if (!ui || !ui.isConnected) return;
    const st = ui.querySelector('#drs-st'), mode = ui.querySelector('#drs-mode');
    if (st) st.textContent = W.reason + ' | pid ' + W.pid + '/' + W.rows.size + ' | snap ' + W.snapHz + 'Hz | rew ' + W.rewrites;
    if (mode) mode.textContent = C.silent ? 'AimSilent' : 'OFF';
  }

  // ------------------------------------------------------------------ boot / discovery
  function tick() {
    try { drawOverlay(); } catch (e) {}
    if ((W.snapN & 7) === 0 || now() - (W.uiAt || 0) > 500) { W.uiAt = now(); try { refreshUI(); } catch (e) {} }
  }
  (function frame() { try { tick(); } catch (e) {} requestAnimationFrame(frame); })();

  const urls = { index: null, skins: null, viewsize: null, three: null };
  let attaching = false;
  function scan() {
    try {
      for (const e of performance.getEntriesByType('resource')) {
        const m = CHUNK.exec(e.name);
        if (m && !urls[m[1]]) urls[m[1]] = new URL(e.name, location.origin).href;
      }
      for (const s of document.querySelectorAll('script[src]')) {
        const m = CHUNK.exec(s.src);
        if (m && !urls[m[1]]) urls[m[1]] = s.src;
      }
      if (!attaching && urls.index && urls.skins && urls.viewsize && urls.three) {
        attaching = true; attach(urls);
      }
    } catch (e) {}
  }
  // Panel appears immediately (bookmarklet or userscript); hooks attach once the chunks are seen.
  try { mountUI(); } catch (e) {}
  try { new PerformanceObserver(scan).observe({ entryTypes: ['resource'] }); } catch (e) {}
  setInterval(scan, 200);
  scan();
})();
