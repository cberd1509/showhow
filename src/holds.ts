import type { Page } from 'playwright';
import type { Geometry } from './format.ts';

/**
 * Where a scene stops moving: draws it every `step` seconds with the backdrop hidden (it moves on
 * its own and would hide a frozen foreground), screenshots each frame, and returns every run of
 * identical frames longer than `limit` seconds. `state(t)` is the stage state at scene time t. Only
 * the safe area is compared, as a small JPEG: identical frames encode to identical bytes, and that is
 * far cheaper than a full-frame PNG every step.
 */
export async function staticHolds(page: Page, state: (t: number) => object, duration: number, limit: number, safe?: Geometry['safe']) {
  const step = Math.min(0.25, limit / 3);
  const clip = safe && { x: safe.left, y: safe.top, width: safe.right - safe.left, height: safe.bottom - safe.top };
  const css = await page.addStyleTag({ content: '#aurora, #bdframe { visibility: hidden !important; }' });
  const holds: { from: number; to: number }[] = [];
  try {
    let prev: Buffer | null = null, since = 0;
    const close = (t: number) => { if (t - since > limit) holds.push({ from: since, to: t }); };
    for (let t = 0; t <= duration + 1e-6; t += step) {
      await page.evaluate((s) => (window as any).draw(s), state(t));
      const shot = await page.screenshot({ type: 'jpeg', quality: 60, clip });
      if (!prev || !shot.equals(prev)) { if (prev) close(t - step); since = t; }
      prev = shot;
    }
    close(duration);
  } finally {
    await css.evaluate((el) => (el as Element).remove());
  }
  return holds;
}

/** The longest a scene may hold still: 2.5 s, 0.6 s in a trailer. */
export const holdLimit = (style?: string) => (style === 'trailer' ? 0.6 : 2.5);

export const describeHolds = (holds: { from: number; to: number }[]) =>
  holds.map((h) => `nothing moves from ${h.from.toFixed(1)}s to ${h.to.toFixed(1)}s (${(h.to - h.from).toFixed(1)}s): add a slow push, a drift or an idle loop`);
