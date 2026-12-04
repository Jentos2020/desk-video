/* Animated background: a paper desk with a dot grid that breathes and bends like fabric, drawn in code behind the desk. Load
   it after desk.js and before the scene: it wraps Desk.scene, so a scene needs no changes. The empty #wall element only
   gives the bounds for the camera check; it is not drawn.
   Pure function of time, like everything on the desk: the dots are drawn on a canvas in screen space on every seek, from
   the time and the camera, so they stay crisp on any zoom. The dots are a far layer: they follow the camera at 40 percent
   (pan and zoom), so a camera move reads as depth. Look: the numbers in G below. */
(function () {
  const G = {
    step: 48,            // world px between dots
    major: 4,            // every 4th dot of every 4th row is bigger
    parallax: 0.4,       // how much of the camera move the dots follow
    wave: 9,             // px: slow travelling wave across the whole grid
    bulge: 42,           // px: two soft swells that drift across, the grid stretches over them
    sigma: 300,          // px: their size
    top: "#F4EDE1", bottom: "#E9DFCE", glow: "rgba(255,255,255,0.40)",
    minor: "rgba(27,33,48,0.16)", majorC: "rgba(27,33,48,0.30)", dot: "rgba(42,85,229,0.55)",
    rMinor: 1.6, rMajor: 2.6, rDot: 3.4,   // screen px of a dot
    /* soft colour lights over the paper (layers at different depths, always drifting).
       near: this layer follows the camera at 70 percent, the dots at 40, the desk at 100, so a camera move reads as depth.
       each light: x, y, radius (world px of its layer), colour, strength, how far it wanders (x, y), how fast (rad/s), phase */
    near: 0.7,
    lights: [
      [260, 240, 520, "255,196,120", 0.20, 300, 150, 0.110, 0.0],
      [1620, 820, 560, "255,170,120", 0.14, 280, 170, 0.085, 1.7],
      [1080, 120, 380, "255,226,150", 0.20, 360, 110, 0.130, 3.1],
      [520, 980, 440, "150,200,255", 0.07, 320, 130, 0.095, 4.4],
      [1960, 320, 420, "255,214,140", 0.14, 240, 190, 0.120, 5.6],
    ],
  };
  const W = 1920, H = 1080;
  let cv, ctx, dpr = 1;
  function setup() {
    const root = document.getElementById("root");
    cv = document.createElement("canvas");
    cv.id = "gridbg";
    dpr = Math.max(1, window.devicePixelRatio || 1);
    cv.width = W * dpr; cv.height = H * dpr;
    Object.assign(cv.style, { position: "absolute", left: "0", top: "0", width: W + "px", height: H + "px" });
    root.insertBefore(cv, document.getElementById("stage"));     // behind the desk
    ctx = cv.getContext("2d");
    const img = document.querySelector("#wall img");
    if (img) img.style.visibility = "hidden";
  }
  // displacement of a grid point (world px of the far layer) at time t
  function warp(x, y, t) {
    let dx = 0, dy = G.wave * Math.sin((x * 0.6 + y) / 210 - t * 0.9);
    dx += G.wave * 0.5 * Math.sin((x - y * 0.4) / 260 + t * 0.6);
    for (const b of [[760 + 520 * Math.sin(t * 0.13), 420 + 200 * Math.sin(t * 0.21 + 1)], [1300 + 480 * Math.sin(t * 0.11 + 2.4), 700 + 180 * Math.cos(t * 0.17)]]) {
      const ex = x - b[0], ey = y - b[1], f = Math.exp(-(ex * ex + ey * ey) / (2 * G.sigma * G.sigma));
      dx += (ex / G.sigma) * G.bulge * f; dy += (ey / G.sigma) * G.bulge * f;   // pushed outward: the grid swells over it
    }
    return [x + dx, y + dy];
  }
  function draw(t) {
    const c = Desk.cam(t), p = G.parallax, tt = t + ((window.DATA && window.DATA.t0) || 0);   // the time of the whole video, so the grid does not jump at a join
    const s = Math.pow(c.s, p), cx = 960 + (c.x - 960) * p, cy = 540 + (c.y - 540) * p;
    const toS = (x, y) => [(960 + (x - cx) * s) * dpr, (540 + (y - cy) * s) * dpr];
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const bg = ctx.createLinearGradient(0, 0, 0, H * dpr);
    bg.addColorStop(0, G.top); bg.addColorStop(1, G.bottom);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W * dpr, H * dpr);
    const gl = ctx.createRadialGradient(W * 0.42 * dpr, H * 0.4 * dpr, 0, W * 0.42 * dpr, H * 0.4 * dpr, W * 0.7 * dpr);
    gl.addColorStop(0, G.glow); gl.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gl; ctx.fillRect(0, 0, W * dpr, H * dpr);
    {                                                              // the lights: a nearer layer, soft tints on the paper
      const q = G.near, s2 = Math.pow(c.s, q), ax = 960 + (c.x - 960) * q, ay = 540 + (c.y - 540) * q;
      for (const L of G.lights) {
        const wx = L[0] + L[5] * Math.sin(tt * L[7] + L[8]), wy = L[1] + L[6] * Math.cos(tt * L[7] * 0.8 + L[8] * 1.3);
        const sx = (960 + (wx - ax) * s2) * dpr, sy = (540 + (wy - ay) * s2) * dpr, r = L[2] * s2 * dpr;
        const pulse = 1 + 0.18 * Math.sin(tt * L[7] * 3.1 + L[8]);
        const g2 = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
        g2.addColorStop(0, `rgba(${L[3]},${(L[4] * pulse).toFixed(3)})`); g2.addColorStop(0.55, `rgba(${L[3]},${(L[4] * pulse * 0.32).toFixed(3)})`); g2.addColorStop(1, `rgba(${L[3]},0)`);
        ctx.fillStyle = g2; ctx.fillRect(sx - r, sy - r, 2 * r, 2 * r);
      }
    }
    // the part of the far layer that is on screen, with a margin for the warp
    const x0 = cx - 960 / s - 120, x1 = cx + 960 / s + 120, y0 = cy - 540 / s - 120, y1 = cy + 540 / s + 120;
    const i0 = Math.floor(x0 / G.step), i1 = Math.ceil(x1 / G.step), j0 = Math.floor(y0 / G.step), j1 = Math.ceil(y1 / G.step);
    const m = (v) => ((v % G.major) + G.major) % G.major;
    for (const pass of [0, 1, 2]) {                                // small dots, bigger dots on every 4th row, a few accent dots
      ctx.fillStyle = pass === 0 ? G.minor : pass === 1 ? G.majorC : G.dot;
      const r = (pass === 0 ? G.rMinor : pass === 1 ? G.rMajor : G.rDot) * dpr * Math.min(1.4, Math.max(0.8, s));
      ctx.beginPath();
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const big = !m(i) && !m(j), onMajor = !m(i) || !m(j);
        const kind = big ? ((((i + j) / G.major) % 3 + 3) % 3 === 0 ? 2 : 1) : (onMajor ? 1 : 0);
        if (kind !== pass) continue;
        const [wx, wy] = warp(i * G.step, j * G.step, tt), [sx, sy] = toS(wx, wy);
        ctx.moveTo(sx + r, sy); ctx.arc(sx, sy, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }
  const scene = Desk.scene;
  Desk.scene = function (build) {
    return scene(function (K, T, DUR) {
      setup();
      K.track("#gridbg", "grid", { t0: -100 }, (el, g, t) => draw(t));
      build(K, T, DUR);
    });
  };
  window.Grid = { G, draw };
})();
