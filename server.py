"""FrameForge Studio - local server.

Run:  python server.py      (then your browser opens http://localhost:8765)
"""
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import urllib.request
import uuid
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
if sys.stdout is None or sys.stderr is None:  # started from the desktop icon (no console window)
    os.makedirs(os.path.join(os.path.dirname(os.path.abspath(__file__)), "data"), exist_ok=True)
    _log = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "log.txt"), "a", buffering=1, encoding="utf-8")
    sys.stdout = sys.stderr = _log
import audio  # noqa: E402
import bloodshot  # noqa: E402

# Windows sometimes maps .js to text/plain in the registry, which breaks the editor
for _ext, _type in ((".js", "application/javascript"), (".mjs", "application/javascript"), (".css", "text/css"),
                    (".html", "text/html"), (".svg", "image/svg+xml"), (".json", "application/json"),
                    (".mp4", "video/mp4"), (".m4a", "audio/mp4"), (".webm", "video/webm"), (".mp3", "audio/mpeg"),
                    (".wav", "audio/wav"), (".png", "image/png"), (".jpg", "image/jpeg"), (".webp", "image/webp"),
                    (".mov", "video/quicktime"), (".woff2", "font/woff2"), (".ttf", "font/ttf"), (".otf", "font/otf"), (".ogg", "audio/ogg"), (".flac", "audio/flac")):
    mimetypes.add_type(_type, _ext)

ROOT = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(ROOT, "web")
DATA = os.path.join(ROOT, "data")
MEDIA_DIR = os.path.join(DATA, "media")
CACHE = os.path.join(DATA, "cache")
PROJECTS = os.path.join(DATA, "projects")
JOBS_DIR = os.path.join(DATA, "jobs")
EXPORTS = os.path.join(ROOT, "exports")
LUTS = os.path.join(DATA, "luts")
FONTS = os.path.join(DATA, "fonts")
MODELS = os.path.join(DATA, "models")
SCENES3D = os.path.join(DATA, "scenes3d")
for d in (DATA, MEDIA_DIR, CACHE, PROJECTS, JOBS_DIR, EXPORTS, LUTS, FONTS, MODELS, SCENES3D):
    os.makedirs(d, exist_ok=True)
bloodshot.MODELS, bloodshot.TMP = bloodshot.Path(MODELS), bloodshot.Path(SCENES3D)

NOWIN = 0x08000000 if os.name == "nt" else 0
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".avif", ".heic", ".jfif"}
BROWSER_IMG = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".avif", ".jfif"}
AUDIO_EXT = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".flac", ".wma", ".aiff", ".aif", ".ac3", ".amr"}
BROWSER_AUDIO = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".flac"}
PLAY_VCODEC = {"h264", "vp8", "vp9", "av1"}
PLAY_ACODEC = {"aac", "mp3", "opus", "vorbis", None}
PLAY_CONT = {".mp4", ".m4v", ".webm", ".mov"}


# ------------------------------------------------------------------ ffmpeg
def find_ffmpeg():
    exe = "ffmpeg.exe" if os.name == "nt" else "ffmpeg"
    cands = [os.environ.get("FFMPEG"), os.path.join(ROOT, "runtime", "ffmpeg", exe), os.path.join(ROOT, "ffmpeg", exe)]
    for c in cands:
        if c and os.path.isfile(c):
            return c
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass
    return shutil.which("ffmpeg")


FF = find_ffmpeg()


def ff(args, timeout=None, capture=True):
    return subprocess.run([FF, "-hide_banner", "-nostdin"] + args, capture_output=capture,
                          timeout=timeout, creationflags=NOWIN)


def probe(path):
    r = ff(["-i", path], timeout=60)
    txt = r.stderr.decode("utf-8", "ignore")
    info = {"duration": 0.0, "width": 0, "height": 0, "fps": 0, "vcodec": None, "acodec": None,
            "hasAudio": False, "hasVideo": False, "rotate": 0}
    m = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", txt)
    if m:
        info["duration"] = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    for line in txt.splitlines():
        if "Stream #" not in line:
            continue
        if "Video:" in line and not info["hasVideo"]:
            if "(attached pic)" in line:
                continue
            info["hasVideo"] = True
            mc = re.search(r"Video: (\w+)", line)
            info["vcodec"] = mc.group(1) if mc else None
            ms = re.search(r", (\d{2,5})x(\d{2,5})", line)
            if ms:
                info["width"], info["height"] = int(ms.group(1)), int(ms.group(2))
            mf = re.search(r"([\d.]+) fps", line)
            if mf:
                info["fps"] = float(mf.group(1))
            info["pix10"] = "10le" in line or "p10" in line
            info["tagged"] = bool(re.search(r"bt709|smpte170m|bt470bg|bt2020", line))
        elif "Audio:" in line and not info["hasAudio"]:
            info["hasAudio"] = True
            mc = re.search(r"Audio: (\w+)", line)
            info["acodec"] = mc.group(1) if mc else None
    mr = re.search(r"rotation of (-?[\d.]+) degrees", txt)
    if mr:
        rot = int(round(float(mr.group(1)))) % 360
        info["rotate"] = rot
        if rot in (90, 270):
            info["width"], info["height"] = info["height"], info["width"]
    return info


# ------------------------------------------------------------------- media
LOCK = threading.RLock()
MEDIA_FILE = os.path.join(DATA, "media.json")
MEDIA = {}
WORK = ThreadPoolExecutor(max_workers=2)


def load_media():
    global MEDIA
    try:
        with open(MEDIA_FILE, "r", encoding="utf-8") as f:
            MEDIA = json.load(f)
    except Exception:
        MEDIA = {}
    for m in MEDIA.values():
        if m.get("status") == "processing":
            WORK.submit(process_media, m["id"])


def save_media():
    with LOCK:
        tmp = MEDIA_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(MEDIA, f, indent=1)
        os.replace(tmp, MEDIA_FILE)


def cdir(mid):
    d = os.path.join(CACHE, mid)
    os.makedirs(d, exist_ok=True)
    return d


def register(path, copied=False, name=None):
    path = os.path.abspath(path)
    ext = os.path.splitext(path)[1].lower()
    info = probe(path)
    if copied and info["hasAudio"] and not info["hasVideo"] and info["duration"] < 0.05:
        new = os.path.splitext(path)[0] + "_rec.wav"
        if ff(["-y", "-i", path, "-ar", "48000", new], timeout=600).returncode == 0:
            os.remove(path)
            path, ext, info = new, ".wav", probe(new)
    if not info["hasVideo"] and not info["hasAudio"]:
        raise ValueError(f"Can't read '{os.path.basename(path)}' - unsupported or damaged file.")
    if ext in IMAGE_EXT or (info["hasVideo"] and not info["hasAudio"] and info["vcodec"] in
                            ("png", "mjpeg", "webp", "bmp", "tiff") and info["duration"] < 0.1):
        typ = "image"
    elif info["hasVideo"]:
        typ = "video"
    else:
        typ = "audio"
    mid = uuid.uuid4().hex[:12]
    needs = False
    if typ == "video":
        needs = (ext not in PLAY_CONT or info["vcodec"] not in PLAY_VCODEC or info["acodec"] not in PLAY_ACODEC
                 or max(info["width"], info["height"]) > 2560 or info.get("pix10"))
        if ext == ".gif":
            needs = True
    elif typ == "image":
        needs = ext not in BROWSER_IMG or max(info["width"], info["height"]) > 3000
    else:
        needs = ext not in BROWSER_AUDIO
    m = {"id": mid, "name": name or os.path.basename(path), "path": path, "type": typ,
         "width": info["width"], "height": info["height"], "duration": round(info["duration"], 4),
         "fps": info["fps"], "hasAudio": info["hasAudio"], "vcodec": info["vcodec"], "acodec": info["acodec"],
         "size": os.path.getsize(path), "copied": copied, "tagged": info.get("tagged", False), "needsProxy": needs, "proxy": False,
         "thumb": False, "strip": 0, "peaks": False, "status": "processing", "added": time.time()}
    with LOCK:
        MEDIA[mid] = m
        save_media()
    WORK.submit(process_media, mid)
    return m


def add_clip(path, name):
    """Copy a finished clip into the media library."""
    dest = os.path.join(MEDIA_DIR, f"{safe_name(name, 'clip')}_{uuid.uuid4().hex[:6]}.mp4")
    shutil.copyfile(path, dest)
    return register(dest, copied=True, name=name + ".mp4")


def process_media(mid):
    m = MEDIA.get(mid)
    if not m:
        return
    d = cdir(mid)
    try:
        src = m["path"]
        if m["type"] in ("video", "image"):
            t = 0 if m["type"] == "image" else min(1.0, m["duration"] / 3)
            ff(["-y", "-ss", str(t), "-i", src, "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "4",
                os.path.join(d, "thumb.jpg")], timeout=120)
            m["thumb"] = os.path.exists(os.path.join(d, "thumb.jpg"))
        if m["type"] == "video":
            n = int(min(40, max(4, m["duration"] / 2)))
            tmp = os.path.join(d, "st")
            os.makedirs(tmp, exist_ok=True)
            for i in range(n):
                tt = m["duration"] * (i + 0.5) / n
                ff(["-y", "-ss", f"{tt:.3f}", "-i", src, "-frames:v", "1", "-vf", "scale=-2:60", "-q:v", "6",
                    os.path.join(tmp, f"f{i:03d}.jpg")], timeout=60)
            r = ff(["-y", "-framerate", "1", "-i", os.path.join(tmp, "f%03d.jpg"), "-vf", f"tile={n}x1",
                    "-frames:v", "1", "-q:v", "5", os.path.join(d, "strip.jpg")], timeout=120)
            shutil.rmtree(tmp, ignore_errors=True)
            if r.returncode == 0:
                m["strip"] = n
        if m["hasAudio"]:
            make_peaks(m, d)
        if m["needsProxy"]:
            m["status"] = "proxy"
            save_media()
            make_proxy(m, d)
        m["status"] = "ready"
    except Exception as e:
        traceback.print_exc()
        m["status"] = "ready"
        m["error"] = str(e)
    save_media()


def make_peaks(m, d):
    dur = max(0.1, m["duration"])
    pps = 50 if dur <= 600 else max(1, int(30000 / dur))
    n = max(1, int(8000 / pps))
    r = ff(["-i", m["path"], "-vn", "-af",
            f"aresample=8000,aformat=channel_layouts=mono,asetnsamples=n={n}:p=0,astats=metadata=1:reset=1,"
            f"ametadata=mode=print:key=lavfi.astats.Overall.Peak_level:file=-", "-f", "null", "-"], timeout=3600)
    peaks = []
    for line in r.stdout.decode("utf-8", "ignore").splitlines():
        if "Peak_level=" in line:
            v = line.split("=", 1)[1].strip()
            try:
                db = float(v)
                peaks.append(max(0, min(100, int(round(10 ** (db / 20) * 100)))))
            except ValueError:
                peaks.append(0)
    with open(os.path.join(d, "peaks.json"), "w") as f:
        json.dump({"pps": pps, "peaks": peaks}, f)
    m["peaks"] = True


def make_proxy(m, d):
    if m["type"] == "video":
        out = os.path.join(d, "proxy.mp4")
        vf = "scale='min(1280,iw)':-2:flags=bicubic,format=yuv420p"
        args = ["-y", "-i", m["path"], "-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "26",
                "-g", "15", "-r", str(min(60, round(m["fps"] or 30)))]
        args += ["-c:a", "aac", "-b:a", "128k", "-ac", "2"] if m["hasAudio"] else ["-an"]
        r = ff(args + ["-movflags", "+faststart", out])
    elif m["type"] == "image":
        out = os.path.join(d, "proxy.jpg")
        r = ff(["-y", "-i", m["path"], "-frames:v", "1", "-vf", "scale='min(2048,iw)':-2", "-q:v", "3", out])
    else:
        out = os.path.join(d, "proxy.m4a")
        r = ff(["-y", "-i", m["path"], "-vn", "-c:a", "aac", "-b:a", "160k", out])
    m["proxy"] = r.returncode == 0 and os.path.exists(out)
    m["proxyFile"] = out if m["proxy"] else None


def make_reversed(src, m, a0, a1):
    """Reverse [a0, a1] of src in 4-second pieces (keeps memory low), then join them back to front."""
    tmp = os.path.join(CACHE, m["id"], "rev")
    os.makedirs(tmp, exist_ok=True)
    try:
        piece, t, parts = 4.0, a0, []
        while t < a1 - 0.01:
            d = min(piece, a1 - t)
            out = os.path.join(tmp, f"p{len(parts):05d}.mp4")
            args = ["-y", "-ss", f"{t:.3f}", "-t", f"{d:.3f}", "-i", src["path"], "-vf", "reverse",
                    "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", "-g", "30"]
            args += ["-af", "areverse", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2"] if src["hasAudio"] else ["-an"]
            r = ff(args + [out])
            if r.returncode != 0:
                raise RuntimeError(r.stderr.decode("utf-8", "ignore")[-400:])
            parts.append((out, d))
            t += d
        lst = os.path.join(tmp, "list.txt")
        with open(lst, "w", encoding="utf-8") as f:
            for pth, d in reversed(parts):
                f.write(f"file '{os.path.basename(pth)}'\n")
        r = ff(["-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", "-movflags", "+faststart", m["path"]])
        if r.returncode != 0:
            raise RuntimeError(r.stderr.decode("utf-8", "ignore")[-400:])
        info = probe(m["path"])
        m.update(duration=round(info["duration"], 4), width=info["width"], height=info["height"],
                 size=os.path.getsize(m["path"]))
        process_media(m["id"])
    except Exception as e:
        traceback.print_exc()
        m["status"], m["error"] = "ready", f"Reverse failed: {e}"
        save_media()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def play_path(m):
    if m.get("needsProxy"):
        return m.get("proxyFile") if m.get("proxy") else None
    return m["path"]


def safe_name(s, default="Untitled"):
    s = re.sub(r"[^\w\- .]", "", str(s or "")).strip()
    return s[:80] or default


# -------------------------------------------------------------------- frames in / out
# The editor draws every frame on the graphics card. The server only decodes source video to raw frames and
# encodes finished frames, so any format FFmpeg can read or write works.
class Pipe:
    """An FFmpeg process we read raw frames from (decoder) or write raw frames to (encoder)."""

    def __init__(self, args, write=False):
        self.t, self.err, self.lock = time.time(), [], threading.Lock()
        self.pr = subprocess.Popen([FF, "-hide_banner", "-loglevel", "error", "-y"] + args, bufsize=0, creationflags=NOWIN,
                                   stdin=subprocess.PIPE if write else subprocess.DEVNULL,
                                   stdout=subprocess.DEVNULL if write else subprocess.PIPE, stderr=subprocess.PIPE)
        self.th = threading.Thread(target=self._err, daemon=True)
        self.th.start()

    def _err(self):
        for line in self.pr.stderr:
            self.err.append(line.decode("utf-8", "ignore"))
            del self.err[:-30]

    def read(self, n):
        self.t = time.time()
        buf, got, mv = bytearray(n), 0, None
        mv = memoryview(buf)
        while got < n:
            k = self.pr.stdout.readinto(mv[got:])
            if not k:
                break
            got += k
        return mv[:got]

    def message(self):
        self.th.join(timeout=1)
        return "".join(self.err)[-800:].strip()

    def kill(self):
        try:
            self.pr.kill()
        except OSError:
            pass


PIPES = {}


def reap_pipes():
    while True:
        time.sleep(30)
        for k, p in list(PIPES.items()):
            if time.time() - p.t > 600:
                p.kill()
                PIPES.pop(k, None)


def open_decoder(m, b):
    fps, speed, n = int(b["fps"]), float(b.get("speed") or 1), int(b["n"])
    w, h, ss = int(b["w"]) // 2 * 2, int(b["h"]) // 2 * 2, max(0.0, float(b["ss"]))
    ss = min(ss, max(0.0, float(m["duration"] or 0) - 0.1))
    f = ["setpts=(PTS-STARTPTS)/" + audio.num(speed)]
    if b.get("stab"):
        f.insert(0, "deshake=rx=32:ry=32")
    if b.get("clean"):
        f.insert(0, "hqdn3d=4:3:6:4.5")
    if b.get("smooth") and speed < 0.99:
        f.append(f"minterpolate=fps={fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1")
    f.append(f"fps={fps}")
    mat = "auto" if m.get("tagged") else ("bt709" if min(m["width"], m["height"]) >= 700 else "bt601")
    f.append(f"scale={w}:{h}:flags=bicubic:in_color_matrix={mat}:out_color_matrix=bt709:out_range=tv")
    f.append(f"format=yuv420p,tpad=stop_mode=clone:stop=-1,trim=end_frame={n}")
    return Pipe(["-ss", audio.num(ss, 4), "-t", audio.num(n / fps * speed + 1, 3), "-i", m["path"], "-an", "-vf", ",".join(f),
                 "-f", "rawvideo", "pipe:1"])


def open_encoder(job, seg, w, h):
    st, fps = job["settings"], int(job["project"]["fps"])
    alpha = st["format"] == "mov-alpha"
    tags = ["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"]
    a = ["-f", "rawvideo", "-pix_fmt", "rgba" if alpha else "yuv420p", "-s", f"{w}x{h}", "-r", str(fps)] + ([] if alpha else tags) + ["-i", "pipe:0"]
    if alpha:
        a += ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-vendor", "apl0"]
    elif st["format"] in ("webm", "gif"):
        a += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p"]
    else:
        a += audio.encoder_args(st["encoder"], st["quality"], "mp4") + ["-g", str(fps * 2)]
    tmp = seg_path(job, seg) + (".part.mov" if alpha else ".part.mp4")
    p = Pipe(a + ([] if alpha else tags) + [tmp], write=True)
    p.tmp, p.seg, p.job, p.frames = tmp, seg, job, 0
    return p


# -------------------------------------------------------------------- jobs
JOBS = []
FORMATS = {"mp4": "mp4", "mov": "mov", "mkv": "mkv", "webm": "webm", "gif": "gif", "mov-alpha": "mov", "mp3": "mp3", "wav": "wav"}


def job_dir(j):
    return os.path.join(JOBS_DIR, j["id"])


def seg_path(j, seg):
    return os.path.join(job_dir(j), "v_" + re.sub(r"\W", "", seg) + (".mov" if j["settings"]["format"] == "mov-alpha" else ".mp4"))


def job_public(j):
    return {k: j.get(k) for k in ("id", "name", "status", "progress", "message", "eta", "output", "error", "created", "settings",
                                  "duration", "audio", "pcm")} | \
        {"idle": 0 if j.get("message") == "Joining picture and sound" else round(time.time() - j.get("beat", 0))}


def job_save(j):
    d = {k: v for k, v in j.items() if k not in ("mixer", "beat", "thread")}
    os.makedirs(job_dir(j), exist_ok=True)
    tmp = os.path.join(job_dir(j), "job.json.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f)
    os.replace(tmp, tmp[:-4])


def job_media(j):
    ids = {c.get("mediaId") for c in j["project"]["clips"]}
    return {k: v for k, v in MEDIA.items() if k in ids}


def job_audio(j):
    """Renders the audio first; picture export and sound-reactive visuals both use it."""
    try:
        mx = j["mixer"] = audio.AudioMix(FF, j["project"], job_media(j), job_dir(j))
        frames = mx.fr(j["duration"])
        j["audio"] = "working"
        mx.build(frames, lambda p: j.update(audio_progress=p))
        if j["settings"].get("needPcm") and mx.lists:
            out = os.path.join(job_dir(j), "mix.pcm")
            if not os.path.exists(out):
                G = audio.Graph()
                for p, _ in mx.lists:
                    G.inp(["-f", "concat", "-safe", "0", "-i", p])
                lab = mx.mix(G, 0)
                mx.run_ff(G.args() + ["-filter_complex", G.fc(), "-map", lab, "-ac", "1", "-ar", "24000", "-f", "s16le", out + ".part"], stall=900)
                os.replace(out + ".part", out)
            j["pcm"] = True
        j["audio"] = "ready"
        if j["settings"]["format"] in ("mp3", "wav"):
            job_finish(j, [])
    except audio.Cancelled:
        pass
    except Exception as e:
        traceback.print_exc()
        j.update(audio="error", status="error", error=str(e)[-1200:], message="Failed")


def job_finish(j, segs):
    try:
        st, fps, fmt = j["settings"], int(j["project"]["fps"]), j["settings"]["format"]
        mx, G, args = j["mixer"], audio.Graph(), []
        j.update(message="Joining picture and sound", eta=None)
        sec = mx.fr(j["duration"]) / fps
        only_audio = fmt in ("mp3", "wav")
        if not only_audio:
            lst = os.path.join(job_dir(j), "video.txt")
            with open(lst, "w", encoding="utf-8") as f:
                f.write("ffconcat version 1.0\n")
                for seg, n in segs:
                    f.write(f"file '{os.path.basename(seg_path(j, seg))}'\nduration {audio.num(n / fps, 6)}\n")
            G.inp(["-f", "concat", "-safe", "0", "-i", lst])
            args = ["-map", "0:v"]
        first = len(G.inputs)
        for p, _ in mx.lists:
            G.inp(["-f", "concat", "-safe", "0", "-i", p])
        has = bool(mx.lists) and fmt != "gif"
        if only_audio and not has:
            raise audio.RenderError("There is no sound on the timeline to export.")
        if fmt == "gif":
            w = min(int(st.get("gifWidth") or 640), 1280)
            G.add(f"[0:v]fps={min(fps, 20)},scale={w}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a[g]")
            args = ["-map", "[g]", "-loop", "0"]
        elif has:
            args += ["-map", mx.mix(G, first, st.get("loud"))]
        if fmt == "webm":
            args += ["-c:v", "libvpx-vp9", "-crf", "30", "-b:v", "0", "-row-mt", "1", "-cpu-used", "4", "-c:a", "libopus", "-b:a", "160k"]
        elif fmt == "mp3":
            args += ["-c:a", "libmp3lame", "-b:a", "256k"]
        elif fmt == "wav":
            args += ["-c:a", "pcm_s16le"]
        elif fmt != "gif":
            args += ["-c:v", "copy"] + (["-c:a", "aac", "-b:a", "192k"] if has else [])
            if fmt in ("mp4", "mov", "mov-alpha"):
                args += ["-movflags", "+faststart"]
            if st["encoder"] == "x265" and fmt in ("mp4", "mov"):
                args += ["-tag:v", "hvc1"]
        tmp = j["output"] + ".part." + FORMATS[fmt]
        a = G.args() + (["-filter_complex", G.fc()] if G.chains else []) + args + ["-t", audio.num(sec, 6), tmp]
        mx.run_ff(a, on_progress=lambda f, t: j.update(message=f"Joining picture and sound {int(min(100, t / max(sec, .01) * 100))}%"), stall=1800)
        os.replace(tmp, j["output"])
        j.update(status="done", progress=1.0, message="Finished", eta=0)
        shutil.rmtree(job_dir(j), ignore_errors=True)
    except audio.Cancelled:
        pass
    except Exception as e:
        traceback.print_exc()
        j.update(status="error", error=str(e)[-1200:], message="Failed")


def load_jobs():
    """Exports that were interrupted can be resumed: finished pieces are still on disk."""
    for d in os.listdir(JOBS_DIR):
        try:
            with open(os.path.join(JOBS_DIR, d, "job.json"), encoding="utf-8") as f:
                j = json.load(f)
            j.update(status="paused", message="Interrupted. Press Resume to carry on.")
            JOBS.append(j)
        except Exception:
            shutil.rmtree(os.path.join(JOBS_DIR, d), ignore_errors=True)
    JOBS.sort(key=lambda j: j["created"])


# ------------------------------------------------------------- captions
CAPS = {}


def run_captions(cid, m, a0, a1, model, lang):
    st, base = CAPS[cid], os.path.join(CACHE, "cap_" + cid)
    try:
        st["message"] = "Reading the sound"
        r = ff(["-y", "-ss", str(a0), "-t", str(a1 - a0), "-i", m["path"], "-vn", "-ac", "1", "-ar", "16000", base + ".wav"], timeout=3600)
        if r.returncode:
            raise RuntimeError("Could not read the sound of this clip.")
        pr = subprocess.Popen([sys.executable, os.path.join(ROOT, "captions.py"), base + ".wav", base + ".json", model, lang],
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=NOWIN, text=True, encoding="utf-8", errors="ignore")
        tail = ""
        for line in pr.stdout:
            line = line.strip()
            if line.startswith("PROGRESS"):
                st["message"], st["progress"] = "Listening", int(line.split()[1])
            elif line.startswith("ERROR"):
                raise RuntimeError(line[6:])
            elif line and line != "DONE":
                tail = line
                if line.startswith(("Installing", "Loading")):
                    st["message"] = line
        if pr.wait():
            raise RuntimeError(tail or "Speech recognition stopped.")
        with open(base + ".json", encoding="utf-8") as f:
            st.update(status="done", **json.load(f))
    except Exception as e:
        st.update(status="error", error=str(e))
    finally:
        for x in (".wav", ".json"):
            try:
                os.remove(base + x)
            except OSError:
                pass


# ------------------------------------------------------------- encoders
ENCODERS = [{"id": "x264", "label": "H.264 on the processor (works everywhere)", "ok": True}]


def check_encoders():
    r = ff(["-encoders"], timeout=30)
    txt = r.stdout.decode("utf-8", "ignore")
    cands = [("x265", "libx265", "H.265 on the processor (smaller files)"),
             ("nvenc", "h264_nvenc", "NVIDIA GPU (fast)"),
             ("qsv", "h264_qsv", "Intel Quick Sync GPU (fast)"),
             ("amf", "h264_amf", "AMD GPU (fast)"),
             ("vt", "h264_videotoolbox", "Apple VideoToolbox (fast)")]
    for eid, name, label in cands:
        if f" {name} " not in txt:
            continue
        ok = True
        if eid != "x265":
            pix = "nv12" if eid == "qsv" else "yuv420p"
            t = ff(["-f", "lavfi", "-i", "color=c=black:s=640x360:d=0.2", "-c:v", name, "-pix_fmt", pix,
                    "-f", "null", "-"], timeout=30)
            ok = t.returncode == 0
        if ok:
            ENCODERS.append({"id": eid, "label": label, "ok": True})


# ----------------------------------------------------------------- dialogs
def browse_files():
    if sys.platform == "darwin":
        script = ('set fs to choose file with prompt "Choose media" with multiple selections allowed\n'
                  'set out to ""\nrepeat with f in fs\nset out to out & POSIX path of f & linefeed\nend repeat\nreturn out')
        r = subprocess.run(["osascript", "-e", script], capture_output=True, text=True)
        return [p for p in r.stdout.splitlines() if p.strip()]
    if sys.platform.startswith("linux") and shutil.which("zenity"):
        r = subprocess.run(["zenity", "--file-selection", "--multiple", "--separator=\n"],
                           capture_output=True, text=True)
        return [p for p in r.stdout.splitlines() if p.strip()]
    import tkinter as tk
    from tkinter import filedialog
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    paths = filedialog.askopenfilenames(parent=root, title="Choose videos, photos or music")
    root.destroy()
    return list(paths)


LAST_PING = [time.time()]


def open_app(url):
    """Open the editor in its own app window (Edge / Chrome app mode), else the default browser."""
    cands = []
    if sys.platform == "win32":
        for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")):
            if base:
                cands += [os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"),
                          os.path.join(base, "Google", "Chrome", "Application", "chrome.exe")]
    elif sys.platform == "darwin":
        cands += ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
    else:
        cands += [shutil.which(x) for x in ("google-chrome", "google-chrome-stable", "brave-browser", "chromium", "chromium-browser", "microsoft-edge")]
    for exe in cands:
        if exe and os.path.exists(exe):
            try:
                subprocess.Popen([exe, f"--app={url}", "--window-size=1500,950", "--no-first-run", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"],
                                 creationflags=NOWIN, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                return
            except OSError:
                pass
    webbrowser.open(url)


def auto_exit_watch():
    """Desktop-launcher mode: stop the engine a while after the editor window closes (never mid-export)."""
    while True:
        time.sleep(15)
        busy = any(m.get("status") != "ready" for m in MEDIA.values()) or any(j["status"] in ("queued", "running") for j in bloodshot.JOBS.values()) or any("Joining" in (j.get("message") or "") and j["status"] == "running" for j in JOBS)
        if not busy and time.time() - LAST_PING[0] > 200:
            print("Editor window closed. Stopping.")
            os._exit(0)


def open_folder(path):
    if sys.platform == "win32":
        os.startfile(path)
    elif sys.platform == "darwin":
        subprocess.Popen(["open", path])
    else:
        subprocess.Popen(["xdg-open", path])


# ----------------------------------------------------------------- server
class Body:
    """Request body that knows how much of itself is still unread."""
    def __init__(self, f, left):
        self.f, self.left = f, left

    def read(self, n=-1):
        n = self.left if n is None or n < 0 else min(n, self.left)
        d = self.f.read(n) if n else b""
        self.left -= len(d)
        return d


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *a):
        pass

    def handle(self):
        # browsers drop idle connections all the time; that is not an error
        try:
            super().handle()
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError, TimeoutError):
            pass

    def send_json(self, obj, code=200):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def err(self, msg, code=400):
        self.send_json({"error": msg}, code)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""

    def jbody(self):
        b = self.body()
        return json.loads(b) if b else {}

    def send_bytes(self, b, ctype="application/octet-stream"):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def send_file(self, path, ctype=None, download_name=None):
        if not path or not os.path.exists(path):
            return self.err("not found", 404)
        size = os.path.getsize(path)
        ctype = ctype or mimetypes.guess_type(path)[0] or "application/octet-stream"
        rng = self.headers.get("Range")
        start, end = 0, size - 1
        code = 200
        if rng:
            m = re.match(r"bytes=(\d*)-(\d*)", rng)
            if m:
                if m.group(1):
                    start = int(m.group(1))
                    if m.group(2):
                        end = min(int(m.group(2)), size - 1)
                elif m.group(2):
                    start = max(0, size - int(m.group(2)))
                if start >= size:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                code = 206
        length = end - start + 1
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if code == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        if download_name:
            self.send_header("Content-Disposition", f'attachment; filename="{download_name}"')
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        try:
            with open(path, "rb") as f:
                f.seek(start)
                left = length
                while left > 0:
                    chunk = f.read(min(1 << 20, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            pass

    # ---------------------------------------------------------------- GET
    def do_GET(self):
        try:
            self.route("GET")
        except Exception as e:
            traceback.print_exc()
            self.err(str(e), 500)

    def do_POST(self):
        real = self.rfile
        self.rfile = Body(real, int(self.headers.get("Content-Length") or 0))
        try:
            self.route("POST")
        except Exception as e:
            traceback.print_exc()
            self.err(str(e), 500)
        finally:
            # leftovers of an unread body would be taken for the next request on this connection
            if self.rfile.left > 1 << 22:
                self.close_connection = True
            else:
                self.rfile.read(self.rfile.left)
            self.rfile = real

    def do_PUT(self):
        self.do_POST()

    def do_DELETE(self):
        try:
            self.route("DELETE")
        except Exception as e:
            traceback.print_exc()
            self.err(str(e), 500)

    def route(self, method):
        u = urlparse(self.path)
        p = unquote(u.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        parts = [unquote(x) for x in u.path.split("/") if x]

        if not p.startswith("/api/"):
            if method != "GET":
                return self.err("bad method", 405)
            rel, base = p.lstrip("/") or "index.html", WEB
            for pre, folder in (("luts/", LUTS), ("userfonts/", FONTS), ("clips3d/", os.path.join(ROOT, "bloodshot", "clips"))):
                if rel.startswith(pre):
                    rel, base = rel[len(pre):], folder
            full = os.path.normpath(os.path.join(base, rel))
            if not full.startswith(base + os.sep):
                return self.err("forbidden", 403)
            return self.send_file(full)

        api = parts[1:]
        if api == ["ping"]:
            LAST_PING[0] = time.time()
            return self.send_json({"ok": True})
        if api == ["quit"] and method == "POST":
            self.send_json({"ok": True})
            bloodshot.stop_all()
            threading.Timer(0.5, lambda: os._exit(0)).start()
            return
        if api == ["info"]:
            return self.send_json({"ffmpeg": FF, "encoders": ENCODERS, "exports": EXPORTS,
                                   "cpus": os.cpu_count(), "maxSeconds": audio.MAX_SECONDS})
        if api == ["media"] and method == "GET":
            return self.send_json(sorted(MEDIA.values(), key=lambda m: m.get("added", 0)))
        if api == ["browse"]:
            try:
                paths = browse_files()
            except Exception as e:
                return self.err(f"File dialog unavailable ({e}). Use Upload instead.")
            return self.add_paths(paths)
        if api == ["import-paths"]:
            return self.add_paths(self.jbody().get("paths", []))
        if api == ["upload"] and method == "POST":
            name = safe_name(q.get("name", "upload"), "upload")
            base, ext = os.path.splitext(name)
            dest = os.path.join(MEDIA_DIR, f"{base}_{uuid.uuid4().hex[:6]}{ext}")
            left = int(self.headers.get("Content-Length") or 0)
            with open(dest, "wb") as f:
                while left > 0:
                    chunk = self.rfile.read(min(1 << 20, left))
                    if not chunk:
                        break
                    f.write(chunk)
                    left -= len(chunk)
            try:
                m = register(dest, copied=True, name=q.get("name"))
            except ValueError as e:
                os.remove(dest)
                return self.err(str(e))
            return self.send_json(m)
        if len(api) >= 2 and api[0] == "media":
            m = MEDIA.get(api[1])
            if not m:
                return self.err("media not found", 404)
            d = os.path.join(CACHE, m["id"])
            sub = api[2] if len(api) > 2 else ""
            if method == "DELETE" and not sub:
                with LOCK:
                    MEDIA.pop(m["id"], None)
                    save_media()
                shutil.rmtree(d, ignore_errors=True)
                if m.get("copied"):
                    try:
                        os.remove(m["path"])
                    except OSError:
                        pass
                return self.send_json({"ok": True})
            if sub == "play":
                pp = play_path(m)
                if not pp:
                    return self.err("preview is still being prepared", 404)
                return self.send_file(pp)
            if sub == "thumb":
                return self.send_file(os.path.join(d, "thumb.jpg"), "image/jpeg")
            if sub == "strip":
                return self.send_file(os.path.join(d, "strip.jpg"), "image/jpeg")
            if sub == "peaks":
                return self.send_file(os.path.join(d, "peaks.json"), "application/json")
            if sub == "pcm":
                t, dur, sr = max(0.0, float(q.get("t", 0))), min(1800.0, float(q.get("d", 0.0427))), int(q.get("r", 48000))
                r = ff(["-ss", f"{t:.3f}", "-t", f"{dur:.4f}", "-i", m["path"], "-vn", "-ac", "1", "-ar", str(sr), "-f", "f32le", "pipe:1"], timeout=300)
                return self.send_bytes(r.stdout)
            if sub == "scenes":
                a0, a1 = float(q.get("a", 0)), float(q.get("b", m["duration"] or 0))
                r = ff(["-ss", str(a0), "-t", str(a1 - a0), "-i", play_path(m) or m["path"], "-an", "-vf",
                        f"scale=320:-2,select='gt(scene,{float(q.get('th', 0.3))})',metadata=print:file=-", "-f", "null", "-"], timeout=3600)
                return self.send_json([round(float(x) + a0, 3) for x in re.findall(r"pts_time:([\d.]+)", r.stdout.decode("utf-8", "ignore"))])
            if sub == "reverse":
                b = self.jbody()
                a0 = max(0.0, float(b.get("start", 0)))
                a1 = min(float(m["duration"] or 0), float(b.get("end", m["duration"])))
                if a1 - a0 <= 0.05:
                    return self.err("Nothing to reverse.")
                if a1 - a0 > 1800:
                    return self.err("Reverse works on up to 30 minutes at a time - split the clip first.")
                nid = uuid.uuid4().hex[:12]
                out = os.path.join(MEDIA_DIR, f"reversed_{nid}.mp4")
                nm = os.path.splitext(m["name"])[0] + " (reversed).mp4"
                nm_entry = {"id": nid, "name": nm, "path": out, "type": "video", "width": m["width"],
                            "height": m["height"], "duration": round(a1 - a0, 4), "fps": m.get("fps"),
                            "hasAudio": m["hasAudio"], "vcodec": "h264", "acodec": "aac" if m["hasAudio"] else None,
                            "size": 0, "copied": True, "needsProxy": False, "proxy": False, "thumb": False,
                            "strip": 0, "peaks": False, "status": "processing", "added": time.time()}
                with LOCK:
                    MEDIA[nid] = nm_entry
                    save_media()
                WORK.submit(make_reversed, m, nm_entry, a0, a1)
                return self.send_json(nm_entry)
            if sub == "frame":
                t = float(self.jbody().get("t", 0))
                out = os.path.join(MEDIA_DIR, f"frame_{uuid.uuid4().hex[:8]}.png")
                r = ff(["-y", "-ss", f"{t:.3f}", "-i", m["path"], "-frames:v", "1", out], timeout=120)
                if r.returncode != 0 or not os.path.exists(out):
                    return self.err("Could not grab that frame.")
                nm = os.path.splitext(m["name"])[0] + f" frame {t:.1f}s.png"
                return self.send_json(register(out, copied=True, name=nm))
            return self.err("unknown", 404)

        if api == ["projects"]:
            out = []
            for f in os.listdir(PROJECTS):
                if f.endswith(".json"):
                    fp = os.path.join(PROJECTS, f)
                    out.append({"name": f[:-5], "modified": os.path.getmtime(fp)})
            return self.send_json(sorted(out, key=lambda x: -x["modified"]))
        if len(api) == 2 and api[0] == "projects":
            fp = os.path.join(PROJECTS, safe_name(api[1]) + ".json")
            if method == "GET":
                if not os.path.exists(fp):
                    return self.err("not found", 404)
                with open(fp, "r", encoding="utf-8") as f:
                    return self.send_json(json.load(f))
            if method == "DELETE":
                if os.path.exists(fp):
                    os.remove(fp)
                return self.send_json({"ok": True})
            data = self.jbody()
            tmp = fp + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(data, f)
            os.replace(tmp, fp)
            return self.send_json({"ok": True})

        # raw frames for the export workers
        if api == ["dec"] and method == "POST":
            b = self.jbody()
            m = MEDIA.get(b.get("id"))
            if not m or not os.path.exists(m["path"]):
                return self.err("A video used in this project is missing. Import it again.", 404)
            k = uuid.uuid4().hex[:10]
            PIPES[k] = open_decoder(m, b)
            return self.send_json({"id": k})
        if len(api) == 2 and api[0] in ("dec", "enc"):
            pp = PIPES.get(api[1])
            if not pp:
                return self.err("stream closed", 404)
            pp.t = time.time()
            if method == "DELETE":
                PIPES.pop(api[1], None)
                pp.kill()
                return self.send_json({"ok": True})
            if api[0] == "dec":
                with pp.lock:
                    return self.send_bytes(pp.read(int(q["bytes"])))
            left = int(self.headers.get("Content-Length") or 0)
            bad = False
            while left > 0:
                chunk = self.rfile.read(min(4 << 20, left))
                if not chunk:
                    break
                left -= len(chunk)
                if not bad:
                    try:
                        mv = memoryview(chunk)
                        while mv:
                            mv = mv[pp.pr.stdin.write(mv):]
                    except (OSError, ValueError):
                        bad = True
            if bad:
                PIPES.pop(api[1], None)
                return self.err(pp.message() or "The encoder stopped.", 500)
            if q.get("end"):
                PIPES.pop(api[1], None)
                pp.pr.stdin.close()
                try:
                    pp.pr.wait(timeout=300)
                except subprocess.TimeoutExpired:
                    pp.kill()
                    return self.err("The encoder stopped responding.", 500)
                if pp.pr.returncode:
                    return self.err(pp.message() or "The encoder failed.", 500)
                os.replace(pp.tmp, seg_path(pp.job, pp.seg))
            return self.send_json({"ok": True})
        if api == ["jobs"] and method == "POST":
            b = self.jbody()
            st = b.get("settings", {})
            if st.get("format") not in FORMATS:
                st["format"] = "mp4"
            if not any(e["id"] == st.get("encoder") for e in ENCODERS):
                st["encoder"] = "x264"
            name, ext = safe_name(st.get("name") or b["project"].get("name"), "video"), FORMATS[st["format"]]
            out, k = os.path.join(EXPORTS, f"{name}.{ext}"), 2
            taken = {j["output"] for j in JOBS if j["status"] in ("queued", "running", "paused")}
            while os.path.exists(out) or out in taken:
                out, k = os.path.join(EXPORTS, f"{name} {k}.{ext}"), k + 1
            j = {"id": uuid.uuid4().hex[:10], "name": os.path.basename(out), "status": "queued", "progress": 0, "message": "Waiting in queue", "eta": None,
                 "output": out, "error": None, "created": time.time(), "settings": st, "duration": min(float(b["duration"]), audio.MAX_SECONDS),
                 "project": b["project"], "audio": None, "pcm": False}
            JOBS.append(j)
            job_save(j)
            return self.send_json(job_public(j))
        if api == ["jobs"]:
            return self.send_json([job_public(j) for j in JOBS])
        if len(api) >= 2 and api[0] == "jobs":
            job = next((j for j in JOBS if j["id"] == api[1]), None)
            if not job:
                return self.err("job not found", 404)
            sub = api[2] if len(api) > 2 else ""
            if sub not in ("cancel", "file"):  # the window doing the work keeps the job alive
                job["beat"] = time.time()
            if not sub and method == "GET":
                have = [f[2:].split(".")[0] for f in os.listdir(job_dir(job)) if f.startswith("v_") and ".part" not in f] if os.path.isdir(job_dir(job)) else []
                return self.send_json({**job_public(job), "project": job["project"], "have": have})
            if sub == "start":
                th = job.get("thread")
                busy = th and th.is_alive() and not job["mixer"].stopped() if job.get("mixer") else False
                ready = job.get("audio") == "ready" and job.get("mixer") and job["settings"]["format"] not in ("mp3", "wav")
                job.update(status="running", message="Preparing sound", error=None)
                if not busy and not ready:
                    job["audio"] = "working"
                    job["thread"] = threading.Thread(target=job_audio, args=(job,), daemon=True)
                    job["thread"].start()
                return self.send_json(job_public(job))
            if sub == "enc":
                k = uuid.uuid4().hex[:10]
                PIPES[k] = open_encoder(job, q["seg"], int(q["w"]), int(q["h"]))
                return self.send_json({"id": k})
            if sub == "pcm":
                with open(os.path.join(job_dir(job), "mix.pcm"), "rb") as f:
                    f.seek(max(0, int(q["off"])) * 2)
                    return self.send_bytes(f.read(int(q["n"]) * 2))
            if sub == "progress":
                b = self.jbody()
                if job["status"] == "running":
                    job.update({k: b[k] for k in ("progress", "message", "eta") if k in b})
                return self.send_json(job_public(job))
            if sub == "encoder":  # the graphics-card encoder failed: carry on with the CPU
                job["settings"]["encoder"] = "x264"
                for f in os.listdir(job_dir(job)):
                    if f.startswith("v_"):
                        os.remove(os.path.join(job_dir(job), f))
                job_save(job)
                return self.send_json(job_public(job))
            if sub == "fail":
                job.update(status="error", error=self.jbody().get("error", "")[-1200:], message="Failed")
                return self.send_json(job_public(job))
            if sub == "finish":
                threading.Thread(target=job_finish, args=(job, self.jbody()["segs"]), daemon=True).start()
                return self.send_json({"ok": True})
            if sub == "cancel":
                if job["status"] in ("queued", "running", "paused"):
                    job.update(status="cancelled", message="Cancelled")
                    if job.get("mixer"):
                        job["mixer"].cancel()
                    for k, pp in list(PIPES.items()):
                        if getattr(pp, "job", None) is job:
                            pp.kill()
                            PIPES.pop(k, None)
                    time.sleep(0.3)
                    shutil.rmtree(job_dir(job), ignore_errors=True)
                return self.send_json(job_public(job))
            if sub == "file":
                return self.send_file(job["output"], download_name=os.path.basename(job["output"]))
            if method == "DELETE":
                if job["status"] in ("queued", "running"):
                    return self.err("Cancel it first")
                JOBS.remove(job)
                shutil.rmtree(job_dir(job), ignore_errors=True)
                return self.send_json({"ok": True})
        if api == ["3d"]:
            stock = os.path.join(ROOT, "bloodshot", "clips")
            clips = sorted(f[:-4] for f in os.listdir(stock) if f.endswith(".mp4")) if os.path.isdir(stock) else []
            return self.send_json({**bloodshot.public(), "clips": clips, "jobs": [bloodshot.view(j) for j in bloodshot.JOBS.values()]})
        if api == ["3d", "check"] and method == "POST":
            bloodshot.check(force=True)
            return self.send_json(bloodshot.public())
        if api == ["3d", "still"] and method == "POST":
            b = self.jbody()
            try:
                work, f = bloodshot.still(FF, MEDIA, b, bloodshot.TMP)
            except (ValueError, RuntimeError) as e:
                return self.err(str(e))
            data = f.read_bytes()
            shutil.rmtree(work, ignore_errors=True)
            return self.send_bytes(data, "image/png")
        if api == ["3d", "render"] and method == "POST":
            try:
                return self.send_json(bloodshot.view(bloodshot.start(self.jbody(), MEDIA, bloodshot.TMP)))
            except ValueError as e:
                return self.err(str(e))
        if len(api) == 3 and api[:2] == ["3d", "cancel"] and method == "POST":
            bloodshot.cancel(api[2])
            return self.send_json({"ok": True})
        if len(api) == 3 and api[:2] == ["3d", "clip"] and method == "POST":  # copy a ready-made clip into the library
            f = os.path.join(ROOT, "bloodshot", "clips", safe_name(api[2]) + ".mp4")
            if not os.path.isfile(f):
                return self.err("Clip not found", 404)
            return self.send_json(add_clip(f, api[2]))
        if api and api[0] in ("luts", "fonts", "models"):
            folder, exts = {"luts": (LUTS, (".cube",)), "fonts": (FONTS, (".ttf", ".otf", ".woff", ".woff2")), "models": (MODELS, (".glb", ".obj"))}[api[0]]
            if method == "POST":
                name = safe_name(q.get("name"))
                if not name.lower().endswith(exts):
                    return self.err("Use a " + " or ".join(exts) + " file.")
                with open(os.path.join(folder, name), "wb") as f:
                    f.write(self.body())
            elif method == "DELETE" and len(api) == 2:
                try:
                    os.remove(os.path.join(folder, os.path.basename(api[1])))
                except OSError:
                    pass
            return self.send_json(sorted(f for f in os.listdir(folder) if f.lower().endswith(exts)))
        if api == ["captions"] and method == "POST":
            b = self.jbody()
            m = MEDIA.get(b.get("id"))
            if not m or not m["hasAudio"]:
                return self.err("This clip has no sound.")
            cid = uuid.uuid4().hex[:8]
            CAPS[cid] = {"status": "working", "message": "Starting", "progress": 0}
            threading.Thread(target=run_captions, args=(cid, m, float(b["a"]), float(b["b"]), b.get("model", "base"), b.get("lang", "auto")), daemon=True).start()
            return self.send_json({"id": cid})
        if len(api) == 2 and api[0] == "captions":
            return self.send_json(CAPS.get(api[1]) or {"status": "error", "error": "not found"})
        if api == ["open-folder"]:
            b = self.jbody()
            path = b.get("path") or EXPORTS
            if os.path.isfile(path):
                path = os.path.dirname(path)
            try:
                open_folder(path)
            except Exception as e:
                return self.err(str(e))
            return self.send_json({"ok": True})
        return self.err("unknown endpoint", 404)

    def add_paths(self, paths):
        added, errors = [], []
        for pth in paths:
            try:
                added.append(register(pth))
            except Exception as e:
                errors.append(str(e))
        return self.send_json({"added": added, "errors": errors})


def main():
    port0 = int(os.environ.get("PORT", 8765))
    if "--open-only" in sys.argv:  # already running: just show the window
        open_app(f"http://localhost:{port0}")
        return
    if "--app" in sys.argv:  # a second start only brings up another window
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"http://127.0.0.1:{port0}/api/info", timeout=1.5) as r:
                if json.load(r).get("exports") == EXPORTS:
                    return open_app(f"http://localhost:{port0}")
        except Exception:
            pass
    if not FF:
        print("\n  FFmpeg was not found. Delete the runtime folder and start FrameForge again to re-download it.\n")
        sys.exit(1)
    load_media()
    load_jobs()
    threading.Thread(target=check_encoders, daemon=True).start()
    threading.Thread(target=reap_pipes, daemon=True).start()
    shutil.rmtree(SCENES3D, ignore_errors=True)
    os.makedirs(SCENES3D, exist_ok=True)
    threading.Thread(target=bloodshot.worker, args=(FF, MEDIA, lambda f, n: add_clip(str(f), n)["id"]), daemon=True).start()
    start = port0
    httpd = None
    for port in range(start, start + 50):
        try:
            httpd = ThreadingHTTPServer(("127.0.0.1", port), H)
            break
        except OSError:
            continue
    if not httpd:
        print("  No free port found. Close other copies of FrameForge and try again.")
        sys.exit(1)
    httpd.daemon_threads = True
    url = f"http://localhost:{port}"
    print("\n  FrameForge Studio is running")
    print(f"  Open:   {url}")
    print(f"  Videos are saved to: {EXPORTS}")
    print("  Keep this window open while you edit. Press Ctrl+C to quit.\n")
    if "--auto-exit" in sys.argv:
        threading.Thread(target=auto_exit_watch, daemon=True).start()
    if "--app" in sys.argv:
        threading.Timer(0.8, lambda: open_app(url)).start()
    elif "--no-browser" not in sys.argv:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        bloodshot.stop_all()
        print("Bye!")


if __name__ == "__main__":
    main()
