# DURNITI panel installer (Windows) - puts the panel INSIDE the game exe.
#
#   install-panel.bat                       auto-detect the game folder
#   install-panel.bat --force               patch app.asar again even if it looks patched
#   install-panel.bat "C:\...\call-of-durniti"
#   drag "Call of Durniti.exe" onto install-panel.bat
#
# Nothing is shipped in this folder: the patched app.asar and the panel engine are downloaded from
# GitHub on every run. A copy sitting next to this script is used only when the download fails.

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'durniti-common.ps1')

$force = $false
$argPath = $null
foreach ($a in $args) {
  if (-not $a) { continue }
  if ($a -match '^(--force|-Force|-f)$') { $force = $true; continue }
  $argPath = $a
}

Say ''
Say '  DURNITI panel installer  v2' 'Cyan'
Say '  hack source: github.com/tofazzalhacker3-cloud/Call-Of-Durnini' 'DarkCyan'
Say ''

# ---------------------------------------------------------------- 1. the game folder
$gameDir = $null
if ($argPath) {
  $gameDir = $argPath.Trim('"')
  if (Test-Path $gameDir -PathType Leaf) { $gameDir = Split-Path -Parent $gameDir }
  if (-not (Test-Path (Join-Path $gameDir 'resources\app.asar'))) {
    Say ('  That folder has no resources\app.asar: {0}' -f $gameDir) 'Red'
    $gameDir = $null
  }
}
if (-not $gameDir) { $gameDir = Find-GameDir }
if (-not $gameDir) {
  Say '  Game folder not found automatically - pick it by hand.' 'Yellow'
  $gameDir = Pick-GameDir
}
if (-not $gameDir) {
  Say ''
  Say '  ERROR: the game folder was not found.' 'Red'
  Say '  Right-click "Call of Durniti" -> Open file location, then drag the exe onto install-panel.bat' 'Yellow'
  Say '  (the folder must contain Call of Durniti.exe and a resources folder).' 'Yellow'
  Save-Report 'durniti-install-log.txt'
  exit 1
}
$res    = Join-Path $gameDir 'resources'
$target = Join-Path $res 'app.asar'
$panelAt = Join-Path $res 'durniti-panel.js'
Say ('  Game folder : {0}' -f $gameDir) 'Gray'

Stop-Game

# ---------------------------------------------------------------- 2. permissions
if (-not (Test-Writable $target)) {
  Say '  The game folder is protected - re-running as administrator.' 'Yellow'
  $extra = '"{0}"' -f $gameDir
  if ($force) { $extra = $extra + ' --force' }
  if (Invoke-Elevated (Join-Path $PSScriptRoot 'install-panel.ps1') $extra) { exit 0 }
  Say '  Continuing without administrator rights (this may fail).' 'Yellow'
}

# ---------------------------------------------------------------- 3. what is on disk right now
$wasPatched = Test-AsarPatched $target
if ($wasPatched) { Say '  app.asar already carries the panel.' 'DarkGray' } else { Say '  app.asar is the original game file - patching needed.' 'DarkGray' }

# ---------------------------------------------------------------- 4. download
$engineSrc = Fetch 'panel engine' 'durniti-panel.js' '__durnitiHook'
if (-not $engineSrc) { Save-Report 'durniti-install-log.txt'; exit 1 }

$needAsar = ($force -or -not $wasPatched)
$asarSrc = $null
if ($needAsar) {
  $asarSrc = Fetch 'patched app.asar' 'exe-patch/app.asar' 'durniti-panel.js'
  if (-not $asarSrc) { Save-Report 'durniti-install-log.txt'; exit 1 }
} else {
  Say '  app.asar unchanged - only the engine is refreshed (nothing locked, nothing to break).' 'DarkGray'
}

# ---------------------------------------------------------------- 5. patch app.asar
$patchedOk = $wasPatched
if ($needAsar) {
  $bak = $target + '.orig'
  if (-not (Test-Path $bak)) {
    try { Copy-Item $target $bak -Force; Say '  Original app.asar backed up as app.asar.orig' 'DarkGray' }
    catch { Say ('  WARNING: backup failed ({0})' -f $_.Exception.Message) 'Yellow' }
  }
  $copied = $false
  for ($i = 1; $i -le 5; $i++) {
    try {
      Copy-Item $asarSrc $target -Force
      $copied = $true
      break
    } catch {
      Say ('  attempt {0} failed: {1}' -f $i, $_.Exception.Message) 'Yellow'
      Stop-Game
      Start-Sleep -Seconds 2
    }
  }
  if (-not $copied) {
    Say ''
    Say '  ERROR: Windows refuses to replace app.asar.' 'Red'
    Say '  1) Task Manager: end every "Call of Durniti" process' 'Yellow'
    Say '  2) right-click install-panel.bat -> Run as administrator' 'Yellow'
    Save-Report 'durniti-install-log.txt'
    exit 1
  }
  $h1 = (Get-FileHash $asarSrc -Algorithm SHA256).Hash
  $h2 = (Get-FileHash $target -Algorithm SHA256).Hash
  if ($h1 -ne $h2) {
    Say '  ERROR: the file on disk does not match the download (antivirus?).' 'Red'
    Save-Report 'durniti-install-log.txt'
    exit 1
  }
  $patchedOk = Test-AsarPatched $target
}

# the engine the patched main.js reads at start-up (it prefers this loose copy over its own)
$engineOk = $false
try {
  Copy-Item $engineSrc $panelAt -Force
  $engineOk = Test-EngineOk $panelAt
} catch {
  Say ('  ERROR: could not write the engine: {0}' -f $_.Exception.Message) 'Red'
}

# ---------------------------------------------------------------- 6. report
$exe = Get-ChildItem $gameDir -Filter *.exe -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'urniti' } | Select-Object -First 1
Say ''
Say '  -------------------------------- checks --------------------------------' 'DarkCyan'
if ($exe) { Check $true 'game executable' ($exe.Name + '  ' + (KB $exe.Length)) } else { Check $false 'game executable' 'no exe matched in the folder' }
Check (Test-Path $target) 'app.asar present' $target
Check $patchedOk 'panel injected into app.asar' ('app.asar ' + (KB (Get-Item $target).Length))
Check $engineOk 'panel engine next to it' ('durniti-panel.js ' + (KB (Get-Item $panelAt).Length))
$origPath = $target + '.orig'
$origLen = 0
if (Test-Path $origPath) { $origLen = (Get-Item $origPath).Length }
$bigger = $true
if ($origLen -gt 0) { $bigger = ((Get-Item $target).Length -gt $origLen) }
Check $bigger 'app.asar is the patched build' ('patched ' + (KB (Get-Item $target).Length))
Check ((Get-GameProcs).Count -eq 0) 'game is closed' 'start it again after this window closes'
Say '  -----------------------------------------------------------------------' 'DarkCyan'
Say ''

if ($patchedOk -and $engineOk) {
  Say '  [READY] The panel is inside the game now.' 'Green'
  Say '          Start "Call of Durniti" - the D button on the left edge opens the panel.' 'Green'
  Say '          The game may restore app.asar when it updates itself; if the panel ever' 'DarkGray'
  Say '          disappears, run install-panel.bat again.' 'DarkGray'
} else {
  Say '  [NOT DONE] Something above says FAIL.' 'Red'
  Say '             Run verify-panel.bat and send me durniti-check.txt, or install again as administrator.' 'Yellow'
}
Say ''
Say '  Undo any time: restore-panel.bat' 'DarkGray'
Say ''
Save-Report 'durniti-install-log.txt'
