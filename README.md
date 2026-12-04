# desk-video

A free skill for Claude Code: give it a short script, get back a motion-graphics video of a coded desktop. Windows open
from a dock, the camera moves to whatever the voice names, a cursor clicks, numbers count up, and every event lands on
a spoken word. Rendered to MP4 with [HyperFrames](https://github.com/heygen-com/hyperframes).

Made for the [Eugene Code](https://www.youtube.com/@eugene_code) channel, where Claude Code edits the videos.

## Install

```bash
git clone https://github.com/Jentos2020/desk-video ~/.claude/skills/desk-video
```

Then ask Claude Code: *"Make a thirty-second video from this script: ..."*

## Needs

- python3, ffmpeg, node (npx). The first render downloads HyperFrames and its headless Chrome (a few minutes, once).
- Voice: an `ELEVENLABS_API_KEY` in your environment if you have one, otherwise macOS `say`, otherwise a silent video
  with word times estimated from the text.

## What is inside

- `SKILL.md`: the steps Claude follows, from the script to the checked MP4, plus review rounds.
- `REFERENCE.md`: the engine calls and the rules of motion.
- `build.py`: one tool for every step (`new`, `voice`, `data`, `check`, `sheet`, `render`, `mix`, `frames`).
- `engine/`: the desk, the camera, the cursor, the look (warm paper, one cobalt accent) and the fonts.
- `example/`: a 30-second promo of a made-up laundry service.

## License

MIT. Fonts under the SIL Open Font License, see `LICENSE`.
