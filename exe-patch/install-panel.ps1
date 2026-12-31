# DURNITI panel installer - the hack itself is downloaded from GitHub on every run.
# Usage:  install-panel.bat                     -> auto-detects the game folder
#         install-panel.bat "C:\...\call-of-durniti"
#         or drop "Call of Durniti.exe" onto install-panel.bat
#
# Nothing is shipped with this script: every file is downloaded from GitHub at run time.
#   patched app  : <base>/exe-patch/app.asar
#   panel engine : <base>/durniti-panel.js
#   base 1 = raw.githubusercontent.com/tofazzalhacker3-cloud/Call-Of-Durnini/main
#   base 2 = cdn.jsdelivr.net/gh/tofazzalhacker3-cloud/Call-Of-Durnini@main   (same repo, mirror)
# A file sitting next to this script is used only as a last resort (offline mode).

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$SRC = @(
  'https://raw.githubusercontent.com/tofazzalhacker3-cloud/Call-Of-Durnini/main',
  'https://cdn.jsdelivr.net/gh/tofazzalhacker3-cloud/Call-Of-Durnini@main'   # mirror of the same repo
)
function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }
function KB($n) { '{0:N0} KB' -f ($n / 1KB) }

Say ""
Say "  DURNITI panel installer" 'Cyan'
Say "  hack source: github.com/tofazzalhacker3-cloud/Call-Of-Durnini" 'DarkCyan'
Say ""

# ---------- 1. find the game folder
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
  foreach ($c in $candidates) { if ($c -and (Test-Path (Join-Path $c 'resources\app.asar'))) { $gameDir = $c; break } }
}
if (-not $gameDir) {
  Say "  ERROR: game folder not found." 'Red'
  Say "  Drag 'Call of Durniti.exe' onto install-panel.bat, or run:" 'Yellow'
  Say '    install-panel.bat "C:\Users\<you>\AppData\Local\Programs\call-of-durniti"' 'Yellow'
  exit 1
}
$res     = Join-Path $gameDir 'resources'
$target  = Join-Path $res 'app.asar'
$panelAt = Join-Path $res 'durniti-panel.js'
Say "  Game folder : $gameDir"
if (-not (Test-Path $target)) { Say "  ERROR: resources\app.asar missing. Run the game once, close it, try again." 'Red'; exit 1 }

# ---------- 2. close the game so nothing holds app.asar
$names = @('Call of Durniti', 'call-of-durniti', 'CallOfDurniti')
$running = @()
foreach ($n in $names) { $p = Get-Process -Name $n -ErrorAction SilentlyContinue; if ($p) { $running += $p } }
if ($running.Count -gt 0) {
  Say "  Closing the running game..." 'Yellow'
  $running | ForEach-Object { try { $_.CloseMainWindow() | Out-Null } catch {} }
  Start-Sleep -Seconds 2
  $still = Get-Process -Name $names -ErrorAction SilentlyContinue
  if ($still) { $still | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2 }
}

# ---------- 3. fetch from GitHub, fall back to the local copy
$tmp = Join-Path $env:TEMP ('durniti_' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp -Force | Out-Null
function Fetch($label, $path, $mustContain) {
  $out = Join-Path $tmp ([IO.Path]::GetFileName($path))
  foreach ($base in $SRC) {
    $url = "$base/$path"
    try {
      Say "  Downloading $label  <-  $url" 'DarkGray'
      Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing -TimeoutSec 45
      $len = (Get-Item $out).Length
      $skip = [Math]::Max(0, [Math]::Min(8191, $len - 1))
      $head = ''
      try { $head = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($out)[0..$skip]) } catch {}
      if ($mustContain -and ($head -notlike "*$mustContain*")) { throw "file does not look right (no '$mustContain')" }
      Say "    OK  $(KB $len)" 'Green'
      return $out
    } catch {
      Say "    failed: $($_.Exception.Message)" 'Yellow'
    }
  }
  $local = Join-Path $here ([IO.Path]::GetFileName($path))
  if (Test-Path $local) { Say "    using the local copy next to this script" 'Yellow'; return $local }
  Say "  ERROR: could not download $label from GitHub (no internet or repo down)." 'Red'
  return $null
}

$panelSrc = Fetch 'panel engine' 'durniti-panel.js' '__durnitiHook'
if (-not $panelSrc) { exit 1 }

# already patched before? then only the engine needs refreshing - no locked asar, no risk
$alreadyPatched = Test-Path $panelAt
if ($alreadyPatched) {
  Say "  app.asar is already patched - refreshing the engine only." 'Cyan'
} else {
  $asarSrc = Fetch 'patched app.asar' 'exe-patch/app.asar' 'durniti-panel.js'
  if (-not $asarSrc) { exit 1 }

  $bak = "$target.orig"
  if (-not (Test-Path $bak)) {
    try { Copy-Item $target $bak -Force; Say "  Backup saved: app.asar.orig" 'DarkGray' }
    catch { Say "  WARNING: backup failed ($($_.Exception.Message)). Continuing." 'Yellow' }
  }

  $copied = $false
  for ($i = 1; $i -le 5; $i++) {
    try { Copy-Item $asarSrc $target -Force; $copied = $true; break }
    catch { Say "  Attempt $i failed: $($_.Exception.Message)" 'Yellow'; Start-Sleep -Seconds 2 }
  }
  if (-not $copied) {
    Say ""
    Say "  ERROR: Windows refuses to replace app.asar." 'Red'
    Say "  1) Task Manager -> end every 'Call of Durniti' process" 'Yellow'
    Say "  2) right-click install-panel.bat -> Run as administrator" 'Yellow'
    exit 1
  }
  $h1 = (Get-FileHash $asarSrc -Algorithm SHA256).Hash
  $h2 = (Get-FileHash $target  -Algorithm SHA256).Hash
  if ($h1 -ne $h2) { Say "  ERROR: the file on disk does not match the download (antivirus?)." 'Red'; exit 1 }
  Say "  app.asar patched and verified (SHA-256 match)" 'Green'
}

# ---------- 4. the engine file the patched main.js prefers over its bundled copy
Copy-Item $panelSrc $panelAt -Force
Say "  Panel engine installed: $(KB (Get-Item $panelAt).Length) at $panelAt" 'Green'

Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Say ""
Say "  [OK] Done - start 'Call of Durniti'." 'Green'
Say "       Small D button on the left edge opens the panel. AIM is on by default." 'Green'
Say "       Re-run this file any time to pull the latest engine from GitHub." 'DarkGray'
Say "       Undo: restore-panel.bat" 'DarkGray'
Say ""
