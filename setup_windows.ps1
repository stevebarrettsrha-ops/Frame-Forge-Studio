param([switch]$ShortcutOnly)
# FrameForge Studio - downloads everything it needs on first start (Windows)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

$Root  = $PSScriptRoot
$RT    = Join-Path $Root 'runtime'
$Tmp   = Join-Path $RT 'download'
$PyDir = Join-Path $RT 'python'
$PyExe = Join-Path $PyDir 'python.exe'
$FfExe = Join-Path $RT 'ffmpeg\ffmpeg.exe'

$PyUrl  = 'https://github.com/astral-sh/python-build-standalone/releases/download/20241206/cpython-3.12.8+20241206-x86_64-pc-windows-msvc-install_only.tar.gz'
$FfUrls = @(
  'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip',
  'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
)

function Say($m) { Write-Host "  $m" -ForegroundColor Cyan }

function Get-File($url, $out) {
  if (Test-Path $out) { Remove-Item $out -Force }
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  if ($curl) {
    & $curl.Source -L --fail --retry 3 --retry-delay 2 --progress-bar -o $out $url
    if ($LASTEXITCODE -ne 0) { throw "download failed (curl error $LASTEXITCODE)" }
  } else {
    Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing
  }
}

function Expand-Any($archive, $dest) {
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
  if ($tar) {
    & $tar.Source -xf $archive -C $dest
    if ($LASTEXITCODE -eq 0) { return }
  }
  if ($archive -like '*.zip') { Expand-Archive -Path $archive -DestinationPath $dest -Force }
  else { throw "Windows 10 or newer is needed to unpack $archive" }
}

function New-Shortcut($lnkPath) {
  $ws = New-Object -ComObject WScript.Shell
  $lnk = $ws.CreateShortcut($lnkPath)
  $lnk.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
  $lnk.Arguments = '"' + (Join-Path $Root 'FrameForge Studio.vbs') + '"'
  $lnk.WorkingDirectory = $Root
  $lnk.IconLocation = (Join-Path $Root 'frameforge.ico') + ',0'
  $lnk.Description = 'FrameForge Studio - video editor'
  $lnk.Save()
}

function Add-Shortcuts {
  try {
    New-Shortcut (Join-Path ([Environment]::GetFolderPath('Desktop')) 'FrameForge Studio.lnk')
    New-Shortcut (Join-Path ([Environment]::GetFolderPath('Programs')) 'FrameForge Studio.lnk')
    Say 'FrameForge Studio icon added to your Desktop and Start menu.'
    return $true
  } catch {
    Say "Could not add the desktop icon ($($_.Exception.Message))."
    return $false
  }
}

if ($ShortcutOnly) { [void](Add-Shortcuts); exit 0 }

function Test-Exe($exe, $arg) {
  if (-not (Test-Path $exe)) { return $false }
  try { & $exe $arg *> $null; return ($LASTEXITCODE -eq 0) } catch { return $false }
}

try {
  New-Item -ItemType Directory -Force -Path $RT, $Tmp | Out-Null

  # ---------------- Python (portable, private to FrameForge)
  if (-not (Test-Exe $PyExe '--version')) {
    Say 'First start: downloading Python (about 30 MB)...'
    $f = Join-Path $Tmp 'python.tar.gz'
    Get-File $PyUrl $f
    Say 'Unpacking Python...'
    if (Test-Path $PyDir) { Remove-Item $PyDir -Recurse -Force }
    Expand-Any $f $RT
    Remove-Item $f -Force
    if (-not (Test-Exe $PyExe '--version')) { throw 'Python could not be set up.' }
  }

  # ---------------- FFmpeg (video engine)
  if (-not (Test-Exe $FfExe '-version')) {
    $ok = $false
    foreach ($u in $FfUrls) {
      try {
        Say 'First start: downloading the FFmpeg video engine (100-200 MB, one time only)...'
        $z = Join-Path $Tmp 'ffmpeg.zip'
        Get-File $u $z
        Say 'Unpacking FFmpeg...'
        $x = Join-Path $Tmp 'ffx'
        if (Test-Path $x) { Remove-Item $x -Recurse -Force }
        Expand-Any $z $x
        $found = Get-ChildItem -Path $x -Recurse -Filter 'ffmpeg.exe' | Select-Object -First 1
        if ($found) {
          New-Item -ItemType Directory -Force -Path (Split-Path $FfExe) | Out-Null
          Copy-Item $found.FullName $FfExe -Force
          $ok = Test-Exe $FfExe '-version'
        }
        Remove-Item $z, $x -Recurse -Force -ErrorAction SilentlyContinue
        if ($ok) { break }
      } catch {
        Say "That source did not work ($($_.Exception.Message)). Trying another one..."
      }
    }
    if (-not $ok) {
      Say 'Trying the FFmpeg package from PyPI instead...'
      & $PyExe -m pip install --quiet --disable-pip-version-check imageio-ffmpeg
      if ($LASTEXITCODE -ne 0) { throw 'Could not download FFmpeg.' }
    }
  }

  Remove-Item $Tmp -Recurse -Force -ErrorAction SilentlyContinue
  $mark = Join-Path $RT 'shortcut.done'
  if (-not (Test-Path $mark)) { if (Add-Shortcuts) { 'ok' | Set-Content $mark } }
  Say 'Everything is ready.'
  exit 0
} catch {
  Write-Host ''
  Write-Host "  Setup problem: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host '  Check your internet connection, then run start_windows.bat again.' -ForegroundColor Red
  exit 1
}
