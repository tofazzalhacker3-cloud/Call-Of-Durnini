# DURNITI panel - installer (Windows)

Puts the panel **inside** the game exe, so it is there every time you start *Call of Durniti*.

## Install

1. Close the game.
2. Double-click **install-panel.bat** (right-click -> *Run as administrator* if it complains).
3. Start the game. A small **D** button on the left edge opens the panel.

The installer does not ship the hack: it downloads the patched `app.asar` and the panel engine from
`github.com/tofazzalhacker3-cloud/Call-Of-Durnini` on every run, verifies them and only then writes
them into the game folder. Re-run it any time to pull the newest engine.

Nothing found automatically? Pass the folder, or drag `Call of Durniti.exe` onto the .bat:

```
install-panel.bat "C:\Users\<you>\AppData\Local\Programs\call-of-durniti"
```

`install-panel.bat --force` re-writes `app.asar` even if it already looks patched.

## Verify

**verify-panel.bat** prints a PASS/FAIL line for every step and saves `durniti-check.txt` next to the
scripts. It also reads the game's own log (`%APPDATA%\Call of Durniti\durniti-panel.log`) and tells you
whether the panel really ran inside the game:

* `[PASS] panel injected into app.asar` - the injection code is inside the game file
* `[PASS] panel engine next to it` - `resources\durniti-panel.js` is in place
* `[PASS] panel ran inside the game  ... hook=ON` - proof from the last time you started the game

## Undo

**restore-panel.bat** puts the original `app.asar` back (from `app.asar.orig`, or downloads it) and
removes `resources\durniti-panel.js`.

## If the panel does not show up

1. Run **verify-panel.bat** and read the FAIL lines.
2. The game restores `app.asar` when it updates itself. If the panel ever disappears, run
   `install-panel.bat` again - it detects this and re-patches.
3. Antivirus sometimes blocks a modified `app.asar`; add the game folder to its exclusions.
4. Send me `durniti-check.txt` (and `durniti-install-log.txt` if it exists).

Files in this folder: `install-panel.bat`, `verify-panel.bat`, `restore-panel.bat`,
`install-panel.ps1`, `verify-panel.ps1`, `restore-panel.ps1`, `durniti-common.ps1`, this README.
