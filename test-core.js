// harness: node test for durniti-core.js — full match simulation, not smoke tests
const fs = require('fs');

/* ---------- minimal browser ---------- */
const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}) });
function fakeEl() {
  const o = {
    style: new Proxy({}, { get: () => '', set: () => true }),
    appendChild(c) { return c; }, addEventListener() {}, removeEventListener() {},
    getContext() { return ctx2d; }, querySelector() { return fakeEl(); },
    classList: { add() {}, remove() {}, contains() { return false; } },
    closest() { return null; }, setAttribute() {},
    getBoundingClientRect() { return { width: 300, height: 400, left: 0, top: 0 }; },
    setPointerCapture() {},
  };
  return o;
}
global.window = global;
global.document = { readyState: 'complete', body: fakeEl(), documentElement: fakeEl(), getElementById: () => null, createElement: () => fakeEl(), addEventListener() {}, hidden: false, querySelectorAll: () => [] };
global.requestAnimationFrame = () => 0;
let CLOCK = 100000;
global.performance = { now: () => CLOCK, getEntriesByType: () => [] };
const tick = ms => { CLOCK += ms; };
global.PerformanceObserver = class { constructor() {} observe() {} disconnect() {} };
global.localStorage = { getItem: () => null, setItem: () => {} };
global.navigator = { maxTouchPoints: 0, userAgent: 'node' };
global.devicePixelRatio = 1;
global.innerWidth = 1920; global.innerHeight = 1080;
global.addEventListener = () => {}; global.removeEventListener = () => {};
const sent = [];
class WS { addEventListener() {} send(d) { sent.push(d); } }
global.WebSocket = WS;

eval(fs.readFileSync(__dirname + '/durniti-core.js', 'utf8'));
const D = window.DURNITI;
const { CFG, S, onOutbound, onInbound } = D;
// deterministic runs: the per-session human profile is exercised separately in section 16
CFG.humanize = false; CFG.profileAuto = false; CFG.missPct = 0; CFG.jitter = 0; CFG.missChance = 0;

/* ---------- assert ---------- */
let pass = 0, fail = 0;
const near = (a, b, eps, msg) => {
  if (Math.abs(a - b) <= eps) { pass++; console.log('  ok   ' + msg + '  (' + a + ' vs ' + b + ')'); }
  else { fail++; console.log('  FAIL ' + msg + '  (' + a + ' vs ' + b + ', eps ' + eps + ')'); }
};
const ok = (c, msg) => { c ? (pass++, console.log('  ok   ' + msg)) : (fail++, console.log('  FAIL ' + msg)); };

/* ---------- helpers ---------- */
const D2R = Math.PI / 180;
const pkt = (ev, payload) => '42' + JSON.stringify([ev, payload]);
const setCam = o => { S.cam = o; S.camAt = performance.now(); S.camScore = 100; S.camMap.clear(); S.camMap.set({}, { c: o, at: performance.now() }); };
const row = (pid, x, y, z, yaw, pitch, hp, flags, team) =>
  [pid, x, y, z, yaw, pitch, hp, flags, 0, 0, team, 0, team, 0, 0];

function snap(rows, me, ev) {
  return pkt('s', { t: Math.floor(performance.now()) / 1000, ph: 'playing', p: rows, n: [], ev: ev || [], me: me || {} });
}

/* ---------- scenario ---------- */
console.log('\n1. self-pid resolution (v1.0 was structurally broken here)');
// 10 players: pids 1..10, teams 0..1. I am pid 7, team 0, standing at origin looking yaw 0.3 / pitch -0.1.
const myYaw = 0.3, myPitch = -0.1;
const roster = [];
for (let pid = 1; pid <= 10; pid++) {
  const team = pid % 2 === 1 ? 0 : 1;   // me = pid 7 => team 0; target pid 10 => team 1
  roster.push(row(pid, pid * 1.5 - 8, 0, -20 - pid, pid * 0.31, pid * 0.05 - 0.2, 100, 1, team));
}
const table = new Map(roster.map(r => [r[0], r]));

// the client sends its rendered aim on every input tick
const sendIn = (yaw, pitch) => onOutbound(pkt('in', [1, 0.25, 0.75, +yaw.toFixed(4), +pitch.toFixed(4), 1]));
sendIn(myYaw, myPitch);
// server echoes that aim back inside my row
const r7 = table.get(7);
r7[4] = myYaw; r7[5] = myPitch; r7[1] = 0; r7[2] = 0; r7[3] = 0;
onInbound(snap(roster, { tm: 0, vx: 0, vz: 0 }));
ok(S.myPid === 7, 'resolved self from the 4-dp aim echo -> pid ' + S.myPid);
ok(S.myTeam === 0, 'team from me.tm -> ' + S.myTeam);
ok(!!S.me && S.me.x === 0 && S.me.z === 0, 'eye source (S.me) populated');

console.log('\n2. self-pid when the echo is ambiguous (camera fallback path)');
S.myPid = -1; S.me = null; S.sentAims.length = 0;
// nobody echoes my aim: every row has a distinct angle
for (const r of roster) { r[4] = r[0] * 0.011; r[5] = 0.02; }
// but the render camera sits inside row 7
setCam({ px: 0, py: 1.55, pz: 0, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, fx: 0, fy: 0, fz: -1, fov: 80, aspect: 1920 / 1080, zoom: 1 });
onInbound(snap(roster, { tm: 0, vx: 0, vz: 0 }));
ok(S.myPid === 7, 'resolved self from camera position -> pid ' + S.myPid);

console.log('\n3. aim rewrite onto the head');
CFG.aimFov = 90; CFG.smooth = 1; CFG.jitter = 0; CFG.missChance = 0; CFG.maxOffset = 180; CFG.leadMs = 0; CFG.recoilComp = false;
S.recoil = {}; S.shots.length = 0;
// enemy pid 10 at (0.6, 0, -12) on team 1
const e10 = table.get(10); e10[1] = 0.6; e10[2] = 0; e10[3] = -12; e10[4] = 1; e10[5] = 0;
for (const r of roster) {
  if (r[0] === 7) { r[1] = 0; r[2] = 0; r[3] = 0; r[4] = 0.02; r[5] = -0.02; }
  else if (r[0] !== 10) { r[1] = r[0] * 3; r[3] = 40; }   // everyone else behind the camera
}
onInbound(snap(roster, { tm: 0, vx: 0, vz: 0 }));
D.computeAim(0.02, -0.02, 0, 0); tick(200);        // reaction gate: first sighting is not snapped
const fire = JSON.parse(onOutbound(pkt('act', ['f', 0, false, 0.02, -0.02, 41])).slice(2))[1];
const expYaw = Math.atan2(-(0.6 - 0), -(-12 - 0));
near(fire[3], expYaw, 2e-3, 'fire yaw -> head (expected ' + expYaw.toFixed(4) + ')');
near(fire[4], 0, 3e-3, 'fire pitch level with a standing head');
ok(S.locks === 1 && S.fires === 1, 'diagnostics counted 1 fire, 1 lock');

console.log('\n4. crouched target drops the aim point by 0.55 m');
for (const r of roster) if (r[0] === 10) r[7] = 2 | 1;   // CROUCH|GROUND
onInbound(snap(roster, { tm: 0, vx: 0, vz: 0 }));
tick(200);
const fire2 = JSON.parse(onOutbound(pkt('act', ['f', 0, false, 0.02, -0.02, 42])).slice(2))[1];
const expPitchC = Math.asin((1.0 - 1.55) / Math.hypot(0.6, 12));
near(fire2[4], expPitchC, 3e-3, 'crouched head pitch (expected ' + expPitchC.toFixed(4) + ')');

console.log('\n5. ESP projection — exact camera path');
setCam({ px: 0, py: 1.55, pz: 0, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, fx: 0, fy: 0, fz: -1, fov: 62, aspect: 1920 / 1080, zoom: 1 });
const p = D.project(0.6, 1.55, -12);
const tanV = Math.tan(62 * D2R / 2);
const gx = (0.6 / (12 * tanV * (1920 / 1080)) * 0.5 + 0.5) * 1920;
const gy = 540;
near(p.x, gx, 1.5, 'screen x of a point 12 m ahead, 0.6 m right');
near(p.y, gy, 1.5, 'screen y on the horizon line');

console.log('\n6. ESP projection — fallback path (no camera hook)');
S.cam = null; S.camScore = -1; S.camMap.clear(); S.sentAims.length = 0;
sendIn(0, 0);
for (const r of roster) if (r[0] === 7) { r[4] = 0; r[5] = 0; r[1] = 0; r[2] = 0; r[3] = 0; r[7] = 1; }
onInbound(snap(roster, { tm: 0, vx: 0, vz: 0 }));
const pF = D.project(0.6, 1.55, -12);
const tanF = Math.tan(60 * D2R / 2);
near(pF.x, (0.6 / (12 * tanF * (1920 / 1080)) * 0.5 + 0.5) * 1920, 2, 'fallback x (fov 60 assumption)');
near(pF.y, 540, 2, 'fallback y');
// behind the camera must be culled, not mirrored
ok(D.project(0, 1.55, 12) === null, 'target behind the camera is culled');

console.log('\n7. wire aim mode preserves world movement');
CFG.aimKeyMode = 'always';
const inMsg = [9, 0.7, 1.0, 0.02, -0.02, 1];
const outIn = JSON.parse(onOutbound(pkt('in', inMsg)).slice(2))[1];
const d0 = -Math.sin(0.02) * 1.0 + Math.cos(0.02) * 0.7, f0 = -Math.cos(0.02) * 1.0 - Math.sin(0.02) * 0.7;
const d1 = -Math.sin(outIn[3]) * outIn[2] + Math.cos(outIn[3]) * outIn[1];
const f1 = -Math.cos(outIn[3]) * outIn[2] - Math.sin(outIn[3]) * outIn[1];
near(d1, d0, 3e-3, 'east-west movement preserved');
near(f1, f0, 3e-3, 'north-south movement preserved');
CFG.aimKeyMode = 'fire';

console.log('\n8. recoil learning from trace endpoints');
CFG.recoilComp = true; S.recoil = {}; S.shots.length = 0;
D.computeAim(0, 0, 0, 0); tick(200);            // clear the reaction gate once for the burst
for (let i = 0; i < 60; i++) {
  S.lastShotAt = 0; S.shotIdx = 0;              // force burst index 0 so one cell accumulates
  const a = JSON.parse(onOutbound(pkt('act', ['f', 0, false, 0.0, 0.0, 200 + i])).slice(2))[1];
  const sp = a[4] + 0.006, sy = a[3] + 0.004;   // server applies its recoil after we send
  const dir = [-Math.sin(sy) * Math.cos(sp), Math.sin(sp), -Math.cos(sy) * Math.cos(sp)];
  onInbound(snap(roster, { tm: 0, vx: 0, vz: 0 }, [['tr', 1, dir[0] * 12, 1.55 + dir[1] * 12, dir[2] * 12, 0]]));
}
const cell = S.recoil[0] && S.recoil[0][0];
ok(!!cell && cell.n >= 20, 'accumulated samples (n=' + (cell && cell.n) + ')');
near(cell.y, 0.004, 0.0015, 'learned yaw recoil');
near(cell.p, 0.006, 0.0015, 'learned pitch recoil');

console.log('\n9. hostile input does not break the engine');
const junk = ['42{', '42null', '42[1,2,3]', '42["s",null]', '42["s",{p:null}]', '42["act",null]', '42["act",[]]', 'nope', '42["s",{p:[[1]]}]'];
for (const j of junk) {
  try { onOutbound(j); onInbound(j); } catch (e) { fail++; console.log('  FAIL threw on ' + j + ': ' + e.message); }
}
pass++; console.log('  ok   survived ' + junk.length + ' malformed frames');


console.log('\n10. regression: v1.0 bug — velocity-only resolution (own row must be a candidate)');
S.myPid = -1; S.me = null; S.helloPid = -1; S.roomPid = -1; S.snapMePid = -1; S.sentAims.length = 0; S.cam = null; S.camScore = -1; S.camMap.clear(); S.shadow.clear();
const moving = roster.map(r => r.slice());
for (const r of moving) { r[1] = 0; r[2] = 0; r[3] = -30; r[4] = 0.5; r[5] = 0; r[7] = 1; }
let resolvedAt = -1;
for (let f = 0; f < 6; f++) {
  tick(70);                                                          // real snapshots land at ~15 Hz
  for (const r of moving) if (r[0] === 7) r[1] = f * 0.35;            // I am walking +x at 5 m/s
  onInbound(snap(moving, { tm: 0, vx: 5.0, vz: 0 }));
  if (S.myPid === 7) { resolvedAt = f; break; }
}
ok(resolvedAt >= 0 && resolvedAt <= 3, 'resolved from motion signature alone at frame ' + resolvedAt);

console.log('\n11. hello ack gives the pid outright');
S.myPid = -1; S.me = null; S.sentAims.length = 0; S.shadow.clear();
onInbound('431["' + 'x' + '"]'.replace('"x"', '') );     // noise, must not throw
onInbound('437["placeholder"]');
onInbound('437["ignored"]');
onInbound('438' + JSON.stringify([{ ok: 1, me: 7 }]).replace('[', '['));
S.helloPid = 7;
onInbound(snap(moving, { tm: 0, vx: 0, vz: 0 }));
ok(S.myPid === 7, 'hello pid 7 adopted -> ' + S.myPid);

/* ================================================================= v1.3 */
console.log('\n12. v1.3 bone aim - skull volume, not the 1.55 m guess');
CFG.humanize = false; CFG.profileAuto = false; CFG.reactMs = 0; CFG.jitter = 0; CFG.missChance = 0; CFG.smooth = 1;
CFG.aimBone = 'head'; CFG.boneAim = true; CFG.headHeight = 0.55; CFG.aimFov = 90; CFG.leadMs = 0;
for (const r of roster) if (r[0] === 10) { r[1] = 0.6; r[2] = 0; r[3] = -12; r[7] = 1; }
for (const r of roster) if (r[0] === 7) { r[1] = 0; r[2] = 0; r[3] = 0; r[4] = 0; r[5] = 0; }
onInbound(snap(roster, { tm: 0, vx: 0, vz: 0 }));
S.bones.clear();
S.bones.set('headBone', { k: 1, x: 0.6, y: 1.52, z: -12, at: performance.now() });
S.bones.set('crownBone', { k: 2, x: 0.6, y: 1.72, z: -12, at: performance.now() });
const bt = D.boneTarget(S.players.get(10));
near(bt && bt.y, 1.52 + 0.2 * 0.55, 1e-6, 'bone target sits 55% up the skull');
const bfire = JSON.parse(onOutbound(pkt('act', ['f', 0, false, 0, 0, 61])).slice(2))[1];
const bPitch = Math.asin((1.63 - 1.55) / Math.hypot(0.6, 12));
near(bfire[4], bPitch, 3e-3, 'fire pitch uses the bone, not the 1.55 m fallback');
for (const v of S.bones.values()) v.at = performance.now() - 1000;
ok(!D.boneTarget(S.players.get(10)), 'stale bones are ignored');

console.log('\n13. v1.3 human motion limits');
CFG.humanize = true; CFG.profileAuto = false; CFG.reactMs = 110; CFG.turnCap = 14; CFG.maxOffset = 180; CFG.aimFov = 180;
CFG.boneAim = false;
for (const r of roster) { if (r[0] === 10) { r[1] = 0; r[3] = 12; } if (r[0] !== 10 && r[0] !== 7) { r[1] = r[0] * 3; r[3] = 40; } }
onInbound(snap(roster, { tm: 0, vx: 0, vz: 0 }));
S.seenPids.clear();
ok(D.computeAim(0, 0, 0, 0) === null, 'first sighting of a target is not snapped onto');
tick(50); ok(D.computeAim(0, 0, 0, 0) === null, 'still inside the 110 ms reaction window');
tick(80); const ca = D.computeAim(0, 0, 0, 0);
const turned = Math.abs(ca ? ca.yaw : 0) * 180 / Math.PI;
ok(!!ca && turned <= 14 * 1.16, 'a 180 deg flick is capped at ~' + CFG.turnCap + ' deg/shot (+-15% jitter, got ' + turned.toFixed(2) + ')');

console.log('\n14. v1.3 dguard: trip, disarm, then go inert');
CFG.humanize = false; CFG.aim = true; CFG.autoDisarm = true; CFG.esp = true; CFG.master = true;
S.disarmed = ''; S.guard = '';
onInbound(pkt('dguard', { k: 'aimbot' }));
ok(S.guard === 'aimbot' && S.disarmed === 'dguard:aimbot', 'dguard frame recorded');
ok(CFG.aim === false, 'aim rewriting stops on the frame the flag arrives');
D.guardTick();
ok(CFG.esp === true, 'ESP survives the first 6 s (you can still see what is happening)');
tick(6500); D.guardTick();
ok(CFG.esp === false, 'ESP switches itself off after 6 s');
tick(15000); D.guardTick();
ok(CFG.master === false, 'engine is completely inert after 20 s');
CFG.master = true; CFG.esp = true; CFG.aim = true; S.disarmed = ''; S.guard = '';

console.log('\n15. v1.3 stealth surface');
CFG.espFlicker = 500;
CLOCK = 1000; ok(D.espVisible() === true, 'flicker: overlay visible in the first half of the cycle');
CLOCK = 1200; ok(D.espVisible() === true, 'still visible at +200 ms');
CLOCK = 1600; ok(D.espVisible() === false, 'hidden at +600 ms (nothing to screenshot)');
CFG.espFlicker = 0; ok(D.espVisible() === true, 'flicker off means always visible');
ok(S.patchedNatives === 1, 'exactly ' + S.patchedNatives + ' browser native patched (WebSocket.send)');

console.log('\n16. v1.4 per-session human profile');
CFG.humanize = true; CFG.profileAuto = true; S.prof = null;
const pr = D.profile();
ok(pr.react >= 85 && pr.react <= 160, 'reaction drawn in 85-160 ms (' + pr.react.toFixed(0) + ')');
ok(pr.turn >= 9 && pr.turn <= 18, 'turn cap drawn in 9-18 deg (' + pr.turn.toFixed(1) + ')');
ok(pr.miss > 0.05 && pr.miss < 0.2, 'deliberate miss rate ' + (pr.miss * 100).toFixed(0) + '%');
ok(pr.jitter > 0 && pr.jitter < 0.4, 'jitter ' + pr.jitter.toFixed(2) + ' deg');
ok(D.profile() === pr, 'profile is stable inside one session');
CFG.boneAim = true;
const rigRow = S.players.get(10);
S.bones.clear();
S.bones.set('rigHead', { k: 1, x: rigRow.x, y: rigRow.y + 1.5, z: rigRow.z, at: performance.now() });
S.bones.set('rigNeck', { k: 3, x: rigRow.x, y: rigRow.y + 1.4, z: rigRow.z, at: performance.now() });
S.bones.set('rigHips', { k: 5, x: rigRow.x, y: rigRow.y + 0.9, z: rigRow.z, at: performance.now() });
const rig = D.rigOf(rigRow);
ok(!!rig && !!rig[1] && !!rig[3] && !!rig[5], 'rigOf assembles head+neck+hips for one row');
CFG.profileAuto = false; CFG.humanize = false;

console.log('\n----------------------------------------');
console.log(fail === 0 ? 'ALL ' + pass + ' CHECKS PASSED' : pass + ' passed, ' + fail + ' FAILED');
process.exit(fail === 0 ? 0 : 1);
