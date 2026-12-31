# DURNITI panel - shared helpers (dot-sourced by install-panel.ps1 / verify-panel.ps1 / restore-panel.ps1)
# Every file the panel needs is downloaded from GitHub at run time; nothing is bundled with these scripts.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if ($PSScriptRoot) { $script:Here = $PSScriptRoot } else { $script:Here = Split-Path -Parent $MyInvocation.MyCommand.Path }
$script:Stamp = [DateTime]::UtcNow.Ticks
$script:SRC = @(
  'https://raw.githubusercontent.com/tofazzalhacker3-cloud/Call-Of-Durnini/main',
  'https://cdn.jsdelivr.net/gh/tofazzalhacker3-cloud/Call-Of-Durnini@main'
)
$script:LogLines = New-Object System.Collections.Generic.List[string]
$script:Checks   = New-Object System.Collections.Generic.List[string]

function Say($msg, $color = 'Gray') {
  Write-Host $msg -ForegroundColor $color
  try { $script:LogLines.Add(('[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $msg)) } catch {}
}
function KB($n) { '{0:N0} KB' -f ($n / 1KB) }

# ---------------------------------------------------------------- what "patched" really means
# A loose durniti-panel.js next to app.asar proves nothing: the injection code has to be INSIDE app.asar.
function Get-FileText($path) {
  try {
    if (-not $path) { return '' }
    if (-not (Test-Path $path -PathType Leaf)) { return '' }
    if ((Get-Item $path).Length -gt 64MB) { return '' }
    return [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($path))
  } catch { return '' }
}
function Test-AsarPatched($path) {
  $t = Get-FileText $path
  if (-not $t) { return $false }
  return ($t.Contains('PANEL_FILE') -and $t.Contains('durniti-panel.js'))
}
function Test-EngineOk($path) {
  $t = Get-FileText $path
  if (-not $t) { return $false }
  return ($t.Contains('__durnitiHook') -and $t.Contains('durniti-telemetry'))
}

# ---------------------------------------------------------------- is this the game folder?
function Test-GameDir($p) {
  if (-not $p) { return $false }
  if (-not (Test-Path (Join-Path $p 'resources\app.asar'))) { return $false }
  $exe = Get-ChildItem $p -Filter *.exe -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'urniti' }
  if ($exe) { return $true }
  return [bool]($p -match 'urniti')
}

# ---------------------------------------------------------------- find it: process -> registry -> shortcut -> disk
function Find-GameDir {
  foreach ($p in (Get-GameProcs)) {
    try { $d = Split-Path -Parent $p.Path; if (Test-GameDir $d) { return $d } } catch {}
  }
  $keys = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  foreach ($k in $keys) {
    foreach ($e in (Get-ItemProperty $k -ErrorAction SilentlyContinue)) {
      if (-not $e.DisplayName) { continue }
      if ($e.DisplayName -notmatch 'urniti') { continue }
      foreach ($cand in @($e.InstallLocation, $e.DisplayIcon, $e.UninstallString)) {
        if (-not $cand) { continue }
        $cand = ($cand -replace '"', '').Trim()
        if ($cand -match '(?i)\.exe') { $cand = Split-Path -Parent $cand }
        if (Test-GameDir $cand) { return $cand }
      }
    }
  }
  $sh = $null
  $menus = @(
    [Environment]::GetFolderPath('Desktop'),
    [Environment]::GetFolderPath('CommonDesktopDirectory'),
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
    (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')
  )
  foreach ($dir in $menus) {
    if (-not $dir) { continue }
    if (-not (Test-Path $dir)) { continue }
    foreach ($lnk in (Get-ChildItem $dir -Filter *.lnk -Recurse -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'urniti' })) {
      try {
        if (-not $sh) { $sh = New-Object -ComObject WScript.Shell }
        $t = $sh.CreateShortcut($lnk.FullName).TargetPath
        if ($t) { $d = Split-Path -Parent $t; if (Test-GameDir $d) { return $d } }
      } catch {}
    }
  }
  $roots = @(
    (Join-Path $env:LOCALAPPDATA 'Programs'), $env:LOCALAPPDATA, $env:ProgramFiles, ${env:ProgramFiles(x86)},
    (Join-Path $env:USERPROFILE 'Desktop'), (Join-Path $env:USERPROFILE 'Downloads'),
    (Join-Path $env:USERPROFILE 'AppData\Roaming')
  )
  foreach ($r in $roots) {
    if (-not $r) { continue }
    if (-not (Test-Path $r)) { continue }
    foreach ($d in (Get-ChildItem $r -Directory -ErrorAction SilentlyContinue)) {
      if (Test-GameDir $d.FullName) { return $d.FullName }
      foreach ($g in (Get-ChildItem $d.FullName -Directory -ErrorAction SilentlyContinue)) {
        if (Test-GameDir $g.FullName) { return $g.FullName }
      }
    }
  }
  return $null
}

function Pick-GameDir {
  try {
    Add-Type -AssemblyName System.Windows.Forms | Out-Null
    $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
    $dlg.Description = 'Pick the game folder - it holds "Call of Durniti.exe" and a "resources" folder'
    $dlg.ShowNewFolderButton = $false
    if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
      $d = $dlg.SelectedPath
      if (Test-Path (Join-Path $d 'Call of Durniti.exe')) { $d = Split-Path -Parent (Join-Path $d 'Call of Durniti.exe') }
      return $d
    }
  } catch { Say ('  (folder dialog unavailable: {0})' -f $_.Exception.Message) 'DarkGray' }
  return $null
}

# ---------------------------------------------------------------- the game has to be closed
function Get-GameProcs { @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match 'urniti' }) }
function Stop-Game {
  $p = Get-GameProcs
  if (-not $p) { return }
  if ($p.Count -eq 0) { return }
  Say ('  Closing the game first ({0} process)...' -f $p.Count) 'Yellow'
  $p | ForEach-Object { try { $_.CloseMainWindow() | Out-Null } catch {} }
  Start-Sleep -Seconds 2
  (Get-GameProcs) | ForEach-Object { try { $_.Kill() } catch {} }
  Start-Sleep -Seconds 2
}

# ---------------------------------------------------------------- writing into the game folder
function Test-Writable($path) {
  try { $s = [IO.File]::Open($path, 'Open', 'ReadWrite', 'None'); $s.Close(); return $true } catch { return $false }
}
function Invoke-Elevated($self, $extra) {
  Say '  Windows is about to ask for administrator rights...' 'Yellow'
  try {
    $arg = '-NoProfile -ExecutionPolicy Bypass -File "{0}" {1}' -f $self, $extra
    Start-Process -FilePath 'powershell.exe' -ArgumentList $arg -Verb RunAs | Out-Null
    return $true
  } catch {
    Say ('  elevation refused: {0}' -f $_.Exception.Message) 'Red'
    return $false
  }
}

# ---------------------------------------------------------------- downloads: mirror + cache buster
function Fetch($label, $relPath, $mustContain) {
  if (-not $script:Tmp) {
    $script:Tmp = Join-Path $env:TEMP ('durniti_' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $script:Tmp -Force | Out-Null
  }
  $name = [IO.Path]::GetFileName($relPath)
  $out = Join-Path $script:Tmp $name
  foreach ($base in $script:SRC) {
    $url = '{0}/{1}' -f $base, $relPath
    try {
      Say ('  Downloading {0}  <-  {1}' -f $label, $url) 'DarkGray'
      Invoke-WebRequest -Uri ($url + '?v=' + $script:Stamp) -OutFile $out -UseBasicParsing -TimeoutSec 60
      $len = (Get-Item $out).Length
      if ($len -lt 200) { throw ('too small: {0} bytes' -f $len) }
      if ($mustContain) {
        $t = Get-FileText $out
        if (-not $t -or -not $t.Contains($mustContain)) { throw ('the download does not contain {0}' -f $mustContain) }
      }
      Say ('    OK  {0}' -f (KB $len)) 'Green'
      return $out
    } catch { Say ('    failed: {0}' -f $_.Exception.Message) 'Yellow' }
  }
  $local = Join-Path $script:Here $name
  if (Test-Path $local) { Say '    using the local copy next to this script' 'Yellow'; return $local }
  Say ('  ERROR: could not download {0} from GitHub.' -f $label) 'Red'
  return $null
}

# ---------------------------------------------------------------- report
function Check($good, $label, $detail) {
  $mark = 'FAIL'; $color = 'Red'
  if ($good) { $mark = 'PASS'; $color = 'Green' }
  $line = '  [{0}] {1}' -f $mark, $label
  if ($detail) { $line = $line + '  -  ' + $detail }
  Say $line $color
  try { $script:Checks.Add($line) } catch {}
}
function Save-Report($file) {
  try {
    $p = Join-Path $script:Here $file
    [IO.File]::WriteAllLines($p, $script:LogLines)
    Say ('  Log saved: {0}' -f $p) 'DarkGray'
  } catch {}
}
