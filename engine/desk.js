/* desk-video engine: a coded desktop with windows, a camera and a cursor, rendered to video by HyperFrames.
   How to use it: REFERENCE.md next to SKILL.md. Shared by every scene, do not copy it into a scene.

   Everything on screen is a pure function of time. The renderer seeks to any frame in any order (several workers
   start in the middle of the scene), so nothing may depend on what was drawn before. Desk.seek(t) runs on every
   "hf-seek" of the renderer; the registered timeline object only tells it how long the scene is.

   A scene file calls Desk.scene((K, T) => { ... }) and places events on spoken words: T(paragraph, "word", n) is the
   start of that word in the voice track (data.js, written by build.py data). */
window.Desk = (function () {
  const clamp = (x, a, b) => Math.min(b === undefined ? 1 : b, Math.max(a === undefined ? 0 : a, x));
  const lerp = (a, b, u) => a + (b - a) * u;
  const $ = (s) => (typeof s === "string" ? document.querySelector(s) : s);
  const name = (s) => (typeof s === "string" ? s : s.id ? "#" + s.id : s.tagName.toLowerCase());
  const H = 1 / 120;                                       // half a frame, for speeds
  const fmtInt = (v) => Math.round(v).toLocaleString("en-US");
  const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 1000) / 1000; };   // 0..1 from a name
  let T0 = 0;                                              // where this block starts in the whole video (DATA.t0)

  /* Tunables. Measured on reference motion design and tuned by eye. A page may override any of them:
     <script>window.DESK_P = { float: 0 }</script> before desk.js */
  const P = {
    creepMax: 0.08,     // a resting shot keeps zooming in: fast at first (about 2.7 percent a second), then slower,
    creepTau: 3,        // never more than 8 percent in all (the framing of every scene counts on that)
    camDur: 0.5,        // one camera move
    camBlur: 0,         // smear of the whole frame while the camera moves: off, text stays sharp
    shutter: 1 / 90,    // motion blur of flying objects: the time the virtual shutter is open (11 ms)
    mbMax: 12,          // at most this many samples of one object per frame
    mbStep: 3,          // one sample per this many px of travel inside the shutter
    popFrom: 0.5,       // a card pops from half its size
    waveDur: 0.5,       // a click sends two rings out from the cursor tip
    /* Life between events: in good motion design the frame never stands still */
    drift: 16,          // a resting shot glides towards the next thing the camera will look at: at most this many screen px a second,
    driftMax: 44,       // this many screen px over one hold,
    driftPart: 0.3,     // and this part of the way to it
    float: 2.6,         // cards, notes and plaques hang in the air: each one bobs by this many px, with its own period and phase
    tilt: 4,            // a popped card lands from a small turn, up to this many degrees, each card its own
    bank: 2.2,          // deg: the desk leans into a fast camera move and comes back flat (0: off)
  };

  /* easing */
  function bezier(x1, y1, x2, y2) {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const fx = (t) => ((ax * t + bx) * t + cx) * t, fy = (t) => ((ay * t + by) * t + cy) * t;
    return (x) => {
      if (x <= 0) return 0; if (x >= 1) return 1;
      let lo = 0, hi = 1, t = x;
      for (let i = 0; i < 24; i++) { const v = fx(t); if (Math.abs(v - x) < 1e-5) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; }
      return fy(t);
    };
  }
  const EASE = { cam: bezier(0.5, 0.03, 0.2, 0.95), in2: (u) => u * u, out3: (u) => 1 - Math.pow(1 - u, 3), lin: (u) => u };
  /* damped spring from s0 to 1: one overshoot of about 3.5 percent, at rest after 0.47 s */
  function spring(t, s0, w, z) {
    if (t <= 0) return s0;
    w = w || 15.6; z = z || 0.64;
    const wd = w * Math.sqrt(1 - z * z), e = Math.exp(-z * w * t);
    return 1 - (1 - s0) * e * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
  }

  /* voice: where a word starts */
  let WORDS = [], dur = 10;
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9'-]/g, "");
  function T(par, word, n) {
    let k = 0;
    for (const w of WORDS) if (w.par === par && norm(w.w) === norm(word) && ++k === (n || 1)) return w.t0;
    throw new Error(`no word "${word}" (#${n || 1}) in paragraph ${par}`);
  }

  /* what build.py reads back (page?cues=1): click sounds, the list of events for the tempo check, warnings */
  const events = [], warnings = [], clicks = [];
  /* CARRY as a start time: the state came over from the previous block and is on screen in the first frame. Such calls
     draw as usual but are not events of this block (no tempo count, no "outside the scene" warning) */
  const CARRY = -10;
  const ev = (t, kind, what) => { if (t > CARRY) events.push({ t: Math.round(t * 1000) / 1000, kind, what: what || "" }); };

  let stage, world, root, blurEl, cur, built = false, last = 0;
  /* inherit: a child of a closed window stays hidden. data-off: a child that the renderer shows on its own (a <video> gets
     "visibility: visible" while its clip runs) is hidden by a CSS rule too, see desk.css. Without it a closed window whose
     clip had not ended yet flashed at the dock in every third frame, one render worker of three */
  const vis = (el, on) => { el.style.visibility = on ? "inherit" : "hidden"; if (on) { if (el.hasAttribute("data-off")) el.removeAttribute("data-off"); } else if (!el.hasAttribute("data-off")) el.setAttribute("data-off", ""); };
  /* world position of an element, measured once in setup before anything moves. ox, oy: 0..1 inside the element */
  function at(sel, ox, oy) {
    const el = $(sel);
    if (!el) throw new Error("no element " + sel);
    const w = world.getBoundingClientRect(), r = el.getBoundingClientRect();
    return { x: r.left - w.left + r.width * (ox === undefined ? 0.5 : ox), y: r.top - w.top + r.height * (oy === undefined ? 0.5 : oy), w: r.width, h: r.height };
  }

  /* Tracks. Every primitive below writes one property of one element. Several calls for the same element and
     property never fight: they become segments of one track, and the segment that started last is the one drawn.
     flags: moves (the element flies: it gets motion blur), text (the track writes text) */
  const trackList = [], trackMap = new Map();
  function track(sel, key, seg, apply, flags) {
    const el = $(sel);
    if (!el) throw new Error("no element " + sel);
    let m = trackMap.get(el);
    if (!m) trackMap.set(el, (m = {}));
    if (!m[key]) { m[key] = { el, segs: [], apply, flags: flags || {} }; trackList.push(m[key]); }
    m[key].segs.push(seg); m[key].segs.sort((a, b) => a.t0 - b.t0);
    return el;
  }
  const segAt = (tr, t) => { let seg = tr.segs[0]; for (const s of tr.segs) { if (s.t0 <= t) seg = s; else break; } return seg; };

  /* Motion blur. A flying object is drawn several times at moments spread over the shutter, each copy at 1/K strength,
     added together (plus-lighter inside an isolated group). That is what a real shutter does: a sharp object that
     stands still, a streak along its path while it flies. The camera never blurs the frame.
     Primitives report how fast each element moves; ghosts are used only when it moves more than ~1.5 px in the shutter. */
  const speed = new Map();
  let ghostOf = new Map();          // element -> { box, clones, dyn: [[original descendant, index, text?]] }
  const ghosts = new WeakSet();
  const moving = (el, v) => { if (!ghosts.has(el)) speed.set(el, Math.max(speed.get(el) || 0, v)); };
  function makeGhosts() {
    const els = [...trackMap.keys()].filter((el) => Object.values(trackMap.get(el)).some((tr) => tr.flags.moves));
    const plan = els.map((el) => {
      const all = [...el.querySelectorAll("*")], dyn = [];
      all.forEach((d, i) => { const m = trackMap.get(d); if (m) dyn.push([d, i, Object.values(m).some((tr) => tr.flags.text)]); });
      return { el, clones: Array.from({ length: P.mbMax }, () => el.cloneNode(true)), dyn };
    });
    for (const g of plan) {                                 // clones are taken first, so none of them carries another ghost box
      // The box lives in the element's own parent, so it is clipped the same way (a scrolling list inside a window).
      const el = g.el, par = el.parentNode, box = document.createElement("div");
      if (getComputedStyle(par).position === "static") par.style.position = "relative";
      box.className = "mb-box";
      const z = getComputedStyle(el).zIndex;
      Object.assign(box.style, { position: "absolute", left: "0", top: "0", width: par.clientWidth + "px", height: par.clientHeight + "px", isolation: "isolate",
                                 pointerEvents: "none", display: "none", zIndex: z === "auto" ? "auto" : z });
      // No width or height here: CSS gives the size by id or class, and an element of a flex row (a badge next to a query
      // being typed) sizes itself by its content. Position is copied from the original on every frame (drawGhosts),
      // because such an element moves while text before it is typed.
      for (const c of g.clones) {
        Object.assign(c.style, { position: "absolute", left: "0px", top: "0px", margin: "0", mixBlendMode: "plus-lighter" });
        ghosts.add(c); c.querySelectorAll("*").forEach((d) => ghosts.add(d));
        box.appendChild(c);
      }
      par.insertBefore(box, el.nextSibling);
      ghostOf.set(el, { box, clones: g.clones, dyn: g.dyn.map(([d, i, txt]) => [d, i, txt]) });
    }
  }
  const mbHidden = new Set();
  function drawGhosts(t) {
    for (const [el, g] of ghostOf) {
      const d = (speed.get(el) || 0) * P.shutter;                     // px the object travels while the shutter is open
      if (d < 1.5) { if (g.box.style.display !== "none") g.box.style.display = "none"; continue; }
      const K = Math.round(clamp(Math.ceil(d / P.mbStep), 3, P.mbMax)), soft = d / K > 3 ? Math.min(3, (d / K) * 0.4) : 0;
      g.box.style.display = "block";
      const L = el.offsetLeft + "px", Tp = el.offsetTop + "px";               // where the original stands now
      g.clones.forEach((c, j) => {
        if (j >= K) { c.style.display = "none"; return; }
        c.style.display = ""; c.style.left = L; c.style.top = Tp;
        const tj = t + P.shutter * (j / (K - 1) - 0.5);
        if (g.dyn.length) {                                           // descendants with their own tracks look as they do now
          const all = c.querySelectorAll("*");
          for (const [src, i, txt] of g.dyn) { const dst = all[i]; if (!dst) continue; dst.style.cssText = src.style.cssText; if (txt && dst.textContent !== src.textContent) dst.textContent = src.textContent; }
        }
        // A copy of a <video> gets no frames from the renderer and would show its black box: the copies hide their videos,
        // so what lies under the video shows (put a still of the same picture under a video in a flying window)
        c.querySelectorAll("video").forEach((v) => { v.style.visibility = "hidden"; });
        c.style.opacity = "";
        for (const tr of Object.values(trackMap.get(el))) tr.apply(c, segAt(tr, tj), tj);
        // the opacity the element has now: an inline one from pop/fade, or the CSS one (a line fading in by var(--o)).
        // Taking 1 here drew a line that slides in at full strength for its first frames
        const o = parseFloat(c.style.opacity === "" ? getComputedStyle(c).opacity : c.style.opacity);
        c.style.opacity = String(o / K);
        c.style.filter = soft ? `var(--f0, brightness(1)) blur(${soft.toFixed(1)}px)` : "";
      });
      el.style.visibility = "hidden"; el.setAttribute("data-mb", ""); mbHidden.add(el);
    }
    speed.clear();
  }

  /* window: grows out of a dock icon (exponent, 77 ms), shrinks back into it in 0.2 s.
     gaps: [[t0, t1], ...] while another window covers it, it fades out and comes back */
  const winK = (g, t) => {
    let k = 1 - Math.exp(-(t - g.t0) / 0.077), o = clamp((t - g.t0) / 0.09);
    if (g.tClose !== undefined && t >= g.tClose) { const v = EASE.in2(clamp((t - g.tClose) / 0.2)); k = 1 - v; o = v > 0.85 ? 1 - (v - 0.85) / 0.15 : 1; }
    return { k, o };
  };
  function win(sel, iconSel, tOpen, tClose, gaps) {
    const c = at(sel), icon = at(iconSel), far = Math.hypot(icon.x - c.x, icon.y - c.y) + 0.92 * Math.hypot(c.w, c.h) / 2;
    ev(tOpen, "open", name(sel)); if (tClose !== undefined) ev(tClose, "close", name(sel));
    track(sel, "win", { t0: tOpen, tClose, gaps: gaps || [], c, icon, far }, (el, g, t) => {
      if (t < g.t0 || (g.tClose !== undefined && t >= g.tClose + 0.2)) return vis(el, false);
      const a = winK(g, t);
      let o = a.o;
      for (const q of g.gaps) o *= 1 - clamp((t - q[0]) / 0.12) * (1 - clamp((t - q[1]) / 0.12));
      vis(el, o > 0.001);
      const s = lerp(0.08, 1, a.k);
      el.style.transform = `translate(${(g.icon.x - g.c.x) * (1 - a.k)}px, ${(g.icon.y - g.c.y) * (1 - a.k)}px) scale(${s})`;
      el.style.opacity = o;
      moving(el, (Math.abs(winK(g, t + H).k - winK(g, Math.max(g.t0, t - H)).k) / (2 * H)) * g.far);
    }, { moves: true });
    track(iconSel, "run", { t0: tOpen }, (el, g, t) => el.style.setProperty("--run", t >= g.t0 ? 1 : 0));   // the dot under a running app
  }
  /* card, plaque, badge: spring pop, optional quick exit. The element's CSS must use scale(var(--pop, 1)) */
  function pop(sel, tIn, tOut, s0) {
    const r = $(sel).getBoundingClientRect(), half = Math.hypot(r.width, r.height) / 2;
    ev(tIn, "pop", name(sel));
    const h = hash(name(sel));
    track(sel, "pop", { t0: tIn, tOut, s0: s0 === undefined ? P.popFrom : s0, half, h }, (el, g, t) => {
      if (t < g.t0 || (g.tOut !== undefined && t >= g.tOut + 0.12)) return vis(el, false);
      vis(el, true);
      let s = spring(t - g.t0, g.s0), o = clamp((t - g.t0) / 0.05);
      // it lands from a small turn (the same spring), then hangs in the air: a slow bob on the time of the whole video,
      // so a card carried into the next block does not jump at the join. CSS decides who uses --rot and --fl
      el.style.setProperty("--rot", (g.s0 < 1 ? P.tilt * (2 * g.h - 1) * (1 - s) / (1 - g.s0) : 0).toFixed(3) + "deg");
      el.style.setProperty("--fl", (P.float * Math.sin((t + T0) * (0.85 + 0.5 * g.h) + 40 * g.h) * clamp((t - g.t0 - 0.3) / 0.6)).toFixed(3) + "px");
      if (g.tOut !== undefined && t >= g.tOut) { const v = clamp((t - g.tOut) / 0.12); s *= 1 - 0.1 * v; o = 1 - v; }
      el.style.setProperty("--pop", s); el.style.opacity = o;
      moving(el, (Math.abs(spring(t + H - g.t0, g.s0) - spring(Math.max(0, t - H - g.t0), g.s0)) / (2 * H)) * g.half);
    }, { moves: true });
  }
  /* already on screen in the first frame (it came over from the previous block); tOut lets it leave like a popped card */
  function shown(sel, tOut) { pop(sel, CARRY, tOut); }
  /* quiet appearance of a line or a note */
  function fade(sel, tIn, tOut, d) {
    ev(tIn, "fade", name(sel));
    track(sel, "fade", { t0: tIn, tOut, d: d || 0.1 }, (el, g, t) => {
      const o = clamp((t - g.t0) / g.d) * (g.tOut === undefined ? 1 : 1 - clamp((t - g.tOut) / g.d));
      el.style.opacity = o; vis(el, o > 0.001);
    });
  }
  /* marker that runs along a span (class "mk") from left to right; color: any css colour, default is the yellow highlighter */
  function mark(sel, t0, d, color) {
    ev(t0, "mark", name(sel));
    track(sel, "mark", { t0, d: d || 0.25, color }, (el, g, t) => {
      el.style.setProperty("--m", clamp((t - g.t0) / g.d));
      if (t >= g.t0 && g.color) el.style.setProperty("--mkc", g.color); else el.style.removeProperty("--mkc");
    });
  }
  /* text typed into an element; tClear empties it again */
  function type(sel, text, t0, cps, tClear) {
    ev(t0, "type", name(sel));
    track(sel, "type", { t0, text, cps: cps || 22, tClear }, (el, g, t) => {
      const n = t < g.t0 || (g.tClear !== undefined && t >= g.tClear) ? 0 : Math.min(g.text.length, Math.floor((t - g.t0) * g.cps) + 1), s = g.text.slice(0, n);
      if (el.textContent !== s) el.textContent = s;
    }, { text: true });
  }
  /* caret of an input (class "caret"): blinks between t0 and t1 */
  function caret(sel, t0, t1) {
    track(sel, "caret", { t0, t1 }, (el, g, t) => el.style.setProperty("--blink", t < g.t0 || t > g.t1 ? 0 : Math.floor(t * 2.2) % 2 === 0 ? 1 : 0.25));
  }
  /* number that counts up to its real value. Before t0 the element keeps the text written in the markup */
  function count(sel, t0, d, to, fmt) {
    ev(t0, "count", name(sel));
    track(sel, "count", { t0, d, to, fmt }, (el, g, t) => {
      if (t < g.t0) return;
      const s = (g.fmt || fmtInt)(g.to * EASE.out3(clamp((t - g.t0) / g.d)));
      if (el.textContent !== s) el.textContent = s;
    }, { text: true });
  }
  /* any css variable over time, for example "--dx" in px to slide a card or "--br" to dim it */
  function tween(sel, prop, t0, d, from, to, ease, unit) {
    ev(t0, "move", name(sel) + " " + prop);
    const px = unit === "px";
    track(sel, "tw" + prop, { t0, d, from, to, ease: EASE[ease] || EASE.cam, unit: unit || "" }, (el, g, t) => {
      const f = (x) => lerp(g.from, g.to, g.ease(clamp((x - g.t0) / g.d))), v = f(t);
      el.style.setProperty(prop, g.unit ? v + g.unit : v);
      if (px) moving(el, Math.abs(f(t + H) - f(t - H)) / (2 * H));
    }, { moves: px });
  }
  /* A line that arrives word by word (the kinetic type of the samples): every word rises, sharpens and fades in.
     times: one moment (the other words follow by o.step, 0.09 s) or a list of moments, one per word, e.g. words of the voice.
     The words of the element are wrapped once, at setup, in <wd class="w"> (a tag of our own, so a scene rule like
     ".pt span" never catches them); tags inside the element (em, b) are kept */
  function words(sel, times, o) {
    o = o || {};
    const el = $(sel), out = [], step = o.step || 0.09, d = o.d || 0.34, rise = o.rise === undefined ? 0.4 : o.rise;
    if (!el) throw new Error("no element " + sel);
    const split = (node) => {
      for (const ch of [...node.childNodes]) {
        if (ch.nodeType === 1) { if (ch.tagName !== "WD") split(ch); continue; }
        if (ch.nodeType !== 3 || !ch.textContent.trim()) continue;
        const fr = document.createDocumentFragment();
        for (const part of ch.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) { fr.appendChild(document.createTextNode(part)); continue; }
          const w = document.createElement("wd"); w.className = "w"; w.textContent = part; fr.appendChild(w); out.push(w);
        }
        // in a flex or grid box every child is an item of its own: the words of one text stay one item
        if (/flex|grid/.test(getComputedStyle(node).display)) { const one = document.createElement("wd"); one.appendChild(fr); node.replaceChild(one, ch); }
        else node.replaceChild(fr, ch);
      }
    };
    split(el);
    const list = Array.isArray(times) ? times : [times];
    out.forEach((w, i) => {
      const t0 = i < list.length ? list[i] : list[list.length - 1] + (i - list.length + 1) * step;
      if (i === 0) ev(t0, "words", name(sel));
      track(w, "word", { t0, d, rise }, (e, g, t) => {
        const u = clamp((t - g.t0) / g.d), k = EASE.out3(u);
        e.style.opacity = clamp((t - g.t0) / (g.d * 0.45));
        e.style.transform = u >= 1 ? "none" : `translateY(${(g.rise * (1 - k)).toFixed(3)}em) scale(${(0.88 + 0.12 * k).toFixed(3)})`;
        e.style.filter = u > 0 && u < 1 ? `blur(${(0.12 * (1 - k)).toFixed(3)}em)` : "none";
      });
    });
    return out;
  }

  /* a row of a list arrives: it fades and slides in from the left, and its words come one after another */
  function line(sel, t, o) {
    tween(sel, "--o", t, 0.16, 0, 1, "lin"); tween(sel, "--tx", t, 0.45, -26, 0, "out3", "px");
    if (!o || o.words !== false) words(sel, t + 0.03, { step: 0.055, d: 0.3, rise: 0.3 });
  }

  /* a card the cursor picked: an accent frame grows around it. The element's CSS uses var(--sel) */
  function select(sel, t0, t1) {
    ev(t0, "select", name(sel));
    track(sel, "sel", { t0, t1 }, (el, g, t) => el.style.setProperty("--sel", clamp((t - g.t0) / 0.12) * (g.t1 === undefined ? 1 : 1 - clamp((t - g.t1) / 0.15))));
  }

  /* camera: a focus point in world px and a scale. A move may start before the previous one has ended,
     then it continues from where the camera is (build.py check warns about it). */
  const camKeys = [];
  let camStart = { x: 960, y: 540, s: 1 };     // a block starts with the camera where the previous block left it (DATA.prev)
  function camTo(t, x, y, s, d) { camKeys.push({ t, x, y, s, d: d || P.camDur }); camKeys.sort((a, b) => a.t - b.t); ev(t, "cam", `x${s}`); }
  function look(t, sel, s, o) { o = o || {}; const c = at(sel, o.ox, o.oy); camTo(t, c.x + (o.dx || 0), c.y + (o.dy || 0), s, o.dur); }
  function wide(t, d) { camTo(t, 960, 540, 1, d); }
  /* A resting shot is never still: it keeps zooming in (creep) and glides a little towards the place the camera will go
     next (nx: the next move, len: how long this hold lasts). The glide starts softly and runs through the whole hold */
  const glide = (x) => x - 0.3 * (1 - Math.exp(-x / 0.3));
  const rest = (c, dt, nx, len) => {
    const s = c.s * (1 + P.creepMax * (1 - Math.exp(-Math.max(0, dt) / P.creepTau)));
    if (!nx || !(len > 0.3) || P.drift <= 0) return { x: c.x, y: c.y, s };
    const dx = nx.x - c.x, dy = nx.y - c.y, dist = Math.hypot(dx, dy);
    if (dist < 2) return { x: c.x, y: c.y, s };
    const reach = Math.min(P.driftMax, P.drift * len, P.driftPart * dist * c.s) / c.s;     // world px over the whole hold
    const q = (reach * glide(clamp(dt, 0, len))) / glide(len) / dist;
    return { x: c.x + dx * q, y: c.y + dy * q, s };
  };
  function cam(t) {
    const val = (g, x) => {
      const t0 = g.k ? g.k.t + g.k.d : 0, len = g.next ? g.next.t - t0 : 0;
      if (!g.k) return rest(g.from, x, g.next, len);
      const u = clamp((x - g.k.t) / g.k.d), e = EASE.cam(u);
      const c = { x: lerp(g.from.x, g.k.x, e), y: lerp(g.from.y, g.k.y, e), s: Math.exp(lerp(Math.log(g.from.s), Math.log(g.k.s), e)) };
      return u < 1 ? c : rest(c, x - t0, g.next, len);
    };
    let seg = { from: camStart, k: null, next: camKeys[0] };
    for (let i = 0; i < camKeys.length; i++) { const k = camKeys[i]; if (t < k.t) break; seg = { from: val(seg, k.t), k, next: camKeys[i + 1] }; }
    return val(seg, t);
  }

  /* Cursor. It glides to a point and slows down by exponent. A click shrinks the
     arrow for a moment and sends two thin rings out of its tip; every click is also a quiet sound in the mix.
     Clicks belong in the pauses of the voice: that is where they are heard. */
  const curKeys = [];
  let home = { x: 1640, y: 940 };
  function curStart(sel, dx, dy) { const c = at(sel); home = { x: c.x + (dx || 0), y: c.y + (dy || 0) }; }
  function curTo(t, x, y) { curKeys.push({ t, x, y }); curKeys.sort((a, b) => a.t - b.t); }
  function park(t) { curTo(t, 1640, 940); }
  function click(t) { clicks.push(Math.round(t * 1000) / 1000); clicks.sort((a, b) => a - b); ev(t, "click"); }
  /* click on an element: the cursor sets off `lead` s before (0.5 by default: the glide is exponential, after 0.5 s it is
     within 2 percent of the way), to a point inside the element (ox, oy: 0..1) */
  function clickOn(sel, t, ox, oy, lead) { const c = at(sel, ox === undefined ? 0.5 : ox, oy === undefined ? 0.45 : oy); curTo(t - (lead || 0.5), c.x - 3, c.y - 3); click(t); }
  /* click on a dock icon: the cursor arrives, the icon swells and shows the app name, the click */
  function press(iconSel, t) {
    const c = at(iconSel), icon = $(iconSel), tip = $("#tip");
    curTo(t - 0.5, c.x + 2, c.y + 4); click(t);
    track(iconSel, "hov", { t0: t - 0.3, t }, (el, g, x) => el.style.setProperty("--hov", 1 + 0.22 * (EASE.out3(clamp((x - g.t + 0.3) / 0.16)) - EASE.out3(clamp((x - g.t - 0.25) / 0.2)))));
    if (tip) track(tip, "tip", { t0: t - 0.3, t, label: icon.dataset.name || "", x: icon.offsetLeft + icon.offsetWidth / 2 }, (el, g, x) => {
      const o = clamp((x - g.t0) / 0.1) * (1 - clamp((x - g.t - 0.25) / 0.12));
      if (el.textContent !== g.label) el.textContent = g.label;
      el.style.left = g.x + "px"; el.style.opacity = o; vis(el, o > 0.001);
    });
  }
  function cursorAt(t) {
    let p = home;
    for (const k of curKeys) { if (t < k.t) break; const e = Math.exp(-(t - k.t) / 0.12); p = { x: k.x - (k.x - p.x) * e, y: k.y - (k.y - p.y) * e }; }
    return p;
  }
  let waves = [];
  function drawCursor(t) {
    const p = cursorAt(t);
    let press = 1;
    for (const ct of clicks) { const u = (t - ct + 0.03) / 0.16; if (u >= 0 && u < 1) press = Math.min(press, 1 - 0.12 * Math.sin(Math.PI * u)); }
    cur.style.transform = `translate(${p.x}px, ${p.y}px) scale(${press})`;
    let n = 0;
    for (const ct of clicks) for (let k = 0; k < 2; k++) {
      const u = (t - ct - k * 0.09) / P.waveDur;
      if (u < 0 || u >= 1 || n >= waves.length) continue;
      const q = cursorAt(ct), w = waves[n++], r = 6 + 24 * EASE.out3(u);
      w.style.transform = `translate(${q.x + 3 - r}px, ${q.y + 3 - r}px)`;
      w.style.width = w.style.height = 2 * r + "px";
      w.style.opacity = 0.9 * Math.pow(1 - u, 1.4); w.style.display = "block";
    }
    for (; n < waves.length; n++) waves[n].style.display = "none";
  }

  function seek(t) {
    t = clamp(t, 0, dur); last = t;
    const c = cam(t);
    world.style.transform = `translate(${960 - c.x * c.s}px, ${540 - c.y * c.s}px) scale(${c.s})`;
    root.style.setProperty("--t", (t + T0).toFixed(3));                 // time for CSS: glows that breathe (desk.css)
    if (P.bank > 0) {                                                    // the desk leans into a camera move and comes back flat
      const a = cam(Math.max(0, t - 2 * H)), b = cam(t + 2 * H), vx = ((b.x - a.x) / (4 * H)) * c.s, vy = ((b.y - a.y) / (4 * H)) * c.s;
      const ry = clamp(vx / 2600, -1, 1) * P.bank, rx = -clamp(vy / 2600, -1, 1) * P.bank;
      stage.style.transform = Math.abs(ry) + Math.abs(rx) < 0.02 ? "none" : `perspective(2400px) rotateY(${ry.toFixed(3)}deg) rotateX(${rx.toFixed(3)}deg)`;
    }
    if (P.camBlur > 0) {
      const a = cam(Math.max(0, t - H)), b = cam(t + H), r = (Math.log(b.s) - Math.log(a.s)) / (2 * H);
      const sx = P.camBlur * Math.hypot(((b.x - a.x) / (2 * H)) * c.s, 480 * r), sy = P.camBlur * Math.hypot(((b.y - a.y) / (2 * H)) * c.s, 270 * r);
      if (sx < 0.25 && sy < 0.25) stage.style.filter = "none";
      else { blurEl.setAttribute("stdDeviation", sx.toFixed(2) + " " + sy.toFixed(2)); stage.style.filter = "url(#mblur)"; }
    }
    if (!built) return;
    for (const el of mbHidden) { el.style.removeProperty("visibility"); el.removeAttribute("data-mb"); }
    mbHidden.clear();
    for (const tr of trackList) tr.apply(tr.el, segAt(tr, t), t);
    drawGhosts(t);
    drawCursor(t);
  }

  /* the frame must stay on the desk (#wall gives its bounds): the camera path, slow zoom included, sampled every 1/30 s.
     Only reports, draws nothing */
  function checkWall() {
    const w = $("#wall");
    if (!w) return;
    const b = at(w), L = b.x - b.w / 2, R = b.x + b.w / 2, Tp = b.y - b.h / 2, B = b.y + b.h / 2;
    let run = null;
    const flush = () => { if (run) warnings.push(`camera shows past the wallpaper at ${run.a.toFixed(2)}-${run.b.toFixed(2)} s (up to ${Math.ceil(run.px)} px of the frame)`); run = null; };
    for (let i = 0; i <= Math.round(dur * 30); i++) {
      const t = i / 30, c = cam(t), hw = 960 / c.s, hh = 540 / c.s;
      const out = Math.max(L - (c.x - hw), c.x + hw - R, Tp - (c.y - hh), c.y + hh - B) * c.s;
      if (out > 0.5) { if (!run) run = { a: t, b: t, px: out }; run.b = t; run.px = Math.max(run.px, out); } else flush();
    }
    flush();
  }

  function check() {
    checkWall();
    for (let i = 1; i < camKeys.length; i++) if (camKeys[i].t < camKeys[i - 1].t + camKeys[i - 1].d - 1e-6) warnings.push(`camera move at ${camKeys[i].t.toFixed(2)} s starts before the move at ${camKeys[i - 1].t.toFixed(2)} s has ended`);
    for (const e of events) if (e.t < -0.5 || e.t > dur) warnings.push(`${e.kind} ${e.what} at ${e.t} s is outside the scene (0..${dur})`);
    for (let i = 1; i < clicks.length; i++) if (clicks[i] - clicks[i - 1] < 0.12) warnings.push(`two clicks at ${clicks[i - 1]} and ${clicks[i]} s are closer than 0.12 s`);
    events.sort((a, b) => a.t - b.t);
  }

  const api = { T, CARRY, at, win, pop, shown, fade, mark, type, caret, count, tween, select, words, line, camTo, look, wide, curStart, curTo, park, click, clickOn, press, track, ev, spring, clamp, lerp, EASE, P, $ };
  function scene(build) {
    const D = window.DATA;
    dur = D.dur; WORDS = D.words;
    if (D.prev) { camStart = D.prev.cam; home = D.prev.cursor; }
    T0 = D.t0 || 0;
    Object.assign(P, window.DESK_P || {});                 // a page may tune the engine for itself: <script>window.DESK_P = { float: 0 }</script> before desk.js
    root = $("#root"); stage = $("#stage"); world = $("#world"); blurEl = $("#mblur feGaussianBlur"); cur = $("#cursor");
    const wv = $("#waves");
    if (wv) waves = Array.from({ length: 6 }, () => { const d = document.createElement("div"); d.className = "wave"; wv.appendChild(d); return d; });
    window.addEventListener("hf-seek", (e) => seek(e.detail.time));
    // The renderer asks a registered timeline how long the scene is and seeks it; every frame is drawn by seek(t) on its
    // "hf-seek" event. A tiny stand-in object is enough, no animation library needed.
    let now = 0;
    const tl = {
      duration: () => dur, totalDuration: () => dur, timeScale: () => 1, paused: () => true, isActive: () => false,
      time(v) { if (v === undefined) return now; now = +v || 0; if (built) seek(now); return tl; },
      totalTime(v) { return tl.time(v); }, seek(v) { return tl.time(typeof v === "number" ? v : 0); },
      progress(p) { return p === undefined ? now / dur : tl.time(p * dur); }, totalProgress(p) { return tl.progress(p); },
      pause() { return tl; }, play() { return tl; }, restart() { return tl.time(0); }, invalidate() { return tl; },
      kill() {}, eventCallback() { return tl; }, getChildren: () => [], vars: {},
    };
    window.__timelines = window.__timelines || {};
    window.__timelines["main"] = tl;
    const q = new URLSearchParams(location.search);
    const go = () => {
      world.style.transform = "none";
      build(api, T, dur);
      makeGhosts();
      built = true; check();
      if (q.has("cues")) {
        const ce = cam(dur), cu = cursorAt(dur);
        const end = { cam: { x: +ce.x.toFixed(2), y: +ce.y.toFixed(2), s: +ce.s.toFixed(5) }, cursor: { x: +cu.x.toFixed(1), y: +cu.y.toFixed(1) } };
        document.body.innerHTML = '<pre id="cues">' + JSON.stringify({ dur, clicks, events, warnings, end }).replace(/</g, "\\u003c") + "</pre>"; return;
      }
      seek(q.has("t") ? parseFloat(q.get("t")) : last);
      if (q.has("label")) {                                 // contact sheet: the second of the still in a corner
        const lb = document.createElement("div");
        lb.textContent = (q.has("t") ? parseFloat(q.get("t")) : last).toFixed(1) + " s";
        Object.assign(lb.style, { position: "absolute", left: "14px", top: "12px", padding: "4px 12px", borderRadius: "8px", background: "#000", color: "#fff",
                                  font: "500 34px 'DM Mono', monospace", zIndex: 999 });
        root.appendChild(lb);
      }
    };
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(go);
  }
  return Object.assign({ scene, seek, cam }, api);
})();
