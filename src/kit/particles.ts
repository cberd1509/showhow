// Particles: a word, an SVG path or a picture drawn as a few thousand dots that fly in from a cloud,
// morph into another shape or scatter away. Drawn on a canvas as a pure function of scene time: the
// cloud, the delays and the shimmer all come from a seeded PRNG, so every render (and every seek) is
// the same. Sampling (raster the shape offscreen, keep opaque pixels) follows cool-particles'
// kit/sources.ts by Kelvin Adithya (MIT); the code here is written for showhow.

/** What the dots draw: a word (or lines, split on \n), an SVG path's `d`, or a picture's URL. */
export type ParticleShape =
  | string
  | { text: string; font?: string; weight?: number | string }
  | { svgPath: string; viewBox?: [number, number, number, number] }
  | { image: string };

export type ParticleMotion = 'assemble' | 'morph' | 'scatter';

export interface ParticleOptions {
  from: ParticleShape;
  /** The second shape: what `morph` turns into, or what `assemble` morphs into at `morphAt`. */
  to?: ParticleShape;
  /** assemble: cloud → from at `at`; morph: from (held) → to at `at`; scatter: from (held) → cloud at `at`. */
  motion?: ParticleMotion;
  /** Scene time the motion starts (seconds). */
  at?: number;
  /** How long the motion takes, the last dot included (seconds). */
  duration?: number;
  /** assemble with `to`: when the assembled shape morphs into `to` (default: 1 s after it lands). */
  morphAt?: number;
  color?: string;
  /** A second colour for a share of the dots (`mix`, 0–1, default 0.22). */
  color2?: string;
  mix?: number;
  /** Number of dots (default 2200). */
  count?: number;
  /** Dot radius in CSS pixels (default: from the shape's size and the count). */
  size?: number;
  /** The shape's share of the canvas (default 0.92), centred, aspect kept. */
  fill?: number;
  /** Where the shape sits, in CSS px of the canvas (default: the whole canvas): a full-frame canvas
   * with a box lets the cloud fly in from beyond the shape. `fill` applies within it. Read on every
   * draw, so a scene can size it to `aspect()` once ready. */
  box?: { x: number; y: number; w: number; h: number };
  seed?: number;
}

export interface Particles {
  /** Draw the frame at scene time t. */
  draw(t: number): void;
  /** Resolves once the shapes are sampled (an image loads first). */
  ready: Promise<void>;
  /** The first shape's aspect (width / height) once ready: size the canvas to it to lay out around it. */
  aspect(): number;
}

type Pts = { xs: Float32Array; ys: Float32Array; aspect: number };

/** mulberry32: a small, fast, seeded PRNG in [0, 1). */
export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const outExpo = (x: number) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
const inOutCubic = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const inCubic = (x: number) => x * x * x;

const RASTER = 900; // the long side of the offscreen raster

function rasterCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('particles: no 2D canvas');
  return { c, ctx };
}

/** Opaque pixels of a raster as positions in [0, 1] of its box, shuffled and cut to `count`. */
function pick(ctx: CanvasRenderingContext2D, w: number, h: number, count: number, rand: () => number, picture = false): Pts {
  const data = ctx.getImageData(0, 0, w, h).data;
  // A picture with no transparency (a photo, a logo on a plate): keep what differs from its corner.
  // Only pictures: text and SVG paths are drawn on transparency, so their alpha is the shape.
  let opaque = picture;
  if (opaque) for (let i = 3; i < data.length; i += 4 * 97) if (data[i] < 250) { opaque = false; break; }
  const [r0, g0, b0] = [data[0], data[1], data[2]];
  const on = (i: number) => opaque ? Math.abs(data[i] - r0) + Math.abs(data[i + 1] - g0) + Math.abs(data[i + 2] - b0) > 90 : data[i + 3] > 128;
  const hits: number[] = [];
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!on((y * w + x) * 4)) continue;
    hits.push(x, y);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (!hits.length && opaque) return pick(ctx, w, h, count, rand, false);
  const n = hits.length / 2;
  if (!n) throw new Error('particles: the shape drew no pixels');
  const bw = Math.max(1, x1 - x0 + 1), bh = Math.max(1, y1 - y0 + 1), side = Math.max(bw, bh);
  const xs = new Float32Array(count), ys = new Float32Array(count);
  // A seeded partial shuffle: each dot a different pixel while there are enough, jittered within it.
  const idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  for (let i = 0; i < count; i++) {
    const k = i % n;
    if (k === 0 && i) for (let j = 0; j < n; j++) idx[j] = j;
    const j = k + Math.floor(rand() * (n - k));
    const tmp = idx[k]; idx[k] = idx[j]; idx[j] = tmp;
    const p = idx[k];
    // Normalised to the long side, centred: (0.5, 0.5) is the middle of the shape.
    xs[i] = 0.5 + (hits[p * 2] + rand() - x0 - bw / 2) / side;
    ys[i] = 0.5 + (hits[p * 2 + 1] + rand() - y0 - bh / 2) / side;
  }
  return { xs, ys, aspect: bw / bh };
}

async function sample(shape: ParticleShape, count: number, rand: () => number): Promise<Pts> {
  const s = typeof shape === 'string' ? { text: shape } : shape;
  if ('text' in s) {
    const lines = s.text.split('\n');
    const px = 220;
    const font = `${s.weight ?? 800} ${px}px ${s.font || 'system-ui, sans-serif'}`;
    const probe = rasterCanvas(1, 1).ctx;
    probe.font = font;
    const w = Math.max(...lines.map((l) => probe.measureText(l).width)) + px * 0.4;
    const h = lines.length * px * 1.12 + px * 0.4;
    const k = Math.min(1, (RASTER * 1.6) / w);
    const { ctx } = rasterCanvas(w * k, h * k);
    ctx.scale(k, k);
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#000';
    lines.forEach((l, i) => ctx.fillText(l, w / 2, px * 0.2 + px * 1.12 * (i + 0.5)));
    return pick(ctx, Math.round(w * k), Math.round(h * k), count, rand);
  }
  if ('svgPath' in s) {
    const [vx, vy, vw, vh] = s.viewBox ?? [0, 0, 24, 24];
    const k = RASTER / Math.max(vw, vh);
    const { ctx } = rasterCanvas(vw * k, vh * k);
    ctx.scale(k, k);
    ctx.translate(-vx, -vy);
    ctx.fillStyle = '#000';
    ctx.fill(new Path2D(s.svgPath));
    return pick(ctx, Math.round(vw * k), Math.round(vh * k), count, rand);
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = s.image;
  await img.decode();
  const iw = img.naturalWidth || RASTER, ih = img.naturalHeight || RASTER;
  const k = RASTER / Math.max(iw, ih);
  const { ctx } = rasterCanvas(iw * k, ih * k);
  ctx.drawImage(img, 0, 0, iw * k, ih * k);
  return pick(ctx, Math.round(iw * k), Math.round(ih * k), count, rand, true);
}

/** Pair the dots of two shapes so a morph sweeps instead of scrambling: both sorted left to right. */
function pair(a: Pts, b: Pts): Pts {
  const n = a.xs.length;
  const ia = [...Array(n).keys()].sort((i, j) => a.xs[i] - a.xs[j] || a.ys[i] - a.ys[j]);
  const ib = [...Array(n).keys()].sort((i, j) => b.xs[i] - b.xs[j] || b.ys[i] - b.ys[j]);
  const xs = new Float32Array(n), ys = new Float32Array(n);
  for (let k = 0; k < n; k++) { xs[ia[k]] = b.xs[ib[k]]; ys[ia[k]] = b.ys[ib[k]]; }
  return { xs, ys, aspect: b.aspect };
}

/**
 * particles(target, { from, to?, motion, at, color }): dots drawing a shape, in a canvas (or a new
 * canvas filling `target`). Sample after fonts load (`await kit.ready()`); an image source is ready
 * after `await p.ready`. Call draw(t) every frame (the stage does, through kit.particles).
 */
export function particles(target: HTMLElement, opts: ParticleOptions): Particles {
  let canvas: HTMLCanvasElement;
  if (target instanceof HTMLCanvasElement) canvas = target;
  else {
    canvas = document.createElement('canvas');
    Object.assign(canvas.style, { width: '100%', height: '100%', display: 'block' });
    target.appendChild(canvas);
  }
  const motion = opts.motion ?? 'assemble';
  if (!['assemble', 'morph', 'scatter'].includes(motion)) throw new Error(`particles: no motion "${motion}" (assemble, morph, scatter)`);
  if (motion === 'morph' && !opts.to) throw new Error('particles: morph needs `to`');
  const count = Math.max(50, Math.min(20000, Math.round(opts.count ?? 2200)));
  const at = opts.at ?? 0, dur = Math.max(0.2, opts.duration ?? 1.8);
  const fill = opts.fill ?? 0.92, mix = opts.mix ?? 0.22;
  const color = opts.color || '#fff', color2 = opts.color2 || color;
  const rand = seeded(opts.seed ?? 7);

  // Per-dot constants, all seeded: the cloud it starts in, its delay, its curve, its shimmer.
  const cloudA = new Float32Array(count), cloudR = new Float32Array(count), delay = new Float32Array(count);
  const curl = new Float32Array(count), phase = new Float32Array(count), freq = new Float32Array(count);
  const tone = new Uint8Array(count), grain = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    cloudA[i] = rand() * Math.PI * 2;
    cloudR[i] = 0.55 + Math.pow(rand(), 0.6) * 0.75;
    delay[i] = rand();
    curl[i] = (rand() - 0.5) * 0.5;
    phase[i] = rand() * Math.PI * 2;
    freq[i] = 1.2 + rand() * 2.2;
    tone[i] = rand() < mix ? 1 : 0;
    grain[i] = 0.7 + rand() * 0.6;
  }

  let A: Pts | null = null, B: Pts | null = null;
  const ready = (async () => {
    A = await sample(opts.from, count, seeded((opts.seed ?? 7) + 1));
    if (opts.to) B = pair(A, await sample(opts.to, count, seeded((opts.seed ?? 7) + 2)));
  })();

  // The window [start, start + dur]: each dot travels for 55% of it, starting within the first 45%.
  const travel = 0.55;
  const progress = (t: number, start: number, i: number) => clamp01((t - start - delay[i] * (1 - travel) * dur) / (travel * dur));
  const morphAt = opts.morphAt ?? at + dur + 1;

  const draw = (t: number) => {
    const cw = canvas.clientWidth || canvas.width, chh = canvas.clientHeight || canvas.height;
    const W = Math.max(1, Math.round(cw * 2)), H = Math.max(1, Math.round(chh * 2));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const ctx = canvas.getContext('2d');
    if (!ctx || !A) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // Fit a shape's normalised box (long side = 1) into the canvas, centred.
    const bx = opts.box ? opts.box.x * 2 : 0, by = opts.box ? opts.box.y * 2 : 0;
    const bw = opts.box ? opts.box.w * 2 : W, bh = opts.box ? opts.box.h * 2 : H;
    const fit = (p: Pts) => {
      const boxW = p.aspect >= 1 ? 1 : p.aspect, boxH = p.aspect >= 1 ? 1 / p.aspect : 1;
      const s = Math.min((bw * fill) / boxW, (bh * fill) / boxH);
      return { s, ox: bx + bw / 2 - s * 0.5, oy: by + bh / 2 - s * 0.5 };
    };
    const fa = fit(A), fb = B ? fit(B) : fa;
    // Where the shape is drawn, for the stage's fill check (the canvas itself may be frame-sized).
    const shown = B && t >= (motion === 'morph' ? at : morphAt) + dur * 0.5 ? { f: fb, p: B } : { f: fa, p: A };
    const sw = shown.p.aspect >= 1 ? shown.f.s : shown.f.s * shown.p.aspect, sh = shown.p.aspect >= 1 ? shown.f.s / shown.p.aspect : shown.f.s;
    canvas.dataset.bounds = [bx + (bw - sw) / 2, by + (bh - sh) / 2, sw, sh].map((v) => (v / 2).toFixed(0)).join(' ');
    const R = Math.max(bw, bh) * 0.62, mx = bx + bw / 2, my = by + bh / 2;
    // Dot size: from the shape's area per dot, unless given.
    const r = opts.size ? opts.size * 2 : Math.max(1.4, Math.min(6, 0.4 * Math.sqrt((0.4 * fa.s * fa.s) / Math.max(A.aspect, 1 / A.aspect) / count)));
    const shim = r * 0.45;
    const cols = [color, color2];
    for (const c of [0, 1]) {
      ctx.fillStyle = cols[c];
      for (let i = 0; i < count; i++) {
        if (tone[i] !== c) continue;
        const ax = fa.ox + A.xs[i] * fa.s, ay = fa.oy + A.ys[i] * fa.s;
        // The cloud turns slowly, so dots waiting to assemble (or scattered) still drift.
        const ca = cloudA[i] + t * 0.06 * (curl[i] > 0 ? 1 : -1);
        const cx = mx + Math.cos(ca) * R * cloudR[i], cy = my + Math.sin(ca) * R * cloudR[i] * 0.55;
        let x = ax, y = ay, alpha = 1, held = 1;
        if (motion === 'assemble' || motion === 'scatter') {
          const p = motion === 'assemble' ? outExpo(progress(t, at, i)) : 1 - inCubic(progress(t, at, i));
          // Along a curve: the dot swings sideways mid-flight, the same way every render.
          const bend = Math.sin(Math.PI * p) * curl[i] * R;
          const dx = ax - cx, dy = ay - cy, len = Math.hypot(dx, dy) || 1;
          x = cx + dx * p - (dy / len) * bend;
          y = cy + dy * p + (dx / len) * bend;
          // Waiting in the cloud: faint, fading up over the scene's first second; brighter as it lands.
          const faint = 0.35 * clamp01(t / 0.9);
          alpha = motion === 'assemble' ? faint + (1 - faint) * clamp01(p * 1.4) : clamp01(p * 1.3);
          held = p;
        }
        if (B && (motion === 'morph' || t > morphAt - 1)) {
          const start = motion === 'morph' ? at : morphAt;
          const p = inOutCubic(progress(t, start, i));
          if (p > 0) {
            const bx = fb.ox + B.xs[i] * fb.s, by = fb.oy + B.ys[i] * fb.s;
            const bend = Math.sin(Math.PI * p) * curl[i] * Math.hypot(bx - ax, by - ay) * 0.8;
            const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
            x = ax + dx * p - (dy / len) * bend;
            y = ay + dy * p + (dx / len) * bend;
          }
        }
        if (alpha <= 0.01) continue;
        // The hold: a gentle shimmer, so a settled shape still breathes.
        const w = t * freq[i] + phase[i];
        x += Math.sin(w) * shim * held;
        y += Math.cos(w * 0.8) * shim * held;
        ctx.globalAlpha = alpha * (0.72 + 0.28 * Math.sin(w * 1.7));
        const rr = r * grain[i];
        ctx.beginPath();
        ctx.arc(x, y, rr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  };
  return { draw, ready, aspect: () => A?.aspect ?? 1 };
}
