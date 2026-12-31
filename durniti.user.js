// ==UserScript==
// @name         DURNITI v1.4 — packet aim / ESP / recoil / dguard
// @namespace    smith.workshop.durniti
// @version      1.4.0
// @description  Wire-layer aim, bone-accurate ESP and self-learning recoil for callofdurniti.com. Single patched native, no synthetic input, trip-wire auto-disarm.
// @author       smith
// @match        https://callofdurniti.com/*
// @match        https://play.callofdurniti.com/*
// @match        https://*.callofdurniti.com/*
// @run-at       document-start
// @grant        none
// @inject-into  page
// ==/UserScript==
// language: JavaScript, file: durniti-core.js, target: play.callofdurniti.com (userscript + Android WebView)
// Engine for Call of Durniti. Packet-layer aim / ESP / recoil compensation. v1.4
//
// Wire facts (read out of the shipped bundle: index-C6xERIJy / skins-BF7o2Qpk / viewsize-BP5t1iKt / room-Bo4MBUjS):
//   out : ws.send('42' + JSON.stringify([event, payload]))
//         in  -> 42["in",  [seq, mx, mz, yaw, pitch, buttons]]      yaw/pitch = the client's *rendered* eye aim, 4 dp
//         fire-> 42["act", ["f", weaponSlot, alt, yaw, pitch, seq]]
//   in  : 42["s", {t, ph, p:[[pid,x,y,z,yaw,pitch,hp,flags,slot,emote,faction,f12,team,optic,gun]...],
//                  n:[[id,kind,x,y,z,yaw,?,state]...], ev:[["tr",1,x,y,z,gun]|["hit",...]...], me:{...}}]
//   flags: GROUND 1 | CROUCH 2 | SPRINT 4 | DEAD 8 | HID 16384
//   head zone = top 0.30 m of (crouch ? 1.15 : 1.70)  ->  centre y + 1.55 / y + 1.00
//   forward  = (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch))
//
// v1.1 fixes over 1.0:
//   * self-pid resolution was structurally broken (own row was never a candidate) -> eye null -> no aim, bad ESP.
//     Now a scored resolver: hello ack, aim echo (server reflects our 4-dp yaw/pitch), camera-position match,
//     motion continuity, velocity signature. Any one of them is enough.
//   * three.js hook installed too early (resource entries empty at document-start) -> silent fallback forever.
//     Now PerformanceObserver + polling, plus camera validation against the resolved self eye.
//   * ESP boxes are built geometrically (feet circle + head circle + capsule width), not a guessed width ratio.
//   * diagnostics on the HUD: fires / locks / targets / self, so a dead path is visible instead of silent.
(function () {
  'use strict';
  if (window.__DURNITI__) return;
  window.__DURNITI__ = true;

  const KEY = 'cod.durniti.v1';
  const FLAG = { GROUND: 1, CROUCH: 2, SPRINT: 4, DEAD: 8, HID: 16384 };
  const HEAD_STAND = 1.55, HEAD_CROUCH = 1.00, EYE_STAND = 1.55, EYE_CROUCH = 1.00, BODY_W = 0.72;
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;

  const CFG = Object.assign({
    master: true,
    esp: true, box: true, health: true, name: true, dist: true, head: true, line: false,
    espBots: true, espMates: false, maxDist: 260, espAlpha: 0.95, radar: true, hpNum: true, skeleton: true,
    aim: true, aimKeyMode: 'fire', aimBone: 'head',
    aimFov: 18, maxOffset: 45, leadMs: 90, smooth: 0.85, jitter: 0.28, missChance: 0,
    aimBots: false, pitchClamp: 1.55, recoilComp: true,
    // v1.3 - skull-volume aiming from the game's own rig, plus human motion limits
    boneAim: true, headHeight: 0.55, humanize: true, reactMs: 110, turnCap: 14,
    // v1.3 - dguard hardening
    autoDisarm: true, espFlicker: 0, stealth: true,
    // v1.4 - human profile (randomised once per session, so two installs never behave identically)
    profileAuto: true, missPct: 12, panelAutoHide: 20000, mask: true,
    camHook: true, hud: true, debug: false
  }, (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } })());
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(CFG)); } catch (e) {} };

  // ---------------------------------------------------------------- state
  const S = {
    myPid: -1, myTeam: -1, myFaction: -1, helloPid: -1, roomPid: -1, snapMePid: -1, meKeys: null, room: null, initPl: null,
    players: new Map(), bots: new Map(), shadow: new Map(), names: new Map(), nameCount: 0,
    me: null, snapAt: 0, snapT: 0, snapHz: 0, snapN: 0,
    sentAims: [], fires: 0, locks: 0, tgts: 0, wire: 0,
    cam: null, camAt: 0, camPath: 'none', camScore: -1, hookLog: [], camCalls: 0, camMap: new Map(),
    recoil: {}, shots: [], shotIdx: 0, lastShotAt: 0, lastGun: -1,
    target: null, lastAim: null, selfTries: 0, err: '', events: {}, guard: '',
    bones: new Map(), boneHits: 0, boneAt: 0, targetAt: 0, lockPid: null, seenPids: new Map(),
    prof: null, lastTouch: 0, cleaned: false, taps: [], guardLog: [],
    disarmed: '', disarmAt: 0, patchedNatives: 0, boneKindCache: new WeakMap()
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
    return Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)) * R2D;
  };
  const nowMs = () => performance.now();

  // ---------------------------------------------------------------- eye / aim
  const eyeH = flags => (flags & FLAG.CROUCH) ? EYE_CROUCH : EYE_STAND;
  const headH = flags => (flags & FLAG.CROUCH) ? HEAD_CROUCH : HEAD_STAND;

  function eyePos() {
    const m = S.me;
    if (!m) return null;
    // dead-reckon from the snapshot tick to now; the server will use its own newer position anyway
    const dt = clamp((nowMs() - m.at) / 1000, 0, 0.18);
    return [m.x + m.vx * dt, m.y + eyeH(m.flags) + 0.0, m.z + m.vz * dt];
  }
  function clientAim() {
    const a = S.sentAims[S.sentAims.length - 1];
    if (a && nowMs() - a.at < 400) return { yaw: a.yaw, pitch: a.pitch, fresh: true, src: 'in' };
    if (S.me) return { yaw: S.me.yaw, pitch: S.me.pitch, fresh: false, src: 'snap' };
    return null;
  }

  // ---------------------------------------------------------------- snapshot
  function ingestSnap(s) {
    if (!s || !Array.isArray(s.p)) return;
    const t = nowMs();
    S.snapN++;
    if (t - S.snapAt > 1000) { S.snapHz = Math.round(S.snapN * 1000 / (t - S.snapAt)); S.snapN = 0; S.snapAt = t; }
    S.snapT = typeof s.t === 'number' ? s.t : 0;
    const me = (s.me && typeof s.me === 'object') ? s.me : null;
    if (me) {
      S.meKeys = Object.keys(me);
      for (const k of ['pid', 'id', 'self', 'you']) if (typeof me[k] === 'number' && me[k] >= 0) S.snapMePid = me[k];
    }
    if (me && typeof me.tm === 'number') S.myTeam = me.tm;

    const rows = [], seen = new Set();
    for (const r of s.p) {
      if (!Array.isArray(r) || r.length < 8) continue;
      rows.push({
        pid: r[0], x: r[1], y: r[2], z: r[3], yaw: r[4], pitch: r[5], hp: r[6], flags: r[7],
        slot: r[8], emote: r[9], faction: r[10], team: r[12], optic: r[13], gun: r[14]
      });
      seen.add(r[0]);
    }
    // shadow motion for every pid (self included — this is what v1.0 got wrong)
    for (const r of rows) {
      const sh = S.shadow.get(r.pid) || { at: 0, hx: r.x, hz: r.z, vx: 0, vz: 0, ok: false };
      const dt = sh.at ? (t - sh.at) / 1000 : 0;
      if (dt > 0.02 && dt < 1.5) {
        const nvx = (r.x - sh.hx) / dt, nvz = (r.z - sh.hz) / dt;
        if (Math.hypot(nvx, nvz) < 40) {
          sh.ivx = nvx; sh.ivz = nvz;                                   // instantaneous: matches me.vx exactly
          sh.vx = sh.vx * 0.55 + nvx * 0.45; sh.vz = sh.vz * 0.55 + nvz * 0.45;
          sh.ok = true;
        }
      }
      sh.hx = r.x; sh.hz = r.z; sh.at = t; sh.y = r.y; sh.flags = r.flags;
      S.shadow.set(r.pid, sh);
    }
    for (const pid of [...S.shadow.keys()]) if (!seen.has(pid)) S.shadow.delete(pid);

    if (S.myPid >= 0 && seen.has(S.myPid)) S.missN = 0;
    else S.missN = (S.missN || 0) + 1;
    if (S.myPid < 0 ? S.missN >= 1 : S.missN >= 3) {
      const got = resolveSelf(rows, me, t);
      if (got >= 0) { S.myPid = got; S.missN = 0; }
    }

    for (const row of rows) {
      if (row.pid === S.myPid) {
        const sh = S.shadow.get(row.pid);
        S.me = {
          x: row.x, y: row.y, z: row.z, yaw: row.yaw, pitch: row.pitch, flags: row.flags,
          team: row.team, at: t, vx: sh ? sh.vx : 0, vz: sh ? sh.vz : 0
        };
        S.myTeam = row.team; S.myFaction = row.faction;
        continue;
      }
      const p = S.players.get(row.pid) || { pid: row.pid };
      const sh = S.shadow.get(row.pid);
      p.vx = sh ? sh.vx : 0; p.vz = sh ? sh.vz : 0; p.at = t;
      p.x = row.x; p.y = row.y; p.z = row.z;
      p.yaw = row.yaw; p.pitch = row.pitch; p.hp = row.hp; p.flags = row.flags;
      p.team = row.team; p.faction = row.faction; p.gun = row.gun; p.slot = row.slot; p.bot = false;
      S.players.set(row.pid, p);
    }
    for (const pid of [...S.players.keys()]) if (!seen.has(pid)) S.players.delete(pid);

    const bseen = new Set();
    if (Array.isArray(s.n)) for (const r of s.n) {
      if (!Array.isArray(r) || r.length < 6) continue;
      const id = r[0]; bseen.add(id);
      const b = S.bots.get(id) || { id };
      const sh = S.shadow.get('b' + id) || { at: 0, hx: r[2], hz: r[4], vx: 0, vz: 0 };
      const dt = sh.at ? (t - sh.at) / 1000 : 0;
      if (dt > 0.02 && dt < 1.5) {
        sh.vx = sh.vx * 0.55 + ((r[2] - sh.hx) / dt) * 0.45;
        sh.vz = sh.vz * 0.55 + ((r[4] - sh.hz) / dt) * 0.45;
      }
      sh.hx = r[2]; sh.hz = r[4]; sh.at = t; S.shadow.set('b' + id, sh);
      b.x = r[2]; b.y = r[3] || 0; b.z = r[4]; b.yaw = r[5];
      b.flags = (r[7] & 8) ? FLAG.DEAD : 0; b.hp = 100; b.vx = sh.vx; b.vz = sh.vz;
      b.bot = true; b.team = -99;
      S.bots.set(id, b);
    }
    for (const id of [...S.bots.keys()]) if (!bseen.has(id)) S.bots.delete(id);

    if (Array.isArray(s.ev)) learnRecoil(s.ev);
  }

  // ---------------------------------------------------------------- who am I
  // Signals, strongest first. Any single one resolves it; ties keep the previous answer.
  function resolveSelf(rows, me, t) {
    if (!rows.length) return S.myPid;
    S.selfTries++;
    const prev = S.me;
    const cam = (S.cam && t - S.camAt < 250) ? S.cam : null;
    const scored = [];
    for (const r of rows) {
      let sc = 0, why = '';
      // 1. the server named us outright (hello ack, room payload, or me.pid in the snapshot)
      if (S.helloPid >= 0 && r.pid === S.helloPid) { sc += 900; why += 'hello '; }
      if (S.roomPid >= 0 && r.pid === S.roomPid) { sc += 900; why += 'room '; }
      if (S.snapMePid >= 0 && r.pid === S.snapMePid) { sc += 900; why += 'me.pid '; }
      // 2. the server echoes our own 4-dp aim back in our row
      for (let i = S.sentAims.length - 1; i >= 0; i--) {
        const a = S.sentAims[i];
        if (t - a.at > 500) break;
        const dy0 = Math.abs(wrapPi(r.yaw - a.yaw)), dp0 = Math.abs(r.pitch - a.pitch);
        if (dy0 < 6e-4 && dp0 < 6e-4) { sc += 420; why += 'echo '; break; }
        if (dy0 < 0.012 && dp0 < 0.012) { sc += 90; why += 'echo~ '; }
      }
      // 3. any live eye camera sits inside this row
      {
        const eye = r.y + eyeH(r.flags);
        for (const v of S.camMap.values()) {
          if (t - v.at > 300) continue;
          const d = Math.hypot(r.x - v.c.px, r.z - v.c.pz);
          const dy = Math.abs(eye - v.c.py);
          if (d < 1.2 && dy < 0.8) { sc += 360; why += 'cam '; break; }
        }
      }
      // 4. motion continuity from the previous frame
      if (prev) {
        const d = Math.hypot(r.x - prev.x, r.z - prev.z);
        if (d < 6) { sc += 140 - d * 15; why += 'cont '; }
      }
      // 5. velocity signature from the me block
      const sh = S.shadow.get(r.pid);
      if (me && typeof me.vx === 'number' && sh && sh.ok) {
        const dv = Math.hypot(sh.ivx - me.vx, sh.ivz - me.vz);
        if (dv < 0.9) { sc += 110 - dv * 60; why += 'vel '; }
      }
      // 6. same team as the me block (weak: whole team matches)
      if (me && typeof me.tm === 'number' && r.team === me.tm) sc += 8;
      // 7. prefer the row we already believe in, all else equal
      if (r.pid === S.myPid) sc += 30;
      scored.push({ pid: r.pid, sc, why: why.trim() });
    }
    scored.sort((a, b) => b.sc - a.sc);
    const best = scored[0];
    if (!best) return S.myPid;
    const second = scored[1] ? scored[1].sc : -1;
    if (best.sc >= 100 && (best.sc - second) >= 30) {
      if (CFG.debug && best.pid !== S.myPid) S.err = 'self=' + best.pid + ' (' + best.why + ')';
      return best.pid;
    }
    return S.myPid;
  }

  // ---------------------------------------------------------------- recoil learning
  function learnRecoil(ev) {
    if (!CFG.recoilComp) return;
    for (const e of ev) {
      if (!Array.isArray(e) || e[0] !== 'tr' || e.length < 6) continue;
      if (!S.shots.length) continue;
      const shot = S.shots.shift();
      const gun = e[5], o = shot.eye;
      const dx = e[2] - o[0], dy = e[3] - o[1], dz = e[4] - o[2];
      if (Math.hypot(dx, dy, dz) < 1.5) continue;
      const obs = dirToAngles(dx, dy, dz);
      const dyaw = wrapPi(obs.yaw - shot.yaw), dpitch = obs.pitch - shot.pitch;
      if (Math.abs(dyaw) > 0.25 || Math.abs(dpitch) > 0.25) continue;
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
    const cell = tbl && tbl[clamp(idx, 0, 29)];
    if (!cell || cell.n < 3) return { y: 0, p: 0 };
    return { y: clamp(cell.y, -0.06, 0.06), p: clamp(cell.p, -0.10, 0.10) };
  }

  // ---------------------------------------------------------------- human profile
  // A fixed 14 deg / 110 ms makes every install fingerprint-identical. These are drawn once per
  // session from a seeded PRNG and then varied +-15% per shot, so no two sessions share a signature.
  const mulberry = a => () => {
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  const rnd = mulberry((Date.now() ^ (Math.random() * 1e9)) | 0);
  const jit = (v, pct) => v * (1 + (rnd() * 2 - 1) * pct);
  function profile() {
    if (!S.prof) S.prof = {
      react: 85 + rnd() * 75,        // 85-160 ms reaction
      turn: 9 + rnd() * 9,           // 9-18 deg of correction per input packet
      miss: 0.06 + rnd() * 0.10,     // 6-16% of shots deliberately off target
      jitter: 0.08 + rnd() * 0.20,
      speed: 0.75 + rnd() * 0.2
    };
    return S.prof;
  }
  const H = () => (CFG.humanize
    ? (CFG.profileAuto ? profile() : { react: CFG.reactMs, turn: CFG.turnCap, miss: CFG.missPct / 100, jitter: CFG.jitter, speed: CFG.smooth })
    : { react: 0, turn: 180, miss: 0, jitter: 0, speed: 1 });

  // rig vocabulary. Mixamo (what this game ships) plus the usual Blender/Rigify spellings, so the
  // skeleton survives a reskin without a code change.
  const BONE_KIND = nm => {
    if (/head\s*(top|end)|headtop/i.test(nm)) return 2;          // crown
    if (/head/i.test(nm)) return 1;                               // jaw / skull base
    if (/neck/i.test(nm)) return 3;
    if (/spine\s*2|spine1|chest/i.test(nm)) return 4;
    if (/hips|pelvis/i.test(nm)) return 5;
    if (/left.*(hand|wrist)/i.test(nm)) return 6;
    if (/right.*(hand|wrist)/i.test(nm)) return 7;
    if (/left.*(foot|toe|ankle)/i.test(nm)) return 8;
    if (/right.*(foot|toe|ankle)/i.test(nm)) return 9;
    return 0;
  };

  // one snapshot row + the nearest live skeleton = the whole figure in world space
  function rigOf(p) {
    if (!CFG.boneAim || !S.bones.size) return null;
    const t = nowMs(), out = {};
    for (const b of S.bones.values()) {
      if (t - b.at > 320) continue;
      if (Math.hypot(b.x - p.x, b.z - p.z) > 1.5) continue;
      if (Math.abs(b.y - p.y) > 2.6) continue;
      const cur = out[b.k];
      if (!cur || Math.abs(b.y - p.y) < Math.abs(cur.y - p.y)) out[b.k] = b;
    }
    return out[1] ? out : null;
  }

  // ---------------------------------------------------------------- targeting
  function predict(p) {
    const lead = CFG.leadMs / 1000;
    return [p.x + p.vx * lead, p.y, p.z + p.vz * lead];
  }
  function candidates() {
    const out = [];
    for (const p of S.players.values()) {
      if (p.flags & FLAG.DEAD) continue;
      if (p.team === S.myTeam) continue;
      out.push(p);
    }
    if (CFG.aimBots) for (const b of S.bots.values()) { if (!(b.flags & FLAG.DEAD)) out.push(b); }
    return out;
  }
  // nearest live head/crown bone to a snapshot row: the rig stands exactly on the player, so a
  // 1.4 m horizontal match is unambiguous even with ten players in one street.
  function boneTarget(p) {
    if (!CFG.boneAim || !S.bones.size) return null;
    const t = nowMs();
    let base = null, crown = null, bd = 1.4, cd = 1.4;
    for (const b of S.bones.values()) {
      if (t - b.at > 320) continue;
      const d = Math.hypot(b.x - p.x, b.z - p.z);
      if (b.k === 1) { if (d < bd) { bd = d; base = b; } }
      else if (d < cd) { cd = d; crown = b; }
    }
    if (!base || Math.abs(base.y - p.y) > 2.4) return null;
    S.boneHits++; S.boneAt = t;
    const hh = clamp(Number(CFG.headHeight) || 0.55, 0, 1);
    if (crown && crown.y > base.y + 0.02) {
      return { x: base.x + (crown.x - base.x) * hh, y: base.y + (crown.y - base.y) * hh, z: base.z + (crown.z - base.z) * hh, bone: true };
    }
    return { x: base.x, y: base.y + 0.12 + 0.10 * hh, z: base.z, bone: true };
  }

  function pickTarget(baseYaw, basePitch) {
    const eye = eyePos();
    if (!eye) return null;
    let best = null, bestScore = Infinity;
    for (const p of candidates()) {
      const [px, , pz] = predict(p);
      const bt = CFG.aimBone === 'head' ? boneTarget(p) : null;
      const tx = bt ? bt.x : px, tz = bt ? bt.z : pz;
      const ty = bt ? bt.y : p.y + (CFG.aimBone === 'chest' ? 1.15 : headH(p.flags));
      const dx = tx - eye[0], dy = ty - eye[1], dz = tz - eye[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 0.6 || dist > CFG.maxDist) continue;
      const a = dirToAngles(dx, dy, dz);
      const off = angBetween(baseYaw, basePitch, a.yaw, a.pitch);
      if (off > CFG.aimFov) continue;
      const score = off + dist * 0.02;
      if (score < bestScore) { bestScore = score; best = { p, yaw: a.yaw, pitch: a.pitch, dist, off }; }
    }
    return best;
  }
  function computeAim(baseYaw, basePitch, gun, idx) {
    const t = pickTarget(baseYaw, basePitch);
    if (!t) { S.target = null; return null; }
    S.tgts++;
    // reaction time: a target is not snapped onto the instant it is first seen. Tracked per pid so
    // a crowded scene (two enemies trading "best") can never stall the lock permanently.
    const pid = t.p.pid ?? t.p.id ?? null;
    const now = nowMs();
    S.lockPid = pid;
    const h = H();
    if (h.react > 0 && pid != null) {
      const seen = S.seenPids.get(pid);
      if (seen === undefined) {
        S.seenPids.set(pid, now);
        if (S.seenPids.size > 32) { let ok = null, ot = Infinity; for (const [k, v] of S.seenPids) if (v < ot) { ot = v; ok = k; } if (ok !== null) S.seenPids.delete(ok); }
        S.target = pid; return null;
      }
      if (now - seen < jit(h.react, 0.15)) { S.target = pid; return null; }
    }
    let yaw = t.yaw, pitch = t.pitch;
    const rc = recoilOf(gun, idx);
    yaw -= rc.y; pitch -= rc.p;
    let dy = wrapPi(yaw - baseYaw), dp = pitch - basePitch;
    const capDeg = CFG.humanize ? Math.min(CFG.maxOffset, Math.max(1, jit(h.turn, 0.15))) : CFG.maxOffset;
    const maxOff = capDeg * D2R, mag = Math.hypot(dy, dp);
    if (mag > maxOff) { const k = maxOff / mag; dy *= k; dp *= k; }
    if (h.speed < 1) { dy *= h.speed; dp *= h.speed; }
    yaw = baseYaw + dy; pitch = clamp(basePitch + dp, -CFG.pitchClamp, CFG.pitchClamp);
    const miss = Math.max(CFG.missChance, h.miss);
    if (rnd() < miss) { yaw += (rnd() - 0.5) * 3 * D2R; pitch += (rnd() - 0.5) * 3 * D2R; }
    const jd = Math.max(CFG.jitter, h.jitter) * D2R;
    if (jd > 0) { yaw += (rnd() - 0.5) * jd; pitch += (rnd() - 0.5) * jd; }
    S.target = t.p.pid ?? t.p.id ?? null;
    return { yaw, pitch, target: t };
  }

  // ---------------------------------------------------------------- wire
  const r4 = v => Math.round(v * 1e4) / 1e4;
  function onOutbound(str) {
    if (str.slice(0, 2) !== '42') return str;
    let arr;
    try { arr = JSON.parse(str.slice(2)); } catch (e) { return str; }
    if (!Array.isArray(arr) || typeof arr[0] !== 'string') return str;

    if (arr[0] === 'in' && Array.isArray(arr[1])) {
      const p = arr[1];
      const yaw = Number(p[3]), pitch = Number(p[4]);
      if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return str;
      let changed = false;
      if (CFG.master && CFG.aim && CFG.aimKeyMode === 'always') {
        const aim = computeAim(yaw, pitch, S.lastGun, S.shotIdx);
        if (aim) {
          const mz = Number(p[2]) || 0, mx = Number(p[1]) || 0;
          const s0 = Math.sin(yaw), c0 = Math.cos(yaw);
          const d = -s0 * mz + c0 * mx, f = -c0 * mz - s0 * mx;
          const s1 = Math.sin(aim.yaw), c1 = Math.cos(aim.yaw);
          p[2] = r4(-(s1 * d + c1 * f));
          p[1] = r4(c1 * d - s1 * f);
          p[3] = r4(aim.yaw); p[4] = r4(aim.pitch);
          changed = true;
        }
      }
      // remember what the server will echo back — this is the self-pid fingerprint
      const t = nowMs();
      S.sentAims.push({ yaw: Number(p[3]), pitch: Number(p[4]), at: t });
      if (S.sentAims.length > 48) S.sentAims.shift();
      if (changed) S.wire++;
      return changed ? '42' + JSON.stringify(arr) : str;
    }

    if (arr[0] === 'act' && Array.isArray(arr[1]) && arr[1][0] === 'f') {
      S.fires++;
      if (!CFG.master || !CFG.aim) return str;
      const act = arr[1];
      const yaw = Number(act[3]), pitch = Number(act[4]);
      if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return str;
      const gun = Number(act[1]);
      const t = nowMs();
      S.shotIdx = (gun === S.lastGun && t - S.lastShotAt < 450) ? S.shotIdx + 1 : 0;
      S.lastGun = gun; S.lastShotAt = t;
      const aim = computeAim(yaw, pitch, gun, S.shotIdx);
      if (!aim) return str;
      const eye = eyePos();
      if (eye) { S.shots.push({ eye, yaw: aim.yaw, pitch: aim.pitch, idx: S.shotIdx }); if (S.shots.length > 24) S.shots.shift(); }
      act[3] = r4(aim.yaw); act[4] = r4(aim.pitch);
      S.locks++; S.lastAim = aim;
      if (CFG.debug) S.err = 'lock #' + S.target + ' d=' + aim.target.dist.toFixed(1);
      return '42' + JSON.stringify(arr);
    }
    return str;
  }

  function onInbound(data) {
    if (typeof data !== 'string') return;
    if (data.slice(0, 2) !== '42') {
      if (data.slice(0, 2) === '43') {
        const m = /^43\d+(\[.*)$/.exec(data);
        if (m) { try { const a = JSON.parse(m[1]); if (Array.isArray(a) && a[0] && typeof a[0].me === 'number') S.helloPid = a[0].me; } catch (e) {} }
      }
      return;
    }
    let arr;
    try { arr = JSON.parse(data.slice(2)); } catch (e) { return; }
    if (!Array.isArray(arr)) return;
    const ev = arr[0];
    S.events[ev] = (S.events[ev] || 0) + 1;
    if (ev === 's') ingestSnap(arr[1]);
    else if (ev === 'room' || ev === 'init' || ev === 'pick') {
      const pl = arr[1];
      if (pl && typeof pl === 'object') {
        if (ev === 'room') S.room = pl;
        if (ev === 'init') S.initPl = pl;
        for (const k of ['you', 'me', 'pid', 'self', 'id']) {
          const v = pl[k];
          if (typeof v === 'number' && v >= 0) { S.roomPid = v; if (CFG.debug) S.err = 'room.' + k + '=' + v; }
        }
        if (typeof pl.you === 'object' && pl.you && typeof pl.you.pid === 'number') S.roomPid = pl.you.pid;
        if (Array.isArray(pl.roster)) {
          for (const e of pl.roster) {
            if (!e) continue;
            const id = Number(e.pid ?? e.id ?? e.p);
            const nm2 = e.name ?? e.nm ?? e.n ?? e.nick;
            if (Number.isFinite(id) && typeof nm2 === 'string' && nm2) S.names.set(id, nm2.slice(0, 18));
          }
          S.nameCount = S.names.size;
        }
      }
    }
    else if (ev === 'dguard') { S.guard = String((arr[1] && arr[1].k) || 'flag'); S.err = 'DGUARD ' + S.guard; guardTrip('dguard:' + S.guard); }
    else if (ev === 'warn') { S.guard = 'warn'; S.err = 'DGUARD warn ' + JSON.stringify(arr[1]).slice(0, 80); guardTrip('warn'); }
    else if (ev === 'kick' || ev === 'ban') { S.guard = ev; guardTrip(ev); }
  }

  // ---------------------------------------------------------------- dguard
  // No packet trick beats a server-side check: the host owns position, ammo and hit registration,
  // and it can compare your accuracy against everyone else's. What can save an account is (a) never
  // tripping the client-side tells and (b) going inert the instant the guard channel speaks.
  function guardTrip(why) {
    S.disarmed = why; S.disarmAt = nowMs();
    if (!CFG.autoDisarm) return;
    CFG.aim = false;              // stop rewriting for good
    CFG.aimKeyMode = 'fire';      // and never fall back to an always-on variant
    save();
    S.err = 'GUARD ' + why + ' -> aim off';
  }
  // panic: triple-tap the D chip (or call DURNITI.guardPanic()) and the trainer leaves no trace
  function guardPanic(why) {
    CFG.master = false; CFG.aim = false; CFG.esp = false; CFG.hud = false; save();
    S.guardLog.push((why || 'manual') + '@' + Math.round(nowMs()));
    cleanRoom();
  }
  function cleanRoom() {
    try {
      if (cv && cv.parentNode) cv.parentNode.removeChild(cv);
      if (hudEl && hudEl.parentNode) hudEl.parentNode.removeChild(hudEl);
      if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
      if (shadowHost && shadowHost.parentNode) shadowHost.parentNode.removeChild(shadowHost);
      cv = null; cx = null; hudEl = null; panel = null;
      S.bones.clear(); S.cleaned = true;
    } catch (e) {}
  }
  // tell-tale masking: a patched function that stringifies like the native it replaced
  const mask = (fn, name) => {
    if (!CFG.mask || !fn) return fn;
    try { fn.toString = () => 'function ' + name + '() { [native code] }'; } catch (e) {}
    return fn;
  };

  function guardTick() {
    // panel auto-hide: nothing on screen unless it is being used
    if (CFG.panelAutoHide > 0 && panel && panel.style.display !== 'none' && nowMs() - S.lastTouch > CFG.panelAutoHide) panel.style.display = 'none';
    if (!S.disarmed || !CFG.autoDisarm) return;
    const dt = nowMs() - S.disarmAt;
    if (dt > 6000 && CFG.esp) { CFG.esp = false; save(); }
    if (dt > 20000 && CFG.master) { CFG.master = false; save(); }
  }
  function espVisible() {
    const f = Number(CFG.espFlicker) || 0;
    if (f <= 0) return true;
    return (nowMs() % (f * 2)) < f;          // half the time there is nothing to capture
  }

  // ---------------------------------------------------------------- socket tap
  const tapped = new WeakSet();
  const nativeSend = WebSocket.prototype.send;
  S.patchedNatives = 1;   // WebSocket.prototype.send, and nothing else dguard watches
  Object.defineProperty(WebSocket.prototype, 'send', {
    configurable: true, writable: true, enumerable: false,
    value: function (data) {
      try {
        if (!tapped.has(this)) {
          tapped.add(this);
          this.addEventListener('message', ev => { try { onInbound(ev.data); } catch (e) {} });
        }
        if (CFG.master && typeof data === 'string' && data.charCodeAt(0) === 52) data = onOutbound(data);
      } catch (e) { S.err = String(e && e.message || e); }
      return nativeSend.call(this, data);
    }
  });
  mask(WebSocket.prototype.send, 'send');

  // ---------------------------------------------------------------- three.js camera
  // Installed late on purpose: at document-start the resource timeline is empty.
  (function hookThree() {
    if (!CFG.camHook) return;
    let done = false;
    const findUrl = () => {
      try {
        for (const e of performance.getEntriesByType('resource')) {
          if (/\/three-[A-Za-z0-9_-]+\.js(\?|$)/.test(e.name)) return e.name;
        }
      } catch (e) {}
      return '';
    };
    const install = url => {
      if (done || !url) return;
      done = true;
      import(url).then(T => {
        // three ships minified export aliases here (the chunk exports `xy`, `d2`, ... not `PerspectiveCamera`),
        // so find Object3D by its own prototype method instead of by name.
        // several exported classes own an updateMatrixWorld; wrap every one of them.
        const bases = [];
        for (const v of Object.values(T)) {
          if (typeof v === 'function' && v.prototype && Object.prototype.hasOwnProperty.call(v.prototype, 'updateMatrixWorld')) bases.push(v);
        }
        if (!bases.length) throw new Error('no Object3D');
        S.hookLog.push('bases=' + bases.length + ' keys=' + Object.keys(T).length);
        for (const base of bases) wrap(base);
      }).catch(e => { done = false; S.camPath = 'fail:' + e.message; });
    };
    const wrap = base => {
        const orig = base.prototype.updateMatrixWorld;
        if (typeof orig !== 'function' || orig.__durniti) return;
        const wrapped = function (force) {
          const r = orig.call(this, force);
          // bone capture: the game renders every rig each frame, so its skeleton is free data.
          // Mixamo names are mixamorigHead (jaw) and mixamorigHeadTop (crown); the skull centre is
          // between them, and that is the point tryFire's raycast has to hit for a headshot.
          if (CFG.boneAim) {
            const nm = this.name;
            if (nm) {
              let bk = S.boneKindCache.get(this);
              if (bk === undefined) {
                bk = 0;
                if (nm.length < 34) bk = BONE_KIND(nm);
                S.boneKindCache.set(this, bk);
              }
              if (bk) {
                const mm = this.matrixWorld.elements;
                S.bones.set(this.uuid, { k: bk, x: mm[12], y: mm[13], z: mm[14], at: nowMs() });
                if (S.bones.size > 80) for (const [kk, vv] of S.bones) if (nowMs() - vv.at > 500) S.bones.delete(kk);
              }
            }
          }
          if (this.isPerspectiveCamera) {
            S.camCalls++;
            try {
              const m = this.matrixWorld.elements;
              const cand = {
                px: m[12], py: m[13], pz: m[14],
                rx: m[0], ry: m[1], rz: m[2],
                ux: m[4], uy: m[5], uz: m[6],
                fx: -m[8], fy: -m[9], fz: -m[10],
                fov: this.fov, aspect: this.aspect, zoom: this.zoom || 1
              };
              let score = 0;
              if (S.me) {
                const d = Math.hypot(cand.px - S.me.x, cand.pz - S.me.z);
                const dy = Math.abs(cand.py - (S.me.y + eyeH(S.me.flags)));
                score = (d < 1.5 && dy < 1.0) ? 100 - d * 20 : 0;
              } else {
                score = Math.abs((cand.aspect || 1) - (window.innerWidth / window.innerHeight)) < 0.02 ? 50 : 1;
              }
              const now2 = nowMs();
              S.camMap.set(this, { c: cand, at: now2 });
              if (S.camMap.size > 6) { let oldest = null, ot = Infinity; for (const [k, v] of S.camMap) if (v.at < ot) { ot = v.at; oldest = k; } if (oldest) S.camMap.delete(oldest); }
              if (score >= S.camScore) { S.cam = cand; S.camAt = now2; S.camScore = score; S.camPath = 'three'; }
            } catch (e) {}
          }
          return r;
        };
        wrapped.__durniti = true;
        mask(wrapped, 'updateMatrixWorld');
        base.prototype.updateMatrixWorld = wrapped;
        S.hookLog.push('patched ' + (base.name || '?'));
    };
    const u0 = findUrl();
    if (u0) return install(u0);
    try {
      const po = new PerformanceObserver(list => {
        for (const e of list.getEntries()) {
          if (/\/three-[A-Za-z0-9_-]+\.js(\?|$)/.test(e.name)) { po.disconnect(); install(e.name); return; }
        }
      });
      po.observe({ type: 'resource', buffered: true });
    } catch (e) {}
    let n = 0;
    const iv = setInterval(() => {
      const u = findUrl();
      if (u) { clearInterval(iv); install(u); }
      else if (++n > 200) clearInterval(iv);
    }, 200);
  })();

  // ---------------------------------------------------------------- overlay
  let cv = null, cx = null, panel = null, hudEl = null, shadowHost = null;
  const COL = { enemy: '#ff5566', mate: '#4bd2ff', bot: '#c08bff', head: '#ffe066', text: '#e8f0f2', back: 'rgba(8,16,14,.86)' };

  // closed shadow root: page scripts (and an anticheat walking the DOM) cannot query our controls
  function secureHost(parent) {
    try {
      if (!parent || !parent.appendChild || !document.createElement) return parent;
      const h = document.createElement('div');
      if (!h.attachShadow) return parent;
      const r = h.attachShadow({ mode: 'closed' });
      parent.appendChild(h);
      shadowHost = h;
      return r;
    } catch (e) { return parent; }
  }

  function mount() {
    if (cv) return;
    const host = document.getElementById('root') || document.body;  // inside #root => filtered out of /api/proof
    cv = document.createElement('canvas');
    cv.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:2147483000;';
    host.appendChild(cv);
    cx = cv.getContext('2d');
    const ui = secureHost(host);
    panel = buildPanel();
    const touch = ('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0;
    if (touch) panel.style.display = 'block';
    S.lastTouch = nowMs();
    const chip = document.createElement('div');
    chip.textContent = 'D';
    chip.style.cssText = 'position:fixed;left:10px;bottom:84px;width:34px;height:34px;border-radius:50%;z-index:2147483003;' +
      'background:rgba(8,16,14,.86);border:1px solid rgba(126,240,192,.45);color:#7ef0c0;font:700 14px/34px ui-monospace,monospace;' +
      'text-align:center;user-select:none;touch-action:none;cursor:pointer;';
    chip.addEventListener('pointerdown', e => {
      e.stopPropagation();
      S.lastTouch = nowMs();
      const t = nowMs();
      S.taps = S.taps.filter(x => t - x < 1400); S.taps.push(t);
      if (S.taps.length >= 3) { S.taps = []; guardPanic('triple tap'); return; }
      panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    });
    ui.appendChild(chip);
    hudEl = document.createElement('div');
    hudEl.style.cssText = 'position:fixed;left:56px;bottom:12px;z-index:2147483001;pointer-events:none;font:600 11px/1.35 ui-monospace,monospace;color:#7ef0c0;text-shadow:0 1px 2px #000;white-space:pre;';
    ui.appendChild(hudEl);
    ui.appendChild(panel);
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

  // ---------------------------------------------------------------- projection
  function viewBasis() {
    const t = nowMs();
    const c = S.cam;
    if (c && t - S.camAt < 300) {
      return {
        px: c.px, py: c.py, pz: c.pz,
        r: [c.rx, c.ry, c.rz], u: [c.ux, c.uy, c.uz], f: [c.fx, c.fy, c.fz],
        tanV: Math.tan(c.fov * D2R / 2) / (c.zoom || 1),
        aspect: c.aspect || window.innerWidth / window.innerHeight,
        exact: true
      };
    }
    const eye = eyePos(), a = clientAim();
    if (!eye || !a) return null;
    const f = fwdOf(a.yaw, a.pitch);
    const r = [Math.cos(a.yaw), 0, -Math.sin(a.yaw)];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    return { px: eye[0], py: eye[1], pz: eye[2], r, u, f, tanV: Math.tan(60 * D2R / 2), aspect: window.innerWidth / window.innerHeight, exact: false };
  }
  function projectWith(vb, wx, wy, wz) {
    if (!vb) return null;
    const dx = wx - vb.px, dy = wy - vb.py, dz = wz - vb.pz;
    const vz = dx * vb.f[0] + dy * vb.f[1] + dz * vb.f[2];
    if (vz < 0.2) return null;
    const vx = dx * vb.r[0] + dy * vb.r[1] + dz * vb.r[2];
    const vy = dx * vb.u[0] + dy * vb.u[1] + dz * vb.u[2];
    return {
      x: (vx / (vz * vb.tanV * vb.aspect) * 0.5 + 0.5) * window.innerWidth,
      y: (0.5 - vy / (vz * vb.tanV) * 0.5) * window.innerHeight,
      d: vz
    };
  }
  function project(wx, wy, wz) { return projectWith(viewBasis(), wx, wy, wz); }

  function boxOf(vb, p) {
    const feet = projectWith(vb, p.x, p.y, p.z);
    const head = projectWith(vb, p.x, p.y + ((p.flags & FLAG.CROUCH) ? 1.15 : 1.70), p.z);
    if (!feet || !head) return null;
    // half-width in pixels from the capsule radius, so the box hugs the body at any range
    const sx = projectWith(vb, p.x + vb.r[0] * (BODY_W / 2), p.y + 0.9, p.z + vb.r[2] * (BODY_W / 2));
    const w = sx ? Math.max(7, Math.abs(sx.x - feet.x) * 2) : Math.max(7, Math.abs(head.y - feet.y) * 0.42);
    return { x: feet.x - w / 2, y: Math.min(feet.y, head.y), w, h: Math.abs(feet.y - head.y), d: feet.d };
  }

  function loop() {
    requestAnimationFrame(loop);
    guardTick();
    if (!cv) return;
    cx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    const vb = viewBasis();
    if (CFG.master && CFG.esp && vb && espVisible()) {
      cx.lineWidth = 1.5;
      for (const p of S.players.values()) {
        if (p.flags & FLAG.DEAD) continue;
        const mate = (S.myTeam >= 0 && p.team === S.myTeam);
        if (mate && !CFG.espMates) continue;          // teammates are off the overlay by default
        drawEntity(vb, p, mate ? COL.mate : COL.enemy);
      }
      if (CFG.espBots) for (const b of S.bots.values()) drawEntity(vb, b, COL.bot);
    }
    if (CFG.master && CFG.aim) drawFov(vb);
    if (CFG.master && CFG.esp && espVisible()) drawRadar();
    if (hudEl) hudEl.textContent = CFG.hud ? hud(vb) : '';
  }

  function drawEntity(vb, p, col) {
    const b = boxOf(vb, p);
    if (!b) return;
    if (b.d > CFG.maxDist) return;
    cx.globalAlpha = CFG.espAlpha;
    cx.strokeStyle = col; cx.fillStyle = col;
    if (CFG.box) {
      cx.strokeRect(b.x, b.y, b.w, b.h);
      cx.globalAlpha = CFG.espAlpha * 0.10;
      cx.fillRect(b.x, b.y, b.w, b.h);
      cx.globalAlpha = CFG.espAlpha;
    }
    if (CFG.skeleton) {
      const rig = rigOf(p);
      if (rig) drawSkeleton(vb, p, col, rig);
    }
    if (CFG.head) {
      const hd = projectWith(vb, p.x, p.y + headH(p.flags), p.z);
      if (hd) { cx.fillStyle = COL.head; cx.beginPath(); cx.arc(hd.x, hd.y, 2.6, 0, 7); cx.fill(); cx.fillStyle = col; }
    }
    if (CFG.health && typeof p.hp === 'number' && !p.bot) {
      const h = clamp(p.hp, 0, 100) / 100;
      cx.fillStyle = 'rgba(0,0,0,.55)'; cx.fillRect(b.x - 5, b.y, 3, b.h);
      cx.fillStyle = h > 0.55 ? '#6ee87a' : h > 0.28 ? '#ffd24a' : '#ff4d5e';
      cx.fillRect(b.x - 5, b.y + b.h * (1 - h), 3, b.h * h);
      cx.fillStyle = col;
    }
    if (CFG.name || CFG.dist) {
      const label = [CFG.name ? (p.bot ? 'BOT' : (S.names.get(p.pid) || '#' + p.pid)) : '',
        CFG.hpNum && typeof p.hp === 'number' && !p.bot ? Math.round(clamp(p.hp, 0, 100)) + 'hp' : '',
        CFG.dist ? Math.round(b.d) + 'm' : ''].filter(Boolean).join('  ');
      cx.font = '600 11px ui-monospace,monospace'; cx.textAlign = 'center';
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

  // skeleton: lines between the captured bones of one player
  function drawSkeleton(vb, p, col, rig) {
    const g = k => (rig[k] ? projectWith(vb, rig[k].x, rig[k].y, rig[k].z) : null);
    const H = g(1), C = g(2), N = g(3), S2 = g(4), P = g(5), LH = g(6), RH = g(7), LF = g(8), RF = g(9);
    const chain = [C, H, N, S2, P].filter(Boolean);
    cx.strokeStyle = col; cx.lineWidth = 1.2;
    cx.beginPath();
    for (let i = 1; i < chain.length; i++) { cx.moveTo(chain[i - 1].x, chain[i - 1].y); cx.lineTo(chain[i].x, chain[i].y); }
    const hip = P || S2 || N;
    if (hip && LF) { cx.moveTo(hip.x, hip.y); cx.lineTo(LF.x, LF.y); }
    if (hip && RF) { cx.moveTo(hip.x, hip.y); cx.lineTo(RF.x, RF.y); }
    const sh = S2 || N;
    if (sh && LH) { cx.moveTo(sh.x, sh.y); cx.lineTo(LH.x, LH.y); }
    if (sh && RH) { cx.moveTo(sh.x, sh.y); cx.lineTo(RH.x, RH.y); }
    if (N && LH && RH) { cx.moveTo(LH.x, LH.y); cx.lineTo(RH.x, RH.y); }
    cx.stroke();
  }

  // radar: own yaw points up, 1 px ~ 1.25 m, 74 m range. Same data the ESP uses, no extra reads.
  function drawRadar() {
    if (!S.me || !CFG.radar) return;
    const R = 62, cxr = 74, cyr = window.innerHeight - 84;
    cx.save();
    cx.globalAlpha = 0.9;
    cx.beginPath(); cx.arc(cxr, cyr, R, 0, 7);
    cx.fillStyle = 'rgba(6,14,12,.55)'; cx.fill();
    cx.strokeStyle = 'rgba(126,240,192,.35)'; cx.lineWidth = 1; cx.stroke();
    cx.beginPath(); cx.moveTo(cxr, cyr - R); cx.lineTo(cxr, cyr + R); cx.moveTo(cxr - R, cyr); cx.lineTo(cxr + R, cyr); cx.stroke();
    const cy = Math.cos(S.me.yaw), sy = Math.sin(S.me.yaw);
    const put = (p, col, r) => {
      const dx = p.x - S.me.x, dz = p.z - S.me.z;
      if (Math.hypot(dx, dz) > 74) return;
      const ex = dx * cy - dz * sy, ez = dx * sy + dz * cy;   // rotate into view space
      cx.beginPath(); cx.arc(cxr + ex * (R / 74), cyr - ez * (R / 74), r, 0, 7);
      cx.fillStyle = col; cx.fill();
    };
    for (const p of S.players.values()) {
      if (p.flags & FLAG.DEAD) continue;
      const mate = S.myTeam >= 0 && p.team === S.myTeam;
      if (mate && !CFG.espMates) continue;
      put(p, mate ? COL.mate : COL.enemy, 2.6);
    }
    if (CFG.espBots) for (const b of S.bots.values()) put(b, COL.bot, 2);
    cx.beginPath(); cx.arc(cxr, cyr, 2.4, 0, 7); cx.fillStyle = '#7ef0c0'; cx.fill();
    cx.restore();
  }

  function drawFov(vb) {
    if (!vb) return;
    const W = window.innerWidth, H = window.innerHeight;
    const r = Math.tan(CFG.aimFov * D2R) / (vb.tanV * vb.aspect) * W / 2;
    cx.globalAlpha = 0.5; cx.strokeStyle = '#7ef0c0';
    cx.beginPath(); cx.arc(W / 2, H / 2, clamp(r, 10, W), 0, 7); cx.stroke();
    cx.globalAlpha = 1;
  }

  function selfTest() {
    S.matesHidden = S.myTeam >= 0 && !CFG.espMates;

    const t = [];
    const add = (okay, msg) => t.push((okay ? 'PASS ' : 'FAIL ') + msg);
    add(S.fires > 0 || S.wire > 0 || S.snapHz > 0, 'socket tapped (snap ' + S.snapHz + 'Hz)');
    add(S.players.size > 0 || S.bots.size > 0, 'snapshot parsed (' + S.players.size + ' enemies/mates, ' + S.bots.size + ' bots)');
    add(S.myTeam >= 0 ? !CFG.espMates : true, 'teammates hidden from ESP: ' + (CFG.espMates ? 'no (toggle on)' : 'yes'));
    add(S.myPid >= 0 && !!S.me, 'self resolved (pid ' + S.myPid + ', team ' + S.myTeam + ')');
    const vb = viewBasis();
    add(!!vb && !!vb.exact, 'camera: ' + (vb && vb.exact ? 'three (exact)' : 'fallback (boxes may drift when ADS)'));
    const a = clientAim(), tgt = a ? pickTarget(a.yaw, a.pitch) : null;
    add(!!tgt, 'target in ' + CFG.aimFov + '° fov: ' + (tgt ? '#' + (tgt.p.pid ?? tgt.p.id) + ' at ' + tgt.dist.toFixed(1) + 'm, off ' + tgt.off.toFixed(1) + '°' : 'none right now'));
    const cell = S.recoil[S.lastGun] && S.recoil[S.lastGun][0];
    add(!!cell && cell.n >= 3, 'recoil table: ' + (cell ? cell.n + ' samples' : 'not learned yet (fire a burst)'));
    add(!S.guard, 'dguard channel: ' + (S.guard ? 'FLAGGED (' + S.guard + ')' : 'quiet') + '  events: ' + Object.keys(S.events).join(','));
    add(!S.disarmed || !CFG.autoDisarm, 'auto-disarm: ' + (S.disarmed ? 'TRIPPED (' + S.disarmed + ')' : 'armed'));
    add(S.bones.size > 0 || !CFG.boneAim, 'bone aim: ' + (CFG.boneAim ? S.bones.size + ' rig bones live, ' + S.boneHits + ' head solves' : 'off (geometry fallback)'));
    const pf = CFG.humanize ? H() : null;
    add(true, 'patched natives: ' + S.patchedNatives + ' (WebSocket.send only) | masked ' + (CFG.mask ? 'yes' : 'no'));
    add(true, 'profile: ' + (pf ? 'react ' + pf.react.toFixed(0) + 'ms, turn ' + pf.turn.toFixed(0) + ' deg, miss ' + (pf.miss * 100).toFixed(0) + '%' : 'off'));
    add(S.nameCount > 0 || S.players.size === 0, 'names from room roster: ' + S.nameCount);
    S.testOut = t; S.testAt = nowMs();
    CFG.hud = true; save();
    if (CFG.debug) console.log('[selftest]\n' + t.join('\n'));
  }

  function hud(vb) {
    const a = clientAim();
    return [
      'DURNITI v1.4',
      'self ' + (S.myPid >= 0 ? '#' + S.myPid + ' t' + S.myTeam : '?  t' + S.myTeam),
      'snap ' + S.snapHz + 'Hz  cam ' + (vb && vb.exact ? 'three' : S.camPath === 'none' ? 'fallback' : S.camPath),
      'fires ' + S.fires + '  locks ' + S.locks + '  tgts ' + S.tgts,
      'bone ' + (CFG.boneAim ? S.bones.size + 'b/' + S.boneHits : 'off') + '  guard ' + (S.disarmed || S.guard || 'quiet'),
      'aim ' + (a ? (a.yaw * R2D).toFixed(1) + '/' + (a.pitch * R2D).toFixed(1) : '--') +
      '  dst ' + [...S.players.values()].filter(p => !(p.flags & FLAG.DEAD) && p.team !== S.myTeam).length,
      ...(S.testOut && nowMs() - S.testAt < 12000 ? ['', ...S.testOut] : []),
      ...(CFG.debug ? ['err ' + (S.err || '-')] : [])
    ].join('\n');
  }

  // ---------------------------------------------------------------- menu
  function buildPanel() {
    const el = document.createElement('div');
    el.style.cssText = `position:fixed;right:14px;top:14px;width:238px;z-index:2147483002;display:none;
      background:${COL.back};backdrop-filter:blur(8px);border:1px solid rgba(126,240,192,.35);border-radius:10px;
      padding:10px;max-height:78vh;overflow:auto;font:600 11px/1.5 ui-monospace,monospace;color:${COL.text};box-shadow:0 10px 30px rgba(0,0,0,.5);`;
    const head = document.createElement('div');
    head.textContent = 'DURNITI · v1.4';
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
      r.appendChild(i); el.appendChild(r);
    };
    const sep = t => {
      const s = document.createElement('div');
      s.textContent = t;
      s.style.cssText = 'margin:8px 0 3px;color:#7ef0c0;opacity:.75;font-size:10px;letter-spacing:.1em;';
      el.appendChild(s);
    };
    sep('ESP');
    row('enabled', 'esp'); row('boxes', 'box'); row('health', 'health');
    row('labels', 'name'); row('distance', 'dist'); row('head dot', 'head');
    row('tracers', 'line'); row('show mates', 'espMates'); row('bots', 'espBots');
    row('bone head', 'boneAim'); row('humanize', 'humanize'); row('auto disarm', 'autoDisarm');
    row('profile auto', 'profileAuto');
    row('react ms', { k: 'reactMs', min: 0, max: 300, step: 10 }, 'range');
    row('turn cap', { k: 'turnCap', min: 2, max: 60, step: 1 }, 'range');
    row('miss %', { k: 'missPct', min: 0, max: 60, step: 1 }, 'range');
    row('radar', 'radar'); row('hp number', 'hpNum'); row('skeleton', 'skeleton');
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
    row('FOV deg', { k: 'aimFov', min: 2, max: 120, step: 1 }, 'range');
    row('max offset', { k: 'maxOffset', min: 5, max: 180, step: 5 }, 'range');
    row('lead ms', { k: 'leadMs', min: 0, max: 350, step: 10 }, 'range');
    row('jitter deg', { k: 'jitter', min: 0, max: 2, step: 0.02 }, 'range');
    row('smooth', { k: 'smooth', min: 0.1, max: 1, step: 0.05 }, 'range');
    row('recoil comp', 'recoilComp');
    row('aim bots', 'aimBots');
    sep('VIEW');
    row('exact camera', 'camHook'); row('hud', 'hud'); row('debug', 'debug');
    row('flicker ms', { k: 'espFlicker', min: 0, max: 2000, step: 100 }, 'range');
    row('hide panel ms', { k: 'panelAutoHide', min: 0, max: 60000, step: 5000 }, 'range');
    row('mask sources', 'mask');
    row('master', 'master');
    {
      const b = document.createElement('button');
      b.textContent = 'run self-test';
      b.style.cssText = 'width:100%;margin-top:8px;padding:7px;border-radius:7px;border:1px solid rgba(126,240,192,.5);' +
        'background:rgba(126,240,192,.12);color:#7ef0c0;font:700 11px ui-monospace,monospace;cursor:pointer;';
      b.onclick = () => selfTest();
      el.appendChild(b);
    }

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
  (function boot() {
    const start = () => { if (document.getElementById('root') || document.body) mount(); else setTimeout(start, 200); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  })();

  window.DURNITI = { CFG, S, save, onOutbound, onInbound, project, viewBasis, computeAim, resolveSelf, ingestSnap, selfTest, boneTarget, rigOf, guardTick, espVisible, guardTrip, guardPanic, profile };
})();
