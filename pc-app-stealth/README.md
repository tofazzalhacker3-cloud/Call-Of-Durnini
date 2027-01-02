# Call of Durniti — Stealth Overlay (PC)

ESP + panel that **you see on your monitor but screen recorders cannot capture**.

How it works:

```
game window (Electron)                  overlay window (capture-excluded)
┌────────────────────────────┐          ┌────────────────────────────┐
│ callofdurniti.com          │  ops     │ transparent, click-through │
│   payload (durniti-panel)  │ ───────► │ replays the ESP draw cmds  │
│   ESP canvas → harness     │ (IPC)    │ setContentProtection(true) │
│   panel DOM → harness      │          │  = WDA_EXCLUDEFROMCAPTURE  │
└────────────────────────────┘          └────────────────────────────┘
           │ panel mirror
           ▼
┌────────────────────────────┐
│ panel window (also         │  actions back → the real in-page panel
│ capture-excluded)          │  nodes, so the payload's own listeners run
└────────────────────────────┘
```

* The game window contains **no cheat pixels** — the payload's ESP canvas
  context is hijacked and turned into a draw-command list, and the payload's
  in-page panel host is hidden. Anything that captures the game (OBS, Xbox Game
  Bar, DXGI desktop duplication, Discord) sees a clean game.
* The ESP is painted by a separate always-on-top, transparent, click-through
  window. `setContentProtection(true)` maps to Windows
  `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` (Windows 10 2004+), so the
  overlay is visible on the monitor but is absent from every capture path. On
  older Windows it becomes a black box in captures.
* **No panel source is shipped.** The app only carries `panel-script.js` (the
  encoded bookmarklet loader, identical to the Android app). It is injected 2s
  after the game page loads, fetches `durniti-panel.js` from GitHub at runtime
  and evals it — post an updated `durniti-panel.js` to the repo and every
  client picks it up (F5 = hard reload, cache cleared).

## Controls

| key | action |
| --- | --- |
| F5 / Ctrl+R | hard reload (fresh page + fresh payload from GitHub) |
| F1 | toggle the capture shield on/off |
| F8 / Insert | payload menu on/off (payload's own hotkey) |
| F9 | payload master overlay on/off (payload's own hotkey) |
| Ctrl+Shift+Q | quit |

## Build

Push to `main` (touching `pc-app-stealth/**`) → GitHub Actions
`.github/workflows/build-stealth-exe.yml` builds the portable EXE on
`windows-latest` and uploads it as the `call-of-durniti-stealth-exe` artifact.
Set the repo secret `RELEASE_TOKEN` (fine-grained PAT, `contents: write`) and
the workflow also attaches it to the release `v<version>-stealth`.

Local:

```
cd pc-app-stealth
npm install
npm test        # decode payload → jsdom → capture → replay (no Electron needed)
npm start
npm run dist    # portable EXE
```

## Tests

`npm test` runs the whole pipeline without Electron: it decodes the encrypted
`durniti-panel.js` from the repo root, boots the real payload in jsdom against a
fake three.js scene, asserts the harness hijacked the ESP canvas, replays the
captured transcript through `overlay.js` (labels, boxes, skeleton, radar are
drawn) and asserts the in-page panel host is hidden and the mirror/actions
round-trip works.
