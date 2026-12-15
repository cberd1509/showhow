import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { loadSpec } from './spec.ts';
import { outputDir } from './paths.ts';
import { GEOMETRY } from './format.ts';
import { resolveBackdrop, scenePage } from './timeline.ts';
import { readLines } from './voice.ts';
import { checkScene, openStage } from './stage.ts';

/**
 * A stage with one scene step loaded, for previews and checks: the browser, its page, the scene's
 * duration, sceneAt(t), the scene's own state at scene time t, and stateAt(t), the whole stage state
 * then. Close the browser when done.
 */
export async function openScene(file: string, id: string) {
  const { spec, dir } = loadSpec(file);
  const step = spec.steps.find((s) => s.id === id);
  if (!step?.scene) throw new Error(`no scene step "${id}"`);
  const out = outputDir(file);
  let lines = new Map();
  try {
    lines = readLines(file);
  } catch {
    /* no narration yet: words fall back to the scene's defaults */
  }
  const line = lines.get(id);
  const duration: number = line ? line.duration + 0.6 : 6;
  const lifts = [path.join(out, 'capture', 'lifts'), path.join(out, 'probe', 'lifts')].find((d) => existsSync(d)) ?? path.join(out, 'capture', 'lifts');
  const src = scenePage(step.scene, dir);
  const geometry = GEOMETRY[spec.format ?? 'landscape'];
  const { browser, page, errors } = await openStage(spec, dir, geometry, { ...spec.viewport, title: spec.title, liftDir: `file://${lifts}` });
  const backdrop = resolveBackdrop(spec, step, dir);
  const sceneAt = (t: number) => ({ src, base: `file://${path.resolve(dir)}/`, age: t, duration, alpha: 1, data: step.scene!.data, words: line?.words ?? [], backdrop });
  const camera = { scale: 1, cx: spec.viewport!.width / 2, cy: spec.viewport!.height / 2 };
  return { spec, geometry, browser, page, errors, duration, line, out, sceneAt, stateAt: (t: number) => ({ camera, t: 4, scene: sceneAt(t) }) };
}

/**
 * One scene on its own, before a full render: eight stills across its
 * narration (with the real word timings) on one sheet, the sounds it
 * schedules, and the layout check. Lifts come from the last recording, or
 * from probe when there is none yet.
 */
export async function previewScene(file: string, id: string) {
  const { spec, geometry, browser, page, errors, duration, line, out, sceneAt, stateAt } = await openScene(file, id);
  try {
    const sounds = (await page.evaluate((s) => (window as any).sceneSounds(s), sceneAt(0))) as { t: number; name: string }[];
    const dirOut = path.join(out, 'scenes', id);
    mkdirSync(dirOut, { recursive: true });
    const stills: string[] = [];
    for (let k = 0; k < 8; k++) {
      const t = (duration * (k + 0.5)) / 8;
      await page.evaluate((s) => (window as any).draw(s), stateAt(t));
      const f = path.join(dirOut, `${k}.jpg`);
      await page.screenshot({ path: f, type: 'jpeg', quality: 82 });
      stills.push(f);
    }
    // A frozen foreground reads as a broken video (motion); the layout check runs on the scene settled.
    const { errors: issues, warnings: { palette, legibility, fill, motion: holds } } = await checkScene(page, stateAt, duration, spec.style, { safe: geometry.safe });
    const sheet = path.join(dirOut, 'sheet.jpg');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...stills.flatMap((f) => ['-i', f]), '-filter_complex',
      stills.map((_, i) => `[${i}:v]scale=640:-1[v${i}]`).join(';') + ';' + stills.map((_, i) => `[v${i}]`).join('') + 'xstack=inputs=8:layout=0_0|w0_0|w0+w1_0|w0+w1+w2_0|0_h0|w0_h0|w0+w1_h0|w0+w1+w2_h0', sheet]);
    console.log(`scene ${id}: ${duration.toFixed(1)}s${line ? '' : ' (no narration yet: cues fall back)'}`);
    console.log(`  sheet: ${sheet} (8 stills, left to right, top to bottom)`);
    console.log(`  sounds: ${sounds.map((s) => `${s.name}@${s.t.toFixed(2)}`).join(' ') || 'none'}`);
    if (errors.length) console.log(`  errors:\n    ${errors.join('\n    ')}`);
    console.log(issues.length ? `  layout (settled):\n    ${issues.join('\n    ')}` : '  layout: clean');
    console.log(palette.length ? `  palette:\n    ${palette.join('\n    ')}` : '  palette: on brand');
    console.log(fill.length ? `  fill (warning):\n    ${fill.join('\n    ')}` : '  fill: fills the frame');
    console.log(holds.length ? `  motion (warning):\n    ${holds.join('\n    ')}` : '  motion: never frozen');
    console.log(legibility.length ? `  legibility:\n    ${legibility.join('\n    ')}` : '  legibility: readable');
  } finally {
    await browser.close();
  }
}
