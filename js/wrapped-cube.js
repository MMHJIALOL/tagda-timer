/* The solved cube that carries Tagda Wrapped from one chapter to the next.
   Every chapter is a face: its centre sticker is the chapter's background.
   Plain 2D canvas, so it shares no WebGL context with the timer. */

// n: where the face sits. page/ink/pop colour the chapter; glow is for dark panels.
export const FACES = {
  white:  { n:[0,1,0],  page:'#ece9e2', ink:'#2a2a2e', pop:'#b0405a', glow:'#ece9e2' },
  green:  { n:[0,0,1],  page:'#38735a', ink:'#f4f1ea', pop:'#f3dd9a', glow:'#8cc9a9' },
  red:    { n:[1,0,0],  page:'#a9474c', ink:'#f4f1ea', pop:'#f3dd9a', glow:'#e59096' },
  blue:   { n:[0,0,-1], page:'#42659f', ink:'#f4f1ea', pop:'#f3dd9a', glow:'#9db9ea' },
  orange: { n:[-1,0,0], page:'#d98a56', ink:'#2b1a10', pop:'#6d2412', glow:'#eeaf82' },
  yellow: { n:[0,-1,0], page:'#e8cd72', ink:'#2b2612', pop:'#8f3440', glow:'#e8cd72' },
};
const PLASTIC = '#1d1d20';

const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
/** Mix two hex colours. CSS color-mix() is missing on the older Safaris we support. */
export function blend(a, b, amount) {
  const to = channels(b);
  return 'rgb(' + channels(a).map((c, i) => Math.round(c + (to[i] - c) * amount)).join(',') + ')';
}

const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const apply = (m, v) => m.map(r => r[0]*v[0] + r[1]*v[1] + r[2]*v[2]);
const multiply = (a, b) => a.map(r => [0, 1, 2].map(c => r[0]*b[0][c] + r[1]*b[1][c] + r[2]*b[2][c]));
function rotation([x, y, z], angle) {
  const c = Math.cos(angle), s = Math.sin(angle), k = 1 - c;
  return [[c + x*x*k, x*y*k - z*s, x*z*k + y*s], [y*x*k + z*s, c + y*y*k, y*z*k - x*s], [z*x*k - y*s, z*y*k + x*s, c + z*z*k]];
}
const span = (t, from, to) => Math.min(1, Math.max(0, (t - from) / (to - from)));
const ease = x => x < .5 ? 4 * x**3 : 1 - (2 - 2*x)**3 / 2;

// zoom is the focal length in px. The camera sits 5 units out, so the near face is 4 away.
function draw(g, W, H, pose, zoom) {
  const sky = g.createRadialGradient(W/2, H/2, 0, W/2, H/2, Math.max(W, H) * .7);
  sky.addColorStop(0, '#3b3b43');
  sky.addColorStop(1, '#1a1a1f');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  const at = v => {
    const [x, y, z] = apply(pose, v), k = zoom / (5 - z);
    return [W/2 + x*k, H/2 - y*k];
  };
  // All the plastic first, so one side's edge never cuts into its neighbour's stickers.
  for (const plastic of [true, false]) for (const face of Object.values(FACES)) {
    const depth = apply(pose, face.n)[2];
    if (depth * 5 <= 1) continue;
    const u = face.n[1] ? [1, 0, 0] : [0, 1, 0], v = cross(face.n, u);
    const point = (a, b) => at(face.n.map((c, i) => c + a*u[i] + b*v[i]));
    // Corners are rounded on the face itself, so they foreshorten with it.
    const patch = (x, y, h, r, color) => {
      const p = (a, b) => point(x + a, y + b), k = h - r;
      g.beginPath();
      g.moveTo(...p(-k, -h));
      g.lineTo(...p(k, -h)); g.quadraticCurveTo(...p(h, -h), ...p(h, -k));
      g.lineTo(...p(h, k)); g.quadraticCurveTo(...p(h, h), ...p(k, h));
      g.lineTo(...p(-k, h)); g.quadraticCurveTo(...p(-h, h), ...p(-h, k));
      g.lineTo(...p(-h, -k)); g.quadraticCurveTo(...p(-h, -h), ...p(-k, -h));
      g.closePath();
      g.fillStyle = color;
      g.fill();
    };
    if (plastic) { patch(0, 0, 1.02, .04, PLASTIC); continue; }
    const color = blend(face.page, '#000000', Math.max(0, 1 - depth) * .42);
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) patch(a * 2/3, b * 2/3, .3, .06, color);
  }
}

const OUT = 560, LAND = 1100, FILLED = 1750, END = 1850;

export function createCube(stage) {
  let pose = [[1, 0, 0], [0, 0, -1], [0, 1, 0]]; // white faces the viewer
  let frame = 0;
  return {
    stop() { cancelAnimationFrame(frame); },
    /* Pull back off the centre sticker, turn the cube, then fly into the next centre.
       scale(k) is the sticker's size relative to the screen: the caller scales the
       chapter with it, so it looks printed on the sticker. onLand swaps the chapter. */
    fly({ face, opening = false, hurry, scale, onLand, onEnd }) {
      const g = stage.getContext('2d'), W = innerWidth, H = innerHeight;
      const dpr = Math.min(2, devicePixelRatio || 1);
      stage.width = W * dpr;
      stage.height = H * dpr;
      g.scale(dpr, dpr);
      const near = 8.6 * Math.max(W, H), far = 1.12 * Math.min(W, H);
      const n = apply(pose, FACES[face].n), back = n[2] < -.5;
      const axis = back ? [1, 0, 0] : cross(n, [0, 0, 1]);
      const angle = n[2] > .5 ? 0 : back ? Math.PI : Math.PI / 2;
      const lean = Math.abs(axis[1]) > .5 ? [1, 0, 0] : [0, 1, 0];
      const base = pose;
      let time = opening ? 450 : 0, last = performance.now(), landed = false;
      const step = now => {
        time += Math.min(250, Math.max(0, now - last)) * (hurry() ? 3 : 1);
        last = now;
        if (time >= LAND && !landed) { landed = true; onLand(); }
        const zoomed = landed ? 1 - ease(span(time, LAND, FILLED)) : ease(span(time, 0, OUT));
        const turned = ease(span(time, 380, 1200));
        const zoom = near * (far / near) ** zoomed;
        draw(g, W, H, multiply(rotation(lean, Math.sin(turned * Math.PI) * .42),
          multiply(rotation(axis, angle * turned), base)), zoom);
        stage.style.opacity = Math.min(opening ? 1 : span(time, 0, 110), 1 - span(time, 1660, END));
        scale(zoom / near);
        if (time < END) { frame = requestAnimationFrame(step); return; }
        pose = multiply(rotation(axis, angle), base).map(r => r.map(Math.round));
        onEnd();
      };
      frame = requestAnimationFrame(step);
    },
  };
}

/** A short burst from both edges. Returns a function that stops it. */
export function confetti(canvas) {
  const { width: W, height: H } = canvas.getBoundingClientRect();
  if (!W || !H || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  const g = canvas.getContext('2d', { alpha: true });
  if (!g) return () => {};
  const compact = Math.min(W, H) <= 600 || matchMedia('(pointer: coarse)').matches;
  const scale = Math.min(devicePixelRatio || 1, compact ? 1.25 : 1, Math.sqrt((compact ? 750000 : 1.3e6) / (W * H)));
  canvas.width = Math.max(1, Math.round(W * scale));
  canvas.height = Math.max(1, Math.round(H * scale));
  const colors = Object.values(FACES).map(f => f.page);
  const bits = Array.from({ length: compact ? 72 : 100 }, (_, i) => ({
    x: i % 2 ? W : 0, y: H * .75, vx: (i % 2 ? -1 : 1) * (.15 + Math.random() * .75) * W,
    vy: -(.6 + Math.random() * .9) * H, turn: Math.random() * 6, size: 7 + Math.random() * 8, color: colors[i % 6],
  }));
  let last = null, t = 0, frame, stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    clearTimeout(watchdog);
    document.removeEventListener('visibilitychange', visibility);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.globalAlpha = 1;
  };
  const visibility = () => { if (document.hidden) stop(); };
  const step = now => {
    if (stopped) return;
    // Start on the first paint, not while the preceding slide is still
    // settling. A stalled mobile frame must not consume the whole celebration.
    t += last === null ? 0 : Math.min(80, Math.max(0, now - last)) / 1000;
    last = now;
    if (t >= 3) { stop(); return; }
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, W, H);
    g.globalAlpha = Math.min(1, 3 - t);
    for (const b of bits) {
      const x = b.x + b.vx * t * (1 - t * .16), y = b.y + b.vy * t + H * .65 * t * t;
      if (x < -b.size || x > W + b.size || y < -b.size || y > H + b.size) continue;
      g.save();
      g.translate(x, y);
      g.rotate(b.turn + t * 5);
      g.fillStyle = b.color;
      g.fillRect(-b.size / 2, -b.size / 2, b.size, b.size);
      g.restore();
    }
    frame = requestAnimationFrame(step);
  };
  document.addEventListener('visibilitychange', visibility);
  const watchdog = setTimeout(stop, 6500);
  frame = requestAnimationFrame(step);
  return stop;
}
