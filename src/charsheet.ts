import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { loadSpec } from './spec.ts';
import { outputDir } from './paths.ts';
import { resolveBackdrop } from './timeline.ts';
import { openStage } from './stage.ts';

const SHEET = path.resolve(import.meta.dirname, 'charsheet.html');

/**
 * The spec's character (theme.character) on one sheet: every mood at rest and mid-gesture, on the
 * video's backdrop, for the person to approve before it appears in a video.
 */
export async function characterSheet(file: string) {
  const { spec, dir } = loadSpec(file);
  const look = spec.theme?.character;
  const out = path.join(outputDir(file), 'character');
  mkdirSync(out, { recursive: true });
  const width = 2100, height = 1460;
  const geometry = { width, height, window: { x: 0, y: 0, w: width, h: height }, safe: { left: 0, top: 0, right: width, bottom: height }, captionTop: height, viewport: { width: 1280, height: 720, scale: 1 } };
  const { browser, page, errors } = await openStage(spec, dir, geometry, { width: 1280, height: 720, scale: 1, title: '', appTheme: {}, liftDir: '' });
  try {
    const backdrop = resolveBackdrop(spec, { id: '_character', say: '' } as any, dir);
    await page.evaluate((s) => (window as any).draw(s), {
      camera: { scale: 1, cx: 640, cy: 360 }, t: 4,
      scene: { src: `file://${SHEET}`, base: `file://${path.resolve(dir)}/`, age: 2, duration: 3, alpha: 1, data: { look, name: look?.name }, words: [], backdrop },
    });
    if (errors.length) throw new Error(errors.join('\n'));
    const sheet = path.join(out, 'sheet.jpg');
    await page.screenshot({ path: sheet, type: 'jpeg', quality: 88 });
    console.log(`character${look?.name ? ` ${look.name}` : ''}: ${look ? 'theme.character' : 'no theme.character, the default look'}`);
    console.log(`  sheet: ${sheet} (rows: moods; columns: at rest, then each gesture mid-move)`);
  } finally {
    await browser.close();
  }
}
