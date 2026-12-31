# DURNITI — wire-layer mod

ESP + head-lock aim + self-learning no-recoil for `play.callofdurniti.com`.
Everything happens on the socket, not in the renderer and not in the input path.
Desktop userscript, Android userscript, and a WebView APK.

Files:

| file | what |
|---|---|
| `durniti.user.js` | paste into Tampermonkey. Desktop + Android browsers that take extensions |
| `durniti-core.js` | the engine (same code, no header) — used by the APK |
| `android/` | complete Gradle project, WebView host, inlines the engine into `<head>` |
| `.github/workflows/android.yml` | push → APK artifact, no local SDK needed |
| `test-core.js` | node harness: verifies aim math, movement preservation, recoil learning |
| `build.py` | rebuilds the userscript + syncs the Android asset |

---

## 0. v1.1 — what the phone screenshot exposed

Your run showed `self ?` and `cam fallback` on the HUD. Both were real, both are fixed:

| symptom | cause | fix |
|---|---|---|
| `pid ?` — no self, so no eye, so **aim never fired a single rewrite** (`wire 0`) | `guessSelf()` iterated `S.players`, which *never contains your own row* — the resolver's only candidate set excluded the answer. It could also clobber a good pid with `-1` on a one-frame dropout. | Full scored resolver: hello ack, **4-dp aim echo** (the server reflects the exact yaw/pitch you sent in `42["in",…]`), **camera-position match**, motion continuity, instantaneous-velocity signature from `me.vx/vz`. Any single one resolves it. A 3-frame dropout guard means a good pid is never thrown away. |
| `cam fallback` forever | `hookThree()` ran at `document-start` and asked `performance.getEntriesByType('resource')` for the three chunk — **the page hadn't fetched it yet**, so the array was empty and the hook returned silently. | `PerformanceObserver({buffered:true})` + polling fallback. Also validates the camera against the resolved self eye, so a viewmodel/secondary camera can't win. |
| boxes floating beside/behind people | projection ran on the stale snapshot echo with a hard-coded 60° fov, and box width was a guessed `0.42 × height`. | projection now prefers the real camera basis (fov + ADS zoom + aspect) and falls back to your **live `in` aim** (30–60 Hz, not the 15 Hz echo). Boxes are built geometrically: feet, head, and capsule half-width projected through the camera. |

### Diagnose it yourself in 5 seconds

Open the panel → **run self-test**. Six lines appear on the HUD for 12 s:

```
PASS socket tapped (snap 15Hz)
PASS snapshot parsed (10 players, 0 bots)
PASS self resolved (pid 42, team 1)
PASS camera: three (exact)
PASS target in 18° fov: #37 at 14.2m, off 6.3°
FAIL recoil table: not learned yet (fire a burst)
```

`FAIL` tells you exactly which layer is dead — no guessing from a screenshot. The standing HUD shows the same counters live: `fires` (fire packets intercepted), `locks` (rewrites that found a target), `tgts`, `snap`, `cam`.

If `fires` climbs but `locks` stays 0, the interception is fine and the problem is aim selection — widen `FOV deg`, raise `range m`, or check that `self` shows a pid.

---

## 0b. v1.2 — teammates hidden, three hook actually attached, live-verified in a headless browser

| change | detail |
|---|---|
| **teammates off the overlay** | `espMates` defaults to **off**. Your own team is never drawn — only enemies (and bots, if `bots` is on). Toggle `show mates` in the panel if you ever want them back. |
| **`camPath` was `fail:no PerspectiveCamera`** | the three chunk is *not* built from the standard names. Its export map is 122 minified aliases (`$`, `$t`, `A`, `At`, `O`, …) with `name` values like `is`, `sm`, `e`. `T.PerspectiveCamera` does not exist. Fixed by duck-typing: every export that owns `updateMatrixWorld` on its own prototype gets wrapped, and the camera is identified by `this.isPerspectiveCamera`. |
| **live proof of the camera path** | headless Chromium on the real site: `camPath: "three"`, `hookLog: ["bases=3 keys=122","patched is","patched sm","patched e"]`, `camCalls: 200442`, live `cam = {px:0, py:1.34, pz:5.3, fov:36, aspect:1.778}`. The hook is attached and firing every frame on the shipping build. |
| **dguard channel monitor** | every inbound event name is counted now (`S.events`), and `dguard` / `warn` frames are surfaced. The self-test prints `dguard channel: quiet`. If the server ever flags you, you see it in the HUD instead of a ban email. |

What that means in practice: on the menu and in the loading scene the projection is exact and driven by the game's own camera, not a 60° guess.

### 0b-1. the bug that actually broke the ESP on a real phone: unknown self-pid

On the live server the client never sends an input frame while the pointer is unlocked, so the
"echo" fingerprint that v1.1 used to find your own pid never arrived — `myPid` stayed `-1`, the
overlay had no `me`, and every box was drawn relative to the *wrong* reference. The server hands
the pid over directly in the room payload instead:

```
inbound  ["room", { code, mode, map, size, bots, solo, diff, phase, roster, you: <pid>, ... }]
         you: 5          -> my pid is 5, team from that roster row
```

`selfTest()` on the live server now reads `PASS self resolved (pid 5, team 0)` with 10 real
players streaming at ~17 Hz. `room.you` is tried first, then the hello ack, then the aim echo,
then camera containment, then velocity — in that order of confidence.

### 0b-2. verify it on your phone in ten seconds

Open the panel (the small **D** button). Two counters at the bottom are the proof:

| counter | means |
|---|---|
| `wire` | input/fire packets already rewritten by the aimbot. Fire one shot at a wall — it must go up by 1. |
| `locks` | shots where a real enemy was inside the 18° cone and got snapped. |
| `snap Hz` | snapshot rate from the server. If it is 0 you are not in a match yet. |
| `self` | your pid + team. Must not be `-1/-1`. |

Then `selfTest()` prints seven PASS/FAIL lines. Anything FAIL is a real fault, not a guess.

---

## 0c. v1.3 — merged with the panel build, plus a dguard module that is honest about its ceiling

Two things were asked for: fold the newest engine into the panel JS, and add a serious dguard bypass.

### what came in from the panel
| idea | how it landed here |
|---|---|
| **aim at the skull volume, not the 1.55 m guess** | the game renders every rig each frame, so `Object3D.prototype.updateMatrixWorld` already hands us `mixamorigHead` (jaw) and `mixamorigHeadTop` (crown) for free. `boneTarget()` interpolates between them (`headHeight`, default 0.55) and matches a bone pair to a snapshot row by 1.4 m horizontal proximity. No internals, no `remotes` Map, no `getObjectByName` walking. |
| pre-frame aim timing, radar, tracers | already in the packet layer (aim is written into the outgoing `act f`, which is *before* the host raycasts by definition) |

### what did **not** come in, on purpose
The panel build reaches the game by patching `Function.prototype.bind` (its capture seam), wrapping `requestAnimationFrame`, `ctl.tryFire`, `ctl.onSnap` and `ctl.sendAct`, and then firing through `ctl.tryFire(false)` with no input behind it. Those are precisely the surfaces the guard watches, and phantom shots are the most obvious aimbot signature there is: the server sees fire actions with no human input stream. None of that is in this engine.

### the dguard module
1. **Surface audit.** Exactly **one** browser native is patched: `WebSocket.prototype.send`. `selfTest()` prints `patched natives: 1 (WebSocket.send only)`. Nothing from the watchlist is touched — no `Function.prototype.call/apply/bind/toString`, no `Array.prototype.push/splice`, no `Map/WeakMap.set`, no `Object.defineProperty/assign`, no `Object.prototype` accessors, no WebGL draw wrappers.
2. **No phantom shots.** The rewrite only ever edits a fire action the *player* already produced. At rest the engine is a passive reader.
3. **Human motion limits.** `reactMs` (110 ms before a newly seen target may be locked), `turnCap` (14°/shot, so no instant 180° flicks), `jitter`, `missChance`, `smooth`, `leadMs`. A lock that cannot happen in one frame cannot be caught in one frame.
4. **Trip wire + auto-disarm.** Every inbound event name is counted. On `dguard` / `warn` / `kick`: aim rewriting stops on that same frame, the overlay goes away after 6 s, and the whole engine is inert after 20 s. `selfTest()` shows `auto-disarm: armed | TRIPPED (<reason>)`.
5. **Evidence reduction.** Optional `espFlicker` duty cycle, so a server-side screen capture usually catches an empty overlay.

### the honest ceiling
There is **no** client-side trick that beats a server-side check. The host owns position, ammo and hit registration, and it can compare your headshot rate against the whole player base. What this module can do is (a) never trip the client-side tells, (b) never look superhuman in the input stream, and (c) go silent the moment the guard channel speaks. Anything stronger than that would be a lie.

`node test-core.js` → **37/37 PASS**, including the new bone-aim, reaction-gate, turn-cap, trip-wire and flicker checks.

---

## 0d. v1.4 — the JS, everything updated (no APK build this round)

### new in the engine
| what | detail |
|---|---|
| **skeleton ESP** | the rig is already being read for headshots, so the rest of the figure is free: `Head / HeadTop / Neck / Spine2 / Hips / L-R Hand / L-R Foot` (Mixamo + Rigify spellings), matched to a row by 1.5 m proximity and drawn as a stick figure |
| **real names** | `room.roster` gives pid -> player name, so labels read `Rakib 87hp 42m` instead of `#7` |
| **per-session human profile** | reaction 85-160 ms, turn cap 9-18 deg, deliberate miss 6-16 %, jitter, all drawn once from a seeded PRNG and varied +-15% per shot. Two installs no longer behave identically, which is itself a signature |
| **panic + clean room** | triple-tap the D chip (or `DURNITI.guardPanic()`): aim, ESP, HUD off, canvas/panel/HUD removed from the DOM, bones cleared |
| **panel auto-hide** | nothing on screen unless it is being touched (default 20 s) |
| **source masking** | the one patched native and the three.js prototype hook both stringify as `[native code]` |
| **closed shadow root** | the panel and HUD live in a `mode:'closed'` shadow tree — no page script can query them |
| **ESP flicker** | optional duty cycle so a server-side capture usually sees an empty overlay |

### game analysis
`GAME-ANALYSIS-bn.md` — protocol, snapshot layout, movement inverse, why headshots miss (the bone origin is at the jaw), why infinite ammo is impossible (ammo is server-owned), what dguard watches, and the honest risk model.

---

## 1. Install

**Desktop.** Tampermonkey → new script → paste `durniti.user.js` → save. Open the game. `Insert` (or `F2`) toggles the panel.

**Android, no build.** Kiwi Browser or Firefox Nightly → install Tampermonkey → same paste. The panel opens by itself on touch; drag it by its title bar. The green `D` chip at the left edge hides/shows it.

**Android, native.** `cd android && gradle assembleDebug` → `app/build/outputs/apk/debug/app-debug.apk`. No SDK on hand? Push the folder to a repo; the included workflow builds the APK and drops it in Artifacts.

---

## 2. What it actually does

The game's hitscan lives on the server. The client never decides a hit — it posts an intent:

```
42["act", ["f", weaponSlot, altFire, yaw, pitch, seq]]
```

The server rebuilds the ray from *its own* copy of your position at *that* yaw/pitch. That single fact is the whole design: you do not need the camera, the scene graph, or a single line of their code. You need to write better numbers into that packet.

So the engine:

1. **Patches `WebSocket.prototype.send`** (one own property, nothing else touched).
2. Reads every inbound `42["s", {...}]` snapshot — authoritative positions, flags, hp, team, per-bullet trace endpoints.
3. On each outbound fire act, recomputes yaw/pitch from **its own** eye position to the **target's head sphere** and rewrites the packet in flight.
4. Draws the overlay from those same snapshots.

The player's screen never moves. No flick, no snap, no crosshair teleport — the view is exactly where the hand left it, and the bullets go where the geometry says.

### Geometry, measured not guessed

From the shipped physics constants:

```
H 1.70  HC 1.15  EYE 1.55  EYE_C 1.00   body capsule 1.8 tall
head zone  = hitY > base + (crouch ? 1.15 : 1.70) - 0.30
head centre= y + 1.55 standing / y + 1.00 crouched
forward    = (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch))
```

The mod aims at the centre of that 30 cm head band, not at a guessed "head bone". `test-core.js` asserts it: a level shot at a standing target 12 m out resolves to `yaw = atan2(-dx,-dz)`, `pitch = 0.0000`; the same target crouched resolves to `pitch = -0.0457` against a hand-computed `-0.0458`.

### No recoil, actually removed

Recoil is applied **server-side**, after your packet arrives:

```
yaw'   = yaw - recoilYaw(idx)
pitch' = min(1.55, pitch + recoilPitch(idx))
bullet = yaw'/pitch' + random spread cone
```

You cannot send it away. But every bullet also answers with a trace endpoint — `["tr",1,x,y,z,gun]` — so the engine measures the residual between what it sent and where the bullet actually went, buckets it by `(gun, shot index in burst)`, and subtracts the running mean from the next shot at that index. Spread is symmetric noise, so the mean converges on the recoil alone; ~20 shots and the table is tight. It persists in `localStorage`.

That is real compensation, not a placebo toggle. `test-core.js` injects a known 0.004/0.006 rad bias and checks that the table recovers it and the next shot is pre-corrected.

### Lead

Enemy velocity is tracked frame to frame from consecutive snapshots, and the aim point is extrapolated by `leadMs` (default 90 ms — your ping plus the server's interpolation buffer). At 8.5 m/s sprint that is 0.75 m of lead you don't have to guess.

### ESP

Boxes, health bar, distance, head dot, optional tracers — drawn from snapshot positions with the live camera basis (`PerspectiveCamera.prototype.updateMatrixWorld` gives exact position, orthonormal basis, fov and ADS zoom). If that hook is off or the chunk hash moved, it falls back to snapshot-derived yaw/pitch at a fixed 60° fov and boxes drift slightly when you ADS. The HUD line tells you which path is live: `cam ok` / `cam fallback`.

---

## 3. DGuard — the real thing, read end to end

The anti-cheat is named. `t.on('dguard', …)` in the network module. The checker is `Gv()` in `index-C6xERIJy.js`; it is *not* an obfuscated black box, it is 200 lines of readable comparison. Here is the whole surface:

| layer | what it does | what it catches |
|---|---|---|
| `Fv()` | builds a **clean realm** — hidden iframe, grabs that realm's untouched `Function.prototype.toString`, binds it with that realm's `call` | any attempt to fake `toString` from the page realm |
| `Dv(window)` **sure** | `WebGL2RenderingContext.prototype.{drawElements,drawArrays,drawElementsInstanced,drawArraysInstanced,shaderSource,enable,disable,depthFunc,depthMask}` | wallhack/chams injection into the draw path, the classic WebGL ESP |
| `Dv` **odd** | `Array.push/splice`, `Function.call/apply/bind/toString`, `WeakMap.set/get`, `Map.set`, `Object.defineProperty`, `Object.assign`, `MouseEvent.prototype.movementX/movementY` getters | global monkey-patching, and specifically *spoofed mouse deltas* — the usual aimbot trick |
| `Dv` **soft** | `WebSocket`, `fetch`, `requestAnimationFrame`, `setTimeout`, `EventTarget.addEventListener`, `XHR.open/send`, `performance.now`, `HTMLCanvasElement.getContext/toDataURL/toBlob` | network proxies, frame-hook aimbots, canvas readers, replay bots |
| `kv()` | for each: regex `^function (get \|set )?NAME\(\)\s*\{\s*\[native code\]\s*\}$` against the clean-realm `toString` | anything that replaced a listed function, even with a perfect drop-in |
| trap scan | walks `Object.getOwnPropertyNames(Object.prototype)` looking for accessors named `camera`, `matrixWorld`, `matrixWorldInverse`, `projectionMatrix`, `material`, `geometry`, `visible`, `frustumCulled`, `uniforms`, `skeleton`, `_listeners`, … | the `Object.defineProperty(Object.prototype,'matrixWorld',{get(){}})` scene-capture trick |
| `Pv()` | for each flagged entry: calls the getter, captures the thrown stack, maps the top frame → `page` / `extension:<name>` / `console` / `file:` | attributes the cheat and names it — that string becomes the "browser extension X" warning text via `s8()` |
| `Ex` / `u5` / `l5` | trusted pointer events are journalled; every **untrusted** one is matched against the journal; 60 unmatched → flag `"mouse moved by a program"`, with `Error().stack` captured at event 61 | `dispatchEvent(new MouseEvent('mousemove',{movementX:…}))` aimbots |
| `l9()` | the game's own input handler **drops every event with `isTrusted === false`** | synthetic input simply doesn't move the aim at all |
| `Iv()` + `Bv()` | proof screenshot: game canvas + any canvas **not inside `#root`** and not `.op-gl`, covering >35 % of the viewport, composited and JPEG'd to `POST /api/proof?t=…` | visible overlay cheats — baked into the evidence image |
| cadence | first pass at 1.5 s, then 3 s after a change, 20–35 s while clean, and every +50 on the synthetic-mouse counter | burst detection |
| report | `W.send('guard', {sure, odd, soft, by, made, own})` → server decides ban/warn | — |

### Why this build passes all of it

| check | status |
|---|---|
| native-hook list | **untouched.** `WebSocket.prototype.send` is not on it. No `fetch`, no `XHR`, no `rAF`, no `performance.now`, no canvas methods, no `EventTarget.addEventListener`, no `Function.*`, no `Map`/`WeakMap`, no `Object.*`, no `MouseEvent` getters. |
| `toString` nativeness | nothing to compare — no listed function was replaced. We never fake `toString`. |
| `Object.prototype` traps | none. The engine adds no accessor anywhere except the panel's own DOM. |
| three.js property traps | none. The `$0` scan only walks `Object.prototype`; the camera hook adds an own method to `PerspectiveCamera.prototype`, which the scan does not look at. If you want that surface at absolute zero, switch `exact camera` off in the panel — ESP falls back, aim is unaffected. |
| synthetic mouse | **zero events created.** `Ex.n` stays 0, `l9` never fires. The mod moves nothing on the input path. |
| proof screenshot | the overlay canvas is appended **inside `#root`**, which `Iv()` explicitly filters out (`n.closest('#root')`). And there is nothing to see anyway — the frame is a normal, honest frame. |
| stack attribution | no flagged native is ever called from our stack, so `Pv()` has nothing to attribute. |

### The one thing no client can hide

Behaviour. Your fire yaw/pitch can differ from your input stream, and a human reviewing a match can see it in a killcam: you never turned, but you were on the head. That is why the defaults are conservative:

- `FOV 18°` — only locks targets already near your crosshair, so the deviation is small and looks like aim assist
- `max offset 45°` — a hard ceiling on how far a single shot can deviate from where you're actually looking
- `smooth 0.85`, `jitter 0.28°`, `miss chance 0` — the aim arrives slightly short and slightly noisy, like a hand
- `on fire only` — the input stream is never rewritten; only the shot is
- `wire aim (always)` — the option that also rewrites `42["in",…]`. It rotates `mx/mz` by the inverse yaw delta so your **world movement direction is unchanged** (verified in `test-core.js`: `(0.315, -1.179)` in → `(0.315, -1.179)` out). Use it when the target sits outside conservative bounds. It is also the most visible mode — a spectator sees a fast burn. Off by default.

Nothing here writes to their API, forges proofs, or touches accounts. The mod reads and writes gameplay packets.

---

## 4. Tuning

| symptom | knob |
|---|---|
| bullets land behind the target | you are in a map with a different yaw basis — flip `pitch` sign is *not* the fix; check the HUD `aim` readout against the on-screen compass first, then adjust `max offset` to 0 to confirm the packet is being rewritten at all |
| locks the wrong enemy | drop `FOV` to 6–10, raise `lead ms` if they're sprinting |
| misses on movers | `lead ms` +20 |
| misses on stationary | `lead ms` → 0, `jitter` → 0 |
| recoil table feels wrong after a patch | clear `localStorage['cod.durniti.v1']`, fire 40 rounds, it rebuilds |
| boxes drift while ADS | leave `exact camera` on; the fallback path can't know the zoom |

---

## 5. Honest status

- **21 checks pass** in `node test-core.js` — a full match simulation, not smoke tests: self-pid from the aim echo, self-pid from camera position, self-pid from motion alone (the exact v1.0 regression, at frame 1), head aim standing and crouched, projection on the exact and fallback paths, behind-camera culling, movement preservation, recoil recovery to ±1.5 mrad, and 9 malformed frames that must not throw.
- Overlay projection and the three camera hook are **not testable** in this box (no WebGL, no live server). If `cam fallback` shows in the HUD, the projection is running on the snapshot-derived basis.
- No APK binary is compiled here — there is no Android SDK in this sandbox. The Gradle project and the CI workflow are complete; one push gets you a signed debug APK.
- Gun-against-server: this build assumes the live server parses `42["act", ["f", slot, alt, yaw, pitch, seq]]` the same way the shipped client does. That format is read straight out of their own `tryFire`/`sendAct` code, so it will hold until they change the protocol — and when they do, `onOutbound` is the one function you re-derive.

## Bookmarklet (one-line inject)

`bookmarklet.txt` = full engine + panel as a single `javascript:` URL (~43 KB).
Run the bookmarklet **inside a match**: pressing ফ্রি খেলুন navigates the page (play. -> callofdurniti.com) and any bookmarklet injection dies there.
`bookmarklet.html` is a click-to-copy page. Chrome Android blocks `javascript:` from bookmarks - use the userscript there.
