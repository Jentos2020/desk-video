# desk-video reference

## 1. The idea

The viewer looks at somebody's desktop while a voice talks. At every second the screen shows exactly what the voice
names: the price, the cup, the queue, the number. Windows open from the dock, the camera travels to the thing being
talked about (the camera is a pointing finger: one sentence, one move), the cursor clicks when an action matters,
numbers count up to their value. The frame is never dead: a resting shot keeps zooming in slowly, cards bob in the air,
the dotted paper of the desk breathes. All of this is in the engine; your scene only says what stands on the desk and when it
happens.

**Everything is a pure function of time.** The renderer asks for frames in any order, several workers start in the
middle. So never start or stop anything, never remember the previous frame, never use `setTimeout`,
`requestAnimationFrame`, CSS transitions or CSS animations. Use the engine calls below; CSS may read the variables they
write (`--pop`, `--o`, `--dx`, `--t`, ...).

## 2. What to show for a sentence

Go through the script sentence by sentence and take the first answer that fits:

1. **It names a thing or a place** (the shop, the menu, the app, the street)? Open a window for it, or pop a card, and
   bring the camera to it.
2. **It has a number?** Show the number big and let it count up to its value, landing on the word that says it. The
   camera zooms close to it (scale 1.8-2.2).
3. **It describes an action** (book, order, pay)? Show the action: the cursor clicks, a field is typed into, a result
   pops (a badge, a check mark).
4. **It lists things?** Each item arrives on its own word, not all at once.
5. **It is a joke or a link and there is nothing to show?** Keep what is on screen; the camera may drift a little. Do not
   invent props just to have motion.

Then check the whole video: what is the one thing the viewer must remember? It gets the biggest shot. A new window is for
a new place or tool (3-5 a minute); a small fact is a card or a plaque. One thing is read at a time: when a card pops,
the camera does not go elsewhere. The last sentence (the result) gets the last frame, held for about a second.

## 3. A scene

```js
Desk.scene(function (K, T, DUR) {
  K.curStart("#iApp", 4, 6);                                  // the cursor rests on a dock icon in the first frame
  K.press("#iApp", 0.06);                                     // it clicks the icon (the icon swells, its name shows)
  K.win("#wApp", "#iApp", 0.14, T(2, "No") - 0.12);           // the window grows out of the icon, goes back before paragraph 2
  K.look(0.6, "#logo", 1.55, { dx: 170, dy: 40 });            // camera to the logo, a little right and down of its centre
  K.count("#nPrice", T(1, "eighteen") - 0.1, 0.45, 18);       // 0 -> 18, landing on the word
  K.pop("#cEnd", T(2, "Last") - 0.05);                        // a card springs in
});
```

`T(p, "word", n)`: the start (s) of the n-th such word in paragraph p (paragraphs from 0; case and punctuation ignored;
it throws if the word is not there). Run `build.py words` to see all of them. Start an event 0.05-0.15 s before its
word: the animation takes about half a second, so the word is heard as it settles. Bind to the word that carries the
meaning ("eighteen", "forty"), not to the first word of the sentence.

## 4. Engine calls

| Call | What it does |
|---|---|
| `K.win(win, icon, tOpen, tClose, gaps)` | window grows out of a dock icon and shrinks back into it. `gaps`: `[[t0, t1]]` while another window covers it |
| `K.pop(el, tIn, tOut)` | spring pop of a card, plaque, badge, note (CSS must use `scale(var(--pop, 1))`: `.card`, `.plq`, `.badge`, `.note` do) |
| `K.shown(el, tOut)` | on screen from the first frame |
| `K.fade(el, tIn, tOut, d)` | quiet fade of a line |
| `K.mark(span.mk, t, d, color)` | a yellow highlighter runs over the words of a `<span class="mk">` |
| `K.type(el, text, t, cps, tClear)`, `K.caret(el, t0, t1)` | typing, 20-40 characters a second; a blinking caret (`.caret`) |
| `K.count(el, t, d, value, fmt)` | number counts up to its value; before `t` the element shows its markup text. `fmt(v)` formats, e.g. `v => "$" + v.toFixed(2)` |
| `K.words(el, times, {step, d, rise})` | a line arrives word by word; `times`: one start (then every `step` s) or a list, one per word, usually voice times |
| `K.line(el, t)` | a list row slides in from the left, its words one by one (CSS: `.li`, or `opacity: var(--o, 0); transform: translateX(var(--tx, 0px))`) |
| `K.tween(el, "--var", t, d, from, to, ease, unit)` | any CSS variable over time; ease is a string: "cam" (default), "out3", "in2", "lin". `unit: "px"` gives motion blur |
| `K.select(el, t0, t1)` | accent frame of a picked item (CSS uses `var(--sel)`) |
| `K.look(t, el, scale, {dx, dy, ox, oy, dur})` | camera to an element (its centre, or `ox`, `oy` from 0 to 1 inside it), offset by `dx`, `dy` |
| `K.wide(t)`, `K.camTo(t, x, y, scale, d)` | whole desk; camera to a desk point |
| `K.press(icon, t)` | cursor flies to a dock icon (0.5 s before), clicks it |
| `K.clickOn(el, t, ox, oy, lead)` | cursor flies to a point in an element (`lead` s before, default 0.5) and clicks at `t` |
| `K.curStart(el, dx, dy)`, `K.curTo(t, x, y)`, `K.park(t)`, `K.click(t)` | cursor start, move, rest in the lower right corner, click |
| `K.at(el)` | `{x, y, w, h}` of an element on the desk, measured once before anything moves |
| `K.P` | engine settings (slow zoom, drift, float, blur); a page may set `window.DESK_P = {...}` before `desk.js` |

Several calls for one element do not fight: they become segments of one track and the one that started last is drawn,
so a badge can pop twice or a field can be typed into twice.

## 5. Motion rules

- **Camera.** Wide shot (scale 1): start, a new place, a list of items; hold it 0.5-2 s. Reading an area: 1.4-1.8. One
  line or one number: 2.0-2.3 (not more: the line must fit with a little context). One move takes about 0.5 s; the
  next move starts after the previous one ends (`check` warns). After a window opens, give it 0.3-0.5 s, then move.
- **The frame stays on the subject.** At scale `s` the frame shows `1920/s` x `1080/s` px of the desk around the camera
  point. The slow zoom adds up to 8% over a long hold: leave a margin, or re-aim the camera every few seconds.
- **Tempo.** In a 30-second promo, 40-60 events a minute; nothing new for more than 2-3 s feels dead. Things that start
  together count as one event. The check is a hint, not a goal: if a gap is long, a sentence probably has no picture.
- **Groups** of cards pop one after another, about 0.09 s apart, not all at once.
- **Cursor.** Click when the action means something (opening an app, pressing a button, picking an item); cards and
  badges pop by themselves without a click. Clicks sound, so put them where the voice pauses if you can. After a click,
  park the cursor (`K.park`) so it does not lie on text being read.
- **First and last frame.** The first frame changes at once (a click, a window, a word); the last frame holds the result
  for about a second, not the middle of a move.

## 6. Look

- The desk is warm paper with a dot grid that breathes (`engine/grid.js`); windows, cards, notes and plaques are white
  sheets with soft shadows, text is ink. Colors (variables in `engine/desk.css`): cobalt `--accent` #2A55E5 for the main
  accent and big numbers (one accent per shot: only what the voice points at), yellow highlighter `--hi` #FFD23F
  (`K.mark`), red `--bad` #DD3B30 for what is wrong or skipped, green `--good` (`.badge.ok`), orange `--warm`, teal
  `--cool`, ink `--fg`, grey `--muted`, `--panel` and `--panel2` for fields inside a white window. Windows are white;
  `.win.dark` is an ink window (a terminal, a player). Keep text dark on light: white text only on the accent or `.dark`.
- Fonts: Manrope (interface and text), DM Mono (labels, code, times), Bricolage Grotesque condensed (big numbers, `.num`).
  Latin only: symbols like ✓ ● come from a system font; draw check marks in CSS (see `.box` in the example).
- Text sizes on the wide shot: titles 37 px and more, body 21-25 px, nothing under 18 px. Big numbers 120-230 px.
- Windows: white, rounded 16, a bar with three dots and a short mono title. On the wide shot a window takes half to four
  fifths of the frame; keep its bottom above the dock (y 978).
- Dock icons are drawn in CSS (`.ico.web`, `.notes`, `.term`, `.files`, `.chart`, `.shop`, each with a small inline SVG);
  `data-name` is the label shown on a click. Do not copy logos or interfaces of real brands.
- Name scene ids so they do not collide with engine classes (`.note`, `.card`, `.plq`, `.badge`, `.li`, `.num`, `.win`);
  write scene rules from ids (`#wApp .tap`).
- `z-index`: later items over earlier ones; `.plq` and `.note` are 30. A card that must cover a window needs a higher one.

## 7. Checks before you show it

- `check`: no warnings, no gaps longer than 2-3 s without a reason.
- The sheet: at every second the thing the voice names is on screen and readable; nothing forgotten from an earlier
  sentence; the cursor is not on text being read; nothing important is cut by the frame edge.
- Full-size `snap` of the key moments: the text reads, the numbers are right.
- `frames` from the rendered video match the sheet.
- The last frame holds the result; `mix` prints about -14 LUFS.
