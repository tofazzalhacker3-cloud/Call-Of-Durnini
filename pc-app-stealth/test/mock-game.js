// Minimal fake of what the real game exposes, matching exactly the shapes the
// payload reads (unminified, readable version of the decoded payload logic):
//   - a THREE-like scene:  { isScene, children:[camera, ...mirrorGroups], updateMatrixWorld }
//   - a THREE-like camera: { isPerspectiveCamera, far, near, position, quaternion,
//                            rotation:{set}, projectionMatrix:{elements:Float32Array(16)} }
//   - a presence Map whose values look like { pid, team, x, y, z, hp, flags,
//     yaw, speed, name, weapon, ch:{ g:{position,parent}, mateTag, __gameVisible } }
// The payload never receives the scene directly — it snoops it through the
// (patched) WeakMap.get(scene) / Map.get(presenceMapEntry) calls the game makes,
// which is why this mock "pokes" those two mapps like the game would.
'use strict';

function perspective(fovDeg, aspect, near, far) {
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0
  ]);
}

function makeGame(realm) {
  const MapC = (realm && realm.Map) || Map;
  const WeakMapC = (realm && realm.WeakMap) || WeakMap;
  const camera = {
    isPerspectiveCamera: true,
    far: 1000, near: 0.1,
    position: { x: 0, y: 1.6, z: 0 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    rotation: {
      x: 0, y: 0, z: 0,
      set(x, y, z) { this.x = x; this.y = y; this.z = z; }
    },
    projectionMatrix: { elements: perspective(75, 16 / 9, 0.1, 1000) },
    parent: null
  };
  camera.parent = null;

  const mirror = {
    type: 'Group', visible: true, name: 'mirror', children: [],
    position: { x: 3, y: 0, z: -4 },
    traverse() {}
  };

  const scene = {
    isScene: true,
    children: [camera, mirror],
    updateMatrixWorld() {}
  };

  function makeEnemy(pid, x, y, z, opts) {
    opts = opts || {};
    const g = { position: { x, y, z }, parent: null };
    const ch = { g, weapon: opts.weapon || 'ar', __gameVisible: true };
    const entry = {
      pid, team: opts.team == null ? 2 : opts.team,
      x, y, z,
      hp: opts.hp == null ? 85 : opts.hp,
      flags: opts.flags || 0,
      yaw: 0, speed: 0,
      name: opts.name || 'BOT_' + pid,
      weapon: 0,
      ch
    };
    return entry;
  }

  const presences = new MapC();
  presences.set('p1', makeEnemy('p1', 0.6, 0, -11, { name: 'RAKIB' }));
  presences.set('p2', makeEnemy('p2', -4, 0, -22, { name: 'TANVIR', hp: 40, flags: 2 }));
  presences.set('p3', makeEnemy('p3', 9, 0, -30, { name: 'ME', team: 0 })); // teammate

  // How the payload learns about the scene/presences: it wrapped the native
  // WeakMap.get / Map.get. A single .get() with the scene / presence map makes
  // it remember them (see i() and a() in the decoded payload).
  const sceneKeyMap = new WeakMapC();
  const presenceKeyMap = new MapC();

  return {
    camera, scene, presences, entry: makeEnemy('pX', 0.2, 0, -8),
    poke() {
      sceneKeyMap.get(scene);        // -> payload i(scene): remembers scene + camera
      presenceKeyMap.set('root', { placeholder: true });
      presenceKeyMap.set('presence', presences); // values become visible via Map.values()
      // the payload reads Map.get() results: hand it the presences map itself
      // wrapped as the "u" value (it checks 'pid' in t etc. on returned values)
    },
    // direct, explicit handshake that matches the payload's a(map, value) path:
    // the game's render loop calls presenceMap.get(pid) once -> the payload's
    // patched Map.get sees the entry ({pid,team,ch,flags,x,...}) and remembers
    // the map itself as the presence store.
    handshake() {
      presences.get('p1');
    }
  };
}

module.exports = { makeGame };
