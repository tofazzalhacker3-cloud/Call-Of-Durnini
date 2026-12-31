# DURNITI panel — inside the Windows app (source: GitHub)



The installer **downloads the hack from GitHub on every run**, so you always get the latest build:



| What | Where from |

|---|---|

| patched `app.asar` (main.js + engine) | `raw.githubusercontent.com/tofazzalhacker3-cloud/Call-Of-Durnini/main/exe-patch/app.asar` |

| panel engine | `raw.githubusercontent.com/tofazzalhacker3-cloud/Call-Of-Durnini/main/durniti-panel.js` |



Nothing else is in this zip — no engine, no app code. Two mirrors are tried (raw.githubusercontent, then cdn.jsdelivr); an optional local copy is used only if both fail.



## Files



| File | What it does |

|---|---|

| `install-panel.bat` | double-click; runs `install-panel.ps1` |

| `install-panel.ps1` | installs / updates from GitHub (English output) |

| `restore-panel.bat` / `.ps1` | puts the original `app.asar` back |

| `durniti-panel.js` | offline fallback of the engine |

| `exe-patch/app.asar` → `app.asar` | offline fallback of the patched app |



## Install / update



1. Extract the zip (never run the .bat from the zip preview).

2. Close the game (Task Manager → no *Call of Durniti*).

3. Double-click `install-panel.bat`.

   - First run: downloads the patched `app.asar`, backs up the original, verifies SHA-256.

   - Later runs: sees `resources\durniti-panel.js` already there and **only refreshes the engine** — no asar replace, so the "file locked" failure can't come back.

4. Start the game → small **D** button on the left edge → panel.



Path override:

```

install-panel.bat "C:\Users\Tofazzal\AppData\Local\Programs\call-of-durniti"

```



## How the injection works



`main.js` in the patched asar gained four lines:



```js

const injectPanel = (wc) => wc.executeJavaScript(PANEL_SRC, true).catch(() => {});

c.on('dom-ready',       () => injectPanel(c));

c.on('did-finish-load', () => injectPanel(c));

```



The panel is re-injected on every page load, so pressing "ফ্রি খেলুন" (which navigates the site) cannot kill it.

`resources\durniti-panel.js` wins over the copy inside `app.asar`, which is why updates are just one file.



## If it fails



- **"Windows refuses to replace app.asar"** → game still running, or rights. Task Manager → end *Call of Durniti*, then right-click the .bat → **Run as administrator**.

- **"GitHub failed"** → it will use the local copy automatically; check your connection if you want the newest build.

- Undo everything: `restore-panel.bat`.



## What you should see in the panel



`src wire/ctl` · `en N` · `you pid/rows t…` · `in/act` · verdict (says why it is not locking) · `LOCKED pid X · Nm`.

