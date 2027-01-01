#!/usr/bin/env bash
# FrameForge Studio - downloads everything it needs on first start, then runs (macOS / Linux)
cd "$(dirname "$0")" || exit 1
ROOT="$(pwd)"
RT="$ROOT/runtime"
TMP="$RT/download"
PY="$RT/python/bin/python3"
FF="$RT/ffmpeg/ffmpeg"
PYREL="https://github.com/astral-sh/python-build-standalone/releases/download/20241206"
PYVER="cpython-3.12.8+20241206"

say() { printf '  \033[36m%s\033[0m\n' "$*"; }
fail() { printf '\n  \033[31mSetup problem: %s\033[0m\n  Check your internet connection and run this script again.\n\n' "$*"; exit 1; }
fetch() { # url out
  if command -v curl >/dev/null 2>&1; then curl -L --fail --retry 3 --progress-bar -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then wget -q --show-progress -O "$2" "$1"
  else fail "curl or wget is needed"; fi
}

OS="$(uname -s)"; ARCH="$(uname -m)"
case "$OS-$ARCH" in
  Darwin-arm64)            PYPLAT="aarch64-apple-darwin";      FFURLS="https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffmpeg.zip https://evermeet.cx/ffmpeg/getrelease/zip" ;;
  Darwin-x86_64)           PYPLAT="x86_64-apple-darwin";       FFURLS="https://evermeet.cx/ffmpeg/getrelease/zip https://ffmpeg.martin-riedl.de/redirect/latest/macos/amd64/release/ffmpeg.zip" ;;
  Linux-x86_64)            PYPLAT="x86_64-unknown-linux-gnu";  FFURLS="https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz" ;;
  Linux-aarch64|Linux-arm64) PYPLAT="aarch64-unknown-linux-gnu"; FFURLS="https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linuxarm64-gpl.tar.xz" ;;
  *) fail "unsupported system $OS $ARCH" ;;
esac

mkdir -p "$TMP"

# ---------------- Python (portable, private to FrameForge)
if ! "$PY" --version >/dev/null 2>&1; then
  say "First start: downloading Python (about 30 MB)..."
  fetch "$PYREL/$PYVER-$PYPLAT-install_only.tar.gz" "$TMP/python.tar.gz" || fail "Python download failed"
  rm -rf "$RT/python"
  tar -xzf "$TMP/python.tar.gz" -C "$RT" || fail "could not unpack Python"
  rm -f "$TMP/python.tar.gz"
  "$PY" --version >/dev/null 2>&1 || fail "Python could not be set up"
fi

# ---------------- FFmpeg (video engine)
if ! "$FF" -version >/dev/null 2>&1; then
  ok=0
  for u in $FFURLS; do
    say "First start: downloading the FFmpeg video engine (one time only)..."
    rm -rf "$TMP/ffx"; mkdir -p "$TMP/ffx" "$RT/ffmpeg"
    case "$u" in *.tar.xz) f="$TMP/ff.tar.xz" ;; *) f="$TMP/ff.zip" ;; esac
    if fetch "$u" "$f"; then
      say "Unpacking FFmpeg..."
      if [ "${f##*.}" = "xz" ]; then tar -xJf "$f" -C "$TMP/ffx"; else (cd "$TMP/ffx" && unzip -q "$f" 2>/dev/null || tar -xf "$f"); fi
      bin="$(find "$TMP/ffx" -type f -name ffmpeg | head -n 1)"
      if [ -n "$bin" ]; then cp "$bin" "$FF" && chmod +x "$FF"; fi
      rm -rf "$f" "$TMP/ffx"
      if "$FF" -version >/dev/null 2>&1; then ok=1; break; fi
    fi
    say "That source did not work, trying another one..."
  done
  if [ $ok -eq 0 ]; then
    say "Trying the FFmpeg package from PyPI instead..."
    "$PY" -m pip install --quiet --disable-pip-version-check imageio-ffmpeg || \
      { command -v ffmpeg >/dev/null 2>&1 && say "Using the ffmpeg already on this computer." ; } || fail "could not download FFmpeg"
  fi
fi
rm -rf "$TMP"
say "Everything is ready."

# ---------------- Linux: put FrameForge in the applications menu and on the desktop (first start, or if the folder moved)
if [ "$(uname -s)" = "Linux" ]; then
  HERE="$(pwd)"; APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"; L="$APPS/frameforge-studio.desktop"
  if ! grep -qsF "Path=$HERE" "$L"; then
    mkdir -p "$APPS"
    printf '[Desktop Entry]\nType=Application\nName=FrameForge Studio\nComment=Video editor\nExec=bash "%s/start_mac_linux.sh" --app --auto-exit\nPath=%s\nIcon=%s/frameforge.png\nTerminal=false\nCategories=AudioVideo;Video;\n' "$HERE" "$HERE" "$HERE" > "$L"
    chmod +x "$L"
    DESK="$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")"
    if [ -d "$DESK" ] && [ "$DESK" != "$HOME" ]; then
      cp "$L" "$DESK/FrameForge Studio.desktop" && chmod +x "$DESK/FrameForge Studio.desktop"
      command -v gio >/dev/null 2>&1 && gio set "$DESK/FrameForge Studio.desktop" metadata::trusted true >/dev/null 2>&1
    fi
    say "Added a FrameForge Studio icon to your applications menu and desktop."
  fi
fi

[ -x "$FF" ] && export FFMPEG="$FF"
exec "$PY" server.py "$@"
