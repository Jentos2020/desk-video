---
name: desk-video
description: Turn a short text script into a motion-graphics video of a coded desktop (windows open from a dock, a camera zooms to what the voice names, a cursor clicks, numbers count up), with a voice, timed to every word, rendered to MP4. Use when asked to make a video, promo, explainer or ad from a script or text, e.g. "make this a thirty-second video".
---

# desk-video

You make a video by writing a web page. Every frame is a pure function of time, every event sits on a spoken word, and
HyperFrames (open source, `npx -y hyperframes@0.9.28`) renders the page to MP4. The tool for every step is `build.py`
next to this file. The engine API and the rules of motion are in `REFERENCE.md`: read it before you write the scene.
The look comes with the engine: a warm paper desk with a breathing dot grid, white windows and cards, ink text, one cobalt
accent (`REFERENCE.md` section 6).

Requirements: python3, ffmpeg, node (npx). The first render downloads HyperFrames and its headless Chrome (a few minutes,
once). Voice: `ELEVENLABS_API_KEY` in the environment if the user has one, otherwise macOS `say`, otherwise a silent
video with word times estimated from the text. Never ask the user for a key and never print one.

Below, `DV` is the folder of this file (usually `~/.claude/skills/desk-video`, or `.claude/skills/desk-video` inside a
project), and the project folder is the user's working
folder (or a new subfolder of it). Run `python3 $DV/build.py <command> <project>`.

## 1. The script

The script is the input that matters most. A script Claude can animate follows three rules:

1. **Every sentence names something you can SEE.** A price, a cup, a line out the door. If you cannot picture it, you
   cannot animate it.
2. **One number per sentence.** Numbers are what the camera zooms into; two numbers in one sentence fight for one shot.
3. **End on a result**, so the last frame has something to land on.

Read the script. If it breaks a rule, tell the user in one line which sentence and why, then go on with the script as it
is (do not rewrite the user's words unless asked). Length: about 150 words a minute, so 30 seconds is about 75 words.

## 2. Steps

1. `python3 $DV/build.py new <project>`: copies the engine and the example scene (a 30-second promo of a made-up laundry
   service). Put the user's script in `<project>/script.txt` (a blank line starts a new paragraph).
2. `build.py voice <project>`: a time for every word (`voice/words.json`) and the voice track. `build.py words <project>`
   prints every word as `T(p, "word", n)`: that is how the scene finds it.
3. **Plan before code.** For every sentence, decide what is on screen, with the questions in `REFERENCE.md` section 2.
   Write the plan as a short table (sentence, what is on screen, the word it lands on). One new window for a new place or
   tool, a card or plaque for a single fact, a big counting number for each number, the result as the last frame.
4. **Write the scene**: `index.html` (only the things on the desk), `scene.css` (where they stand, how they look),
   `scene.js` (when things happen, every event on a word). Start from the example and replace its content; keep the
   `<head>` lines and the dock, cursor and `#wall` markup. Do not edit `engine/`.
5. `build.py data <project>` then `build.py check <project>`: events a minute, gaps, engine warnings. Fix warnings.
6. `build.py sheet <project>`: a contact sheet `out/sheet.jpg`, one still every second with its time in the corner.
   **Open the sheet image and look at it yourself, still by still, before you render.** For each still ask:
   - Is the thing the voice names at this second on screen and readable?
   - Is anything cut by the frame edge, covered by another item, or covered by the cursor?
   - Is anything left over from an earlier sentence (a window or card that should be gone)?
   - Is a still empty or nearly the same as the one before for more than 2-3 seconds?
   - Is the first frame already interesting, and does the last frame show the result?
   Write down every problem you find, fix it in the scene, run `data`, `check` and `sheet` again, and look again. Use
   `build.py snap <project> 4.2,11.8` for full-size stills of moments that look suspicious (open them too).
7. `build.py render <project>` (about one second of render per second of video at 1080p, 60 fps; add `--4k` for the
   final file if there is time: sharper text in camera moves, twice the render time). Only one render at a time.
8. `build.py mix <project>`: `out/video.mp4` with the voice at -14 LUFS and soft clicks. `--music file.mp3` if the user
   gives a track they have the rights to.
9. `build.py frames <project> 2,9,17,28`: stills from the real video. Look at them: the render must match the sheet.
10. Report to the user: the path of `out/video.mp4`, its length, what you built (one line per sentence), the problems you
    found on your own sheet and how you fixed them, and anything you are not sure about.

## 3. Review rounds

Users review by comments pinned to a second: **the second, what is wrong, what they want instead** ("Second four. The
price is too small. Make it fill the frame."). For each comment:

- find the events around that second (`build.py words` shows which words are spoken there);
- change only what the comment is about; do not touch the rest of the video;
- `data`, `check`, then `sheet --from A --to B` around each changed second, and look at it;
- `render`, `mix`, `frames` at the changed seconds; report what changed, comment by comment.

If a comment is unclear, make the most likely change and say what you assumed.

## 4. Things that go wrong

- `check` says "the scene did not start": a JavaScript error, almost always `T()` cannot find a word (check
  `build.py words`: punctuation is ignored, case is ignored, repeated words need `n`) or a selector matches nothing.
- The render hangs at the start on a Mac: keep the `AudioContext` line at the top of `<head>`.
- A number shows 0 before it counts: put the real value in the markup; `K.count` counts from 0 to it when its time comes.
- Text cut by the frame: at camera scale `s` the frame shows `1920/s` by `1080/s` px of the desk around the camera point.
- Do not invent facts. Names, numbers and claims on screen come only from the script; a made-up detail looks real on screen.
