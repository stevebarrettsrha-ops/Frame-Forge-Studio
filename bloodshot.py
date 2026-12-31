"""3D scenes for FrameForge, rendered by Bloodshot (MIT, github.com/anomalyco/bloodshot).

The engine is one ready-made film program with adjustable scenes. It runs directly on 64-bit Linux and
through WSL (Windows' built-in Linux) on Windows. Frames come back as PNG files, so a job can be resumed."""
import gzip
import json
import os
import platform
import re
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent / "bloodshot"
EXE = HERE / "engine" / "ffstudio"
WIN = os.name == "nt"
NOWIN = {"creationflags": 0x08000000} if WIN else {}
SCENES = {"title", "vinyl", "frame", "phone", "orbs", "bars", "helix", "model"}
MATS = {"gold", "silver", "copper", "chrome", "gloss", "matte", "glass", "stone", "neon", "own"}
LIGHTS = {"studio", "warm", "cool", "noir", "bright"}
CAMS = {"sway", "push", "pull", "rise", "still"}
QUALITY = {"draft": 5, "good": 12, "best": 48}
TMP = None  # working folder, set by the server
_glyphs, _state, _lock = {}, {}, threading.Lock()


# ------------------------------------------------------------------ letters to outlines
def font(name):
    if name not in _glyphs:
        f = HERE / "glyphs" / f"{name}.json"
        if not re.fullmatch(r"[\w ]+", name) or not f.is_file():
            return None
        _glyphs[name] = json.loads(f.read_text("utf-8"))
    return _glyphs[name]


def _rtl(s):
    """Right-to-left lines are drawn last letter first; numbers and Latin words inside keep their order."""
    if not re.search("[\u0590-\u05ff\U00010900-\U0001091f]", s):
        return s
    return "".join(p if re.match(r"[0-9A-Za-z]", p) else p[::-1] for p in reversed(re.findall(r"[0-9A-Za-z.,']*[0-9A-Za-z]|[^0-9A-Za-z]+", s)))


def outlines(text, name, spacing=0.0):
    """The text as polygons. Letters stand on y = 0 with a capital height of one unit."""
    main = font(name) or font("Montserrat")
    lines = [_rtl(x.strip()) for x in text.replace("\r", "").split("\n")][:6]
    while lines and not lines[-1]:
        lines.pop()
    if not lines:
        raise ValueError("Type some words first")
    k = 1 / main["cap"]
    out, missing = [], set()
    for n, line in enumerate(reversed(lines)):
        x, row = 0.0, []
        for ch in line[:80]:
            if ch.isspace():
                x += main["space"] + spacing
                continue
            f = main
            if ch not in f["g"]:
                f = next((font(b) for b in ("Frank Ruhl Libre", "Noto Sans Phoenician", "Montserrat") if font(b) and ch in font(b)["g"]), None)
            if not f:
                missing.add(ch)
                continue
            adv, solids = f["g"][ch]
            s = main["cap"] / f["cap"]
            row += [(x, s, r) for r in solids]
            x += adv * s + spacing
        y0 = n * 1.42 + 0.02
        for ox, s, rings in row:
            for i, ring in enumerate(rings):
                pts = " ".join(f"{((ring[j] * s + ox) - (x - spacing) / 2) * k:.4f} {ring[j + 1] * s * k + y0:.4f}" for j in range(0, len(ring), 2))
                out.append(("h " if i else "o ") + pts)
    if not out:
        raise ValueError("The 3D fonts do not have these characters: " + " ".join(sorted(missing)))
    # letters that dip below the line (g, y, commas) must not sink into the floor
    low = min(float(v) for line in out for v in line.split()[2::2])
    if low < 0.02:
        out = [line[:2] + " ".join(v if i % 2 == 0 else f"{float(v) + 0.02 - low:.4f}" for i, v in enumerate(line[2:].split())) for line in out]
    return "\n".join(out) + "\n", sorted(missing)


# ------------------------------------------------------------------ starting the engine
def _unpack():
    """GitHub refuses files over 100 MB, so the biggest library travels compressed and is unpacked on first use."""
    for z in (HERE / "engine" / "core").glob("*.gz"):
        f = z.with_suffix("")
        if f.exists():
            continue
        t = f.with_name(f.name + ".part")
        with gzip.open(z, "rb") as i, open(t, "wb") as o:
            shutil.copyfileobj(i, o, 1 << 20)
        t.chmod(0o755)
        t.replace(f)


def _wsl_path(p):
    p = str(Path(p).resolve()).replace("\\", "/")
    m = re.match(r"^([A-Za-z]):/(.*)", p)
    return f"/mnt/{m[1].lower()}/{m[2]}" if m else p


def _ways():
    """Ways to start the program, best first: with this computer's graphics driver, then with the small software
    driver that came along, then with a complete set of libraries that suits any Linux."""
    d = _wsl_path(HERE / "engine") if WIN else str(HERE / "engine")
    pre = (["wsl.exe", "-e"] if WIN else []) + ["env"]
    soft = [f"VK_DRIVER_FILES={d}/vulkan/soft.json", f"VK_ICD_FILENAMES={d}/vulkan/soft.json", "BLOODSHOT_TRACE=cpu"]
    fonts = [f"FONTCONFIG_FILE={d}/fonts.conf"]
    return [("card", pre + [f"LD_LIBRARY_PATH={d}/core", f"{d}/ffstudio"]), ("own", pre + soft + fonts + [f"LD_LIBRARY_PATH={d}/core", f"{d}/ffstudio"]),
            ("full", pre + soft + fonts + [f"{d}/libc/ld-linux-x86-64.so.2", "--library-path", f"{d}/libc:{d}/core:{d}/extra:{d}/vulkan", f"{d}/ffstudio"])]


def check(force=False):
    """Find out once whether 3D rendering works here. Returns {ok, how, reason, gpu}."""
    with _lock:
        if _state and not force:
            return _state
        r = {"ok": False, "how": "", "reason": "", "windows": WIN}
        if not EXE.is_file():
            r["reason"] = "The 3D engine is missing from the FrameForge folder. Unzip FrameForge again."
        elif not WIN and (platform.system() != "Linux" or platform.machine() not in ("x86_64", "amd64")):
            r["reason"] = "Making your own 3D scenes needs 64-bit Linux, or Windows with WSL. The ready-made clips work on any computer."
        elif WIN and not shutil.which("wsl.exe"):
            r["reason"] = "wsl"
        else:
            if not WIN:
                for f in [EXE, HERE / "engine" / "libc" / "ld-linux-x86-64.so.2"]:
                    try:
                        f.chmod(0o755)
                    except OSError:
                        pass
            err = ""
            try:
                _unpack()
            except OSError as e:
                err = f"Could not unpack the FFmpeg library: {e}. "
            for how, cmd in ([] if err else _ways()):
                try:
                    # draw one tiny picture: starting is not enough, the driver has to work as well
                    t = Path(tempfile.mkdtemp(prefix="ff3d", dir=TMP))
                    p = subprocess.run(cmd + ["--stills", _wsl_path(t) if WIN else str(t), "--at", "f0", "--fps", "30", "--size", "64x36", "--scale", "1", "--shutter-samples", "1", "--no-verify", "--set", "scene=orbs", "--set", "spp=1"],
                                       capture_output=True, timeout=90, cwd=str(TMP or HERE), **NOWIN)
                    good = (t / "f0.png").is_file()
                    shutil.rmtree(t, ignore_errors=True)
                    if good:
                        r.update(ok=True, how=how, cmd=cmd)
                        break
                    err = (p.stderr or p.stdout).decode("utf-8", "replace").replace("\0", "")[-300:]
                except (OSError, subprocess.TimeoutExpired) as e:
                    err = str(e)
            if not r["ok"]:
                r["reason"] = err if err.startswith("Could not unpack") else "wsl" if WIN else "The 3D engine could not start. " + err.strip()
        _state.clear()
        _state.update(r)
        return _state


def public():
    s = check()
    return {k: s[k] for k in ("ok", "how", "reason", "windows")}


# ------------------------------------------------------------------ jobs
JOBS = {}
_queue = threading.Condition()


def settings(q, media):
    """Check what the page sent and turn it into engine settings."""
    pick = lambda k, ok, d: q.get(k) if q.get(k) in ok else d
    num = lambda k, lo, hi, d: max(lo, min(hi, float(q[k]))) if isinstance(q.get(k), (int, float)) else d
    col = lambda k, d: q[k].lower() if isinstance(q.get(k), str) and re.fullmatch(r"#[0-9a-fA-F]{6}", q[k]) else d
    even = lambda n: int(n) // 2 * 2
    s = {"scene": pick("scene", SCENES, "title"), "material": pick("material", MATS, "gold"), "light": pick("light", LIGHTS, "studio"), "camera": pick("camera", CAMS, "sway"),
         "color": col("color", "#d9480f"), "color2": col("color2", "#ffc83d"), "back": col("back", "#17212b"), "energy": num("energy", 0, 3, 1.0), "zoom": num("zoom", .4, 3, 1.0),
         "dur": int(num("dur", .5, 60, 4) * 1000), "quality": pick("quality", QUALITY, "good"), "w": even(num("w", 64, 3840, 1280)), "h": even(num("h", 64, 3840, 720)),
         "text": str(q.get("text") or "")[:300], "font": str(q.get("font") or "Montserrat"), "spacing": num("spacing", -.1, .6, 0.0), "image": q.get("image") or "", "model": q.get("model") or ""}
    if s["material"] == "own" and s["scene"] != "model":
        s["material"] = "gloss"
    m = media.get(s["image"])
    s["image_path"] = m["path"] if m and m.get("type") == "image" else ""
    return s


def _args(s, work, spp):
    p = _wsl_path if WIN else str
    a = {k: s[k] for k in ("scene", "material", "light", "camera", "color", "color2", "back", "dur")}
    a.update(energy=f"{s['energy']:.3f}", zoom=f"{s['zoom']:.3f}", spp=spp)
    if s["scene"] == "title":
        t, _ = outlines(s["text"], s["font"], s["spacing"])
        (work / "shape.txt").write_text(t, "utf-8")
        a["shape"] = p(work / "shape.txt")
    if s["image_path"] and s["scene"] in ("vinyl", "frame", "phone"):
        a["image"] = p(work / "picture.png")
    if s["scene"] == "model":
        f = model_file(s["model"])
        if not f:
            raise ValueError("Add a 3D model first")
        a["model"] = p(f)
    return [x for k, v in a.items() for x in ("--set", f"{k}={v}")]


MODELS = None  # folder for uploaded models, set by the server


def model_file(name):
    f = MODELS / Path(str(name)).name if MODELS and name else None
    return f if f and f.is_file() else None


def _picture(ffmpeg, s, work):
    """The engine gets a plain PNG of a sensible size, whatever the original was."""
    if s["image_path"] and s["scene"] in ("vinyl", "frame", "phone"):
        crop = {"vinyl": "crop='min(iw,ih)':'min(iw,ih)',", "phone": "crop='min(iw,ih*106/228)':'min(ih,iw*228/106)',"}.get(s["scene"], "")
        subprocess.run([ffmpeg, "-y", "-v", "error", "-i", s["image_path"], "-vf", crop + "scale='min(1600,iw)':-2", "-frames:v", "1", str(work / "picture.png")], check=True, capture_output=True, **NOWIN)


def _kill(p):
    try:
        p.kill()
    except OSError:
        pass


def _stills(job, s, work, frames, spp, size, out):
    st = check()
    if not st["ok"]:
        raise RuntimeError(st["reason"])
    p = _wsl_path if WIN else str
    log = open(work / "log.txt", "wb")
    env = dict(os.environ)
    cmd = list(st["cmd"])
    i = cmd.index("env")
    cmd[i + 1:i + 1] = ["BLOODSHOT_GPU_INFO=1"] + (["BLOODSHOT_TRACE=cpu"] if job.get("cpu") else [])
    proc = subprocess.Popen(cmd + ["--stills", p(out), "--at", ",".join(f"f{n}" for n in frames), "--fps", "30", "--size", f"{size[0]}x{size[1]}", "--scale", "1", "--shutter-samples", "1", "--no-verify", "--resume"] + _args(s, work, spp),
                            stdout=log, stderr=log, stdin=subprocess.DEVNULL, env=env, cwd=str(work), **NOWIN)
    job["proc"] = proc
    if job.get("cancel"):
        _kill(proc)
    return proc


def _log(work):
    try:
        return (work / "log.txt").read_text("utf-8", "replace")
    except OSError:
        return ""


def still(ffmpeg, media, q, root):
    """One quick picture for the page. Returns the PNG path."""
    s = settings(q, media)
    work = root / ("p" + uuid.uuid4().hex[:8])
    work.mkdir(parents=True)
    _picture(ffmpeg, s, work)
    k = 640 / max(s["w"], s["h"])
    size = [max(64, int(s["w"] * k) // 2 * 2), max(64, int(s["h"] * k) // 2 * 2)]
    n = max(0, min(int(s["dur"] * 30 / 1000) - 1, int(float(q.get("at", .5)) * s["dur"] * 30 / 1000)))
    job = {}
    pr = _stills(job, s, work, [n], 8, size, work / "f")
    try:
        pr.wait(150)
    except subprocess.TimeoutExpired:
        _kill(pr)
        raise RuntimeError("The picture took too long. Try again with a simpler scene.")
    f = work / "f" / f"f{n}.png"
    if not f.is_file():
        raise RuntimeError(explain(_log(work)))
    return work, f


def explain(t):
    lines = [x for x in t.splitlines() if x.strip() and not x.startswith(("trace:", "still", "gpu"))]
    return ("Bloodshot could not make this scene. " + (lines[-1][-260:] if lines else "")).strip()


def start(q, media, root):
    s = settings(q, media)
    if s["scene"] == "title":
        outlines(s["text"], s["font"])
    if s["scene"] == "model" and not model_file(s["model"]):
        raise ValueError("Add a 3D model first")
    jid = uuid.uuid4().hex[:10]
    job = {"id": jid, "name": (q.get("name") or s["scene"])[:60], "status": "queued", "done": 0, "total": max(1, round(s["dur"] * 30 / 1000)), "s": s, "work": str(root / jid), "eta": None, "error": None, "media": None, "t0": time.time()}
    with _queue:
        JOBS[jid] = job
        _queue.notify_all()
    return job


def view(j):
    return {k: j.get(k) for k in ("id", "name", "status", "done", "total", "eta", "error", "media")}


def worker(ffmpeg, media, add):
    """Renders one job at a time. `add(path, name)` puts the finished clip in the media library."""
    while True:
        with _queue:
            while not any(j["status"] == "queued" for j in JOBS.values()):
                _queue.wait()
            job = next(j for j in JOBS.values() if j["status"] == "queued")
            job["status"] = "running"
        try:
            _run(ffmpeg, job, add)
        except Exception as e:
            if job.get("cancel"):
                job["status"] = "cancelled"
            else:
                job.update(status="error", error=str(e)[:500])
        finally:
            job.pop("proc", None)
            job.pop("cmd", None)
            shutil.rmtree(job["work"], ignore_errors=True)


def _run(ffmpeg, job, add):
    s, work = job["s"], Path(job["work"])
    out = work / "f"
    out.mkdir(parents=True, exist_ok=True)
    _picture(ffmpeg, s, work)
    n, tries = job["total"], 0
    while True:
        t0, d0 = time.time(), len(list(out.glob("f*.png")))
        todo = [i for i in range(n) if not (out / f"f{i}.png").is_file()]
        pr = _stills(job, s, work, todo, QUALITY[s["quality"]], (s["w"], s["h"]), out)
        while pr.poll() is None:
            time.sleep(.5)
            d = len(list(out.glob("f*.png")))
            if d > d0 + 1:
                job["eta"] = round((time.time() - t0) / (d - d0) * (n - d))
            job["done"] = min(d, n)
        if job.get("cancel"):
            raise RuntimeError("cancelled")
        if all((out / f"f{i}.png").is_file() for i in range(n)):
            break
        tries += 1
        if tries > 1:
            raise RuntimeError(explain(_log(work)))
        job["cpu"] = True  # a graphics driver can fail part-way; finish on the processor
    job["done"] = n
    f = work / "clip.mp4"
    r = subprocess.run([ffmpeg, "-y", "-v", "error", "-framerate", "30", "-start_number", "0", "-i", str(out / "f%d.png"), "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-crf", "14", "-preset", "medium",
                        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", str(f)], capture_output=True, **NOWIN)
    if r.returncode:
        raise RuntimeError(r.stderr.decode("utf-8", "replace")[-300:])
    job["media"] = add(f, job["name"])
    job["status"] = "done"


def cancel(jid):
    j = JOBS.get(jid)
    if j and j["status"] in ("queued", "running"):
        j["cancel"] = True
        if j["status"] == "queued":
            j["status"] = "cancelled"
        elif j.get("proc"):
            _kill(j["proc"])
    return j


def stop_all():
    for j in list(JOBS):
        cancel(j)
