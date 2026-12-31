# DURNITI panel installer (English UI)
# Usage:  install-panel.bat            -> auto-detects the game folder
#         install-panel.bat "C:\Users\Tofazzal\AppData\Local\Programs\call-of-durniti"
#         or drop "Call of Durniti.exe" onto install-panel.bat

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }

Say ""
Say "  DURNITI panel installer" 'Cyan'
Say "  ----------------------" 'DarkCyan'

# ---------- 1. our files next to this script
$srcAsar  = Join-Path $here 'app.asar'
$srcPanel = Join-Path $here 'durniti-panel.js'
if (-not (Test-Path $srcAsar)) {
  Say "  ERROR: app.asar is missing next to this script." 'Red'
  Say "  If you are running this from inside the .zip preview, extract the zip first" 'Yellow'
  Say "  (right-click the zip -> Extract All), then run install-panel.bat from that folder." 'Yellow'
  exit 1
}

# ---------- 2. find the game folder
$gameDir = $null
if ($args.Count -ge 1 -and $args[0]) {
  $gameDir = $args[0]
  if (Test-Path (Join-Path $gameDir 'Call of Durniti.exe')) {
    # a dragged exe was passed in: use its folder
    $gameDir = Split-Path -Parent $gameDir
  }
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
if (-not $gameDir) {
  Say "  ERROR: could not find the game folder." 'Red'
  Say "  Drag 'Call of Durniti.exe' onto install-panel.bat, or run:" 'Yellow'
  Say '    install-panel.bat "C:\Users\<you>\AppData\Local\Programs\call-of-durniti"' 'Yellow'
  exit 1
}

$res    = Join-Path $gameDir 'resources'
$target = Join-Path $res 'app.asar'
Say "  Game folder : $gameDir"
Say "  Target file : $target"
if (-not (Test-Path $target)) {
  Say "  ERROR: resources\app.asar not found there. Run the game once, close it, try again." 'Red'
  exit 1
}

# ---------- 3. the game must not be running, or Windows keeps the file locked
$running = @()
foreach ($n in @('Call of Durniti', 'call-of-durniti', 'CallOfDurniti')) {
  $p = Get-Process -Name $n -ErrorAction SilentlyContinue
  if ($p) { $running += $p }
}
if ($running.Count -gt 0) {
  Say "  The game is running - closing it so the file can be replaced..." 'Yellow'
  $running | ForEach-Object { try { $_.CloseMainWindow() | Out-Null } catch {} }
  Start-Sleep -Seconds 2
  $still = Get-Process -Name 'Call of Durniti','call-of-durniti','CallOfDurniti' -ErrorAction SilentlyContinue
  if ($still) { $still | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2 }
}

# ---------- 4. back up the original once, then copy with retries
$bak = "$target.orig"
if (-not (Test-Path $bak)) {
  try { Copy-Item $target $bak -Force; Say "  Backup saved: app.asar.orig" 'DarkGray' }
  catch { Say "  WARNING: could not write the backup ($($_.Exception.Message)). Continuing." 'Yellow' }
}

$copied = $false
for ($i = 1; $i -le 5; $i++) {
  try {
    Copy-Item $srcAsar $target -Force
    $copied = $true
    break
  } catch {
    Say "  Attempt $i failed: $($_.Exception.Message)" 'Yellow'
    Start-Sleep -Seconds 2
  }
}
if (-not $copied) {
  Say ""
  Say "  ERROR: Windows refuses to replace app.asar." 'Red'
  Say "  Fix: 1) close the game completely (check Task Manager for 'Call of Durniti')," 'Yellow'
  Say "       2) right-click install-panel.bat -> 'Run as administrator'," 'Yellow'
  Say "       3) if the game is installed under Program Files, admin rights are required." 'Yellow'
  exit 1
}

# ---------- 5. verify what actually landed on disk
$h1 = (Get-FileHash $srcAsar -Algorithm SHA256).Hash
$h2 = (Get-FileHash $target  -Algorithm SHA256).Hash
if ($h1 -ne $h2) {
  Say "  ERROR: the copy does not match the source (disk or antivirus interfered)." 'Red'
  exit 1
}
Copy-Item $srcPanel (Join-Path $res 'durniti-panel.js') -Force

Say ""
Say "  [OK] Panel installed. Start 'Call of Durniti'." 'Green'
Say "       Left edge shows a small D button - tap it to open the panel." 'Green'
Say "       AIM is on by default; ESP / no-recoil / sliders are inside." 'DarkGray'
Say "       To update later: copy a newer durniti-panel.js into $res" 'DarkGray'
Say "       To undo: run restore-panel.bat" 'DarkGray'
Say ""
