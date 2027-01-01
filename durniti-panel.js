// Durniti Panel — Silent Aim build. Part 1 of 2 (engine). Part 2 app-panel.js is the UI.
// Silent Aim rewrites only the outbound fire vector; view/camera/movement stay genuine.
// target: callofdurniti.com / play.callofdurniti.com
// Wire seam: WebSocket.prototype.send + 'message'  ->  snapshots, room.you, teams, names, dguard
// Renderer seam: shipped three.js chunk, duck-typed by prototype.updateMatrixWorld -> camera + rig bones
// One patched native, no Function.prototype.*, no synthetic input. Phantom shots only with Auto-fire on.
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
  const angBetween = (y1, p1, y2, p2) => {
    const c1 = Math.cos(p1), c2 = Math.cos(p2);
    const d = Math.sin(p1) * Math.sin(p2) + c1 * c2 * Math.cos(y1 - y2);
    return Math.acos(clamp(d, -1, 1));
  };
  const JAW_STAND = 1.50, JAW_CROUCH = 0.95, SKULL = 0.22;   // skull height above the jaw bone

  // ============================================================ settings (mirror of app-panel.js)
  const S = {
    settings: {
      esp: true, box: true, skeleton: false, health: true, name: true, dist: true,
      radar: true, tracers: false, teamCheck: true,
      aim: true, aimHead: true, anyAimHead: true, headBias: 0.18, headHeight: 0.55, aimFov: 90, aimSmooth: 0.9,
      autoFire: true, fireRange: 260, aimOnFire: false, fireHold: 300,
      autoKill: true, autoKillRate: 130, fireLock: true,
      noRecoil: true, lead: true,
      silent: false, silentFov: 120, silentRange: 260, chestRate: 0,
      silentOnFire: true, silentScreen: true, silentMaxDelta: 45, silentJitter: 0, silentMiss: 0,
      __v: 19
    },
    stats: {
      frames: 0, draws: 0, enemies: 0, hits: 0, heads: 0, shots: 0, locks: 0, comp: 0,
      hp: null, mhp: null, ammo: null, serverAmmo: null,
      fireSeen: 0, fireRewritten: 0, camLock: 0
    },
    source: '', snapReady: false, camReady: false, overlayOn: false,
    lastTouch: 0, taps: [], cleaned: false, guard: '', disarmedAt: 0, patched: 1,
    recoil: {}, lastShot: null, shotIdx: 0, lastGun: -1, lastShotAt: 0,
    compP: 0, compY: 0, compHold: 0,
    lastAs: null, lastAm: null, fireSrc: 'none', reason: 'standby', teamGuess: false, eye: [0, 1.55, 0], types: {},
    targets: new Map(),         // pid -> last time we locked it (for hit inference)
    stick: { pid: null, until: 0 }, vel: new Map(), lastAimCall: 0,
    inSeen: 0, actSeen: 0, snapAt: 0, lastAimAt: 0, lastAimPid: null,
    silentReason: 'standby', silentLastPid: null, silentDelta: 0
  };

  // wire model
  // the panel's saved settings are a second channel: even when postMessage never lands, the saved
  // aim/esp/recoil flags still apply, so the aimbot cannot be silently switched off.
  try {
    const saved = JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem('durnitiSettings')) || '{}');
    if (saved && typeof saved === 'object') Object.assign(S.settings, saved);
  } catch (e) {}
  Object.assign(S.settings, { aim: true, __v: 9 });

  const W = {
    rows: new Map(), mates: new Set(), sideHist: new Set(), facSplit: 0, bots: new Map(), names: new Map(), prevHp: new Map(),
    room: null, you: -1, team: -1,
    lastSnap: 0, snapN: 0, snapHz: 0, events: {}, lastMe: null
  };

  // renderer model
  const R = { cams: new Map(), cam: null, camAt: 0, bones: new Map(), boneKind: new WeakMap(), hookLog: [], camCalls: 0, path: 'none' };

  // ============================================================ socket seam (1 native, masked)
  const nativeSend = WebSocket.prototype.send;
  const tapped = new WeakSet();
  let sock = null;                                   // the socket that carries the game's own input
  try {
    WebSocket.prototype.send = function (data) {
      try {
        if (!tapped.has(this)) { tapped.add(this); this.addEventListener('message', ev => { try { onInbound(ev.data); } catch (e) {} }); }
        if (typeof data === 'string' && data.length > 3) {
          const c0 = data.charCodeAt(0);
          if (c0 === 52 || c0 === 91) {            // "42[" socket.io frame, or a bare "[" lane frame
            sock = this;
            const out = onOutbound(data);
            if (out !== data) data = out;
          }
        }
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
    if (ev === 'room') { W.room = pl; if (W.mates) W.mates.clear(); if (W.sideHist) W.sideHist.clear(); }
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
    if (!S.firstSnapAt) S.firstSnapAt = t;
    S.source = 'wire';

    const me = (s.me && typeof s.me === 'object') ? s.me : null;
    if (me) {
      W.lastMe = me;
      if (typeof me.tm === 'number' && me.tm >= 0) W.team = me.tm;
      if (Number.isFinite(me.hp)) S.stats.hp = me.hp;
      if (Number.isFinite(me.mhp)) S.stats.mhp = me.mhp;
      const gun = Number.isFinite(S.lastGun) ? S.lastGun : 0;
      const am = Array.isArray(me.am) ? me.am[gun] : (typeof me.am === 'number' ? me.am : null);
      S.stats.serverAmmo = Number.isFinite(am) ? am : null;
      S.stats.ammo = S.stats.serverAmmo;
      // two fire signals that do not depend on the act packet: the acked shot counter and the mag
      const as = Number.isFinite(me.as) ? me.as : null;
      if (as !== null && S.lastAs !== null && as > S.lastAs) { S.lastShotAt = nowMs(); S.fireSrc = 'me.as'; }
      if (as !== null) S.lastAs = as;
      if (S.stats.serverAmmo !== null && S.lastAm !== null && S.stats.serverAmmo < S.lastAm) { S.lastShotAt = nowMs(); if (S.fireSrc === 'none') S.fireSrc = 'me.am'; }
      if (S.stats.serverAmmo !== null) S.lastAm = S.stats.serverAmmo;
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
          fac: Number.isFinite(r[10]) ? r[10] | 0 : -1,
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
    // injected into a match that already started? the `room` packet is long gone, so recognise our own
    // body as the only row standing where the camera is - a metre of slack, never more.
    if (W.you < 0 && W.rows.size) {
      const vb = viewBasis();
      if (vb.exact) {
        let best = -1, bd = 2.6;
        for (const r of W.rows.values()) { const d = Math.hypot(r.x - vb.pos[0], r.z - vb.pos[2]); if (d < bd) { bd = d; best = r.pid; } }
        if (best >= 0) { W.you = best; const mr = W.rows.get(best); if (mr && W.team < 0) W.team = mr.team; S.source = 'self@cam'; }
      }
    }
    const facSeen = new Set();
    for (const r of W.rows.values()) { if (r.fac >= 0) facSeen.add(r.fac); if (facSeen.size > 8) break; }
    W.facSplit = facSeen.size;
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

  // recoil: learned cells first, then a per-weapon default so "no recoil" works from shot one.
  const RECOIL_DEF = [0.0072, 0.0080, 0.0090, 0.0075, 0.0110, 0.0060, 0.0105];   // ar br dmr lmg sg pistol rev
  function recoilOf(gun, idx) {
    if (!S.settings.noRecoil) return { y: 0, p: 0 };
    const cell = S.recoil[gun | 0];
    const c = cell && cell[Math.min(4, idx | 0)];
    if (c && c.n >= 2) return { y: c.y, p: c.p };
    const k = 1 + Math.min(6, idx | 0) * 0.55;
    return { y: 0.0009 * ((idx | 0) % 2 ? 1 : -1) * k, p: (RECOIL_DEF[gun | 0] || 0.0075) * k };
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
    S.stats.outSeen = (S.stats.outSeen || 0) + 1;
    const lead = (str.charCodeAt(0) === 91) ? 0 : 2;    // bare "[" vs "42["
    let arr;
    try { arr = JSON.parse(str.slice(lead)); } catch (e) { return str; }
    const repack = (a) => (lead ? '42' + JSON.stringify(a) : JSON.stringify(a));
    if (!Array.isArray(arr) || typeof arr[0] !== 'string') return str;
    S.types = S.types || {};
    S.types[arr[0]] = (S.types[arr[0]] || 0) + 1;

    if (arr[0] === 'in' && Array.isArray(arr[1])) { S.inSeen++; S.actSeen = S.actSeen; }
    if (arr[0] === 'act') S.actSeen++;
    if (arr[0] === 'in' && Array.isArray(arr[1])) {
      const p = arr[1];
      const yaw = +p[3], pitch = +p[4];
      if (!Number.isFinite(yaw) || !Number.isFinite(pitch) || S.guard) return str;
      // the view is snapped while the trigger is down (so the crosshair really moves), and the
      // accumulated recoil is subtracted from every input until it decays - that is "no recoil".
      const firing = nowMs() - S.lastShotAt < Math.max(160, S.settings.fireHold);
      const wantAim = S.settings.aim && !S.settings.silent;   // silent mode never touches view/input frames
      S.lastIn = { p: p.slice(), at: nowMs() };
      S.seqOut = Math.max(S.seqOut || 0, p[0] | 0);
      const wantComp = S.settings.noRecoil && S.compHold > 0 && !S.settings.silent;
      if (!wantAim && !wantComp) return str;
      let ny = yaw, np = pitch, did = false;
      if (wantAim) {
        const aim = aimFor(yaw, pitch, S.shotIdx, firing);
        if (aim) { ny = aim.yaw; np = aim.pitch; did = true; S.stats.inLock = (S.stats.inLock || 0) + 1; }
      }
      if (wantComp) {
        ny -= S.compY; np = clamp(np - S.compP, -1.54, 1.54);
        S.compP *= 0.82; S.compY *= 0.82; if (--S.compHold <= 0) { S.compP = 0; S.compY = 0; }
        did = true;
      }
      if (!did) return str;
      const mz = +p[2] || 0, mx = +p[1] || 0;
      const s0 = Math.sin(yaw), c0 = Math.cos(yaw);
      const d = -s0 * mz + c0 * mx, f = -c0 * mz - s0 * mx;      // world-space move vector
      const s1 = Math.sin(ny), c1 = Math.cos(ny);
      p[1] = r4(c1 * d - s1 * f);
      p[2] = r4(-(s1 * d + c1 * f));
      p[3] = r4(ny); p[4] = r4(np);
      return repack(arr);
    }

    // fire can arrive as ["act",["f",...]] (the documented shape), ["act",{k:"f",...}] or ["f",...].
    let act = null;
    if (arr[0] === 'act' && Array.isArray(arr[1]) && arr[1][0] === 'f') act = arr[1];
    else if (arr[0] === 'f' && Array.isArray(arr[1])) act = arr[1];
    else if (arr[0] === 'act' && arr[1] && typeof arr[1] === 'object' && !Array.isArray(arr[1]) && arr[1].k === 'f') act = arr[1].a;
    if (Array.isArray(act)) {
      S.stats.shots++;
      S.stats.fireSeen++;
      if (act.length >= 5) S.fireTpl = act.slice();
      const gun = act[1] | 0;
      S.weaponSlot = gun;
      let yaw = +act[3], pitch = +act[4];
      if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return str;
      const t = nowMs();
      S.shotIdx = (gun === S.lastGun && t - S.lastShotAt < 450) ? S.shotIdx + 1 : 0;
      S.lastGun = gun; S.lastShotAt = t;
      if (S.guard) return str;
      if (S.settings.silent) {
        silentFire(act, yaw, pitch, gun, t);
        return repack(arr);
      }
      if (!S.settings.aim && !S.settings.noRecoil && !S.settings.fireLock) return str;

      const eye = eyePos();
      let moved = false, pid = null, head = false;
      S.fireSrc = 'act';
      if (S.settings.aim || S.settings.fireLock) {
        // a shot is a hard lock with a wide cone: the moment the trigger is pulled the bullet goes
        // to the nearest skull in front, even when the crosshair is a few degrees off it
        const aim = shotAim(yaw, pitch, S.shotIdx);
        if (aim) {
          S.aimDelta = Math.round(Math.abs(wrapPi(aim.yaw - yaw)) * R2D * 10) / 10;
          yaw = aim.yaw; pitch = aim.pitch; pid = aim.pid; head = aim.head; moved = true;
          S.stats.locks++; S.stats.fireRewritten++; S.targets.set(pid, t);
          S.lockPid = pid;
          syncAim(aim.yaw, aim.pitch, t);
        }
      }
      const rc = recoilOf(gun, S.shotIdx);
      if (rc.y || rc.p) {
        yaw -= rc.y; pitch = clamp(pitch - rc.p, -1.54, 1.54); moved = true; S.stats.comp++;
        S.compY += rc.y; S.compP += rc.p; S.compHold = 8;        // carried into the following inputs
      }
      if (!moved) return str;
      act[3] = r4(yaw); act[4] = r4(pitch);
      S.lastShot = { at: t, eye, yaw: r4(yaw), pitch: r4(pitch), gun, idx: S.shotIdx, head, pid };
      return repack(arr);
    }
    return str;
  }
  const r4 = v => Math.round(v * 1e4) / 1e4;
  // ---- Silent Aim core (from silent-aim.js) ----
  const SA = (function () {
  'use strict';

  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const wrapPi = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  const r4 = v => Math.round(v * 1e4) / 1e4;
  const nowMs = () => performance.now();
  const FLAG = { DEAD: 8, CROUCH: 2, KNOCKED: 0 }; // KNOCKED is game-specific, 0 = no separate bit on this wire
  const JAW_STAND = 1.50, JAW_CROUCH = 0.95, SKULL = 0.22;

  const DEFAULT_CONFIG = {
    enabled: false,
    aimOnFire: true,            // true: resolve a fresh target at the fire event; false: use cached tick target
    headLock: true,             // true: skull point; false: interpolated chest/head point
    chestRate: 0,               // 0..100, percentage toward chest (0 = head, 100 = chest)
    aimFov: 120,                // screen pixels from screen center; 0 or >= 360 disables the FOV circle
    aimDistance: 260,           // world units (meters)
    ignoreKnocked: true,
    targetSelection: 'screen',  // "screen" | "world"
    updateIntervalMs: 2,
    // wire-layer additions
    fovDegFallback: 35,         // angular cone used when no exact camera projection is available
    maxSilentDeltaDeg: 45,      // clamp between player's fire vector and silent vector (plausibility)
    jitterDeg: 0,               // optional humanisation on the fire vector
    missRate: 0,                // 0..1 chance to leave the fire vector untouched
    recoilComp: true,           // apply recoil compensation to the fire packet only
    respectGuard: true
  };

  // --------------------------------------------------------------------------- entity providers
  // Every provider returns the same normalised Entity shape:
  // { pid, x, y, z, yaw, pitch, hp, flags, team, vx, vz, head:Vec3, chest:Vec3, rig }
  class EntityProvider {
    getEnemies() { return []; }
  }

  // JS heap provider — the shipping game's snapshot rows: W.rows (Map<pid, row>).
  // row = { pid, x, y, z, yaw, pitch, hp, flags, team, vx, vz }
  class SnapshotEntityProvider extends EntityProvider {
    constructor(getRows, options = {}) {
      super();
      this.getRows = getRows;
      this.selfPid = options.selfPid || (() => -1);
      this.mySide = options.mySide || (() => '');
      this.sideOf = options.sideOf || (row => (row.team >= 0 ? 't' + row.team : ''));
      this.teamCheck = options.teamCheck !== false;
      this.rigFor = options.rigFor || (() => null);
      this.velOf = options.velOf || (row => ({ x: row.vx || 0, z: row.vz || 0 }));
      this.names = options.names || null;
    }
    getEnemies() {
      const rows = this.getRows();
      if (!rows) return [];
      const out = [], self = this.selfPid(), side = this.mySide();
      const iter = rows instanceof Map ? rows.values() : Array.isArray(rows) ? rows : [];
      for (const row of iter) {
        if (!row || row.pid === self) continue;
        if (row.flags & FLAG.DEAD) continue;
        if (this.teamCheck && side) {
          const s = this.sideOf(row);
          if (s && s === side) continue;
        }
        const rig = this.rigFor(row);
        const crouch = !!(row.flags & FLAG.CROUCH);
        const jawY = row.y + (crouch ? JAW_CROUCH : JAW_STAND);
        const head = rig && rig[1]
          ? (() => {
              const jaw = rig[1], crown = rig[2];
              const hh = 0.55;
              return crown && crown.y > jaw.y + 0.02
                ? { x: jaw.x + (crown.x - jaw.x) * hh, y: jaw.y + (crown.y - jaw.y) * hh, z: jaw.z + (crown.z - jaw.z) * hh, bone: true }
                : { x: jaw.x, y: jaw.y + SKULL * hh, z: jaw.z, bone: true };
            })()
          : { x: row.x, y: jawY + SKULL * 0.55, z: row.z, bone: false };
        const chest = rig && (rig[4] || rig[3])
          ? { x: (rig[4] || rig[3]).x, y: (rig[4] || rig[3]).y, z: (rig[4] || rig[3]).z, bone: true }
          : { x: row.x, y: row.y + (crouch ? 1.05 : 1.30), z: row.z, bone: false };
        const v = this.velOf(row);
        out.push({
          pid: row.pid, x: row.x, y: row.y, z: row.z,
          yaw: row.yaw || 0, pitch: row.pitch || 0,
          hp: row.hp, flags: row.flags || 0, team: row.team ?? -1,
          vx: v.x, vz: v.z, head, chest, rig,
          name: this.names ? (this.names.get(row.pid) || '#' + row.pid) : '#' + row.pid
        });
      }
      return out;
    }
  }

  // WASM linear memory provider: fixed-stride C/C++ struct array.
  // offsets are byte offsets inside each stride; types select the DataView reader.
  class WasmMemoryEntityProvider extends EntityProvider {
    constructor(spec) {
      super();
      this.spec = spec;
      this.offsets = Object.assign({ pid: 0, x: 4, y: 8, z: 12, hp: 16, flags: 20, team: 24 }, spec.offsets || {});
      this.types = Object.assign({ pid: 'i32', x: 'f32', y: 'f32', z: 'f32', hp: 'f32', flags: 'i32', team: 'i32' }, spec.types || {});
      this.stride = spec.stride || 64;
      this.count = spec.count || 0;
      this.countPtr = spec.countPtr ?? -1;
      this.basePtr = spec.basePtr || 0;
      this.selfPid = spec.selfPid || (() => -1);
    }
    read(dv, ptr, type) {
      switch (type) {
        case 'f32': return dv.getFloat32(ptr, true);
        case 'f64': return dv.getFloat64(ptr, true);
        case 'i32': return dv.getInt32(ptr, true);
        case 'u32': return dv.getUint32(ptr, true);
        case 'u16': return dv.getUint16(ptr, true);
        case 'u8': return dv.getUint8(ptr);
        default: return 0;
      }
    }
    getEnemies() {
      const memory = typeof this.spec.getMemory === 'function' ? this.spec.getMemory() : this.spec.memory;
      if (!memory || !memory.buffer) return [];
      const dv = new DataView(memory.buffer);
      const count = this.countPtr >= 0 ? dv.getInt32(this.countPtr, true) : this.count;
      const self = this.selfPid();
      const out = [];
      for (let i = 0; i < Math.min(count, 4096); i++) {
        const base = this.basePtr + i * this.stride;
        if (base + this.stride > dv.byteLength) break;
        const o = this.offsets, ty = this.types;
        const pid = this.read(dv, base + o.pid, ty.pid) | 0;
        if (!pid || pid === self) continue;
        const flags = this.read(dv, base + o.flags, ty.flags) | 0;
        if (flags & FLAG.DEAD) continue;
        const x = this.read(dv, base + o.x, ty.x);
        const y = this.read(dv, base + o.y, ty.y);
        const z = this.read(dv, base + o.z, ty.z);
        const hp = this.read(dv, base + o.hp, ty.hp);
        const team = this.read(dv, base + o.team, ty.team) | 0;
        const crouch = !!(flags & FLAG.CROUCH);
        out.push({
          pid, x, y, z, hp, flags, team, yaw: 0, pitch: 0, vx: 0, vz: 0, rig: null,
          head: { x, y: y + (crouch ? JAW_CROUCH : JAW_STAND) + SKULL * 0.55, z, bone: false },
          chest: { x, y: y + (crouch ? 1.05 : 1.30), z, bone: false },
          name: '#' + pid
        });
      }
      return out;
    }
  }

  // Unity WebGL (IL2CPP) Dictionary<int,Entity> reader.
  // Entry layout: int hashCode (occupied when >= 0), int next, TKey key, TValue value.
  // Entries array pointer and capacity are re-read on every call because the dictionary can resize.
  class UnityWebGLDictionaryProvider extends EntityProvider {
    constructor(spec) {
      super();
      this.spec = spec;
      this.entrySize = spec.entrySize || 32;
      this.hashCodeOffset = spec.hashCodeOffset ?? 0;
      this.entryValueOffset = spec.entryValueOffset ?? 16;
      this.valueOffsets = Object.assign({ x: 0, y: 4, z: 8, hp: 12, flags: 16, team: 20 }, spec.valueOffsets || {});
      this.valueTypes = Object.assign({ x: 'f32', y: 'f32', z: 'f32', hp: 'f32', flags: 'i32', team: 'i32' }, spec.valueTypes || {});
      this.selfPid = spec.selfPid || (() => -1);
    }
    read(dv, ptr, type) {
      if (type === 'f32') return dv.getFloat32(ptr, true);
      if (type === 'f64') return dv.getFloat64(ptr, true);
      if (type === 'u32') return dv.getUint32(ptr, true);
      return dv.getInt32(ptr, true);
    }
    getEnemies() {
      const heap = typeof this.spec.getHeap === 'function' ? this.spec.getHeap() : this.spec.heap;
      if (!heap || !heap.buffer) return [];
      const dv = new DataView(heap.buffer, heap.byteOffset || 0, heap.byteLength);
      const capacity = typeof this.spec.getCapacity === 'function'
        ? this.spec.getCapacity(dv)
        : (this.spec.capacityPtr >= 0 ? dv.getInt32(this.spec.capacityPtr, true) : this.spec.capacity || 0);
      const entriesPtr = typeof this.spec.getEntriesPtr === 'function'
        ? this.spec.getEntriesPtr(dv)
        : (this.spec.entriesPtr || 0);
      if (!entriesPtr || capacity <= 0) return [];
      const self = this.selfPid(), out = [];
      const vo = this.valueOffsets, vt = this.valueTypes;
      for (let i = 0; i < Math.min(capacity, 4096); i++) {
        const entry = entriesPtr + i * this.entrySize;
        if (entry + this.entrySize > dv.byteLength) break;
        if (dv.getInt32(entry + this.hashCodeOffset, true) < 0) continue; // free slot
        const pid = this.spec.pidFromEntry ? this.spec.pidFromEntry(dv, entry) : (i + 1);
        if (!pid || pid === self) continue;
        const val = entry + this.entryValueOffset;
        const flags = this.read(dv, val + vo.flags, vt.flags) | 0;
        if (flags & FLAG.DEAD) continue;
        const x = this.read(dv, val + vo.x, vt.x);
        const y = this.read(dv, val + vo.y, vt.y);
        const z = this.read(dv, val + vo.z, vt.z);
        const hp = this.read(dv, val + vo.hp, vt.hp);
        const team = this.read(dv, val + vo.team, vt.team) | 0;
        const crouch = !!(flags & FLAG.CROUCH);
        out.push({
          pid, x, y, z, hp, flags, team, yaw: 0, pitch: 0, vx: 0, vz: 0, rig: null,
          head: { x, y: y + (crouch ? JAW_CROUCH : JAW_STAND) + SKULL * 0.55, z, bone: false },
          chest: { x, y: y + (crouch ? 1.05 : 1.30), z, bone: false },
          name: '#' + pid
        });
      }
      return out;
    }
  }

  // Optional registry for WebAssembly.Memory instances. Off by default: hooking WebAssembly.Memory
  // adds a native-surface patch that client guards can see.
  function installWasmMemoryRegistry() {
    const registry = [];
    const NativeMemory = WebAssembly.Memory;
    const Wrapped = function (...args) {
      const mem = new NativeMemory(...args);
      registry.push(mem);
      return mem;
    };
    Wrapped.prototype = NativeMemory.prototype;
    WebAssembly.Memory = Wrapped;
    return {
      registry,
      latest: () => registry.length ? registry[registry.length - 1] : null,
      uninstall: () => { WebAssembly.Memory = NativeMemory; }
    };
  }

  // --------------------------------------------------------------------------- aim point
  function computeAimPoint(enemy, headLock, chestRate) {
    const head = enemy.head || { x: enemy.x, y: enemy.y + JAW_STAND + SKULL * 0.55, z: enemy.z };
    const chest = enemy.chest || { x: enemy.x, y: enemy.y + 1.30, z: enemy.z };
    if (headLock) return { x: head.x, y: head.y, z: head.z, bone: !!head.bone };
    const t = clamp(Number(chestRate) || 0, 0, 100) / 100; // 0 = head, 100 = chest
    return {
      x: head.x + (chest.x - head.x) * t,
      y: head.y + (chest.y - head.y) * t,
      z: head.z + (chest.z - head.z) * t,
      bone: !!head.bone && t < 0.5
    };
  }

  // --------------------------------------------------------------------------- SilentAim
  class SilentAim {
    constructor(gameManager, config = {}) {
      this.gm = gameManager;
      this.config = Object.assign({}, DEFAULT_CONFIG, config);
      this.provider = gameManager.getEnemies || gameManager.entityProvider || new EntityProvider();
      this.cached = null;
      this.cachedAt = 0;
      this.timer = null;
      this.unsubFire = null;
      this.running = false;
      this.stats = { ticks: 0, shots: 0, rewrites: 0, fovRejects: 0, offscreenRejects: 0, rangeRejects: 0, clampHits: 0 };
      this.stick = { pid: null, until: 0 };
      this.lastBase = null;
    }

    configure(patch) {
      if (!patch || typeof patch !== 'object') return;
      Object.assign(this.config, patch);
      if (patch.targetSelection !== undefined && patch.targetSelection !== 'world') this.config.targetSelection = 'screen';
      this.cachedAt = 0;
    }

    // Background target refresh at updateIntervalMs. Does not move anything in the game.
    run() {
      if (this.running) return;
      this.running = true;
      const tick = () => {
        if (!this.running) return;
        this.stats.ticks++;
        this.resolveTarget(false);
      };
      tick();
      this.timer = setInterval(tick, clamp(this.config.updateIntervalMs | 0, 1, 100));
      if (typeof this.gm.onFire === 'function') {
        this.unsubFire = this.gm.onFire(act => this.onFirePacket(act));
      }
    }

    stop() {
      this.running = false;
      if (this.timer !== null) { clearInterval(this.timer); this.timer = null; }
      if (typeof this.unsubFire === 'function') { try { this.unsubFire(); } catch (e) {} this.unsubFire = null; }
    }

    destroy() {
      this.stop();
      this.cached = null;
      this.stick.pid = null;
      this.lastBase = null;
      this.gm = null;
      this.provider = null;
    }

    isActive() {
      return !!(this.gm && this.config.enabled &&
        (!this.config.respectGuard || !this.gm.isGuardActive || !this.gm.isGuardActive()));
    }

    // Filter + rank all enemies. exact projection handles on-screen and the pixel FOV circle;
    // when no camera is available an angular cone around the live view direction is used instead.
    resolveTarget(force = false) {
      if (!this.gm || !this.isActive()) { this.cached = null; return null; }
      const t = nowMs();
      if (!force && this.cached && t - this.cachedAt < this.config.updateIntervalMs) return this.cached;
      this.cachedAt = t;

      const eyeArr = this.gm.getSelfEye ? this.gm.getSelfEye() : [0, 1.55, 0];
      const eye = { x: eyeArr[0], y: eyeArr[1], z: eyeArr[2] };
      const vb = this.gm.getViewBasis ? this.gm.getViewBasis() : null;
      const exact = !!(vb && vb.exact && typeof this.gm.project === 'function');
      const list = typeof this.provider === 'function' ? this.provider() : this.provider.getEnemies();
      const cfg = this.config;
      const fovPx = cfg.aimFov, useFovPx = exact && fovPx > 0 && fovPx < 360;
      const stickPid = this.stick.until > t ? this.stick.pid : null;
      let best = null, bestScore = Infinity;

      for (const e of list) {
        if (!e || !Number.isFinite(e.x) || !Number.isFinite(e.y) || !Number.isFinite(e.z)) continue;
        if (cfg.ignoreKnocked && ((e.flags & FLAG.KNOCKED) || (Number.isFinite(e.hp) && e.hp <= 0))) continue;
        const ap = computeAimPoint(e, cfg.headLock, cfg.chestRate);
        const dx = ap.x - eye.x, dy = ap.y - eye.y, dz = ap.z - eye.z;
        const d = Math.hypot(dx, dy, dz);
        if (d < 0.6 || d > cfg.aimDistance) { this.stats.rangeRejects++; continue; }

        let score, offDeg = 0, sx = 0, sy = 0;
        if (exact) {
          const p = this.gm.project(ap.x, ap.y, ap.z);
          if (!p || p.x < 0 || p.x > vb.w || p.y < 0 || p.y > vb.h) { this.stats.offscreenRejects++; continue; }
          sx = Math.abs(p.x - vb.w / 2);
          sy = Math.abs(p.y - vb.h / 2);
          const screenDist = Math.hypot(sx, sy);
          if (useFovPx && screenDist > fovPx) { this.stats.fovRejects++; continue; }
          offDeg = vb.fwd
            ? Math.acos(clamp((vb.fwd[0] * dx + vb.fwd[1] * dy + vb.fwd[2] * dz) / d, -1, 1)) * R2D
            : 0;
          score = cfg.targetSelection === 'world' ? d : screenDist;
        } else {
          const fwd = vb && vb.fwd ? vb.fwd : [-Math.sin((vb && vb.yaw) || 0), 0, -Math.cos((vb && vb.yaw) || 0)];
          offDeg = Math.acos(clamp((fwd[0] * dx + fwd[1] * dy + fwd[2] * dz) / d, -1, 1)) * R2D;
          if (offDeg > cfg.fovDegFallback) { this.stats.fovRejects++; continue; }
          score = cfg.targetSelection === 'world' ? d : offDeg;
        }
        if (e.pid === stickPid) score -= cfg.targetSelection === 'world' ? 4 : 12;
        if (Number.isFinite(e.hp) && e.hp < 45) score -= 2;
        if (score < bestScore) {
          bestScore = score;
          best = {
            pid: e.pid, dist: d, offDeg, sx, sy,
            point: ap, head: cfg.headLock || cfg.chestRate < 50,
            vx: e.vx || 0, vz: e.vz || 0, hp: e.hp
          };
        }
      }
      this.cached = best;
      if (best) { this.stick.pid = best.pid; this.stick.until = t + 400; }
      else this.stick.pid = null;
      return best;
    }

    // yaw/pitch in the game's convention: fwd = (-sin yaw cos pitch, sin pitch, -cos yaw cos pitch)
    static vectorToAngles(origin, point) {
      const dx = point.x - origin.x, dy = point.y - origin.y, dz = point.z - origin.z;
      const flat = Math.hypot(dx, dz);
      return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.max(1e-6, flat)) };
    }

    // Called on every outbound ["act",["f",slot,alt,yaw,pitch,seq]].
    // Returns metadata; mutates act[3] and act[4] only.
    onFirePacket(act) {
      this.stats.shots++;
      if (!Array.isArray(act) || act.length < 5 || !this.isActive()) return { rewritten: false, reason: 'inactive' };
      const cfg = this.config;
      const baseYaw = +act[3], basePitch = +act[4];
      if (!Number.isFinite(baseYaw) || !Number.isFinite(basePitch)) return { rewritten: false, reason: 'bad base' };
      if (cfg.missRate > 0 && Math.random() < cfg.missRate) return { rewritten: false, reason: 'miss profile' };

      const target = this.resolveTarget(cfg.aimOnFire);
      if (!target) return { rewritten: false, reason: 'no target' };

      const eyeArr = this.gm.getSelfEye ? this.gm.getSelfEye() : [0, 1.55, 0];
      const origin = { x: eyeArr[0], y: eyeArr[1], z: eyeArr[2] };
      const point = { x: target.point.x, y: target.point.y, z: target.point.z };

      // optional lead: distance / bullet speed, capped, only on moving targets
      let lead = 0;
      const speed = Math.hypot(target.vx, target.vz);
      if (this.gm.lead !== false && speed > 1.2) {
        lead = clamp(target.dist / 340, 0, 0.22);
        point.x += target.vx * lead;
        point.z += target.vz * lead;
      }

      let a = SilentAim.vectorToAngles(origin, point);
      let delta = wrapPi(a.yaw - baseYaw);
      let clamped = false;
      const maxD = clamp(cfg.maxSilentDeltaDeg, 1, 180) * D2R;
      if (Math.abs(delta) > maxD) { delta = Math.sign(delta) * maxD; a.yaw = baseYaw + delta; clamped = true; }
      if (cfg.jitterDeg > 0) {
        const j = cfg.jitterDeg * D2R;
        a.yaw += (Math.random() * 2 - 1) * j;
        a.pitch += (Math.random() * 2 - 1) * j;
      }
      if (cfg.recoilComp && this.gm.getRecoil) {
        const rc = this.gm.getRecoil(this.gm.getWeaponSlot ? this.gm.getWeaponSlot() : (act[1] | 0),
                                     this.gm.getShotIndex ? this.gm.getShotIndex() : 0);
        if (rc) { a.yaw -= rc.y; a.pitch -= rc.p; }
      }
      this.lastBase = { yaw: baseYaw, pitch: basePitch };
      act[3] = r4(a.yaw);
      act[4] = r4(clamp(a.pitch, -1.54, 1.54));
      this.stats.rewrites++;
      if (clamped) this.stats.clampHits++;
      return {
        rewritten: true, pid: target.pid, head: target.head, dist: target.dist,
        deltaDeg: Math.abs(wrapPi(act[3] - baseYaw)) * R2D, clamped,
        yaw: act[3], pitch: act[4]
      };
    }
  }


  return {
    DEFAULT_CONFIG, FLAG, EntityProvider, SnapshotEntityProvider,
    WasmMemoryEntityProvider, UnityWebGLDictionaryProvider,
    installWasmMemoryRegistry, computeAimPoint, SilentAim
  };
  })();

  // ---- Silent Aim wire adapter ----
  // The game's server raycasts from ["act",["f",slot,alt,yaw,pitch,seq]], while ["in"] drives the
  // visible view. Silent Aim therefore touches act[3]/act[4] only: no camera lock, no ctl write,
  // no "in" rewrite, no recoil carry into the input stream, no phantom fire.
  const silentCfg = {
    enabled: false, aimOnFire: true, headLock: true, chestRate: 0,
    aimFov: 120, aimDistance: 260, ignoreKnocked: true,
    targetSelection: 'screen', updateIntervalMs: 2,
    fovDegFallback: 35, maxSilentDeltaDeg: 45, jitterDeg: 0, missRate: 0,
    recoilComp: true, respectGuard: true
  };
  const silentProvider = new SA.SnapshotEntityProvider(() => W.rows, {
    selfPid: () => W.you,
    mySide: () => mySide(),
    sideOf: (row) => sideOf(row),
    teamCheck: true,
    rigFor: (row) => rigFor(row),
    velOf: (row) => velOf(row.pid, row.vx || 0, row.vz || 0),
    names: W.names
  });
  let silentVbAt = 0, silentVb = null;
  const silentAim = new SA.SilentAim({
    entityProvider: silentProvider,
    getViewBasis: () => {
      const t = nowMs();
      if (!silentVb || t - silentVbAt > 16) {
        const vb = viewBasis();
        const me = W.you >= 0 ? W.rows.get(W.you) : null;
        const yaw = S.lastIn ? (+S.lastIn.p[3] || 0) : (me ? me.yaw : 0);
        const pitch = S.lastIn ? (+S.lastIn.p[4] || 0) : (me ? me.pitch : 0);
        silentVb = Object.assign({}, vb, { yaw, pitch });
        silentVbAt = t;
      }
      return silentVb;
    },
    project: (x, y, z) => projectWith(viewBasis(), x, y, z),
    getSelfEye: eyePos,
    isGuardActive: () => !!S.guard,
    getRecoil: recoilOf,
    getWeaponSlot: () => S.weaponSlot,
    getShotIndex: () => S.shotIdx
  }, silentCfg);

  function syncSilentConfig() {
    const q = S.settings;
    Object.assign(silentCfg, {
      enabled: !!q.silent && !S.guard,
      aimOnFire: q.silentOnFire !== false,
      headLock: true,
      chestRate: clamp(+q.chestRate || 0, 0, 100),
      aimFov: clamp(+q.silentFov || 0, 0, 360),
      aimDistance: clamp(+q.silentRange || 260, 5, 500),
      ignoreKnocked: !!q.teamCheck,
      targetSelection: q.silentScreen ? 'screen' : 'world',
      updateIntervalMs: 2,
      maxSilentDeltaDeg: clamp(+q.silentMaxDelta || 45, 5, 180),
      jitterDeg: clamp(+q.silentJitter || 0, 0, 5),
      missRate: clamp(+q.silentMiss || 0, 0, 0.5),
      recoilComp: true,
      respectGuard: true
    });
    silentAim.configure(silentCfg);
  }
  syncSilentConfig();

  // Fire-packet entry point; never calls syncAim() or touches S.compY/S.compP.
  function silentFire(act, baseYaw, basePitch, gun, t) {
    act[3] = baseYaw; act[4] = basePitch;
    const res = silentAim.onFirePacket(act);
    S.stats.silentShots = silentAim.stats.shots;
    S.stats.silentRewrites = silentAim.stats.rewrites;
    if (res.rewritten) {
      S.stats.locks++; S.stats.fireRewritten++;
      S.targets.set(res.pid, t);
      S.lockPid = res.pid;
      S.silentLastPid = res.pid;
      S.silentDelta = Math.round(res.deltaDeg * 10) / 10;
      S.silentReason = 'SILENT pid ' + res.pid + ' · ' + Math.round(res.dist) + 'm · Δ' + S.silentDelta + '°';
      S.lastShot = { at: t, eye: eyePos(), yaw: r4(+act[3]), pitch: r4(+act[4]), gun, idx: S.shotIdx, head: res.head, pid: res.pid, silent: true };
      S.fireSrc = 'silent';
    } else {
      S.silentReason = res.reason === 'no target' ? 'silent: no target' : 'silent: ' + res.reason;
      S.lastShot = { at: t, eye: eyePos(), yaw: r4(baseYaw), pitch: r4(basePitch), gun, idx: S.shotIdx, head: false, pid: null, silent: true };
      S.fireSrc = 'silent-raw';
    }
    return res;
  }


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
        try { if (this.isPerspectiveCamera) camLock(this); } catch (e) {}
        const r = orig.call(this, force);
        try {
          if (this.isPerspectiveCamera) {
            R.camCalls++;
            const m = this.matrixWorld.elements;
            const pj = this.projectionMatrix && this.projectionMatrix.elements;
            const cand = { px: m[12], py: m[13], pz: m[14], rx: m[0], ry: m[1], rz: m[2], ux: m[4], uy: m[5], uz: m[6], fx: -m[8], fy: -m[9], fz: -m[10], fov: this.fov, aspect: this.aspect, zoom: this.zoom || 1, pm: pj ? Array.from(pj) : null };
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
      return { exact: true, pos: [c.px, c.py, c.pz], right: [c.rx, c.ry, c.rz], up: [c.ux, c.uy, c.uz], fwd: [c.fx, c.fy, c.fz], tanV, aspect: c.aspect || (innerWidth / innerHeight), w: innerWidth, h: innerHeight, pm: c.pm };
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
    const d = Math.hypot(dx, dy, dz);
    // exact three.js projection: camera-space (x, y, -z) through the projection matrix handles ADS,
    // zoom, film offset and resize without any basis/FOV guesswork
    if (vb.pm) {
      const pm = vb.pm, vz = -z;
      const cw = pm[3] * x + pm[7] * y + pm[11] * vz + pm[15];
      if (cw > 1e-4) {
        const nx = (pm[0] * x + pm[4] * y + pm[8] * vz + pm[12]) / cw;
        const ny = (pm[1] * x + pm[5] * y + pm[9] * vz + pm[13]) / cw;
        return { x: (nx * 0.5 + 0.5) * vb.w, y: (1 - (ny * 0.5 + 0.5)) * vb.h, d };
      }
      return null;
    }
    const tanV = vb.tanV;
    return { x: vb.w / 2 + (x / (z * tanV * vb.aspect)) * (vb.w / 2), y: vb.h / 2 - (y / (z * tanV)) * (vb.h / 2), d };
  }
  const project = (p, vb) => projectWith(vb || viewBasis(), p.x, p.y, p.z);

  function eyePos() {
    const me = W.you >= 0 ? W.rows.get(W.you) : null;
    const p = me ? [me.x, me.y + ((me.flags & FLAG.CROUCH) ? 1.00 : 1.55), me.z] : viewBasis().pos;
    S.eye = p;
    return p;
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
    // bias the point up inside the skull: a shot that lands slightly high still counts as a head
    const hh = clamp(S.settings.headHeight + clamp(S.settings.headBias, 0, 0.6) * 0.6, 0, 0.99);
    const crouch = !!(row.flags & FLAG.CROUCH);
    const minY = row.y + (crouch ? 0.75 : 1.05);          // never aim at shins
    if (rig && rig[1]) {
      if (!S.settings.aimHead) {                          // body aim = chest bone, not the jaw
        const chest = rig[4] || rig[3] || rig[1];
        return { x: chest.x, y: Math.max(minY, chest.y), z: chest.z, bone: true };
      }
      const jaw = rig[1], crown = rig[2];
      if (crown && crown.y > jaw.y + 0.02) {
        return { x: jaw.x + (crown.x - jaw.x) * hh, y: Math.max(minY, jaw.y + (crown.y - jaw.y) * hh), z: jaw.z + (crown.z - jaw.z) * hh, bone: true };
      }
      return { x: jaw.x, y: Math.max(minY, jaw.y + SKULL * hh), z: jaw.z, bone: true };
    }
    const jawY = row.y + (crouch ? JAW_CROUCH : JAW_STAND);
    return { x: row.x, y: Math.max(minY, jawY + SKULL * hh), z: row.z, bone: false };
  }

  // Which side is this row on? The explicit team field wins; a faction index is used only when the
  // lobby really is split by it, so a shared or blank field can never hide the whole server.
  function sideOf(row) {
    if (!row) return '';
    if (row.team >= 0) return 't' + row.team;
    if (row.fac >= 0 && (W.facSplit || 0) > 1) return 'f' + row.fac;
    return '';
  }
  function mySide() {
    if (W.you >= 0) { const k = sideOf(W.rows.get(W.you)); if (k) return k; }
    if (W.team >= 0) return 't' + W.team;
    if (W.room && typeof W.room.tm === 'number' && W.room.tm >= 0) return 't' + W.room.tm;
    return '';
  }
  W.mates = W.mates || new Set();

  function velOf(pid, vxIn, vzIn) {
    // a wrong snapshot rate must never turn into a 300 m/s lead: a soldier sprints at ~7
    const vx = clamp(+vxIn || 0, -12, 12), vz = clamp(+vzIn || 0, -12, 12);
    let v = S.vel.get(pid);
    if (!v) { v = { x: vx, z: vz }; S.vel.set(pid, v); }
    else if (vx * v.x < 0 || vz * v.z < 0) { v.x = vx * 0.5; v.z = vz * 0.5; }   // direction flip: restart
    else { v.x += (vx - v.x) * 0.45; v.z += (vz - v.z) * 0.45; }
    if (S.vel.size > 64) S.vel.delete(S.vel.keys().next().value);
    return v;
  }

  function enemies() {
    const out = [];
    const my = mySide();
    // remember every pid ever seen on our side: a mate whose team field drops out stays hidden
    if (my) for (const r of W.rows.values()) if (sideOf(r) === my) W.mates.add(r.pid);
    // a side field that never once splits the lobby carries no side at all (FFA) - filtering then
    // would hide every target. Once the match has shown two sides, filtering stays on for the match,
    // so a snapshot that happens to hold only mates never leaks them back into the target list.
    for (const r of W.rows.values()) { const k = sideOf(r); if (k) W.sideHist.add(k); }
    const sawSides = W.sideHist.size;
    const filter = !!my && sawSides >= 2;
    S.teamGuess = !filter;
    for (const row of W.rows.values()) {
      if (row.pid === W.you) continue;
      if (row.flags & FLAG.DEAD) continue;
      if (Math.hypot(row.x - S.eye[0], row.z - S.eye[2]) < 2.2) continue;   // never lock our own body
      if (S.settings.teamCheck && filter) {
        const side = sideOf(row);
        if (side) {                                       // the wire states a side: it always wins
          if (side === my) { W.mates.add(row.pid); continue; }
          W.mates.delete(row.pid);
        } else if (W.mates.has(row.pid)) continue;        // side went blank, memory keeps mates hidden
      }
      const rig = rigFor(row);
      const ap = aimPoint(row, rig);
      const v = velOf(row.pid, row.vx || 0, row.vz || 0);
      const obj = {
        pid: row.pid, team: row.team, hp: row.hp,
        name: W.names.get(row.pid) || '#' + row.pid,
        x: row.x, y: row.y, z: row.z,
        hx: ap.x, hy: ap.y, hz: ap.z, bone: ap.bone, vx: v.x, vz: v.z,
        cx: ap.x, cy: row.y + ((row.flags & FLAG.CROUCH) ? 1.30 : 1.85), cz: ap.z,
        rig
      };
      out.push(obj);
    }
    return out;
  }

  // ============================================================ aim
  // The cone is measured in DEGREES between the player's own aim and the target, taken straight from
  // the wire. It cannot go blind when the three.js hook or the projection is off - which is exactly
  // how an aimbot ends up "not locking" on a device where the camera hook never installed.
  function aimFor(baseYaw, basePitch, idx, hard, coneDeg) {
    if (!S.settings.aim || S.guard) { S.reason = S.guard ? 'guard' : 'aim off'; return null; }
    const t = nowMs();
    const eye = eyePos();
    const list = enemies();
    S.stats.enemies = list.length;
    if (!list.length) { S.reason = 'no targets'; S.stick.pid = null; return null; }

    // the aim direction is a unit vector, so the cone test needs no acos: one dot product per body
    const fovDeg = clamp(Number.isFinite(coneDeg) ? Math.max(coneDeg, S.settings.aimFov) : S.settings.aimFov, 5, 180);
    const fovCos = Math.cos(fovDeg * D2R);
    const cyaw = Math.cos(basePitch);
    const fx = -Math.sin(baseYaw) * cyaw, fy = Math.sin(basePitch), fz = -Math.cos(baseYaw) * cyaw;
    const stickPid = S.stick.until > t ? S.stick.pid : null;
    let best = null, bestScore = Infinity, inFov = 0, inRange = 0;

    for (const e of list) {
      // where the body will be when the bullet gets there: distance / muzzle speed, capped, and only
      // when the body actually moves (a jittery velocity must not shake the aim)
      const d0 = Math.hypot(e.hx - eye[0], e.hy - eye[1], e.hz - eye[2]);
      const speed = Math.hypot(e.vx, e.vz);
      const tof = (S.settings.lead && speed > 1.2) ? clamp(d0 / 340, 0, 0.22) : 0;
      const tx = e.hx + e.vx * tof, tz = e.hz + e.vz * tof;
      const dx = tx - eye[0], dy = e.hy - eye[1], dz = tz - eye[2];
      const d = Math.hypot(dx, dy, dz);
      if (!(d > 0.6)) continue;
      inRange++;
      if (d > S.settings.fireRange) continue;
      const dot = (fx * dx + fy * dy + fz * dz) / d;
      if (dot < fovCos) continue;
      inFov++;
      const off = Math.acos(clamp(dot, -1, 1)) * R2D;
      // closest to the crosshair wins, distance breaks ties, a hurt body is worth finishing, and the
      // body we already hold keeps a strong bonus so the aim never flickers between two neighbours
      let score = off + d * 0.15;
      if (e.hp > 0 && e.hp < 45) score -= 8;
      if (e.pid === stickPid) score -= 22;
      if (score < bestScore) { bestScore = score; best = { e, d, off, tx, tz }; }
    }

    // body aim still has to end on the head: if nothing passed the head cone, look at the chest
    // centre inside a narrow cone and take that body's skull anyway
    if (!best && S.settings.anyAimHead) {
      for (const e of list) {
        const bx = e.x - eye[0], by = (e.y + 1.25) - eye[1], bz = e.z - eye[2];
        const bd = Math.hypot(bx, by, bz);
        if (!(bd > 0.6) || bd > S.settings.fireRange) continue;
        if ((fx * bx + fy * by + fz * bz) / bd < Math.cos(30 * D2R)) continue;
        const score = bd;
        if (score < bestScore) { bestScore = score; best = { e, d: bd, off: 0, tx: e.hx, tz: e.hz, body: true }; }
      }
      if (best) { inFov++; S.bodyAim = true; }
    }

    if (!best) {
      S.stick.pid = null;
      S.reason = inFov === 0 ? 'out of fov (' + Math.round(fovDeg) + '°)' : 'out of range';
      return null;
    }

    const bdx = best.tx - eye[0], bdz = best.tz - eye[2];
    const wantYaw = Math.atan2(-bdx, -bdz);
    const wantPitch = Math.atan2(best.e.hy - eye[1], Math.hypot(bdx, bdz));

    // frame-rate independent smoothing: aimSmooth is the fraction covered in one 60 Hz frame, so a
    // phone running at 30 fps converges at the same wall-clock speed. A shot always snaps fully.
    const dt = clamp(t - (S.lastAimCall || t - 16.7), 6, 40);
    S.lastAimCall = t;
    const smooth = clamp(S.settings.aimSmooth, 0.05, 1);
    let k = hard ? 1 : 1 - Math.pow(1 - smooth, dt / 16.7);
    const dYaw = wrapPi(wantYaw - baseYaw), dPitch = wantPitch - basePitch;
    if (Math.abs(dYaw) < 0.012 && Math.abs(dPitch) < 0.012) k = 1;   // deadzone: never sit a degree off

    S.reason = 'locked';
    S.lastAimPid = best.e.pid; S.lastAimAt = t;
    S.stick.pid = best.e.pid; S.stick.until = t + 450;
    S.lockPid = best.e.pid;
    return {
      yaw: baseYaw + dYaw * k,
      pitch: clamp(basePitch + dPitch * k, -1.54, 1.54),
      eye, pid: best.e.pid, head: !!S.settings.aimHead,   // the resolved point IS the skull
      bone: !!best.e.bone,
      body: !!best.body,
      dist: best.d, off: best.off, lead: S.settings.lead ? +(best.tx - best.e.hx).toFixed(2) : 0
    };
  }

  // ============================================================ shot resolver
  // Every bullet that leaves the barrel is re-aimed here: the skull point, a cone as wide as the
  // Aim window (never narrower than 60°), and no way for a toggle to leave a shot on the chest.
  function shotAim(baseYaw, basePitch, idx) {
    const keep = { aim: S.settings.aim, any: S.settings.anyAimHead, head: S.settings.aimHead };
    S.settings.aim = true; S.settings.anyAimHead = true; S.settings.aimHead = true;
    let a = null;
    try { a = aimFor(baseYaw, basePitch, idx, true, Math.max(60, S.settings.aimFov)); }
    catch (e) {}
    finally {
      S.settings.aim = keep.aim; S.settings.anyAimHead = keep.any; S.settings.aimHead = keep.head;
    }
    return a;
  }
  function sendFrame(a) {
    if (!sock || sock.readyState !== 1) return false;
    const f = '42' + JSON.stringify(a);
    try { nativeSend.call(sock, f); return true; } catch (e) { try { sock.send(f); return true; } catch (e2) { return false; } }
  }

  // ============================================================ controller path
  // The packet rewrite is only half the story: the game rebuilds the input it sends from its own
  // aim state every tick, and a local/offline sim never sends an `in` packet at all. Finding that
  // state and writing the aim into it is what makes the lock actually bite on every build.
  // The search walks React fibers (plain property reads) - nothing on the guard's watchlist.
  let ctl = null, ctlAt = 0, ctlTries = 0;
  function looksLikeCtl(o) {
    if (!o || typeof o !== 'object') return false;
    try {
      if (typeof o.yaw !== 'number' || typeof o.pitch !== 'number') return false;
      return !!(o.camera || o.remotes || typeof o.tryFire === 'function' || typeof o.aims === 'function');
    } catch (e) { return false; }
  }
  function scanForCtl(o, depth) {
    if (!o || typeof o !== 'object' || depth <= 0) return null;
    let n = 0;
    for (const k in o) {
      if (n++ > 260) break;
      let v;
      try { v = o[k]; } catch (e) { continue; }
      if (!v || typeof v !== 'object') continue;
      if (looksLikeCtl(v)) return v;
      if (v.current && looksLikeCtl(v.current)) return v.current;
      if (v.game && looksLikeCtl(v.game)) return v.game;
      if (v.state && looksLikeCtl(v.state)) return v.state;
    }
    return null;
  }
  function findCtl() {
    if (ctl || nowMs() - ctlAt < 2000) return ctl;
    ctlAt = nowMs(); ctlTries++;
    // a) the scene graph sits directly above the camera we already track
    try {
      for (const camObj of R.cams.keys()) {
        let o = camObj, up = 0;
        while (o && up++ < 14) {
          const hit = scanForCtl(o, 1);
          if (hit) { ctl = hit; break; }
          o = o.parent;
        }
        if (ctl) break;
      }
    } catch (e) {}
    // b) plain globals: game, app, state, engine - whatever the bundle attached
    if (!ctl) { try { const hit = scanForCtl(window, 1); if (hit) ctl = hit; } catch (e) {} }
    if (ctl) { S.source = 'ctl'; return ctl; }
    if (ctlTries > 40) return ctl;
    try {
      const roots = [];
      const el = document.getElementById('root') || document.body;
      if (el) roots.push(el);
      for (const r of roots) {
        const keys = Object.keys(r).filter(k => k.indexOf('__reactContainer$') === 0 || k.indexOf('__reactFiber$') === 0 || k.indexOf('__reactInternalInstance$') === 0);
        const stack = keys.map(k => r[k]);
        let n = 0;
        while (stack.length && n++ < 6000) {
          const f = stack.pop();
          if (!f || typeof f !== 'object') continue;
          const props = f.memoizedProps || f.pendingProps;
          if (props && typeof props === 'object') {
            for (const k in props) {
              const v = props[k];
              if (looksLikeCtl(v)) { ctl = v; break; }
              if (v && typeof v === 'object' && looksLikeCtl(v.current)) { ctl = v.current; break; }
            }
          }
          if (ctl) break;
          if (f.child) stack.push(f.child);
          if (f.sibling) stack.push(f.sibling);
          if (f.alternate) stack.push(f.alternate);
        }
        if (ctl) break;
      }
    } catch (e) {}
    if (ctl) S.source = 'ctl';
    return ctl;
  }
  function keepAlive(t) {
    if (!S.settings.aim || S.guard || S.settings.silent || !sock || sock.readyState !== 1) return;
    if (t - (S.injectAt || 0) < 120) return;
    let p = null, seq = 0;
    if (S.lastIn && t - S.lastIn.at >= 700) {          // the game's own frame went quiet: repeat it
      p = S.lastIn.p.slice();
      seq = Math.max(S.seqOut || 0, p[0] | 0) + 1;
    } else if (!S.lastIn && W.snapN > 0 && S.firstSnapAt && t - S.firstSnapAt > 4000) {
      p = [0, 0, 0, 0, 0, 0];                          // never seen any input: build the first one
      seq = (S.seqOut || 0) + 1;
    } else return;
    const aim = aimFor(+p[3] || 0, +p[4] || 0, S.shotIdx, true);
    if (!aim) return;
    p[0] = seq; p[1] = 0; p[2] = 0;                    // never invent movement
    p[3] = r4(aim.yaw); p[4] = r4(aim.pitch);
    S.injectAt = t;
    S.seqOut = seq;
    S.stats.inject = (S.stats.inject || 0) + 1;
    const f = '42' + JSON.stringify(['in', p]);
    try { nativeSend.call(sock, f); } catch (e) { try { sock.send(f); } catch (e2) {} }
  }

  function applyCtlAim(t) {
    if (!S.settings.aim || S.guard || S.settings.silent) return;
    const c = findCtl();
    if (!c) return;
    const yaw = Number(c.yaw), pitch = Number(c.pitch);
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return;
    if (c.dead || c.spec) return;
    const firing = t - S.lastShotAt < Math.max(160, S.settings.fireHold);
    const a = aimFor(yaw, pitch, S.shotIdx, firing);
    if (!a) return;
    c.yaw = a.yaw;
    c.pitch = clamp(a.pitch, -1.54, 1.54);
    // the game derives eyeYaw/eyePitch (what it puts on the wire) from yaw/pitch + recoil climb, so
    // these two writes are all the aim it needs; lookYaw/lookPitch stay in step for its smoothing
    if (typeof c.lookYaw === 'number') c.lookYaw = c.yaw;
    if (typeof c.lookPitch === 'number') c.lookPitch = c.pitch;
    syncAim(c.yaw, c.pitch, t);
    S.stats.ctlAim = (S.stats.ctlAim || 0) + 1;
    S.viaCtl = true;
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
    if (!S.settings.esp || S.guard) return;
    const vb = viewBasis();
    const list = enemies();
    S.stats.enemies = list.length;
    S.stats.draws++;
    for (const e of list) drawEsp(vb, e, COL.enemy);
    if (S.settings.esp && S.settings.radar) radar(list);
  }

  function drawEsp(vb, e, col) {
    const feet = projectWith(vb, e.x, e.y, e.z);
    const crown = projectWith(vb, e.cx, e.cy, e.cz);
    if (!feet) return;
    if (feet.d > 400) return;
    const h = crown ? Math.max(10, Math.abs(feet.y - crown.y)) : Math.max(10, (1.85 * (sceneH / 2) / Math.tan(35 * D2R)) / Math.max(1, feet.d));
    if (h > sceneH * 4) return;                       // degenerate projection (camera inside the model)
    const w = Math.max(7, Math.min(h * 0.4, sceneW));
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

  // ============================================================ auto kill
  // No key, no click, no fire from the player: whenever an enemy stands in front of us the panel
  // pulls the trigger on its own and every shot already carries the skull aim, so the hit resolves
  // on the head. The server still has to receive a fire event - that cannot be faked away - but
  // nothing at all is pressed here.
  function autoKillStep(t) {
    S.akOn = false;
    if (!S.settings.autoKill || S.guard || S.settings.silent || !sock || sock.readyState !== 1) return;
    if (!S.settings.aim) { S.akWhy = 'aim off'; return; }
    const am = S.stats.serverAmmo;
    if (am !== null && am <= 0) { S.akWhy = 'mag khali — reload (R)'; return; }
    if (t - (S.akAt || 0) < clamp(S.settings.autoKillRate, 60, 1000)) return;
    const c = findCtl();
    let yaw = c ? Number(c.yaw) : NaN, pitch = c ? Number(c.pitch) : NaN;
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) {
      if (!S.lastIn) { S.akWhy = 'no view'; return; }
      yaw = +S.lastIn.p[3] || 0; pitch = +S.lastIn.p[4] || 0;
    }
    const aim = aimFor(yaw, pitch, S.shotIdx, true);          // a shot is always a hard lock
    if (!aim) { S.akWhy = S.reason; return; }
    // the picture has to agree with the shot: move the visible crosshair onto the skull too
    if (c) {
      c.yaw = aim.yaw; c.pitch = clamp(aim.pitch, -1.54, 1.54);
      if (typeof c.lookYaw === 'number') c.lookYaw = c.yaw;
      if (typeof c.lookPitch === 'number') c.lookPitch = c.pitch;
    }
    const slot = Number.isFinite(S.weaponSlot) ? S.weaponSlot | 0 : (S.fireTpl ? S.fireTpl[1] | 0 : 0);
    const act = (S.fireTpl && S.fireTpl.length >= 5) ? S.fireTpl.slice(0, 6) : ['f', slot, 0, 0, 0, 0];
    while (act.length < 5) act.push(0);
    act[1] = slot; act[3] = r4(aim.yaw); act[4] = r4(aim.pitch);
    S.seqOut = (S.seqOut | 0) + 1;
    if (act.length > 5) act[5] = S.seqOut;
    S.akAt = t; S.akOn = true; S.akWhy = '';
    S.shotIdx = (t - S.lastShotAt < 450) ? (S.shotIdx || 0) + 1 : 0;
    S.lastGun = slot; S.lastShotAt = t; S.fireSrc = 'auto';
    S.lastShot = { at: t, eye: aim.eye, yaw: act[3], pitch: act[4], gun: slot, idx: S.shotIdx, head: aim.head, pid: aim.pid };
    if (aim.pid != null) S.targets.set(aim.pid, t);
    S.akShots = (S.akShots || 0) + 1;
    const f = '42' + JSON.stringify(['act', act]);
    try { nativeSend.call(sock, f); } catch (e) { try { sock.send(f); } catch (e2) {} }
  }

  // ============================================================ camera lock
  // The packet is what the server shoots with, but the player has to SEE the lock too. The game
  // rewrites the camera rotation from its own yaw/pitch every frame, so writing yaw/pitch into its
  // controller is the clean way - and when that object cannot be found, the rotation is forced onto
  // the camera itself, right before three.js builds the matrices for the draw.
  function syncAim(yaw, pitch, t) {
    S.lockAim = { yaw, pitch, pid: S.lockPid || null, at: t || nowMs() };
  }
  function camLock(cam) {
    const a = S.lockAim;
    if (!a || S.guard || S.settings.silent || (!S.settings.aim && !S.settings.fireLock) || !cam || !cam.rotation) return;
    const t = nowMs();
    if (t - a.at > 260) return;                       // nothing fresh: let the game drive again
    const fresh = R.cams.get(cam);
    if (!fresh || t - fresh.at > 600) return;          // only the camera actually being rendered
    try {
      cam.rotation.set(clamp(a.pitch, -1.54, 1.54), a.yaw, cam.rotation.z || 0, 'YXZ');
      S.stats.camLock++;
    } catch (e) {}
  }

  // a single shot through exactly the same resolver, so the diag strip can be trusted
  function testShot() {
    if (S.settings.silent) {
      const t = silentAim.resolveTarget(true);
      S.silentReason = t ? 'SILENT pid ' + t.pid + ' · ' + Math.round(t.dist) + 'm · Δ' + Math.round(t.offDeg) + '°' : 'silent: no target';
      S.stats.testShots = (S.stats.testShots | 0) + 1;
      return false;
    }
    const c = findCtl();
    const yaw = c ? Number(c.yaw) : (S.lastIn ? +S.lastIn.p[3] || 0 : 0);
    const pitch = c ? Number(c.pitch) : (S.lastIn ? +S.lastIn.p[4] || 0 : 0);
    const t = nowMs();
    const aim = shotAim(Number.isFinite(yaw) ? yaw : 0, Number.isFinite(pitch) ? pitch : 0, S.shotIdx);
    if (!aim) { S.akWhy = 'test shot: ' + S.reason; return false; }
    const slot = Number.isFinite(S.weaponSlot) ? S.weaponSlot | 0 : 0;
    const act = (S.fireTpl && S.fireTpl.length >= 5) ? S.fireTpl.slice(0, 6) : ['f', slot, 0, 0, 0, 0];
    while (act.length < 5) act.push(0);
    act[1] = slot; act[3] = r4(aim.yaw); act[4] = r4(aim.pitch);
    S.seqOut = (S.seqOut | 0) + 1;
    if (act.length > 5) act[5] = S.seqOut;
    S.aimDelta = Math.round(Math.abs(wrapPi(aim.yaw - (Number.isFinite(yaw) ? yaw : 0))) * R2D * 10) / 10;
    S.stats.fireRewritten = (S.stats.fireRewritten || 0) + 1;
    S.stats.testShots = (S.stats.testShots || 0) + 1;
    S.lockPid = aim.pid;
    S.lastShot = { at: t, eye: aim.eye, yaw: act[3], pitch: act[4], gun: slot, idx: S.shotIdx, head: aim.head, pid: aim.pid };
    syncAim(aim.yaw, aim.pitch, t);
    return sendFrame(['act', act]);
  }

  // ============================================================ frame loop
  function loop() {
    try { applyCtlAim(nowMs()); } catch (e) {}
    try { keepAlive(nowMs()); } catch (e) {}
    try { autoKillStep(nowMs()); } catch (e) {}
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
    S.lastGuard = String(k); S.guardAt = nowMs();
    if (ev === 'dguard') return;               // anonymous telemetry frame, not an enforcement order
    if (S.guard) return;                       // one episode at a time
    S.prevAim = !!S.settings.aim; S.prevEsp = !!S.settings.esp;
    S.guard = String(k);
    S.disarmedAt = nowMs();
    S.settings.aim = false;                    // stop rewriting immediately
    syncSilentConfig();
    const soft = ev === 'warn';
    const ms = soft ? 4000 : 20000;
    if (!soft) setTimeout(() => { S.settings.esp = false; }, 2000);
    setTimeout(() => {                         // and come back: a guard frame must not end the session
      S.guard = '';
      syncSilentConfig();
      S.settings.aim = S.prevAim !== false;
      S.settings.esp = S.prevEsp !== false;
      if (soft) return;
      S.cleaned = true;
    }, ms);
  }

  // ============================================================ telemetry bridge (panel contract)
  function verdict() {
    if (S.settings.silent) {
      const t = silentAim.cached;
      return S.guard ? 'GUARD — ' + S.guard
        : (t ? 'SILENT pid ' + t.pid + ' · ' + Math.round(t.dist) + 'm · Δ' + S.silentDelta + '° · ' + (silentAim.stats.rewrites || 0) + ' shots'
             : (S.silentReason || 'SILENT — no target'));
    }
    if (S.guard) return 'GUARD — ' + S.guard;
    if (!S.settings.aim) return 'AIM বন্ধ — প্যানেলে AIM চাপো';
    if (!W.snapN) return 'সার্ভার snapshot আসছে না — ম্যাচে ঢোকো';
    if (W.you < 0) return 'নিজের pid পাওয়া যায়নি — respawn পর্যন্ত অপেক্ষা';
    const list = enemies();
    if (!list.length) {
      const others = W.rows.size - (W.you >= 0 ? 1 : 0);
      if (!others) return 'কেউ রো-তে নেই';
      return 'শত্রু ০ — সবাই mate ফিল্টারে বাদ (' + W.rows.size + ' row)';
    }
    const e = list[0];
    const d = Math.hypot(e.x - S.eye[0], e.z - S.eye[2]);
    if (d > S.settings.fireRange) return 'শত্রু ' + Math.round(d) + 'm — Range বাড়াও (' + S.settings.fireRange + 'm)';
    if (S.aimDelta) return 'LOCK · pid ' + (S.lastAimPid == null ? e.pid : S.lastAimPid) + ' · ' + Math.round(d) + 'm · Δ' + S.aimDelta + '° · hits ' + (S.stats.hits || 0);
    if (S.settings.autoKill && S.akOn) return 'AUTO KILL · pid ' + (S.lastShot && S.lastShot.pid != null ? S.lastShot.pid : e.pid) + ' · ' + Math.round(d) + 'm · ' + (S.akShots || 0) + ' shots';
    if (S.settings.autoKill && S.akWhy && S.akWhy.indexOf('mag') === 0) return S.akWhy;
    if (!S.inSeen && !S.actSeen) return 'ইনপুট ফ্রেম নেই — নিজে পাঠাচ্ছে (inj ' + (S.stats.inject || 0) + ')';
    return 'LOCKED pid ' + (S.lastAimPid == null ? e.pid : S.lastAimPid) + ' · ' + Math.round(d) + 'm';
  }

  function post() {
    const st = S.stats;
    try {
      dispatchEvent(new CustomEvent('durniti-telemetry', { detail: {
        snapReady: W.snapN > 0, camReady: R.path === 'three', snapCount: W.snapN, enemies: st.enemies,
        source: S.guard ? 'GUARD ' + S.guard : (S.source || (W.snapN ? 'wire' : 'waiting')),
        hp: st.hp, mhp: st.mhp, ammo: st.ammo, serverAmmo: st.serverAmmo,
        hits: st.hits, heads: st.heads, shots: st.shots, overlayOn: !!canvas && canvas.isConnected,
        draws: st.draws, frames: st.frames, team: W.team, firing: nowMs() - S.lastShotAt < 300,
        locked: S.reason === 'locked' && S.settings.aim && !S.guard, snapHz: W.snapHz, bones: R.bones.size,
        aimOn: !!S.settings.aim,
        comp: st.comp, reason: S.guard ? 'guard' : (!S.settings.aim ? 'aim off' : (S.reason === 'aim off' ? 'standby' : S.reason)), fireSrc: S.fireSrc,
        teamGuess: S.teamGuess, src: (st.inLock || st.locks || st.ctlAim) ? (ctl ? 'ctl' : 'wire') : (ctl ? 'ctl' : 'idle'),
        you: W.you, rows: W.rows.size, side: mySide(), mates: W.mates.size,
        inSeen: S.inSeen || 0, actSeen: S.actSeen || 0, verdict: verdict(),
        autoKill: !!S.settings.autoKill, akOn: !!S.akOn, akShots: S.akShots || 0, akWhy: S.akWhy || '',
        locks: (st.locks || 0) + (st.inLock || 0), ctlAim: st.ctlAim || 0, inject: st.inject || 0,
        fireSeen: st.fireSeen || 0, fireRewritten: st.fireRewritten || 0, camLock: st.camLock || 0,
        aimDelta: S.aimDelta || 0, ctlFound: !!ctl, hits: st.hits || 0, heads: st.heads || 0,
        silent: !!S.settings.silent, silentShots: silentAim.stats.rewrites || 0,
        silentSeen: silentAim.stats.shots || 0, silentTarget: silentAim.cached ? silentAim.cached.pid : -1,
        silentReason: S.silentReason || '',
        testShots: st.testShots || 0, types: Object.entries(S.types || {}).sort((a, b) => b[1] - a[1]).slice(0, 5)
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
  // only an explicit tap on the panel may switch the aimbot off; a stale saved value may not
  function applySettings(inc) {
    if (!inc || typeof inc !== 'object') return;
    const c = Object.assign({}, inc);
    if (c.aim === false && !c.aimExplicit) delete c.aim;
    Object.assign(S.settings, c);
    if (S.settings.silent) {
      // silent mode replaces the visual aim stack entirely
      Object.assign(S.settings, { aim: false, aimHead: false, anyAimHead: false,
        fireLock: false, autoKill: false, noRecoil: false });
    } else {
      // one switch owns the whole aim stack: on = head lock + fire lock + auto fire, off = all of it
      const on = !!S.settings.aim;
      S.settings.aimHead = on;
      S.settings.anyAimHead = on;
      S.settings.fireLock = on;
      S.settings.autoKill = on;
    }
    syncSilentConfig();
  }
  addEventListener('message', ev => {
    const d = ev.data;
    if (!d || !d.__durniti) return;
    if (d.type === 'settings') applySettings(d.settings);
    if (d.type === 'ping') post();
  });

  // ============================================================ debug / test surface
  window.__durnitiApi = {
    S, W, R,
    feed: (obj) => onInbound('42' + JSON.stringify(obj)),
    send: (obj) => onOutbound('42' + JSON.stringify(obj)),
    applySettings,
    sendBare: (obj) => onOutbound(JSON.stringify(obj)),
    enemies, viewBasis, aimFor, post, guardTrip, findCtl, applyCtlAim, verdict, aimPoint,
    _attachCtl: (o) => { ctl = o; },
    _setSock: (o) => { sock = o; },
    keepAlive, autoKillStep, camLock, syncAim, testShot, shotAim,
    silentAim, silentCfg, syncSilentConfig, silentFire,
    get ctl() { return ctl; }
  };
})();

;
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
      noRecoil: true, lead: true,
      silent: false, silentFov: 120, silentRange: 260, chestRate: 0,
      silentOnFire: true, silentScreen: true, silentMaxDelta: 45, silentJitter: 0, silentMiss: 0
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
  if (S.settings.__v < 18) {                 // one aimbot switch owns head lock, fire lock and auto fire
    S.settings.aim = true; S.settings.aimHead = true; S.settings.anyAimHead = true;
    S.settings.fireLock = true; S.settings.autoKill = true;
    S.settings.infAmmo = false; S.settings.noReload = false;
    S.settings.__v = 18; save0();
  }
  if (S.settings.__v < 7) {
    S.settings.aimOnFire = false; S.settings.aimFov = 90; S.settings.aimSmooth = 0.9;
    S.settings.fireRange = 260; S.settings.fireHold = 300;
    S.settings.noRecoil = true; S.settings.lead = true; S.settings.__v = 7;
  }
  function save0() { try { localStorage.setItem(KEY, JSON.stringify(S.settings)); } catch (e) {} }
  if (S.settings.__v < 19) {                  // Silent Aim toggle joins the panel
    if (S.settings.silent === undefined) S.settings.silent = false;
    S.settings.__v = 19; save0();
  }
  const save = () => { S.settings.__v = 19; save0(); };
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
      ['aim', 'Aimbot', 'Head lock, fires and kills by itself'],
      ['silent', 'AimSilent', 'Bullet bends, view stays still']
    ]],
    ['Recoil', [
      ['noRecoil', 'No recoil', 'The gun stays on target'],
      ['lead', 'Follow runners', 'Aims ahead of moving targets']
    ]]
  ];
  const SL = [
    ['headHeight', 'Where it hits', 0, 100, 1, (v) => v + '%', (v) => v / 100, (v) => v * 100],
    ['aimSmooth', 'Snap speed', 5, 100, 5, (v) => v + '%', (v) => v / 100, (v) => v * 100],
    ['aimFov', 'Aim window', 5, 180, 5, (v) => v + '°', (v) => v, (v) => v],
    ['headBias', 'Head offset', 0, 60, 5, (v) => v + '%', (v) => v / 100, (v) => v * 100],
    ['fireRange', 'Max distance', 20, 500, 10, (v) => v + 'm', (v) => v, (v) => v],
    ['fireHold', 'Lock hold', 80, 900, 20, (v) => v + 'ms', (v) => v, (v) => v],
    ['autoKillRate', 'Firing pace', 60, 500, 10, (v) => v + 'ms', (v) => v, (v) => v],
    ['silentFov', 'Silent FOV', 0, 360, 10, (v) => (v === 0 || v >= 360 ? 'off' : v + 'px'), (v) => v, (v) => v],
    ['silentRange', 'Silent range', 20, 500, 10, (v) => v + 'm', (v) => v, (v) => v],
    ['chestRate', 'Chest blend', 0, 100, 5, (v) => v + '%', (v) => v / 100, (v) => v * 100]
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
     `;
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
      <span>silent <b id="dvp-si">0</b></span>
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
    t('dvp-si', d.silent ? (d.silentShots || 0) : 'off');

    const lk = el.querySelector('#dvp-lock');
    lk.textContent = d.silent ? (d.silentReason || 'SILENT') : (d.locked ? 'LOCKED' : (d.reason || 'no target'));
    lk.style.color = (d.locked || d.silent) ? '#ffd23f' : '#8fd9b8';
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
