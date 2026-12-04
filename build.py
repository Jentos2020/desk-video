#!/usr/bin/env python3
"""desk-video: one tool for a short motion-graphics video made of a coded desktop (windows, camera, cursor).

Needs: python3 (standard library only), ffmpeg and ffprobe, node with npx (HyperFrames 0.9.28 renders the page; the first
run downloads it and its headless Chrome). Optional: macOS `say` for a free voice, ELEVENLABS_API_KEY for a better one.

    python3 build.py new <dir>                  make a project: engine copy, the example scene, script.txt to fill
    python3 build.py voice [dir] [--engine E]   voice/words.json (+ voice/voice.wav): a time for every word of script.txt
                                                E = auto (default: elevenlabs if ELEVENLABS_API_KEY is set, else say if
                                                present, else none), elevenlabs, say, none (silent, times from a 150 wpm
                                                estimate). --wpm N for say and none, --voice NAME for say
    python3 build.py data [dir] [--tail S]      data.js for the scene: the words, the paragraphs, the length (last word + tail)
    python3 build.py words [dir]                print the words with their paragraph, number and time (for T(p, "word", n))
    python3 build.py check [dir]                events a minute, gaps without a new event, warnings of the engine
    python3 build.py snap [dir] 1.5,8,13        full-size stills -> out/snaps/
    python3 build.py sheet [dir] [--step S] [--from A --to B]
                                                contact sheet out/sheet.jpg: a still every S s (default 1), time in the corner
    python3 build.py render [dir] [--fps N] [--4k] [--draft]
                                                out/silent.mp4 (1920x1080; --4k renders at 3840x2160 and scales down: less
                                                jitter of text during camera moves, twice the render time)
    python3 build.py mix [dir] [--music FILE]   out/video.mp4: voice at -14 LUFS, a soft click on every cursor click, optional
                                                music at -38 LUFS (any track you have the rights to)
    python3 build.py frames [dir] 3,12.5        stills cut from out/video.mp4 -> out/frames/ (check the real render)
    python3 build.py video [dir]                data, check, render, mix in one go

A project folder:
    script.txt            the words; a blank line starts a new paragraph (T counts paragraphs from 0)
    index.html            what stands on the desk (markup only)
    scene.css             where things stand and how they look
    scene.js              when things happen: every event sits on a spoken word, T(p, "word", n)
    engine/               desk.js, grid.js, desk.css, fonts (copied by `new`, shared, do not edit per scene)
    voice/, data.js       written by `voice` and `data`
    out/                  sheet.jpg, snaps/, frames/, silent.mp4, video.mp4
"""
import argparse, base64, json, os, re, shutil, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path

SKILL = Path(__file__).resolve().parent
HF = ["npx", "-y", "hyperframes@0.9.28"]
ENV = dict(os.environ, HYPERFRAMES_NO_TELEMETRY="1", DO_NOT_TRACK="1")
VOICE_LUFS, MUSIC_LUFS, CLICK_DB = -14.0, -38.0, -24.0


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, **kw)


def need(tool):
    if not shutil.which(tool):
        sys.exit(f"{tool} is not installed. Install it first (macOS: brew install {'node' if tool in ('npx', 'node') else tool}).")


def dur_of(path):
    return float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                                capture_output=True, text=True, check=True).stdout)


def lufs(path):
    err = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True).stderr
    found = re.findall(r"I:\s+(-?[\d.]+) LUFS", err)
    return float(found[-1]) if found else -70.0


# ---------------------------------------------------------------- project
def new(d):
    d = Path(d)
    d.mkdir(parents=True, exist_ok=True)
    if (d / "index.html").exists():
        sys.exit(f"{d / 'index.html'} exists already: `new` does not overwrite a scene")
    shutil.copytree(SKILL / "engine", d / "engine", dirs_exist_ok=True)
    for f in ("index.html", "scene.css", "scene.js"):
        shutil.copy(SKILL / "example" / f, d / f)
    if not (d / "script.txt").exists():
        shutil.copy(SKILL / "example" / "script.txt", d / "script.txt")
        print("script.txt: the example script, replace it with yours")
    print(f"{d}: engine/, index.html, scene.css, scene.js (the example scene: rewrite it for your script)")


def paragraphs(d):
    f = Path(d) / "script.txt"
    if not f.exists():
        sys.exit(f"no {f}: put the words of the video there")
    text = f.read_text(encoding="utf-8").strip()
    return [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", text) if p.strip()]


def sentences(par):
    return [s for s in re.split(r"(?<=[.!?])\s+", par) if s.strip()]


def weight(w):
    """how long a word takes, roughly: letters, plus more for digits and a pause after punctuation"""
    core = re.sub(r"[^A-Za-z0-9$%]", "", w)
    k = 0.9 + 0.22 * len(core) + (0.6 * sum(c.isdigit() for c in core))
    return k


def spread(words, t0, t1):
    """times for the words of one spoken piece between t0 and t1, by weight"""
    ws = [weight(w) for w in words]
    tot, out, t = sum(ws), [], t0
    for w, k in zip(words, ws):
        d = (t1 - t0) * k / tot
        out.append((w, round(t, 3), round(t + d * 0.92, 3)))
        t += d
    return out


# ---------------------------------------------------------------- voice
def voice(d, engine="auto", wpm=150, say_voice=None):
    d = Path(d)
    vd = d / "voice"
    vd.mkdir(exist_ok=True)
    pars = paragraphs(d)
    if engine == "auto":
        engine = "elevenlabs" if os.environ.get("ELEVENLABS_API_KEY") else ("say" if shutil.which("say") else "none")
    print("voice engine:", engine)
    for old in ("voice.wav",):
        if (vd / old).exists():
            (vd / old).unlink()
    if engine == "none":
        words, t = [], 0.3
        for p, par in enumerate(pars):
            for s in sentences(par):
                ws = s.split()
                length = sum(weight(w) for w in ws) / sum(weight(w) for w in "the quick brown fox jumps over a lazy dog".split()) * 9 * 60 / wpm
                words += [{"w": w, "t0": a, "t1": b, "par": p} for w, a, b in spread(ws, t, t + length)]
                t += length + 0.3
            t += 0.3
    elif engine == "say":
        words = voice_say(vd, pars, wpm, say_voice)
    elif engine == "elevenlabs":
        words = voice_eleven(vd, pars)
    else:
        sys.exit("--engine must be auto, elevenlabs, say or none")
    (vd / "words.json").write_text(json.dumps(words, indent=0, ensure_ascii=False), encoding="utf-8")
    (vd / "engine.txt").write_text(engine)
    n = len(words)
    end = words[-1]["t1"] if words else 0
    print(f"{vd / 'words.json'}: {n} words in {len(pars)} paragraph(s), speech ends at {end:.2f} s"
          + ("" if engine == "none" else f"; audio {vd / 'voice.wav'}"))


def concat_audio(vd, pieces, gaps):
    """pieces: wav files; gaps: silence before each piece (s). Writes voice/voice.wav, returns the start of each piece"""
    starts, t, lst = [], 0.0, []
    tmp = Path(tempfile.mkdtemp(prefix="dv_"))
    for i, (f, g) in enumerate(zip(pieces, gaps)):
        if g > 0:
            sil = tmp / f"sil{i}.wav"
            run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", f"{g:.3f}", "-c:a", "pcm_s16le", str(sil)])
            lst.append(sil); t += g
        starts.append(t)
        lst.append(f); t += dur_of(f)
    listfile = tmp / "list.txt"
    listfile.write_text("".join(f"file '{x}'\n" for x in lst))
    run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(listfile), "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(vd / "voice.wav")])
    shutil.rmtree(tmp, ignore_errors=True)
    return starts


def edges(f):
    """where the sound of a piece starts and ends (silencedetect), in s"""
    err = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(f), "-af", "silencedetect=n=-45dB:d=0.05", "-f", "null", "-"], capture_output=True, text=True).stderr
    total = dur_of(f)
    a, z = 0.0, total
    ss = [float(x) for x in re.findall(r"silence_start: (-?[\d.]+)", err)]
    se = [float(x) for x in re.findall(r"silence_end: (-?[\d.]+)", err)]
    if ss and ss[0] <= 0.01 and se:
        a = se[0]
    if ss and (len(se) < len(ss) or (se and se[-1] >= total - 0.02)):
        z = ss[-1] if ss[-1] > a else total
    return a, z


def voice_say(vd, pars, wpm, say_voice):
    """macOS speech, one sentence at a time: the start and end of each sentence are measured on its sound, the words in
    between are spread by length (good to about 0.1-0.2 s, enough to hang events on)"""
    need("say")
    tmp = Path(tempfile.mkdtemp(prefix="dv_say_"))
    pieces, gaps, meta = [], [], []
    for p, par in enumerate(pars):
        for k, s in enumerate(sentences(par)):
            aiff, wav = tmp / f"{p}_{k}.aiff", tmp / f"{p}_{k}.wav"
            cmd = ["say", "-o", str(aiff), "-r", str(int(wpm))]
            if say_voice:
                cmd += ["-v", say_voice]
            run(cmd + [s])
            run(["ffmpeg", "-v", "error", "-y", "-i", str(aiff), "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(wav)])
            pieces.append(wav); gaps.append(0.0 if not pieces[:-1] else (0.45 if k == 0 else 0.18)); meta.append((p, s, edges(wav)))
    starts = concat_audio(vd, pieces, gaps)
    words = []
    for st, (p, s, (a, z)) in zip(starts, meta):
        words += [{"w": w, "t0": t0, "t1": t1, "par": p} for w, t0, t1 in spread(s.split(), st + a, st + z)]
    shutil.rmtree(tmp, ignore_errors=True)
    return words


def http_json(url, body, key):
    data = json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, headers={"xi-api-key": key, "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.loads(r.read())
    except urllib.error.URLError as e:
        if "CERTIFICATE" not in str(e) or not shutil.which("curl"):
            raise
    # some Python builds have no certificates: curl, with the key in a private header file (never on the command line)
    with tempfile.TemporaryDirectory() as td:
        h = Path(td) / "h.txt"
        h.write_text(f"xi-api-key: {key}\nContent-Type: application/json\n")
        os.chmod(h, 0o600)
        out = subprocess.run(["curl", "-sS", "--fail-with-body", "-H", f"@{h}", "--data-binary", "@-", url], input=data, capture_output=True, check=True).stdout
    return json.loads(out)


def voice_eleven(vd, pars):
    """ElevenLabs text to speech with timestamps, one request per paragraph. Your key: ELEVENLABS_API_KEY. Voice and model:
    ELEVENLABS_VOICE_ID (default George, a premade voice), ELEVENLABS_MODEL (default eleven_multilingual_v2)"""
    key = os.environ.get("ELEVENLABS_API_KEY")
    if not key:
        sys.exit("set ELEVENLABS_API_KEY (your own key from elevenlabs.io), or use --engine say / none")
    vid = os.environ.get("ELEVENLABS_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb")
    model = os.environ.get("ELEVENLABS_MODEL", "eleven_multilingual_v2")
    tmp = Path(tempfile.mkdtemp(prefix="dv_el_"))
    pieces, gaps, aligns = [], [], []
    for p, par in enumerate(pars):
        r = http_json(f"https://api.elevenlabs.io/v1/text-to-speech/{vid}/with-timestamps?output_format=mp3_44100_128",
                      {"text": par, "model_id": model}, key)
        mp3, wav = tmp / f"{p}.mp3", tmp / f"{p}.wav"
        mp3.write_bytes(base64.b64decode(r["audio_base64"]))
        run(["ffmpeg", "-v", "error", "-y", "-i", str(mp3), "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(wav)])
        pieces.append(wav); gaps.append(0.0 if p == 0 else 0.4)
        aligns.append(r.get("normalized_alignment") or r["alignment"])
    starts = concat_audio(vd, pieces, gaps)
    words = []
    for p, (st, al) in enumerate(zip(starts, aligns)):
        chars, a, z = al["characters"], al["character_start_times_seconds"], al["character_end_times_seconds"]
        cur, t0, t1 = "", None, None
        for c, x, y in zip(chars + [" "], a + [0], z + [0]):
            if c.isspace():
                if cur:
                    words.append({"w": cur, "t0": round(st + t0, 3), "t1": round(st + t1, 3), "par": p})
                cur = ""
                continue
            if not cur:
                t0 = x
            cur += c; t1 = y
    shutil.rmtree(tmp, ignore_errors=True)
    return words


# ---------------------------------------------------------------- data and checks
def data(d, tail=1.0):
    d = Path(d)
    wf = d / "voice" / "words.json"
    if not wf.exists():
        sys.exit("no voice/words.json: run `voice` first")
    words = json.loads(wf.read_text(encoding="utf-8"))
    dur = round(words[-1]["t1"] + tail, 2)
    (d / "data.js").write_text("window.DATA = " + json.dumps({"dur": dur, "words": words}, ensure_ascii=False) + ";\n", encoding="utf-8")
    page = d / "index.html"
    s = page.read_text(encoding="utf-8")
    s2 = re.sub(r'(id="root"[^>]*data-duration=")[\d.]+(")', rf"\g<1>{dur}\g<2>", s)
    if s2 != s:
        page.write_text(s2, encoding="utf-8")
    print(f"data.js: {len(words)} words, scene {dur} s ({round(dur * 60)} frames at 60 fps)")


def list_words(d):
    words = json.loads((Path(d) / "voice" / "words.json").read_text(encoding="utf-8"))
    seen = {}
    norm = lambda x: re.sub(r"[^a-z0-9'-]", "", x.lower())
    for w in words:
        k = (w["par"], norm(w["w"]))
        seen[k] = seen.get(k, 0) + 1
        n = seen[k]
        print(f'{w["t0"]:7.2f}  T({w["par"]}, "{w["w"]}"{", " + str(n) if n > 1 else ""})')


_browser = {}


def browser():
    """the headless Chrome HyperFrames uses (downloaded on first use)"""
    if "path" not in _browser:
        need("npx")
        out = subprocess.run(HF + ["browser", "ensure"], capture_output=True, text=True, env=ENV)
        path = subprocess.run(HF + ["browser", "path"], capture_output=True, text=True, env=ENV).stdout.strip().splitlines()
        path = path[-1].strip() if path else ""
        if not path or not Path(path).exists():
            sys.exit("could not find the HyperFrames browser:\n" + out.stdout + out.stderr)
        _browser["path"] = path
    return _browser["path"]


def chrome(*args):
    return subprocess.run([browser(), "--headless", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", "--window-size=1920,1080",
                           "--allow-file-access-from-files", "--virtual-time-budget=5000", *args], capture_output=True, text=True)


def cues(d):
    page = (Path(d) / "index.html").resolve()
    out = chrome("--dump-dom", f"file://{page}?cues=1")
    m = re.search(r'<pre id="cues">(.*?)</pre>', out.stdout, re.S)
    if not m:
        sys.exit("the scene did not start. Most likely a JavaScript error in scene.js (a word T() cannot find, a selector "
                 "that matches nothing). Browser output:\n" + "\n".join(out.stderr.splitlines()[-15:]))
    import html
    return json.loads(html.unescape(m.group(1)))


def check(d):
    c = cues(d)
    ev = [e for e in c["events"] if e["kind"] != "click"]
    ts = []
    for t in sorted(e["t"] for e in ev):
        if not ts or t - ts[-1] > 0.15:
            ts.append(t)
    dur = c["dur"]
    gaps = [(a, b - a) for a, b in zip([0.0] + ts, ts + [dur]) if b - a > 2.5]
    print(f"{len(ts)} events in {dur} s = {len(ts) / dur * 60:.0f} a minute (aim: 40-60 in a 30-second promo); "
          f"camera moves {sum(e['kind'] == 'cam' for e in ev)}; clicks {len(c['clicks'])}")
    for a, g in gaps:
        print(f"  no new event for {g:.1f} s after {a:.2f} s (aim: at most 2-3 s)")
    for w in c["warnings"]:
        print("  warning:", w)
    if not gaps and not c["warnings"]:
        print("  no long gaps, no warnings")
    return c


def snap(d, times, label=False, folder=None):
    d = Path(d)
    folder = folder or d / "out" / "snaps"
    folder.mkdir(parents=True, exist_ok=True)
    page = (d / "index.html").resolve()
    files = []
    for t in times:
        f = folder / f"{int(round(t * 1000)):06d}.png"
        chrome(f"--screenshot={f}", f"file://{page}?t={t}" + ("&label=1" if label else ""))
        if not f.exists():
            sys.exit(f"no still at {t} s: the scene did not start (run `check` to see the error)")
        files.append(f)
    return files


def sheet(d, step=1.0, a=None, b=None):
    d = Path(d)
    dur = json.loads((d / "data.js").read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";"))["dur"]
    a = 0.0 if a is None else a
    b = dur if b is None else min(b, dur)
    times, t = [], a
    while t <= b + 1e-6:
        times.append(round(t, 2)); t += step
    tmp = d / "out" / "_sheet"
    if tmp.exists():
        shutil.rmtree(tmp)
    files = snap(d, times, label=True, folder=tmp)
    lst = tmp / "list.txt"
    lst.write_text("".join(f"file '{f.resolve()}'\nduration 1\n" for f in files))
    cols = 5
    out = d / "out" / "sheet.jpg"
    run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-vf",
         f"scale=576:324,pad=584:332:4:4:black,tile={cols}x{-(-len(files) // cols)}", "-frames:v", "1", "-q:v", "3", str(out)])
    shutil.rmtree(tmp)
    print(f"{out}: {len(files)} stills, every {step} s from {a} to {b} s, left to right, top to bottom. Now LOOK at it.")


# ---------------------------------------------------------------- render and sound
def render(d, fps=60, k4=False, draft=False):
    d = Path(d).resolve()
    need("npx"); need("ffmpeg")
    out = d / "out"
    out.mkdir(exist_ok=True)
    silent = out / "silent.mp4"
    target = out / "_4k.mp4" if k4 else silent
    cmd = HF + ["render", "--format", "mp4", "--fps", str(fps), "--quality", "draft" if draft else "standard", "--workers", "3", "-o", str(target)]
    if k4:
        cmd += ["--resolution", "landscape-4k"]
    if sys.platform == "darwin":
        cmd += ["--gpu"]
    t = time.time()
    run(cmd + ["."], cwd=d, env=ENV)
    if k4:
        enc = ["-c:v", "h264_videotoolbox", "-b:v", "24M"] if sys.platform == "darwin" else ["-c:v", "libx264", "-crf", "16", "-preset", "medium"]
        run(["ffmpeg", "-v", "error", "-y", "-i", str(target), "-vf", "scale=1920:1080:flags=lanczos", *enc, "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(silent)])
        target.unlink()
    print(f"{silent}: rendered in {time.time() - t:.0f} s")


def click_wav(folder):
    """a soft mouse click made from noise (no sound library needed)"""
    f = folder / "_click.wav"
    if not f.exists():
        run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
             "aevalsrc='(random(0)*2-1)*exp(-t*700)*0.8+sin(2*PI*2400*t)*exp(-t*900)*0.4':s=48000:d=0.04",
             "-af", "highpass=f=900,lowpass=f=7000", "-ac", "1", "-c:a", "pcm_s16le", str(f)])
    return f


def mix(d, music=None):
    d = Path(d)
    need("ffmpeg")
    out = d / "out"
    silent = out / "silent.mp4"
    if not silent.exists():
        sys.exit("no out/silent.mp4: run `render` first")
    c = cues(d)
    dur = c["dur"]
    vw = d / "voice" / "voice.wav"
    ins, fc, mixin = [], [], ""
    if vw.exists():
        ins += ["-i", str(vw)]
        fc.append(f"[0:a]aresample=48000,volume={VOICE_LUFS - lufs(vw):.2f}dB,apad=whole_dur={dur}[v]")
        mixin += "[v]"
    else:
        ins += ["-f", "lavfi", "-t", str(dur), "-i", "anullsrc=r=48000:cl=mono"]
        fc.append("[0:a]anull[v]"); mixin += "[v]"
    ck = click_wav(out)
    for t in c["clicks"]:
        i = len([x for x in ins if x == "-i"])
        ins += ["-i", str(ck)]
        ms = max(0, int(t * 1000))
        fc.append(f"[{i}:a]volume={CLICK_DB + 6:.1f}dB,adelay={ms}:all=1[c{i}]")
        mixin += f"[c{i}]"
    if music:
        i = len([x for x in ins if x == "-i"])
        ins += ["-stream_loop", "-1", "-t", str(dur), "-i", str(music)]
        tmp_l = lufs(music)
        fc.append(f"[{i}:a]aresample=48000,highpass=f=100,volume={MUSIC_LUFS - tmp_l:.2f}dB,afade=t=in:d=0.4,afade=t=out:st={max(0, dur - 1.5):.2f}:d=1.5[m]")
        mixin += "[m]"
    n = mixin.count("[")
    fc.append(f"{mixin}amix=inputs={n}:normalize=0:duration=first,atrim=0:{dur},alimiter=limit=0.89:level=disabled[a]")
    wav = out / "_mix.wav"
    run(["ffmpeg", "-v", "error", "-y", *ins, "-filter_complex", ";".join(fc), "-map", "[a]", "-ac", "2", "-c:a", "pcm_s24le", str(wav)])
    final = out / "video.mp4"
    gain = (VOICE_LUFS - lufs(wav)) if vw.exists() else 0.0
    run(["ffmpeg", "-v", "error", "-y", "-i", str(silent), "-i", str(wav), "-map", "0:v", "-map", "1:a", "-c:v", "copy",
         "-af", f"volume={gain:.2f}dB,alimiter=limit=0.89:level=disabled", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", str(final)])
    wav.unlink()
    print(f"{final}: {dur_of(final):.2f} s, {lufs(final):.1f} LUFS, {len(c['clicks'])} clicks" + (", music" if music else "") + ("" if vw.exists() else ", no voice"))


def frames(d, times):
    d = Path(d)
    v = d / "out" / "video.mp4"
    if not v.exists():
        v = d / "out" / "silent.mp4"
    folder = d / "out" / "frames"
    folder.mkdir(parents=True, exist_ok=True)
    for t in times:
        f = folder / f"{int(round(t * 1000)):06d}.jpg"
        run(["ffmpeg", "-v", "error", "-y", "-ss", str(t), "-i", str(v), "-frames:v", "1", "-q:v", "2", str(f)])
        print(f)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["new", "voice", "data", "words", "check", "snap", "sheet", "render", "mix", "frames", "video"])
    ap.add_argument("dir", nargs="?", default=".")
    ap.add_argument("times", nargs="?", default=None, help="for snap and frames: seconds, comma separated")
    ap.add_argument("--engine", default="auto")
    ap.add_argument("--wpm", type=int, default=150)
    ap.add_argument("--voice", default=None)
    ap.add_argument("--tail", type=float, default=1.0)
    ap.add_argument("--step", type=float, default=1.0)
    ap.add_argument("--from", dest="a", type=float, default=None)
    ap.add_argument("--to", dest="b", type=float, default=None)
    ap.add_argument("--fps", type=int, default=60)
    ap.add_argument("--4k", dest="k4", action="store_true")
    ap.add_argument("--draft", action="store_true")
    ap.add_argument("--music", default=None)
    a = ap.parse_args()
    if a.cmd in ("snap", "frames") and a.times is None and a.dir and re.fullmatch(r"[\d.,]+", a.dir):
        a.times, a.dir = a.dir, "."
    if a.cmd == "new":
        return new(a.dir)
    if a.cmd == "voice":
        return voice(a.dir, a.engine, a.wpm, a.voice)
    if a.cmd == "data":
        return data(a.dir, a.tail)
    if a.cmd == "words":
        return list_words(a.dir)
    if a.cmd == "check":
        return check(a.dir)
    if a.cmd == "snap":
        if not a.times:
            sys.exit("snap needs seconds: build.py snap [dir] 1.5,8,13")
        return print(*snap(a.dir, [float(x) for x in a.times.split(",")]), sep="\n")
    if a.cmd == "sheet":
        return sheet(a.dir, a.step, a.a, a.b)
    if a.cmd == "render":
        return render(a.dir, a.fps, a.k4, a.draft)
    if a.cmd == "mix":
        return mix(a.dir, a.music)
    if a.cmd == "frames":
        return frames(a.dir, [float(x) for x in (a.times or "1").split(",")])
    if a.cmd == "video":
        data(a.dir, a.tail); check(a.dir); render(a.dir, a.fps, a.k4, a.draft); mix(a.dir, a.music)


if __name__ == "__main__":
    main()
