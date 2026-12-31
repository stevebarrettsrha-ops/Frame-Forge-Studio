"""FrameForge Studio - audio engine. Builds sample-exact audio for every track and mixes it into the finished video."""
import hashlib
import json
import math
import os
import subprocess
import threading
import time

MAX_SECONDS = 12 * 3600
SR = 48000

QUALITY = {  # x264 crf, x264 preset, nvenc cq, qsv gq, amf qp, videotoolbox q
    "draft": (28, "veryfast", 30, 30, 30, 40),
    "good": (23, "veryfast", 26, 25, 26, 55),
    "high": (19, "veryfast", 22, 22, 22, 65),
    "max": (16, "slow", 19, 19, 19, 75),
}

class Cancelled(Exception):
    pass


class RenderError(Exception):
    pass


class Stalled(RenderError):
    pass


HW_ENCODERS = ("nvenc", "qsv", "amf", "vt")


def num(v, d=6):
    s = f"{v:.{d}f}".rstrip("0").rstrip(".")
    return s if s not in ("", "-0") else "0"


def atempo_chain(speed):
    parts, s = [], float(speed)
    while s > 2.0:
        parts.append("atempo=2.0")
        s /= 2.0
    while s < 0.5:
        parts.append("atempo=0.5")
        s /= 0.5
    if abs(s - 1) > 1e-6:
        parts.append(f"atempo={num(s)}")
    return parts


def encoder_args(encoder, quality, fmt):
    crf, preset, cq, gq, qp, vtq = QUALITY.get(quality, QUALITY["good"])
    if encoder == "x265":
        a = ["-c:v", "libx265", "-preset", preset, "-crf", str(crf + 4), "-pix_fmt", "yuv420p",
             "-x265-params", "log-level=error"]
        if fmt in ("mp4", "mov"):
            a += ["-tag:v", "hvc1"]
        return a
    if encoder == "nvenc":
        return ["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", str(cq), "-b:v", "0",
                "-pix_fmt", "yuv420p"]
    if encoder == "qsv":
        return ["-c:v", "h264_qsv", "-global_quality", str(gq), "-pix_fmt", "nv12"]
    if encoder == "amf":
        return ["-c:v", "h264_amf", "-rc", "cqp", "-qp_i", str(qp), "-qp_p", str(qp),
                "-quality", "balanced", "-pix_fmt", "yuv420p"]
    if encoder == "vt":
        return ["-c:v", "h264_videotoolbox", "-q:v", str(vtq), "-pix_fmt", "yuv420p"]
    return ["-c:v", "libx264", "-preset", preset, "-crf", str(crf), "-pix_fmt", "yuv420p"]


class Graph:
    """Collects inputs and filter chains for one ffmpeg command."""

    def __init__(self):
        self.inputs = []
        self.chains = []
        self.n = 0

    def inp(self, args):
        self.inputs.append(list(args))
        return len(self.inputs) - 1

    def label(self, p="l"):
        self.n += 1
        return f"{p}{self.n}"

    def add(self, s):
        self.chains.append(s)

    def args(self):
        out = []
        for a in self.inputs:
            out += a
        return out

    def fc(self):
        return ";".join(self.chains)



EASE = {
    "linear": lambda t: t, "hold": lambda t: 1.0 if t >= 1 else 0.0, "easeIn": lambda t: t ** 3,
    "easeOut": lambda t: 1 - (1 - t) ** 3, "easeInOut": lambda t: 4 * t ** 3 if t < .5 else 1 - (-2 * t + 2) ** 3 / 2,
}
RAMPS = {
    "montage": [[0, 1], [.2, 3], [.45, 3], [.55, .5], [.8, .5], [1, 1]], "hero": [[0, 3], [.35, 3], [.45, .4], [.75, .4], [.85, 3], [1, 3]],
    "bullet": [[0, 2], [.4, 2], [.5, .25], [.65, .25], [.75, 2], [1, 2]], "jump": [[0, .6], [.45, .6], [.5, 4], [.55, .6], [1, .6]],
    "slowIn": [[0, .4], [.5, 1], [1, 2]], "slowOut": [[0, 2.5], [.5, 1], [1, .35]],
}
VOICES = {
    "chipmunk": "asetrate=48000*1.45,aresample=48000,atempo=0.689655",
    "deep": "asetrate=48000*0.76,aresample=48000,atempo=1.315789",
    "robot": "afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75",
    "telephone": "highpass=f=400,lowpass=f=3000,acompressor=threshold=0.1:ratio=6,volume=1.6",
    "radio": "highpass=f=250,lowpass=f=5000,acrusher=bits=10:mode=log:aa=1,acompressor=ratio=4",
    "echo": "aecho=0.8:0.75:280|560:0.4|0.22", "hall": "aecho=0.8:0.8:43|79|131|211|307:0.42|0.36|0.3|0.22|0.15",
    "underwater": "lowpass=f=480,aphaser=speed=0.4,volume=1.7", "tremolo": "tremolo=f=7:d=0.7", "8bit": "acrusher=level_in=1:bits=5:samples=10:mode=lin",
    "warm": "bass=g=4:f=140,treble=g=-3:f=6500,acompressor=threshold=0.15:ratio=3:makeup=1.4",
    "clear": "highpass=f=90,equalizer=f=3200:t=q:w=1.2:g=4,acompressor=threshold=0.12:ratio=4:makeup=1.8",
}


def ramp_int(p, u):
    s = 0.0
    for (a, va), (b, vb) in zip(p, p[1:]):
        if u <= a:
            break
        x = min(u, b)
        vx = va + (vb - va) * (x - a) / ((b - a) or 1)
        s += (va + vx) / 2 * (x - a)
    return s


class AudioMix:
    """Plans and renders the audio of a project. Pieces are cached, so loops are only rendered once."""

    def __init__(self, ffmpeg, project, media, work):
        self.ff, self.p, self.media, self.work = ffmpeg, project, media, work
        self.fps = int(project.get("fps", 30))
        self.spf = SR // self.fps
        self.cancel_ev, self.abort_ev, self.procs, self.lock = threading.Event(), threading.Event(), set(), threading.Lock()
        self.lists = []   # (path, ducked)

    def cancel(self):
        self.cancel_ev.set()
        with self.lock:
            for pr in list(self.procs):
                try:
                    pr.kill()
                except Exception:
                    pass

    def fr(self, s):
        return int(math.floor(float(s) * self.fps + 0.5))

    def stopped(self):
        return self.cancel_ev.is_set() or self.abort_ev.is_set()

    def run_ff(self, args, on_progress=None, stall=None):
        """Run ffmpeg. on_progress(frames, seconds) is called live. If `stall` seconds pass with no
        progress at all, the process is killed and Stalled is raised."""
        if self.stopped():
            raise Cancelled()
        cmd = [self.ff, "-hide_banner", "-nostdin", "-y", "-loglevel", "error"] + args[:-1] + \
              ["-progress", "pipe:1", "-nostats", args[-1]]
        flags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
        pr = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=flags)
        with self.lock:
            self.procs.add(pr)
        err_chunks = []
        st = {"last": time.time(), "frames": -1, "us": -1}

        def read_err():
            for line in pr.stderr:
                err_chunks.append(line)
                if len(err_chunks) > 200:
                    del err_chunks[:100]

        def read_out():
            for raw in pr.stdout:
                line = raw.decode("utf-8", "ignore").strip()
                k, _, v = line.partition("=")
                try:
                    if k == "frame":
                        f = int(v)
                        if f != st["frames"]:
                            st["frames"], st["last"] = f, time.time()
                    elif k == "out_time_us":
                        us = int(v)
                        if us != st["us"]:
                            st["us"], st["last"] = us, time.time()
                    elif k == "progress" and on_progress:
                        on_progress(max(0, st["frames"]), max(0, st["us"]) / 1e6)
                except ValueError:
                    pass

        ts = [threading.Thread(target=read_err, daemon=True), threading.Thread(target=read_out, daemon=True)]
        for t in ts:
            t.start()
        stalled = False
        while pr.poll() is None:
            time.sleep(0.3)
            if self.stopped():
                pr.kill()
            elif stall and time.time() - st["last"] > stall:
                stalled = True
                pr.kill()
        pr.wait()
        for t in ts:
            t.join(timeout=2)
        with self.lock:
            self.procs.discard(pr)
        if self.cancel_ev.is_set():
            raise Cancelled()
        if stalled:
            raise Stalled(f"The encoder stopped responding for {stall} seconds.")
        if self.abort_ev.is_set():
            raise Cancelled()
        if pr.returncode != 0:
            msg = b"".join(err_chunks).decode("utf-8", "ignore").strip()[-1500:]
            raise RenderError(msg or f"ffmpeg exited with code {pr.returncode}")


    def norm(self, c):
        d = {"srcIn": 0, "srcOut": None, "speed": 1, "loop": False, "volume": 1, "afadeIn": 0, "afadeOut": 0}
        d.update({k: v for k, v in c.items() if v is not None})
        d["sf"], d["nf"] = self.fr(d["start"]), max(1, self.fr(d["dur"]))
        d["ef"] = d["sf"] + d["nf"]
        m = d["m"] = self.media.get(d.get("mediaId"))
        if m and d["type"] in ("video", "audio"):
            md = float(m.get("duration") or 0)
            so = d.get("srcOut")
            so = float(so) if so and so > d["srcIn"] else md
            d["LF"] = max(1, self.fr((so - d["srcIn"]) / float(d["speed"] or 1)))
        return d

    def audible(self, c):
        return bool(c["type"] in ("video", "audio") and c.get("m") and c["m"].get("hasAudio") and
                    (float(c["volume"]) > 1e-4 or (c.get("kf") or {}).get("volume")))

    def plan(self, clips, total):
        items, cur, prev = [], 0, None
        for c in clips:
            s, e = max(c["sf"], cur), min(c["ef"], total)
            if s >= e:
                continue
            if s > cur:
                items.append({"k": "gap", "n": s - cur})
                prev = None
            t = c.get("transIn")
            if t and prev is not None and prev["ef"] == c["sf"] == s:
                T = self.fr(t.get("dur", 1))
                a, b = min(T // 2, prev["nf"] // 2), min(T - T // 2, c["nf"] // 2)
                if a + b >= 2 and items and items[-1].get("c") is prev and items[-1]["n"] > a:
                    items[-1]["n"] -= a
                    items.append({"k": "x", "A": prev, "B": c, "offA": prev["nf"] - a, "offB": -a, "n": a + b})
                    s += b
            if e > s:
                items.append({"k": "body", "c": c, "off": s - c["sf"], "n": e - s})
            cur, prev = e, c if e == c["ef"] else None
        if cur < total:
            items.append({"k": "gap", "n": total - cur})
        out = []
        for it in items:
            if it["k"] == "gap":
                n = it["n"]
                while n > 0:
                    out.append({"k": "gap", "n": min(n, 60 * self.fps)})
                    n -= 60 * self.fps
            elif it["k"] == "body" and it["c"].get("loop"):
                c, off, end = it["c"], it["off"], it["off"] + it["n"]
                while off < end:
                    lim = min(end, (off // c["LF"] + 1) * c["LF"])
                    out.append({"k": "body", "c": c, "off": off, "n": lim - off})
                    off = lim
            else:
                out.append(it)
        return out

    def vol_filter(self, c, offs):
        kf = (c.get("kf") or {}).get("volume")
        if not kf:
            return f"volume={num(float(c['volume']), 4)}"
        pts = []
        for a, b in zip(kf, kf[1:]):
            e = EASE.get(a.get("e") if isinstance(a.get("e"), str) else "easeInOut", EASE["easeInOut"])
            for i in range(6):
                pts.append((a["t"] + (b["t"] - a["t"]) * i / 6, a["v"] + (b["v"] - a["v"]) * e(i / 6)))
        pts.append((kf[-1]["t"], kf[-1]["v"]))
        T, ex = f"(t+{num(offs)})", num(pts[-1][1], 4)
        for (t0, v0), (t1, v1) in reversed(list(zip(pts, pts[1:]))[:300]):
            ex = f"if(lt({T},{num(t1, 4)}),{num(v0, 4)}+({num(v1 - v0, 4)})*({T}-{num(t0, 4)})/{num(max(t1 - t0, 1e-4), 5)},{ex})"
        return f"volume='if(lt({T},{num(pts[0][0], 4)}),{num(pts[0][1], 4)},{ex})':eval=frame"

    def src(self, G, c, off, ns, xf=None):
        lab, m = G.label("a"), c.get("m")
        if not self.audible(c):
            i = G.inp(["-f", "lavfi", "-i", f"anullsrc=r={SR}:cl=stereo"])
            G.add(f"[{i}:a]atrim=end_sample={ns}[{lab}]")
            return lab
        speed, md, offs, cdur = float(c["speed"] or 1), float(m.get("duration") or 0), off / self.fps, c["nf"] / self.fps
        fmt = f"aformat=sample_fmts=fltp:sample_rates={SR}:channel_layouts=stereo"
        ramp = RAMPS.get(c.get("ramp")) if not c.get("loop") else None
        if ramp and off >= 0:
            N, parts, d = max(8, min(48, int(cdur * 4))), [], ns / SR
            for k in range(N):
                u0, u1 = (offs + d * k / N) / cdur, (offs + d * (k + 1) / N) / cdur
                s0, s1 = (float(c["srcIn"]) + ramp_int(ramp, min(1, u)) * cdur * speed for u in (u0, u1))
                sp = max(0.1, (s1 - s0) / (d / N))
                i, q = G.inp(["-ss", num(max(0, min(s0, md - 0.25)), 4), "-t", num(s1 - s0 + 0.2, 4), "-i", m["path"]]), G.label("r")
                G.add(f"[{i}:a]asetpts=PTS-STARTPTS,{fmt}," + ",".join(atempo_chain(sp) + ["apad", f"atrim=end={num(d / N)}"]) + f"[{q}]")
                parts.append(f"[{q}]")
            ch = ["".join(parts) + f"concat=n={N}:v=0:a=1"]
        else:
            o2 = off % c["LF"] if c.get("loop") and off >= 0 else off
            st, pre = float(c["srcIn"]) + o2 / self.fps * speed, 0.0
            if st < 0:
                pre, st = -st / speed, 0.0
            if md:
                st = min(st, max(0.0, md - 0.05))
            i = G.inp(["-ss", num(st, 4), "-t", num(ns / SR * speed + 0.5, 4), "-i", m["path"]])
            ch = [f"[{i}:a]asetpts=PTS-STARTPTS", fmt] + atempo_chain(speed)
            if pre > 0:
                ch.append(f"adelay={int(pre * 1000)}:all=1")
        if c.get("denoise"):
            ch.append("afftdn=nr=18:nf=-28")
        if VOICES.get(c.get("voice")):
            ch += [VOICES[c["voice"]], fmt]
        if c.get("bass"):
            ch.append(f"bass=g={num(c['bass'], 2)}:f=160")
        if c.get("treble"):
            ch.append(f"treble=g={num(c['treble'], 2)}:f=5000")
        if c.get("normalize"):
            ch.append("dynaudnorm=f=250:g=15")
        ch.append(self.vol_filter(c, offs))
        if c.get("pan"):
            v = max(-1.0, min(1.0, float(c["pan"])))
            ch.append(f"stereotools=balance_out={num(v, 3)}")
        fi, fo = float(c["afadeIn"] or 0), float(c["afadeOut"] or 0)
        use = [fi > 0 and offs < fi, fo > 0 and offs + ns / SR > cdur - fo]
        if any(use):
            ch.append(f"asetpts=PTS-STARTPTS+({num(offs)})/TB")
            if use[0]:
                ch.append(f"afade=t=in:st=0:d={num(fi)}")
            if use[1]:
                ch.append(f"afade=t=out:st={num(cdur - fo)}:d={num(fo)}")
            ch.append("asetpts=PTS-STARTPTS")
        ch += ["apad", f"atrim=end_sample={ns}"] + ([xf] if xf else [])
        G.add(",".join(ch) + f"[{lab}]")
        return lab

    def piece(self, it):
        G, ns = Graph(), it["n"] * self.spf
        if it["k"] == "gap":
            i = G.inp(["-f", "lavfi", "-i", f"anullsrc=r={SR}:cl=stereo"])
            G.add(f"[{i}:a]atrim=end_sample={ns}[out]")
        elif it["k"] == "body":
            G.add(f"[{self.src(G, it['c'], it['off'], ns)}]anull[out]")
        else:
            d = num(it["n"] / self.fps)
            a = self.src(G, it["A"], it["offA"], ns, f"afade=t=out:st=0:d={d}:curve=qsin")
            b = self.src(G, it["B"], it["offB"], ns, f"afade=t=in:st=0:d={d}:curve=qsin")
            G.add(f"[{a}][{b}]amix=inputs=2:normalize=0,atrim=end_sample={ns}[out]")
        args = G.args() + ["-filter_complex", G.fc(), "-map", "[out]", "-c:a", "pcm_s16le", "-ar", str(SR), "-ac", "2"]
        path = os.path.join(self.work, "a_" + hashlib.sha1(json.dumps(args).encode()).hexdigest()[:20] + ".wav")
        if not os.path.exists(path):
            self.run_ff(args + [path + ".part.wav"], stall=900)
            os.replace(path + ".part.wav", path)
        return path, ns / SR

    def build(self, total_frames, cb=None):
        solo = any(t.get("solo") for t in self.p["tracks"])
        todo = []
        for t in self.p["tracks"]:
            if t.get("muted") or (solo and not t.get("solo")):
                continue
            clips = sorted((self.norm(c) for c in self.p["clips"] if c.get("trackId") == t["id"]), key=lambda c: c["sf"])
            if any(self.audible(c) for c in clips):
                todo.append((t, self.plan(clips, total_frames)))
        n, k = sum(len(p) for _, p in todo) or 1, 0
        for i, (t, items) in enumerate(todo):
            path = os.path.join(self.work, f"audio{i}.txt")
            rows = ["ffconcat version 1.0"]
            for it in items:
                p, d = self.piece(it)
                rows += [f"file '{os.path.basename(p)}'", f"duration {num(d, 6)}"]
                k += 1
                if cb:
                    cb(k / n)
            with open(path, "w", encoding="utf-8") as f:
                f.write("\n".join(rows) + "\n")
            self.lists.append((path, bool(t.get("duck"))))
        return self.lists

    def mix(self, G, first, loud=False):
        """Adds the mixing graph for inputs first.. ; returns the output label."""
        idx = [(first + i, d) for i, (_, d) in enumerate(self.lists)]
        main, duck = [f"[{i}:a]" for i, d in idx if not d], [f"[{i}:a]" for i, d in idx if d]
        out = []

        def join(ls, lab):
            G.add("".join(ls) + (f"amix=inputs={len(ls)}:normalize=0:duration=longest" if len(ls) > 1 else "anull") + f"[{lab}]")
        if main:
            join(main, "mm")
            out = ["[mm]"]
        if duck:
            join(duck, "dd")
            if main:
                G.add("[mm]asplit[m1][sc]")
                G.add("[dd][sc]sidechaincompress=threshold=0.02:ratio=10:attack=60:release=700[dk]")
                out = ["[m1]", "[dk]"]
            else:
                out = ["[dd]"]
        G.add("".join(out) + (f"amix=inputs={len(out)}:normalize=0:duration=longest," if len(out) > 1 else "") +
              ("loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000," if loud else "") + "alimiter=limit=0.97:level=0[aout]")
        return "[aout]"
