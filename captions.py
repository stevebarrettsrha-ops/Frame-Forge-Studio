"""Speech to text for FrameForge (optional). Installs faster-whisper on first use, then writes words with times as JSON.
usage: captions.py input.wav output.json model language"""
import json
import os
import subprocess
import sys

lib = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "pylib")
sys.path.insert(0, lib)


def say(m):
    print(m, flush=True)


try:
    import faster_whisper
except ImportError:
    say("Installing speech recognition (one time, about 250 MB)")
    r = subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--target", lib, "faster-whisper"],
                       capture_output=True, text=True)
    if r.returncode:
        say("ERROR Could not install speech recognition: " + r.stderr.strip()[-300:])
        sys.exit(1)
    import importlib
    importlib.invalidate_caches()
    import faster_whisper

wav, out, size, lang = sys.argv[1:5]
say("Loading the speech model (downloads once)")
try:
    model = faster_whisper.WhisperModel(size, device="cpu", compute_type="int8", download_root=os.path.join(lib, "models"))
except Exception as e:
    say("ERROR Could not download the speech model. Check the internet connection. " + str(e)[-200:])
    sys.exit(1)
segs, info = model.transcribe(wav, word_timestamps=True, vad_filter=True, language=None if lang == "auto" else lang)
words = []
for s in segs:
    words += [{"s": round(w.start, 3), "e": round(w.end, 3), "w": w.word} for w in (s.words or [])]
    say(f"PROGRESS {min(99, int(s.end / max(info.duration, 0.1) * 100))}")
with open(out, "w", encoding="utf-8") as f:
    json.dump({"language": info.language, "words": words}, f)
say("DONE")
