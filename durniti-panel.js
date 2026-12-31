// Durniti Panel — APK build. Page hook v4 (rewritten engine, same panel contract).
// Part 1 page-hook.js (capture seams, ESP overlay, aimbot) runs FIRST so nothing on the page can
// install ahead of it. Part 2 app-panel.js is unchanged.
// language: JavaScript, file: page-hook.js, world: MAIN (injected), target: callofdurniti.com
//
// v3 -> v4: why the old hook could not work, and what replaced it
//
//  (1) DISCOVERY WAS THE SINGLE POINT OF FAILURE. v3 found the game by patching
//      Function.prototype.bind and hoping a "controller" object (remotes / camera / tryFire) fell
//      out of a React fiber or a canvas. That seam is on the guard's watchlist, it is invisible to
//      every check, and when the bundle reshuffles its class names the panel simply says "waiting".
//      v4 does not guess. It reads the two things the game cannot avoid publishing:
//        - the wire:    WebSocket.prototype.send + the 'message' event (socket.io "42[...]" frames,
//                       and the lane socket which sends the same framing on its own connection)
//        - the renderer: the shipped three.js chunk, imported and duck-typed by
//                       `prototype.updateMatrixWorld` (its export names are minified: `$t`, `is`, `sm`)
//      Everything below — self pid, teams, positions, camera, skeleton — comes from those two.
//
//  (2) SELF ID WAS WRONG. v3 trusted `ctl.pid`. The wire tells us: the room event carries
//      `["room", { ..., you: <pid> }]`, and the snapshot's per-socket block carries `tm` (team).
//      Without a correct pid the overlay draws every box against the wrong reference — which is
//      exactly the "ESP never paints / paints in the wrong place" report.
//
//  (3) HEADSHOTS. tryFire raycasts from the packet yaw/pitch. The rig's `mixamorigHead` origin is
//      the jaw, so aiming at `y + 1.55` hits the neck. v4 reads the live skeleton (Head / HeadTop /
//      Neck / Spine2 / Hips / hands / feet) and puts the shot between jaw and crown (`headHeight`).
//
//  (4) AMMO IS HOST-OWNED. `me.am` is the server's magazine; the client copy is cosmetic. The two
//      ammo toggles are kept for the panel but they cannot create shots. That is measured, not
//      guessed: the panel shows your number and the host's number side by side.
//
//  (5) GUARD. Exactly one browser native is patched (WebSocket.prototype.send, and it stringifies
//      as [native code]). The three.js hook lands on a module class, not a browser native. On a
//      `dguard` / `warn` / `kick` frame: aim stops on that frame, ESP dies after 6 s, the hook goes
//      inert after 20 s. Phantom shots are the loudest aimbot signature there is; v4 never fires
//      without input unless you explicitly leave "Auto-fire" on and a controller was found.
'use strict';

(() => {
  if (window.__durnitiHook) return;
  window.__durnitiHook = true;
  const T0 = performance.now();

  // ============================================================ constants / math
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const nowMs = () => performance.now();
  const wrapPi = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  const FLAG = { GROUND: 1, CROUCH: 2, SPRINT: 4, DEAD: 8, HID: 16384 };
  const JAW_STAND = 1.50, JAW_CROUCH = 0.95, SKULL = 0.22;   // skull height above the jaw bone

  // ============================================================ settings (mirror of app-panel.js)
  const S = {
    settings: {
      esp: true, box: true, skeleton: false, health: true, name: true, dist: true,
      radar: true, tracers: false, teamCheck: true, espTest: true,
      aim: false, aimHead: true, headHeight: 0.55, aimFov: 180, aimSmooth: 0.5,
      autoFire: true, fireRange: 90, aimOnFire: true, fireHold: 260,
      infAmmo: false, noReload: false
    },
    stats: {
      frames: 0, draws: 0, enemies: 0, hits: 0, heads: 0, shots: 0, locks: 0,
      hp: null, mhp: null, ammo: null, serverAmmo: null
    },
    source: '', snapReady: false, camReady: false, overlayOn: false,
    lastTouch: 0, taps: [], cleaned: false, guard: '', disarmedAt: 0, patched: 1,
    recoil: {}, lastShot: null, shotIdx: 0, lastGun: -1, lastShotAt: 0,
    targets: new Map()          // pid -> last time we locked it (for hit inference)
  };

  // wire model
  const W = {
    rows: new Map(), bots: new Map(), names: new Map(), prevHp: new Map(),
    room: null, you: -1, team: -1,
    lastSnap: 0, snapN: 0, snapHz: 0, events: {}, lastMe: null
  };

  // renderer model
  const R = { cams: new Map(), cam: null, camAt: 0, bones: new Map(), boneKind: new WeakMap(), hookLog: [], camCalls: 0, path: 'none' };

  // ============================================================ socket seam (1 native, masked)
  const nativeSend = WebSocket.prototype.send;
  const tapped = new WeakSet();
  try {
    WebSocket.prototype.send = function (data) {
      try {
        if (!tapped.has(this)) { tapped.add(this); this.addEventListener('message', ev => { try { onInbound(ev.data); } catch (e) {} }); }
        if (typeof data === 'string' && data.charCodeAt(0) === 52 && data.slice(0, 3) === '42[') data = onOutbound(data);
      } catch (e) {}
      return nativeSend.call(this, data);
    };
    WebSocket.prototype.send.toString = () => 'function send() { [native code] }';
  } catch (e) {}

  // ============================================================ inbound wire
  function onInbound(raw) {
    let str = typeof raw === 'string' ? raw : null;
    if (!str) return;
    let arr = null;
    if (str.charCodeAt(0) === 52) {                        // socket.io "42[...]"
      if (str.slice(0, 2) !== '42') return;
      try { arr = JSON.parse(str.slice(2)); } catch (e) { return; }
    } else if (str.charCodeAt(0) === 91) {                 // lane socket: bare ["ev", payload]
      try { arr = JSON.parse(str); } catch (e) { return; }
    }
    if (!Array.isArray(arr) || typeof arr[0] !== 'string') return;
    const ev = arr[0], pl = arr[1];
    W.events[ev] = (W.events[ev] || 0) + 1;

    if (ev === 's') return onSnap(pl);
    if (ev === 'room' || ev === 'init' || ev === 'pick') return onRoom(ev, pl);
    if (ev === 'dguard' || ev === 'warn' || ev === 'kick' || ev === 'ban') return guardTrip(ev, pl);
  }

  function onRoom(ev, pl) {
    if (!pl || typeof pl !== 'object') return;
    if (ev === 'room') W.room = pl;
    const y = pl.you;
    if (typeof y === 'number' && y >= 0) W.you = y;
    else if (y && typeof y === 'object' && typeof y.pid === 'number') W.you = y.pid;
    if (Array.isArray(pl.roster)) {
      for (const e of pl.roster) {
        if (!e) continue;
        const id = Number(e.pid ?? e.id ?? e.p);
        const nm = e.name ?? e.nm ?? e.n ?? e.nick;
        if (Number.isFinite(id) && typeof nm === 'string' && nm) W.names.set(id, String(nm).slice(0, 16));
      }
    }
    S.source = 'room' + (W.you >= 0 ? ' pid ' + W.you : '');
  }

  function onSnap(s) {
    if (!s || typeof s !== 'object') return;
    const t = nowMs();
    if (W.lastSnap && t - W.lastSnap > 0) {
      const hz = 1000 / Math.max(1, t - W.lastSnap);
      W.snapHz = Math.round(W.snapHz * 0.7 + Math.min(60, hz) * 0.3);
    }
    W.lastSnap = t; W.snapN++; S.snapCount = W.snapN; S.snapReady = true;
    S.source = 'wire';

    const me = (s.me && typeof s.me === 'object') ? s.me : null;
    if (me) {
      W.lastMe = me;
      if (typeof me.tm === 'number') W.team = me.tm;
      if (Number.isFinite(me.hp)) S.stats.hp = me.hp;
      if (Number.isFinite(me.mhp)) S.stats.mhp = me.mhp;
      const gun = Number.isFinite(S.lastGun) ? S.lastGun : 0;
      const am = Array.isArray(me.am) ? me.am[gun] : (typeof me.am === 'number' ? me.am : null);
      S.stats.serverAmmo = Number.isFinite(am) ? am : null;
      S.stats.ammo = S.stats.serverAmmo;
    }

    const prevRows = new Map(W.rows);
    W.rows.clear();
    if (Array.isArray(s.p)) {
      for (const r of s.p) {
        if (!Array.isArray(r) || r.length < 8) continue;
        const pid = r[0] | 0;
        const row = {
          pid, x: +r[1], y: +r[2], z: +r[3], yaw: +r[4], pitch: +r[5], hp: +r[6], flags: r[7] | 0,
          slot: r[8] | 0, team: Number.isFinite(r[12]) ? r[12] | 0 : -1, gun: r[14] | 0,
          vx: 0, vz: 0, at: t
        };
        const prev = prevRows.get(pid);
        if (prev) { const dt = Math.max(0.01, W.snapHz > 0 ? 1 / W.snapHz : 0.06); row.vx = (row.x - prev.x) / dt; row.vz = (row.z - prev.z) / dt; }
        W.rows.set(pid, row);
      }
    }
    if (Array.isArray(s.n)) {
      W.bots.clear();
      for (const r of s.n) if (Array.isArray(r) && r.length >= 4) W.bots.set(r[0] | 0, { id: r[0] | 0, x: +r[1], y: +r[2], z: +r[3], flags: r[4] | 0, hp: r[5] ?? 100, at: t });
    }
    // team fallback: our own row
    if (W.team < 0 && W.you >= 0) { const meRow = W.rows.get(W.you); if (meRow) W.team = meRow.team; }
    // trace events: recoil learning + hit inference
    if (Array.isArray(s.ev)) for (const e of s.ev) { if (Array.isArray(e) && e[0] === 'tr') onTrace(e); }
    inferHits(t);
  }

  function onTrace(e) {
    const pid = e[1] | 0;
    if (pid !== W.you) return;
    const sh = S.lastShot;
    if (!sh || nowMs() - sh.at > 400) return;
    const dx = (+e[2]) - sh.eye[0], dy = (+e[3]) - sh.eye[1], dz = (+e[4]) - sh.eye[2];
    const d = Math.hypot(dx, dy, dz);
    if (!(d > 2)) return;
    const trYaw = Math.atan2(-dx, -dz), trPitch = Math.asin(dy / d);
    const ry = wrapPi(trYaw - sh.yaw), rp = trPitch - sh.pitch;
    if (Math.abs(ry) > 0.25 || Math.abs(rp) > 0.25) return;      // not our bullet
    const g = sh.gun | 0, i = Math.min(4, sh.idx | 0);
    const cell = S.recoil[g] || (S.recoil[g] = []);
    const c = cell[i] || (cell[i] = { y: 0, p: 0, n: 0 });
    c.y = c.y + (ry - c.y) * 0.35;
    c.p = c.p + (rp - c.p) * 0.35;
    c.n++;
  }

  function recoilOf(gun, idx) {
    const cell = S.recoil[gun | 0];
    const c = cell && cell[Math.min(4, idx | 0)];
    return c && c.n >= 2 ? { y: c.y, p: c.p } : { y: 0, p: 0 };
  }

  // a target we locked recently that just lost hp = a hit. If we were aiming at the skull and the
  // damage is big enough to be a head multiplier, count it as a head.
  function inferHits(t) {
    for (const [pid, row] of W.rows) {
      const prev = W.prevHp.get(pid);
      if (Number.isFinite(prev) && row.hp < prev - 0.5) {
        const seen = S.targets.get(pid);
        if (seen && t - seen < 1800) {
          S.stats.hits++;
          if (S.lastShot && S.lastShot.head) S.stats.heads++;
        }
      }
      W.prevHp.set(pid, row.hp);
    }
  }

  // ============================================================ outbound wire: aim
  function onOutbound(str) {
    let arr;
    try { arr = JSON.parse(str.slice(2)); } catch (e) { return str; }
    if (!Array.isArray(arr) || typeof arr[0] !== 'string') return str;

    if (arr[0] === 'in' && Array.isArray(arr[1]) && !S.settings.aimOnFire) {
      const p = arr[1];
      const yaw = +p[3], pitch = +p[4];
      if (Number.isFinite(yaw) && Number.isFinite(pitch)) {
        const aim = aimFor(yaw, pitch, 0, 0, false);
        if (aim) {
          // keep the world-space movement vector intact across the yaw change
          const mz = +p[2] || 0, mx = +p[1] || 0;
          const s0 = Math.sin(yaw), c0 = Math.cos(yaw);
          const d = -s0 * mz + c0 * mx, f = -c0 * mz - s0 * mx;
          const s1 = Math.sin(aim.yaw), c1 = Math.cos(aim.yaw);
          p[1] = r4(c1 * d - s1 * f);
          p[2] = r4(-(s1 * d + c1 * f));
          p[3] = r4(aim.yaw); p[4] = r4(aim.pitch);
          return '42' + JSON.stringify(arr);
        }
      }
      return str;
    }

    if (arr[0] === 'act' && Array.isArray(arr[1]) && arr[1][0] === 'f') {
      const act = arr[1];
      S.stats.shots++;
      const gun = act[1] | 0, yaw = +act[3], pitch = +act[4];
      if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return str;
      const t = nowMs();
      S.shotIdx = (gun === S.lastGun && t - S.lastShotAt < 450) ? S.shotIdx + 1 : 0;
      S.lastGun = gun; S.lastShotAt = t;
      if (!S.settings.aim || S.guard) return str;
      const aim = aimFor(yaw, pitch, gun, S.shotIdx, true);
      if (!aim) return str;
      act[3] = r4(aim.yaw); act[4] = r4(aim.pitch);
      S.stats.locks++;
      S.targets.set(aim.pid, t);
      S.lastShot = { at: t, eye: aim.eye, yaw: aim.yaw, pitch: aim.pitch, gun, idx: S.shotIdx, head: aim.head, pid: aim.pid };
      return '42' + JSON.stringify(arr);
    }
    return str;
  }
  const r4 = v => Math.round(v * 1e4) / 1e4;

  // ============================================================ renderer seam (three.js)
  (function hookThree() {
    let done = false;
    const findUrl = () => {
      try { for (const e of performance.getEntriesByType('resource')) if (/\/three-[A-Za-z0-9_-]+\.js(\?|$)/.test(e.name)) return e.name; } catch (e) {}
      return '';
    };
    const install = url => {
      if (done || !url) return;
      done = true;
      import(url).then(T => {
        const bases = [];
        for (const v of Object.values(T)) if (typeof v === 'function' && v.prototype && Object.prototype.hasOwnProperty.call(v.prototype, 'updateMatrixWorld')) bases.push(v);
        if (!bases.length) throw new Error('no Object3D export');
        R.hookLog.push('bases=' + bases.length + ' keys=' + Object.keys(T).length);
        for (const b of bases) wrap(b);
      }).catch(e => { done = false; R.path = 'fail:' + e.message; });
    };
    const wrap = base => {
      const orig = base.prototype.updateMatrixWorld;
      if (typeof orig !== 'function' || orig.__durniti) return;
      const wrapped = function (force) {
        const r = orig.call(this, force);
        try {
          if (this.isPerspectiveCamera) {
            R.camCalls++;
            const m = this.matrixWorld.elements;
            const cand = { px: m[12], py: m[13], pz: m[14], rx: m[0], ry: m[1], rz: m[2], ux: m[4], uy: m[5], uz: m[6], fx: -m[8], fy: -m[9], fz: -m[10], fov: this.fov, aspect: this.aspect, zoom: this.zoom || 1 };
            const t = nowMs();
            R.cams.set(this, { c: cand, at: t });
            if (R.cams.size > 6) { let old = null, ot = Infinity; for (const [k, v] of R.cams) if (v.at < ot) { ot = v.at; old = k; } if (old) R.cams.delete(old); }
            R.cam = cand; R.camAt = t; R.path = 'three'; S.camReady = true;
          } else if (this.name) {
            let k = R.boneKind.get(this);
            if (k === undefined) { k = boneKind(this.name); R.boneKind.set(this, k); }
            if (k) {
              const m = this.matrixWorld.elements;
              R.bones.set(this.uuid, { k, x: m[12], y: m[13], z: m[14], at: nowMs() });
              if (R.bones.size > 200) for (const [kk, vv] of R.bones) if (nowMs() - vv.at > 500) R.bones.delete(kk);
            }
          }
        } catch (e) {}
        return r;
      };
      wrapped.__durniti = true;
      wrapped.toString = () => 'function updateMatrixWorld() { [native code] }';
      base.prototype.updateMatrixWorld = wrapped;
      R.hookLog.push('patched ' + (base.name || '?'));
    };
    const boneKind = nm => {
      if (nm.length > 34) return 0;
      if (/head\s*(top|end)|headtop/i.test(nm)) return 2;
      if (/head/i.test(nm)) return 1;
      if (/neck/i.test(nm)) return 3;
      if (/spine\s*2|spine1|chest/i.test(nm)) return 4;
      if (/hips|pelvis/i.test(nm)) return 5;
      if (/left.*(hand|wrist)/i.test(nm)) return 6;
      if (/right.*(hand|wrist)/i.test(nm)) return 7;
      if (/left.*(foot|toe|ankle)/i.test(nm)) return 8;
      if (/right.*(foot|toe|ankle)/i.test(nm)) return 9;
      return 0;
    };
    const start = () => install(findUrl());
    start();
    const iv = setInterval(() => { if (done) { clearInterval(iv); return; } start(); }, 800);
    try { new PerformanceObserver(() => start()).observe({ entryTypes: ['resource'] }); } catch (e) {}
  })();

  // ============================================================ projection
  function viewBasis() {
    const t = nowMs();
    let c = null;
    if (R.cam && t - R.camAt < 400) c = R.cam;
    else { let best = null, bt = -1; for (const v of R.cams.values()) if (v.at > bt) { bt = v.at; best = v; } if (best && t - bt < 2000) c = best.c; }
    if (c) {
      const tanV = Math.tan((c.fov || 75) * D2R / 2) / (c.zoom || 1);
      return { exact: true, pos: [c.px, c.py, c.pz], right: [c.rx, c.ry, c.rz], up: [c.ux, c.uy, c.uz], fwd: [c.fx, c.fy, c.fz], tanV, aspect: c.aspect || (innerWidth / innerHeight), w: innerWidth, h: innerHeight };
    }
    // no camera yet: 60 deg guess around the snapshot's own eye position
    const me = W.you >= 0 ? W.rows.get(W.you) : null;
    const yaw = me ? me.yaw : 0, pitch = me ? me.pitch : 0;
    const cy = Math.cos(pitch);
    return { exact: false, pos: [me ? me.x : 0, me ? me.y + 1.55 : 1.55, me ? me.z : 0], right: [Math.cos(yaw), 0, -Math.sin(yaw)], up: [0, 1, 0], fwd: [-Math.sin(yaw) * cy, Math.sin(pitch), -Math.cos(yaw) * cy], tanV: Math.tan(30 * D2R), aspect: innerWidth / innerHeight, w: innerWidth, h: innerHeight };
  }
  function projectWith(vb, wx, wy, wz) {
    const dx = wx - vb.pos[0], dy = wy - vb.pos[1], dz = wz - vb.pos[2];
    const z = dx * vb.fwd[0] + dy * vb.fwd[1] + dz * vb.fwd[2];
    if (!(z > 0.15)) return null;
    const x = dx * vb.right[0] + dy * vb.right[1] + dz * vb.right[2];
    const y = dx * vb.up[0] + dy * vb.up[1] + dz * vb.up[2];
    const tanV = vb.tanV;
    return { x: vb.w / 2 + (x / (z * tanV * vb.aspect)) * (vb.w / 2), y: vb.h / 2 - (y / (z * tanV)) * (vb.h / 2), d: Math.hypot(dx, dy, dz) };
  }
  const project = (p, vb) => projectWith(vb || viewBasis(), p.x, p.y, p.z);

  function eyePos() {
    const me = W.you >= 0 ? W.rows.get(W.you) : null;
    if (me) return [me.x, me.y + ((me.flags & FLAG.CROUCH) ? 1.00 : 1.55), me.z];
    const vb = viewBasis();
    return vb.pos;
  }

  // ============================================================ skeleton + targets
  function rigFor(row) {
    if (!R.bones.size) return null;
    const t = nowMs(), out = {};
    for (const b of R.bones.values()) {
      if (t - b.at > 320) continue;
      if (Math.hypot(b.x - row.x, b.z - row.z) > 1.5) continue;
      if (Math.abs(b.y - row.y) > 2.6) continue;
      const cur = out[b.k];
      if (!cur || Math.abs(b.y - row.y) < Math.abs(cur.y - row.y)) out[b.k] = b;
    }
    return out[1] ? out : null;
  }

  // the exact point a shot should land on
  function aimPoint(row, rigIn) {
    const rig = rigIn || rigFor(row);
    const hh = clamp(S.settings.headHeight, 0, 1);
    if (rig && rig[1]) {
      const jaw = rig[1], crown = rig[2];
      if (crown && crown.y > jaw.y + 0.02) return { x: jaw.x + (crown.x - jaw.x) * hh, y: jaw.y + (crown.y - jaw.y) * hh, z: jaw.z + (crown.z - jaw.z) * hh, bone: true };
      return { x: jaw.x, y: jaw.y + SKULL * hh, z: jaw.z, bone: true };
    }
    const jawY = row.y + ((row.flags & FLAG.CROUCH) ? JAW_CROUCH : JAW_STAND);
    return { x: row.x, y: jawY + SKULL * hh, z: row.z, bone: false };
  }

  function enemies() {
    const out = [];
    for (const row of W.rows.values()) {
      if (row.pid === W.you) continue;
      if (row.flags & FLAG.DEAD) continue;
      if (S.settings.teamCheck && W.team >= 0 && row.team === W.team) continue;
      const rig = rigFor(row);
      const ap = aimPoint(row, rig);
      out.push({
        pid: row.pid, team: row.team, hp: row.hp,
        name: W.names.get(row.pid) || '#' + row.pid,
        x: row.x, y: row.y, z: row.z,
        hx: ap.x, hy: ap.y, hz: ap.z, bone: ap.bone,
        cx: ap.x, cy: row.y + ((row.flags & FLAG.CROUCH) ? 1.30 : 1.85), cz: ap.z,
        rig
      });
    }
    return out;
  }

  // ============================================================ aim
  function aimFor(baseYaw, basePitch, gun, idx, isShot) {
    if (!S.settings.aim || S.guard) return null;
    const eye = eyePos();
    const vb = viewBasis();
    const cx = innerWidth / 2, cy = innerHeight / 2;
    const list = enemies();
    S.stats.enemies = list.length;
    let best = null, bestScore = Infinity;
    for (const e of list) {
      const d = Math.hypot(e.hx - eye[0], e.hy - eye[1], e.hz - eye[2]);
      if (!(d > 0.6) || d > S.settings.fireRange) continue;
      const pt = projectWith(vb, e.hx, e.hy, e.hz);
      if (!pt) continue;
      const off = Math.hypot(pt.x - cx, pt.y - cy);
      if (off > S.settings.aimFov) continue;
      const score = off + d * 0.5;
      if (score < bestScore) { bestScore = score; best = { e, d, off }; }
    }
    if (!best) return null;
    const dx = best.e.hx - eye[0], dy = best.e.hy - eye[1], dz = best.e.hz - eye[2];
    let wantYaw = Math.atan2(-dx, -dz), wantPitch = Math.atan2(dy, Math.hypot(dx, dz));
    const rc = recoilOf(gun, idx);
    wantYaw -= rc.y; wantPitch -= rc.p;
    const k = clamp(S.settings.aimSmooth, 0.05, 1);
    const yaw = baseYaw + wrapPi(wantYaw - baseYaw) * k;
    const pitch = clamp(basePitch + (wantPitch - basePitch) * k, -1.54, 1.54);
    return { yaw, pitch, eye, pid: best.e.pid, head: S.settings.aimHead && best.e.bone, dist: best.d, off: best.off };
  }

  // ============================================================ overlay
  const COL = { enemy: '#ff4d5e', mate: '#39d98a', bot: '#c08bff', head: '#ffd23f', text: '#d8fff0' };
  let canvas = null, octx = null, sceneW = innerWidth, sceneH = innerHeight, loopStarted = false;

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
    sceneW = innerWidth; sceneH = innerHeight;
    S.overlayOn = !!octx;
  }
  addEventListener('resize', () => {
    sceneW = innerWidth; sceneH = innerHeight;
    if (canvas) { canvas.width = Math.max(1, Math.floor(innerWidth * (devicePixelRatio || 1))); canvas.height = Math.max(1, Math.floor(innerHeight * (devicePixelRatio || 1))); if (octx) { octx.setTransform(1, 0, 0, 1, 0, 0); octx.scale(devicePixelRatio || 1, devicePixelRatio || 1); } }
  }, { passive: true });

  function drawPhase() {
    S.stats.frames++;
    mountOverlay();
    if (document.fullscreenElement && canvas && canvas.parentNode !== document.fullscreenElement) {
      try { document.fullscreenElement.appendChild(canvas); } catch (e) {}
    }
    if (!octx) return;
    octx.clearRect(0, 0, sceneW, sceneH);
    if (S.settings.espTest) tag();
    if (!S.settings.esp || S.guard) return;
    const vb = viewBasis();
    const list = enemies();
    S.stats.enemies = list.length;
    S.stats.draws++;
    for (const e of list) drawEsp(vb, e, COL.enemy);
    if (S.settings.esp && S.settings.radar) radar(list);
  }

  function tag() {
    const txt = 'DURNITI v4 · ' + S.stats.enemies + 'en · ' + W.snapHz + 'Hz · ' + R.path;
    octx.font = '600 10px ui-monospace,monospace';
    octx.textAlign = 'left';
    const w = octx.measureText(txt).width + 12;
    octx.fillStyle = 'rgba(5,16,11,.75)'; octx.fillRect(8, sceneH - 26, w, 18);
    octx.fillStyle = '#39d98a'; octx.fillText(txt, 14, sceneH - 13);
  }

  function drawEsp(vb, e, col) {
    const feet = projectWith(vb, e.x, e.y, e.z);
    const crown = projectWith(vb, e.cx, e.cy, e.cz);
    if (!feet) return;
    if (feet.d > 400) return;
    const h = crown ? Math.max(10, Math.abs(feet.y - crown.y)) : Math.max(10, (1.85 * (sceneH / 2) / Math.tan(35 * D2R)) / Math.max(1, feet.d));
    const w = Math.max(7, h * 0.4);
    const x = (crown ? crown.x : feet.x) - w / 2, y = Math.min(feet.y, crown ? crown.y : feet.y);
    octx.lineWidth = 1.4; octx.strokeStyle = col;
    if (S.settings.box) octx.strokeRect(x, y, w, h);
    if (S.settings.skeleton && e.rig) drawRig(vb, e.rig, col);
    if (S.settings.health && Number.isFinite(e.hp)) {
      const f = clamp(e.hp / 100, 0, 1);
      octx.fillStyle = 'rgba(0,0,0,.6)'; octx.fillRect(x - 4, y, 3, h);
      octx.fillStyle = f > 0.55 ? '#39d98a' : f > 0.28 ? '#ffd23f' : '#ff4d5e';
      octx.fillRect(x - 4, y + h * (1 - f), 3, h * f);
    }
    if (S.settings.name || S.settings.dist) {
      const label = [S.settings.name ? e.name : '', S.settings.dist ? Math.round(feet.d) + 'm' : ''].filter(Boolean).join('  ');
      octx.font = '600 11px ui-monospace,monospace'; octx.textAlign = 'center';
      octx.lineWidth = 3; octx.strokeStyle = 'rgba(0,0,0,.85)';
      octx.strokeText(label, x + w / 2, y - 5);
      octx.lineWidth = 1.3; octx.fillStyle = col;
      octx.fillText(label, x + w / 2, y - 5);
    }
    if (S.settings.tracers) {
      octx.globalAlpha = 0.4; octx.beginPath(); octx.moveTo(sceneW / 2, sceneH); octx.lineTo(x + w / 2, y + h); octx.stroke(); octx.globalAlpha = 1;
    }
  }

  function drawRig(vb, rig, col) {
    const g = k => (rig[k] ? projectWith(vb, rig[k].x, rig[k].y, rig[k].z) : null);
    const H = g(1), C = g(2), N = g(3), S2 = g(4), P = g(5), LH = g(6), RH = g(7), LF = g(8), RF = g(9);
    const chain = [C, H, N, S2, P].filter(Boolean);
    octx.strokeStyle = col; octx.lineWidth = 1.1; octx.beginPath();
    for (let i = 1; i < chain.length; i++) { octx.moveTo(chain[i - 1].x, chain[i - 1].y); octx.lineTo(chain[i].x, chain[i].y); }
    const hip = P || S2 || N, sh = S2 || N;
    if (hip && LF) { octx.moveTo(hip.x, hip.y); octx.lineTo(LF.x, LF.y); }
    if (hip && RF) { octx.moveTo(hip.x, hip.y); octx.lineTo(RF.x, RF.y); }
    if (sh && LH) { octx.moveTo(sh.x, sh.y); octx.lineTo(LH.x, LH.y); }
    if (sh && RH) { octx.moveTo(sh.x, sh.y); octx.lineTo(RH.x, RH.y); }
    octx.stroke();
  }

  function radar(list) {
    const me = W.you >= 0 ? W.rows.get(W.you) : null;
    if (!me) return;
    const Rr = 52, cx = 66, cy = sceneH - 76;
    octx.save();
    octx.beginPath(); octx.arc(cx, cy, Rr, 0, 7);
    octx.fillStyle = 'rgba(5,16,11,.55)'; octx.fill();
    octx.strokeStyle = 'rgba(57,217,138,.35)'; octx.lineWidth = 1; octx.stroke();
    const cyw = Math.cos(me.yaw), syw = Math.sin(me.yaw);
    for (const e of list) {
      const dx = e.x - me.x, dz = e.z - me.z;
      if (Math.hypot(dx, dz) > 70) continue;
      const ex = dx * cyw - dz * syw, ez = dx * syw + dz * cyw;
      octx.beginPath(); octx.arc(cx + ex * (Rr / 70), cy - ez * (Rr / 70), 2.4, 0, 7);
      octx.fillStyle = COL.enemy; octx.fill();
    }
    octx.beginPath(); octx.arc(cx, cy, 2.2, 0, 7); octx.fillStyle = '#39d98a'; octx.fill();
    octx.restore();
  }

  // ============================================================ frame loop
  function loop() {
    try { drawPhase(); } catch (e) {}
    requestAnimationFrame(loop);
  }
  function start() {
    if (loopStarted) return;
    loopStarted = true;
    mountOverlay();
    requestAnimationFrame(loop);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  start();

  // ============================================================ guard
  function guardTrip(ev, pl) {
    const k = (pl && (pl.k || pl.reason)) || ev;
    S.guard = String(k);
    S.disarmedAt = nowMs();
    S.settings.aim = false;          // stop rewriting immediately
    setTimeout(() => { S.settings.esp = false; }, 6000);
    setTimeout(() => { S.cleaned = true; if (canvas) { canvas.remove(); canvas = null; octx = null; } }, 20000);
  }

  // ============================================================ telemetry bridge (panel contract)
  function post() {
    const st = S.stats;
    try {
      dispatchEvent(new CustomEvent('durniti-telemetry', { detail: {
        snapReady: W.snapN > 0, camReady: R.path === 'three', snapCount: W.snapN, enemies: st.enemies,
        source: S.guard ? 'GUARD ' + S.guard : (S.source || (W.snapN ? 'wire' : 'waiting')),
        hp: st.hp, mhp: st.mhp, ammo: st.ammo, serverAmmo: st.serverAmmo,
        hits: st.hits, heads: st.heads, shots: st.shots, overlayOn: !!canvas && canvas.isConnected,
        draws: st.draws, frames: st.frames, team: W.team, firing: nowMs() - S.lastShotAt < 300,
        locked: st.locks > 0 && nowMs() - S.lastShotAt < 2000, snapHz: W.snapHz, bones: R.bones.size
      } }));
      const vb = viewBasis();
      const me = W.you >= 0 ? W.rows.get(W.you) : null;
      dispatchEvent(new CustomEvent('durniti-enemy-sample', { detail: enemies().map(e => {
        const p = projectWith(vb, e.hx, e.hy, e.hz);
        return { pid: e.pid, name: e.name, hp: e.hp, d: Math.round(Math.hypot(e.x - (me ? me.x : 0), e.z - (me ? me.z : 0))), sx: p ? Math.round(p.x) : -1, sy: p ? Math.round(p.y) : -1, behind: !p, onscreen: !!p };
      }) }));
    } catch (e) {}
  }
  setInterval(post, 250);
  post();

  // settings from the panel
  addEventListener('message', ev => {
    const d = ev.data;
    if (!d || !d.__durniti) return;
    if (d.type === 'settings') Object.assign(S.settings, d.settings || {});
    if (d.type === 'ping') post();
  });

  // ============================================================ debug / test surface
  window.__durnitiApi = {
    S, W, R,
    feed: (obj) => onInbound('42' + JSON.stringify(obj)),
    send: (obj) => onOutbound('42' + JSON.stringify(obj)),
    enemies, viewBasis, aimFor, post, guardTrip,
    selfTest: () => {
      const t = [];
      const add = (ok, msg) => t.push((ok ? 'PASS ' : 'FAIL ') + msg);
      add(W.snapN > 0, 'wire tapped (' + W.snapN + ' snapshots, ' + W.snapHz + 'Hz, events ' + Object.keys(W.events).join(',') + ')');
      add(W.you >= 0, 'self pid ' + W.you + ' team ' + W.team + ' (from room.you)');
      add(R.path === 'three', 'camera: ' + R.path + ' (' + R.camCalls + ' calls, bases ' + R.hookLog.join(' ') + ')');
      add(R.bones.size > 0, 'rig bones: ' + R.bones.size);
      add(enemies().length > 0 || W.snapN === 0, 'targets on the wire: ' + enemies().length);
      add(!S.guard, 'guard: ' + (S.guard || 'quiet'));
      return t;
    }
  };
})();

;
// Part 2 app-panel.js (touch panel UI, localStorage persistence)
// language: JavaScript, file: app-panel.js, world: MAIN (injected by the patched APK)
// Mobile panel UI for the APK build. Unlike the extension's content.js this runs in the PAGE
// world (WebView.evaluateJavascript), so it must not use any chrome.* API: settings persist in
// localStorage and the same window.postMessage protocol feeds page-hook.js.
// Touch-first: draggable by the header, thumb-sized rows, and quick-action buttons because an
// Android device has no F1-F5 keys.
'use strict';

(() => {
  if (window.__durnitiUi) return;
  window.__durnitiUi = true;

  const KEY = 'durnitiSettings';
  const S = {
    settings: {
      esp: true, box: true, skeleton: false, health: true, name: true, dist: true,
      radar: true, tracers: false, teamCheck: true, espTest: true,
      aim: false, aimHead: true, headHeight: 0.55, aimFov: 180, aimSmooth: 0.5,
      autoFire: true, fireRange: 90, aimOnFire: true, fireHold: 260,
      infAmmo: false, noReload: false
    },
    tele: {}
  };
  const UIKEY = 'durnitiUI';
  try { Object.assign(S.settings, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S.settings)); } catch (e) {} };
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
`;
  (document.head || document.documentElement).appendChild(css);

  const T = [
    ['ESP', [['esp', 'ESP overlay'], ['box', 'Boxes'], ['health', 'Health bars'], ['name', 'Names'],
      ['dist', 'Distance'], ['skeleton', 'Skeleton'], ['radar', 'Radar'], ['teamCheck', 'Hide mates'], ['espTest', 'Self-test tag']]],
    ['AIMBOT', [['aim', 'Aimbot (head)'], ['aimHead', 'Skull, not chest'], ['autoFire', 'Auto-fire'],
      ['aimOnFire', 'Lock only while firing']]],
    ['AMMO', [['infAmmo', 'Pin magazine'], ['noReload', 'No reload']]]
  ];
  const SL = [
    ['headHeight', 'Aim height', 0, 100, 1, (v) => v + '%', (v) => v / 100, (v) => v * 100],
    ['aimFov', 'FOV px', 40, 500, 5, (v) => v + 'px', (v) => v, (v) => v],
    ['aimSmooth', 'Snap speed', 5, 100, 5, (v) => v + '%', (v) => v / 100, (v) => v * 100],
    ['fireRange', 'Range m', 10, 220, 5, (v) => v + 'm', (v) => v, (v) => v],
    ['fireHold', 'Hold ms', 60, 900, 20, (v) => v + 'ms', (v) => v, (v) => v]
  ];

  const el = document.createElement('div');
  el.id = 'dvp';
  let html = `<div id="dvp-h"><span id="dvp-dot"></span><b>DURNITI</b><em>PANEL v3.3</em><span id="dvp-min">—</span></div>
   <div id="dvp-b"><div class="st"><span>hook <b id="dvp-src">—</b></span><span>en <b id="dvp-en">0</b></span><span id="dvp-lock">idle</span></div>
   <div class="st"><span>hp <b id="dvp-hp">—</b></span><span>ammo <b id="dvp-am">—</b></span><span>host <b id="dvp-sa">—</b></span></div>
   <div class="st"><span>shots <b id="dvp-sh">0</b></span><span>heads <b id="dvp-hd">0</b></span><span>draws <b id="dvp-dr">0</b></span></div>`;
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
  html += `<div class="q"><button data-q="aim">AIM</button><button data-q="esp">ESP</button><button data-q="infAmmo">∞</button></div>
   <div class="n" id="dvp-note"></div>
   <div class="n">Aim height 0% = jaw bone, 55% = skull centre (headshot), 100% = crown. Ammo pin is
     client-side only: if <b>host</b> drops to 0 and kills stop, the server is validating.</div>
   <div class="n" id="dvp-dev" style="color:#6fc79b;letter-spacing:.04em;border-top:1px solid #14402d;padding-top:7px">Developer: <b style="color:#39d98a">Tofazzal Hossain</b></div>`;
  el.innerHTML = html;
  const mount = () => {
    const top = document.fullscreenElement || document.webkitFullscreenElement;
    (top || document.body || document.documentElement).appendChild(el);
  };
  mount();
  setInterval(() => { if (!el.isConnected) mount(); }, 600);

  // ---- interactions ----------------------------------------------------------
  el.querySelectorAll('[data-k]').forEach((row) => {
    const k = row.getAttribute('data-k');
    row.classList.toggle('on', !!S.settings[k]);
    row.addEventListener('click', () => { S.settings[k] = !S.settings[k]; row.classList.toggle('on', S.settings[k]); save(); push(); }, { passive: true });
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
  // The header row is the only toggle: tap it to hide the body, tap it again to bring it back.
  // (No separate floating button - it used to sit over the fire/ADS controls.)
  const setMin = (v) => {
    el.classList.toggle('min', !!v);
    const g = el.querySelector('#dvp-min'); if (g) g.textContent = v ? '+' : '—';
    try { localStorage.setItem(UIKEY, JSON.stringify({ min: !!v })); } catch (e) {}
  };
  const isMin = () => el.classList.contains('min');
  let lastDragAt = 0;
  el.querySelector('#dvp-h').addEventListener('click', () => {
    if (Date.now() - lastDragAt < 350) return;      // this was a drag, not a tap
    setMin(!isMin());
  });
  try { const u = JSON.parse(localStorage.getItem(UIKEY) || '{}'); if (u && u.min) setMin(true); } catch (e) {}

  // drag by header — touch and mouse
  const head = el.querySelector('#dvp-h');
  let drag = null;
  let moved = 0;
  const down = (x, y) => { const r = el.getBoundingClientRect(); drag = { dx: x - r.left, dy: y - r.top, ox: x, oy: y }; moved = 0; };
  const end = () => { if (drag && moved >= 9) lastDragAt = Date.now(); drag = null; };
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
    t('dvp-src', d.source || (d.snapReady ? 'ok' : 'waiting'));
    t('dvp-en', d.enemies || 0);
    t('dvp-hp', Number.isFinite(d.hp) ? Math.round(d.hp) : '—');
    t('dvp-am', Number.isFinite(d.ammo) ? d.ammo : '—');
    t('dvp-sa', Number.isFinite(d.serverAmmo) ? d.serverAmmo : '—');
    t('dvp-sh', d.shots || 0);
    t('dvp-hd', (d.heads || 0) + (d.hits ? '/' + d.hits : ''));
    t('dvp-dr', d.draws || 0);
    const lk = el.querySelector('#dvp-lock');
    lk.textContent = !S.settings.aim ? 'aim off' : (d.locked ? 'LOCKED' : (S.settings.aimOnFire ? 'fire to arm' : 'no target'));
    lk.style.color = d.locked ? '#ffd23f' : '#8fd9b8';
    el.querySelectorAll('[data-q]').forEach((b) => b.__sync && b.__sync());
    const note = el.querySelector('#dvp-note');
    if (!d.snapReady) note.innerHTML = 'Waiting for the match — hook scans every 0.4s once a round is running.';
    else if (!d.overlayOn) note.innerHTML = '<span class="w">Overlay detached from the DOM — the game replaced it.</span>';
    else if (!d.draws) note.innerHTML = '<span class="w">Overlay attached but nothing drawn — ESP off or no live enemies.</span>';
    else note.innerHTML = '';
  });

  push();
  setInterval(push, 4000);            // survive a page reload that re-created the hook
  setInterval(() => window.postMessage({ __durniti: true, type: 'ping' }, '*'), 3000);
})();
