// harness: node test for durniti-core.js (no browser)
const fs = require('fs');

function fakeEl() {
  const o = {
    style: new Proxy({}, { get: () => '', set: () => true }),
    children: [], dataset: {},
    appendChild(c) { this.children.push(c); return c; },
    addEventListener() {}, removeEventListener() {},
    getContext() { return ctx2d; },
    querySelector() { return fakeEl(); },
    classList: { add() {}, remove() {}, contains() { return false; } },
    closest() { return null; }, setAttribute() {}, getBoundingClientRect() { return { width: 100, height: 100, left: 0, top: 0 }; },
  };
  o.appendChild = o.appendChild.bind(o);
  return o;
}
const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}) });

global.window = global;
global.document = {
  readyState: 'complete', body: fakeEl(), documentElement: fakeEl(),
  getElementById: () => null, createElement: () => fakeEl(),
  addEventListener() {}, hidden: false, querySelectorAll: () => [],
};
global.requestAnimationFrame = () => 0;
global.performance = { now: () => Date.now(), getEntriesByType: () => [] };
global.localStorage = { getItem: () => null, setItem: () => {} };
global.addEventListener = () => {};
global.removeEventListener = () => {};
global.navigator = { maxTouchPoints: 0, userAgent: 'node' };
global.devicePixelRatio = 1;
global.innerWidth = 1920; global.innerHeight = 1080;

const sent = [];
class WS { constructor() {} addEventListener(e, f) { if (e === 'message') this._msg = f; } send(d) { sent.push(d); } }
WS.prototype.send = function (d) { sent.push(d); };
global.WebSocket = WS;

const code = fs.readFileSync(__dirname + '/durniti-core.js', 'utf8');
eval(code);
const D = window.DURNITI;
const { CFG, S, onOutbound, onInbound } = D;
CFG.aimFov = 90; CFG.smooth = 1; CFG.jitter = 0; CFG.missChance = 0; CFG.maxOffset = 180; CFG.aimKeyMode='fire';

// --- world: me at origin facing -Z (yaw 0), enemy 12 m ahead, standing
const snap = (enemyZ, flags) => ({
  t: 10, ph: 'playing', me: { tm: 0, vx: 0, vz: 0 },
  p: [
    [7, 0, 0, 0, 0, 0, 100, 1, 0, 0, 0, 0, 0, 0, -1],          // me
    [9, 0.6, 0, enemyZ, 0, 30, 100, flags, 0, 0, 1, 0, 1, 0, 0] // enemy team 1
  ], n: [], ev: []
});
onInbound('42' + JSON.stringify(['s', snap(-12, 1)]));
console.log('myPid', S.myPid, 'myTeam', S.myTeam, 'players', [...S.players.keys()], 'me', S.me && [S.me.x, S.me.y, S.me.z]);

// --- fire act: client sends a wild aim, engine should redirect to the head
const before = { yaw: 0.05, pitch: -0.02 };
const act = ['act', ['f', 0, false, before.yaw, before.pitch, 41]];
const out = JSON.parse(onOutbound('42' + JSON.stringify(act)).slice(2));
const got = out[1];
console.log('fire rewrite', before, '->', { yaw: got[3], pitch: got[4] });

// expected: yaw ~ atan2(-0.6, 12) = -0.05 rad ; pitch ~ asin((1.55-1.55)/dist) = 0
const expectYaw = Math.atan2(-(0.6 - 0), -( -12 - 0));
console.log('expected yaw', expectYaw.toFixed(4));

// --- crosstory: enemy behind me at +Z, yaw should be ~PI
onInbound('42' + JSON.stringify(['s', snap(12, 1)]));
const out2 = JSON.parse(onOutbound('42' + JSON.stringify(['act', ['f', 0, false, 0, 0, 42]])).slice(2));
console.log('behind-me yaw', out2[1][3], 'expected ~', Math.PI.toFixed(4));

// --- crouched enemy: head centre drops to 1.00
onInbound('42' + JSON.stringify(['s', snap(-12, 2)]));
const out3 = JSON.parse(onOutbound('42' + JSON.stringify(['act', ['f', 0, false, 0, 0, 43]])).slice(2));
console.log('crouch pitch', out3[1][4], 'expected', Math.asin((1.0 - 1.55) / Math.hypot(0.6, 12)).toFixed(4));

// --- movement preservation in wire mode
CFG.aimKeyMode = 'always';
onInbound('42' + JSON.stringify(['s', snap(-12, 1)]));
const inmsg = ['in', [9, 0.7, 1.0, 0.35, -0.02, 1]];
const outi = JSON.parse(onOutbound('42' + JSON.stringify(inmsg)).slice(2));
const p = outi[1];
const d0 = -Math.sin(0.35) * 1.0 + Math.cos(0.35) * 0.7, f0 = -Math.cos(0.35) * 1.0 - Math.sin(0.35) * 0.7;
const d1 = -Math.sin(p[3]) * p[2] + Math.cos(p[3]) * p[1], f1 = -Math.cos(p[3]) * p[2] - Math.sin(p[3]) * p[1];
console.log('move dir before', d0.toFixed(3), f0.toFixed(3), ' after', d1.toFixed(3), f1.toFixed(3));

// --- recoil learning: 40 shots with a 0.006 rad upward server bias at index 0
let total = 0;
for (let i = 0; i < 40; i++) {
  onInbound('42' + JSON.stringify(['s', Object.assign(snap(-12, 1), { ev: [] })]));
  const a = JSON.parse(onOutbound('42' + JSON.stringify(['act', ['f', 0, false, 0, 0, 100 + i]])).slice(2))[1];
  const yaw = a[3], pitch = a[4];
  // server adds recoil then traces to the head-sphere centre of the enemy
  const sp = pitch + 0.006, sy = yaw + 0.004;
  const dir = [-Math.sin(sy) * Math.cos(sp), Math.sin(sp), -Math.cos(sy) * Math.cos(sp)];
  const L = 12.0;
  const ev = [['tr', 1, 0 + dir[0] * L, 1.55 + dir[1] * L, 0 + dir[2] * L, 0]];
  onInbound('42' + JSON.stringify(['s', Object.assign(snap(-12, 1), { ev })]));
}
const tbl = S.recoil[0];
console.log('recoil learned idx0', tbl && tbl[0] && { y: +tbl[0].y.toFixed(4), p: +tbl[0].p.toFixed(4), n: tbl[0].n });
const out4 = JSON.parse(onOutbound('42' + JSON.stringify(['act', ['f', 0, false, 0, 0, 500]])).slice(2));
console.log('compensated pitch', out4[1][4], ' (should be ~ -0.006)');
