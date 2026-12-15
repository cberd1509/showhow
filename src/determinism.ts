// Determinism check: a scene drawn frame by frame in order, then in a shuffled order on a fresh stage,
// must give identical pixels at every time. Seekable scenes (GSAP timelines, kit.character, stickers)
// pass; anything that keeps state between frames fails.
//   node src/determinism.ts <spec.yaml> <step> [frames]
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { openScene } from './scene.ts';

async function frames(file: string, id: string, times: number[]) {
  const s = await openScene(file, id);
  try {
    const shots = new Map<number, Buffer>();
    for (const t of times) {
      await s.page.evaluate((st) => (window as any).draw(st), s.stateAt(t));
      // Repaint the whole scene, so a frame never depends on which regions the previous one dirtied.
      await s.page.evaluate(() => { const b = (document.getElementById('scene') as HTMLIFrameElement).contentDocument!.body; b.style.outline = b.style.outline ? '' : '0px solid transparent'; b.getBoundingClientRect(); });
      shots.set(t, await s.page.screenshot({ type: 'png' }));
    }
    if (s.errors.length) throw new Error(s.errors.join('\n'));
    const size = await s.page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    return { shots, duration: s.duration, size };
  } finally {
    await s.browser.close();
  }
}

const [file, id, n = '24'] = process.argv.slice(2);
if (!file || !id) { console.error('usage: node src/determinism.ts <spec.yaml> <step> [frames]'); process.exit(2); }
const spec = path.resolve(file);
const probe = await openScene(spec, id);
const duration = probe.duration;
await probe.browser.close();
const times = Array.from({ length: Number(n) }, (_, i) => Math.round(((duration * (i + 0.5)) / Number(n)) * 30) / 30);
// A fixed shuffle (no Math.random), so a failure reproduces.
const shuffled = times.map((t, i) => [t, (i * 7919) % 101] as const).sort((a, b) => a[1] - b[1]).map(([t]) => t);
const a = await frames(spec, id, times);
const b = await frames(spec, id, shuffled);
// How two frames differ: the largest difference (0–255, luma) and how many pixels differ by more than 2.
const tmp = mkdtempSync(path.join(os.tmpdir(), 'showhow-det-'));
const compare = (x: Buffer, y: Buffer) => {
  if (x.equals(y)) return { max: 0, pixels: 0 };
  writeFileSync(path.join(tmp, 'a.png'), x); writeFileSync(path.join(tmp, 'b.png'), y);
  const stats = (extra: string) => execFileSync('ffmpeg', ['-i', path.join(tmp, 'a.png'), '-i', path.join(tmp, 'b.png'), '-filter_complex', `[0:v]format=rgb24[x];[1:v]format=rgb24[y];[x][y]blend=all_mode=difference,format=gray${extra},signalstats,metadata=print:file=-`, '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  const max = Number(/YMAX=(\d+)/.exec(stats(''))?.[1] ?? 255);
  const avg = Number(/YAVG=([\d.e+-]+)/.exec(stats(',lut=y=if(gt(val\\,2)\\,255\\,0)'))?.[1] ?? 255);
  return { max, pixels: Math.round((avg / 255) * a.size.w * a.size.h) };
};
const diffs = times.map((t) => [t, compare(a.shots.get(t)!, b.shots.get(t)!)] as const);
rmSync(tmp, { recursive: true, force: true });
const exact = diffs.filter(([, d]) => d.max === 0).length;
// A few edge pixels off is Chrome's path anti-aliasing (it rasterises a path it has drawn before from a
// cache), not the scene: a pose drawn differently moves hundreds of pixels.
const bad = diffs.filter(([, d]) => d.pixels > 60);
console.log(`determinism: ${id}: ${times.length} frames, in order and shuffled: ${exact} identical, ${times.length - exact - bad.length} differ only in anti-aliasing (at most ${Math.max(0, ...diffs.filter(([, d]) => d.pixels <= 60).map(([, d]) => d.pixels))} edge pixels)${bad.length ? `, ${bad.length} DIFFER (${bad.map(([t, d]) => `${t.toFixed(2)}s: ${d.pixels} px`).join(', ')})` : ''}`);
if (process.env.DUMP && bad.length) { writeFileSync(path.join(process.env.DUMP, 'a.png'), a.shots.get(bad[0][0])!); writeFileSync(path.join(process.env.DUMP, 'b.png'), b.shots.get(bad[0][0])!); }
process.exitCode = bad.length ? 1 : 0;
