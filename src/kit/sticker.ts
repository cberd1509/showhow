// Stickers for scenes: a fun-isometric icon (see fun.ts) drawn into a canvas as a pure function of
// scene time, so the render can seek it to any frame. Bundled for the browser by src/kitbundle.ts.
import { FPS, RISO, at as valueAt, brand, draw, popBounce } from './fun.ts';
import type { Icon, Motion, Palette, Vec } from './fun.ts';
import { ICONS } from './icons.ts';
import { bounce, float, hop, jolt, nudge, press, toss, twist, wiggle, wobble } from './motions.ts';

/** Whole-sticker motions, by name: the icon holds its rest pose and the whole sticker moves. */
const MOTIONS: Record<string, () => Motion> = { hop: () => hop, toss: () => toss, bounce: () => bounce, jolt: () => jolt(), press: () => press, wiggle: () => wiggle, twist: () => twist, wobble: () => wobble, nudge: () => nudge };
export const MOTION_NAMES = Object.keys(MOTIONS);
export const ICON_NAMES = ICONS.map((i) => i.name);

export type StickerOptions = {
  /** A named whole-sticker motion; left out, the icon plays its own animation. */
  motion?: string;
  /** Scene time (s) it pops in on the bounce entrance. */
  at?: number;
  /** Slots over the default palette, or leave it to `accent` / `accent2`. */
  palette?: Partial<Palette>;
  /** The theme's accent (and a second brand colour): every accent slot is derived from them. */
  accent?: string;
  accent2?: string;
  /** Own animation: loop it (default) or play it once and rest on its still frame. */
  loop?: boolean;
  /** Seconds of entrance (default 1). */
  enter?: number;
};

export type Sticker = { canvas: HTMLCanvasElement; icon: Icon; draw: (t: number) => void };

// Any CSS colour as #rrggbb (brand() reads hex), or null when it isn't opaque.
function hexOf(c: string | undefined): string | null {
  if (!c) return null;
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#000';
  ctx.fillStyle = c.trim();
  const v = String(ctx.fillStyle);
  return /^#[0-9a-f]{6}$/i.test(v) ? v : null;
}

const motionPose = (m: Motion, f: number) => {
  const p: Vec = m.p ? valueAt(m.p, f) : [0, 0];
  const s: Vec = m.s ? valueAt(m.s, f) : [100, 100];
  return { r: m.r ? valueAt(m.r, f) : 0, p, s };
};

/**
 * sticker(target, icon, opts): `target` is a canvas, or an element that gets one filling it.
 * `icon` is a name from ICON_NAMES or an Icon. Returns { draw(t) }: paint it at scene time t.
 */
export function sticker(target: HTMLElement, icon: string | Icon, opts: StickerOptions = {}): Sticker {
  const ic = typeof icon === 'string' ? ICONS.find((i) => i.name === icon) : icon;
  if (!ic) throw new Error(`no sticker icon "${icon}" (built in: ${ICON_NAMES.join(', ')})`);
  if (opts.motion && !MOTIONS[opts.motion]) throw new Error(`no sticker motion "${opts.motion}" (built in: ${MOTION_NAMES.join(', ')})`);
  let canvas: HTMLCanvasElement;
  if (target instanceof HTMLCanvasElement) canvas = target;
  else {
    canvas = document.createElement('canvas');
    Object.assign(canvas.style, { width: '100%', height: '100%', display: 'block' });
    target.appendChild(canvas);
  }
  const a1 = hexOf(opts.accent), a2 = hexOf(opts.accent2);
  const palette: Palette = { ...(a1 ? brand(a1, a2 ?? undefined) : RISO), ...opts.palette };
  const whole = opts.motion ? MOTIONS[opts.motion]() : null;
  const start = opts.at ?? 0, enter = opts.enter ?? 1;
  const size = ic.size ?? 500;

  const paint = (t: number) => {
    const css = canvas.clientWidth || canvas.width;
    const px = Math.max(1, Math.round(css * 2));
    if (canvas.width !== px || canvas.height !== px) canvas.width = canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, px, px);
    const local = t - start;
    const b = popBounce(local / enter);
    if (b <= 0) return;
    const f = Math.max(0, local - enter * 0.35) * FPS;
    // The entrance (as fun.ts's player draws it): from 0.2 and -90 degrees to rest, overshooting.
    ctx.globalAlpha = Math.min(1, b);
    ctx.translate(px / 2, px / 2);
    ctx.rotate((-90 * (1 - b) * Math.PI) / 180);
    ctx.scale(0.2 + 0.8 * b, 0.2 + 0.8 * b);
    ctx.translate(-px / 2, -px / 2);
    ctx.scale(px / size, px / size);
    let frame: number;
    if (whole) {
      // The preset once, then a slow float so a held sticker is never frozen. Pivot low, where it would rest.
      const m = motionPose(whole, f);
      const idle = motionPose(float, Math.max(0, f - 180) % 180);
      ctx.translate(size / 2 + m.p[0] + idle.p[0] * 0.6, size * 0.66 + m.p[1] + idle.p[1] * 0.6);
      ctx.rotate((m.r * Math.PI) / 180);
      ctx.scale(m.s[0] / 100, m.s[1] / 100);
      ctx.translate(-size / 2, -size * 0.66);
      frame = ic.still ?? 0;
    } else {
      frame = opts.loop === false && f >= ic.frames ? (ic.still ?? 0) : f;
      if (opts.loop === false && f >= ic.frames) {
        const idle = motionPose(float, (f - ic.frames) % 180);
        ctx.translate(0, idle.p[1] * 0.6);
      }
    }
    draw(ctx, ic, frame, palette);
  };
  return { canvas, icon: ic, draw: paint };
}
