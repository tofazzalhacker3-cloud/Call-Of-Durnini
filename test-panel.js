// harness for panel/page-hook.js — feeds real wire frames into the hook and checks what comes out,
// including the telemetry contract that app-panel.js consumes.
const fs = require('fs');

/* ---------- minimal browser ---------- */
const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (k === 'measureText' ? () => ({ width: 60 }) : () => {})) });
function el() {
  return {
    style: {}, isConnected: true, parentNode: null, children: [], width: 0, height: 0,
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter(x => x !== c); return c; },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); this.isConnected = false; },
    addEventListener() {}, removeEventListener() {}, setAttribute() {},
    getContext() { return ctx2d; }, getBoundingClientRect() { return { width: 1920, height: 1080, left: 0, top: 0 }; },
    closest() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; },
    classList: { add() {}, remove() {}, contains() { return false; } }, get className() { return ''; }, set className(v) {},
  };
}
global.window = global;
const root = el();
global.document = {
  readyState: 'complete', hidden: false, fullscreenElement: null,
  body: root, documentElement: root, head: root,
  getElementById: id => (id === 'root' ? root : null),
  createElement: () => el(), querySelectorAll: () => [], addEventListener() {},
};
let CLOCK = 50000;
global.performance = { now: () => CLOCK, getEntriesByType: () => [] };
const tick = ms => { CLOCK += ms; };
global.requestAnimationFrame = cb => { rafQ.push(cb); return rafQ.length; };
const rafQ = [];
global.PerformanceObserver = class { constructor(cb) { this.cb = cb; } observe() {} disconnect() {} };
global.localStorage = { getItem: () => null, setItem() {} };
global.navigator = { maxTouchPoints: 0, userAgent: 'node', language: 'bn' };
global.devicePixelRatio = 2;
global.innerWidth = 1920; global.innerHeight = 1080;
global.setTimeout = (fn) => { return 0; };          // guard timers must not fire in the harness
global.setInterval = () => 0;
global.clearInterval = () => {};
const events = [];
global.dispatchEvent = e => { events.push(e); return true; };
global.addEventListener = () => {};
global.removeEventListener = () => {};
global.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = (o || {}).detail; } };

/* ---------- fake socket ---------- */
const sockets = [];
class WS {
  constructor() { this.listeners = {}; sockets.push(this); }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  send(d) { this.sent = d; }
  emit(type, data) { (this.listeners[type] || []).forEach(f => f({ data })); }
}
global.WebSocket = WS;

/* ---------- load the hook ---------- */
eval(fs.readFileSync(__dirname + '/panel/page-hook.js', 'utf8'));
const API = window.__durnitiApi;

/* ---------- assert ---------- */
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok   ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const near = (a, b, eps, m) => ok(Math.abs(a - b) <= eps, m + '  (' + a + ' vs ' + b + ')');

/* ---------- wire sim ---------- */
const frame = (ev, payload) => '42' + JSON.stringify([ev, payload]);
const pkt = (rows, me, ev) => ({ t: 1, ph: 'live', p: rows, n: [], ev: ev || [], me, rd: 0 });
const row = (pid, x, z, team, extra) => Object.assign([pid, x, 0, z, 0, 0, 100, 1, 0, 0, 0, 0, team, 0, 0], extra || {});
const sock = () => { const s = new WS(); s.send('42["hello",{}]'); return s; };

console.log('\n1. seam — the hook taps a socket without patching anything else');
const s = sock();
ok(s.listeners.message && s.listeners.message.length === 1, 'message listener attached on first send');
ok(WebSocket.prototype.send.toString().indexOf('[native code]') > 0, 'patched native stringifies as [native code]');

console.log('\n2. room event carries self pid + roster names + team');
s.emit('message', frame('room', { code: 'ABCD', mode: 'casual', map: 'rangpur', roster: [{ pid: 5, name: 'Rakib' }, { pid: 9, name: 'Hasan' }], you: 5 }));
tick(16);
ok(API.W.you === 5, 'self pid from room.you -> ' + API.W.you);
ok(API.W.names.get(9) === 'Hasan', 'roster name cached for pid 9');

console.log('\n3. snapshot parse — rows, teams, own row excluded from targets');
s.emit('message', frame('s', pkt([
  row(5, 0, 0, 0, { 4: 0.02, 5: -0.02 }),          // me, team 0
  row(7, 2, -10, 0),                               // team mate
  row(9, 0.6, -12, 1),                             // enemy, straight ahead
  row(10, -3, 40, 1),                              // enemy, behind
], { tm: 0, hp: 100, mhp: 100, am: [30, 0, 0], as: 0 })));
ok(API.W.snapN === 1, 'snapshot counted');
ok(API.W.team === 0, 'team from me.tm -> ' + API.W.team);
ok(API.W.rows.size === 4, 'four rows parsed');
const en = API.enemies();
ok(en.length === 2, 'two enemies after the team filter (' + en.map(e => e.pid).join(',') + ')');
ok(en.find(e => e.pid === 9).name === 'Hasan', 'name resolved on the enemy list');

console.log('\n4. projection — fallback camera from the snapshot itself');
const vb = API.viewBasis();
ok(vb.exact === false, 'no three.js chunk in node, so the fallback basis is used');
const p9 = API.enemies().find(e => e.pid === 9);
const ap = API.S && p9;
ok(ap.hy > 1.4 && ap.hy < 1.9, 'aim point sits in the skull (' + ap.hy.toFixed(2) + ' m)');

console.log('\n5. aim rewrite — fire packet snapped onto the enemy in front');
API.S.settings.aim = true; API.S.settings.aimSmooth = 1; API.S.settings.aimFov = 400; API.S.settings.fireRange = 90;
API.S.settings.aimOnFire = true;
const out1 = JSON.parse(API.send(['act', ['f', 0, false, 0, 0, 11]]).slice(2))[1];
const wantYaw = Math.atan2(-(0.6 - 0), -(-12 - 0));
near(out1[3], wantYaw, 2e-3, 'fire yaw snapped to the head (expected ' + wantYaw.toFixed(4) + ')');
ok(Math.abs(out1[4]) > 0.001 && Math.abs(out1[4]) < 0.05, 'fire pitch lifted to the skull (' + out1[4].toFixed(4) + ')');
ok(API.S.stats.locks === 1, 'lock counter moved');

console.log('\n6. no aim when the target is out of the pixel fov');
API.S.settings.aimFov = 10;
const out2 = JSON.parse(API.send(['act', ['f', 0, false, 0.7, 0.2, 12]]).slice(2))[1];
ok(Math.abs(out2[3] - 0.7) < 1e-6, 'packet left untouched outside the cone');

console.log('\n7. in-packets keep the movement vector when pre-aiming is on');
API.S.settings.aimOnFire = false; API.S.settings.aimFov = 400;
const inRes = JSON.parse(API.send(['in', [1, 0.7, 1.01, 0.02, -0.02, 0]]).slice(2))[1];
const mz = 1.01, mx = 0.7, y0 = 0.02;
const d = -Math.sin(y0) * mz + Math.cos(y0) * mx, f = -Math.cos(y0) * mz - Math.sin(y0) * mx;
const y1 = inRes[3];
near(inRes[1], Math.cos(y1) * d - Math.sin(y1) * f, 2e-3, 'mx reprojected into world space');
near(inRes[2], -(Math.sin(y1) * d + Math.cos(y1) * f), 2e-3, 'mz reprojected into world space');
API.S.settings.aimOnFire = true;

console.log('\n8. recoil learning from a trace endpoint');
API.S.recoil = {};
for (let i = 0; i < 6; i++) {
  API.S.lastShotAt = 0; API.S.shotIdx = 0;
  const a = JSON.parse(API.send(['act', ['f', 0, false, 0, 0, 100 + i]]).slice(2))[1];
  const sp = a[4] + 0.006, sy = a[3] + 0.004;
  const dir = [-Math.sin(sy) * Math.cos(sp), Math.sin(sp), -Math.cos(sy) * Math.cos(sp)];
  const me = API.W.rows.get(5);
  s.emit('message', frame('s', pkt([
    row(5, me.x, me.z, 0, { 4: 0.02, 5: -0.02 }),
    row(9, 0.6, -12, 1),
  ], { tm: 0, hp: 100, mhp: 100, am: [30], as: 0 }, [['tr', 5, dir[0] * 12, 1.55 + dir[1] * 12, dir[2] * 12, 0]])));
  tick(20);
}
const cell = API.S.recoil[0] && API.S.recoil[0][0];
ok(!!cell && cell.n >= 4, 'recoil cell learned (' + (cell && cell.n) + ' samples)');
near(cell.p, 0.006, 0.002, 'learned pitch recoil');
near(cell.y, 0.004, 0.002, 'learned yaw recoil');

console.log('\n9. hit inference from hp deltas on a locked target');
const hits0 = API.S.stats.hits;
s.emit('message', frame('s', pkt([row(5, 0, 0, 0, { 4: 0.02, 5: -0.02 }), row(9, 0.6, -12, 1, { 6: 60 })], { tm: 0, hp: 100, mhp: 100, am: [30] })));
tick(16);
ok(API.S.stats.hits > hits0, 'hit counted when a locked enemy lost hp');

console.log('\n10. guard — a dguard frame kills the aim on that frame');
API.settings = null;
API.S.settings.aim = true;
API.guardTrip('dguard', { k: 'x1' });
ok(API.S.guard === 'x1', 'flag recorded');
ok(API.S.settings.aim === false, 'aim disabled immediately');
const out3 = JSON.parse(API.send(['act', ['f', 0, false, 0.4, 0.1, 13]]).slice(2))[1];
ok(Math.abs(out3[3] - 0.4) < 1e-6, 'no rewrite after the flag');

console.log('\n11. telemetry contract the panel reads');
events.length = 0;
API.post();
const tel = events.find(e => e.type === 'durniti-telemetry');
ok(!!tel, 'telemetry event dispatched');
for (const k of ['snapReady', 'camReady', 'snapCount', 'enemies', 'source', 'hp', 'mhp', 'ammo', 'serverAmmo', 'hits', 'heads', 'shots', 'overlayOn', 'draws', 'frames', 'team', 'firing', 'locked']) {
  ok(k in tel.detail, 'telemetry has ' + k + ' = ' + JSON.stringify(tel.detail[k]));
}
ok(tel.detail.snapReady === true, 'panel will light the dot (snapReady)');
const sample = events.find(e => e.type === 'durniti-enemy-sample');
ok(!!sample && Array.isArray(sample.detail), 'enemy sample event carries ' + (sample && sample.detail.length) + ' contacts');

console.log('\n12. self-test surface');
const st = API.selfTest();
ok(st.some(l => l.startsWith('PASS')), 'selfTest returns lines');
console.log('       ' + st.join('\n       '));

console.log('\n----------------------------------------');
console.log(fail === 0 ? 'ALL ' + pass + ' CHECKS PASSED' : pass + ' passed, ' + fail + ' FAILED');
process.exit(fail === 0 ? 0 : 1);
