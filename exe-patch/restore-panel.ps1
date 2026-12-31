# DURNITI panel - undo. Puts the original game app back and removes the loose engine.
#   restore-panel.bat
#   restore-panel.bat "C:\...\call-of-durniti"

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'durniti-common.ps1')

$argPath = $null
foreach ($a in $args) { if ($a) { $argPath = $a } }

Say ''
Say '  DURNITI panel - restore' 'Cyan'
Say '  ----------------------' 'DarkCyan'
Say ''

$gameDir = $null
if ($argPath) {
  $gameDir = $argPath.Trim('"')
  if (Test-Path $gameDir -PathType Leaf) { $gameDir = Split-Path -Parent $gameDir }
}
if (-not $gameDir) { $gameDir = Find-GameDir }
if (-not $gameDir) { $gameDir = Pick-GameDir }
if (-not $gameDir) {
  Say '  ERROR: game folder not found. Drag the exe onto this file.' 'Red'
  exit 1
}

$res    = Join-Path $gameDir 'resources'
$target = Join-Path $res 'app.asar'
$orig   = $target + '.orig'
$engine = Join-Path $res 'durniti-panel.js'
Say ('  Game folder : ' + $gameDir) 'Gray'

Stop-Game

if (-not (Test-Writable $target)) {
  if (Invoke-Elevated (Join-Path $PSScriptRoot 'restore-panel.ps1') ('"{0}"' -f $gameDir)) { exit 0 }
}

$source = $orig
if (-not (Test-Path $source)) {
  Say '  No local backup - downloading the original app.asar from GitHub.' 'Yellow'
  $source = Fetch 'original app.asar' 'exe-patch/app.asar.orig' 'main.js'
}
if (-not $source) { Say '  ERROR: nothing to restore from.' 'Red'; exit 1 }

$done = $false
for ($i = 1; $i -le 5; $i++) {
  try { Copy-Item $source $target -Force; $done = $true; break }
  catch { Say ('  attempt {0} failed: {1}' -f $i, $_.Exception.Message) 'Yellow'; Stop-Game; Start-Sleep -Seconds 2 }
}
if (-not $done) { Say '  ERROR: could not write app.asar (close the game, run as administrator).' 'Red'; exit 1 }

if (Test-AsarPatched $target) { Say '  WARNING: app.asar still looks patched.' 'Yellow' }
else { Say '  Original app.asar restored.' 'Green' }

if (Test-Path $engine) {
  try { Remove-Item $engine -Force; Say '  Loose engine removed.' 'Green' }
  catch { Say '  Could not remove durniti-panel.js - delete it by hand if you want.' 'Yellow' }
}
Say ''
Say '  [OK] The game is clean again.' 'Green'
Say ''
