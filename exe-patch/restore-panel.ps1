# DURNITI panel - restore the original game app (English UI)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }

Say ""
Say "  DURNITI panel - restore" 'Cyan'
Say "  ----------------------" 'DarkCyan'

$gameDir = $null
if ($args.Count -ge 1 -and $args[0]) {
  $gameDir = $args[0]
  if (Test-Path (Join-Path $gameDir 'Call of Durniti.exe')) { $gameDir = Split-Path -Parent $gameDir }
}
if (-not $gameDir) {
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\call-of-durniti'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Call of Durniti'),
    (Join-Path $env:LOCALAPPDATA 'call-of-durniti'),
    (Join-Path $env:ProgramFiles 'Call of Durniti'),
    (Join-Path ${env:ProgramFiles(x86)} 'Call of Durniti')
  )
  foreach ($c in $candidates) {
    if ($c -and (Test-Path (Join-Path $c 'resources\app.asar'))) { $gameDir = $c; break }
  }
}
if (-not $gameDir) { Say "  ERROR: game folder not found. Drag 'Call of Durniti.exe' onto this file." 'Red'; exit 1 }

$res = Join-Path $gameDir 'resources'
$target = Join-Path $res 'app.asar'
$bak = "$target.orig"
Say "  Game folder : $gameDir"
if (-not (Test-Path $bak)) { Say "  No backup found - nothing was changed on this machine." 'Yellow'; exit 1 }

$running = @()
foreach ($n in @('Call of Durniti','call-of-durniti','CallOfDurniti')) {
  $p = Get-Process -Name $n -ErrorAction SilentlyContinue; if ($p) { $running += $p }
}
if ($running.Count -gt 0) {
  Say "  Closing the game first..." 'Yellow'
  $running | ForEach-Object { try { $_.CloseMainWindow() | Out-Null } catch {} }
  Start-Sleep -Seconds 2
  $still = Get-Process -Name 'Call of Durniti','call-of-durniti','CallOfDurniti' -ErrorAction SilentlyContinue
  if ($still) { $still | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2 }
}

$done = $false
for ($i = 1; $i -le 5; $i++) {
  try { Copy-Item $bak $target -Force; $done = $true; break } catch { Say "  Attempt $i failed: $($_.Exception.Message)" 'Yellow'; Start-Sleep -Seconds 2 }
}
if (-not $done) { Say "  ERROR: could not restore. Close the game and run this as administrator." 'Red'; exit 1 }
Remove-Item (Join-Path $res 'durniti-panel.js') -Force -ErrorAction SilentlyContinue
Say ""
Say "  [OK] The game is back to its original state." 'Green'
Say ""
