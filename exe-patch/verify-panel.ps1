# DURNITI panel - full check. Tells you exactly why the panel is or is not inside the game.
#   verify-panel.bat
#   verify-panel.bat "C:\...\call-of-durniti"
# Writes durniti-check.txt next to this script: send that file if anything says FAIL.

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'durniti-common.ps1')

$argPath = $null
foreach ($a in $args) { if ($a) { $argPath = $a } }

Say ''
Say '  DURNITI panel - verify' 'Cyan'
Say '  ---------------------' 'DarkCyan'
Say ''

$gameDir = $null
if ($argPath) {
  $gameDir = $argPath.Trim('"')
  if (Test-Path $gameDir -PathType Leaf) { $gameDir = Split-Path -Parent $gameDir }
}
if (-not $gameDir) { $gameDir = Find-GameDir }
if (-not $gameDir) { $gameDir = Pick-GameDir }

Say ('  Windows       : ' + [Environment]::OSVersion.VersionString) 'DarkGray'
Say ('  PowerShell    : ' + $PSVersionTable.PSVersion.ToString()) 'DarkGray'
if (-not $gameDir) {
  Say ''
  Check $false 'game folder found' 'nothing matched - drag the exe onto verify-panel.bat'
  Save-Report 'durniti-check.txt'
  exit 1
}
Say ('  Game folder   : ' + $gameDir) 'Gray'
Say ''

$res     = Join-Path $gameDir 'resources'
$target  = Join-Path $res 'app.asar'
$panelAt = Join-Path $res 'durniti-panel.js'
$orig    = $target + '.orig'

$exe = Get-ChildItem $gameDir -Filter *.exe -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'urniti' } | Select-Object -First 1
if ($exe) {
  Check $true 'game executable' ($exe.Name + '  ' + (KB $exe.Length) + '  v' + $exe.VersionInfo.FileVersion)
} else {
  Check $false 'game executable' 'no exe matched in the folder'
}

Check (Test-Path $target) 'resources\app.asar exists' $target
if (Test-Path $target) {
  $asar = Get-Item $target
  $patched = Test-AsarPatched $target
  Check $true 'app.asar size' (KB $asar.Length)
  Check $patched 'panel injected into app.asar' 'the injected main.js must be inside this file'
  if (Test-Path $orig) { Check $true 'original backup kept' ('app.asar.orig ' + (KB (Get-Item $orig).Length)) }
  else { Check $false 'original backup kept' 'app.asar.orig missing - restore-panel.bat cannot undo yet' }
  Check ($asar.LastWriteTime -gt (Get-Date).AddYears(-1)) 'app.asar timestamp' ($asar.LastWriteTime.ToString('yyyy-MM-dd HH:mm'))
}

$engineThere = Test-Path $panelAt
Check $engineThere 'loose engine installed' $panelAt
if ($engineThere) {
  Check (Test-EngineOk $panelAt) 'engine content looks right' ((KB (Get-Item $panelAt).Length) + ' - hook + panel')
}

# proof of life: the patched main.js logs every injection into %APPDATA%\<app>\durniti-panel.log
$logs = @(
  (Join-Path $env:APPDATA 'Call of Durniti\durniti-panel.log'),
  (Join-Path $env:APPDATA 'call-of-durniti\durniti-panel.log')
)
$logFile = $null
foreach ($l in $logs) { if (Test-Path $l) { $logFile = $l; break } }
if ($logFile) {
  $lines = @(Get-Content $logFile -ErrorAction SilentlyContinue)
  $lastOk = $null
  foreach ($ln in $lines) { if ($ln -match 'hook=ON') { $lastOk = $ln } }
  $detail = 'the log exists but never says hook=ON'
  if ($lastOk) { $detail = $lastOk.Trim() }
  Check ([bool]$lastOk) 'panel ran inside the game' $detail
  Say ('  Log file      : ' + $logFile) 'DarkGray'
  foreach ($ln in ($lines | Select-Object -Last 4)) { Say ('      ' + $ln) 'DarkGray' }
} else {
  Check $false 'panel ran inside the game' ('no log yet at ' + $logs[0] + ' - start the game once after installing')
}

$procs = Get-GameProcs
if ($procs.Count -gt 0) {
  foreach ($p in $procs) { Check $true ('game process running' ) ($p.ProcessName + '  pid ' + $p.Id) }
} else { Check $true 'game is not running' 'start it after installing' }

$patchedNow = $false
if (Test-Path $target) { $patchedNow = Test-AsarPatched $target }
$ready = $patchedNow -and $engineThere

Say ''
Say '  -----------------------------------------------------------------------' 'DarkCyan'
if ($ready) {
  Say '  [YES] The panel IS inside the exe. Start the game, press the D button.' 'Green'
} else {
  Say '  [NO] The panel is NOT inside the exe.' 'Red'
  if (-not $patchedNow) { Say '       app.asar has no injection - run install-panel.bat (as administrator).' 'Yellow' }
  if (-not $engineThere) { Say '       durniti-panel.js is missing in resources - run install-panel.bat.' 'Yellow' }
  Say '       If the game updated itself, it replaced app.asar: run install-panel.bat again.' 'Yellow'
}
Say '  -----------------------------------------------------------------------' 'DarkCyan'
Say ''
Save-Report 'durniti-check.txt'
