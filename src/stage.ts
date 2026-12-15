import { chromium, type Page } from 'playwright';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { withChannel } from './browser.ts';
import type { Spec } from './spec.ts';
import type { Geometry } from './format.ts';
import { CLOCK_SCRIPT } from './clock.ts';
import { kitScript } from './kitbundle.ts';
import { describeHolds, holdLimit, staticHolds } from './holds.ts';

const STAGE = path.resolve(import.meta.dirname, 'stage.html');

/** The spec's theme.app colours as the stage's appX names. */
const appTheme = (spec: Spec) => Object.fromEntries(Object.entries(spec.theme?.app ?? {}).map(([k, v]) => [`app${k[0].toUpperCase()}${k.slice(1)}`, v]));

/**
 * A browser with the stage loaded and set up for the spec at this geometry: the theme, its fonts, the
 * app colours, GSAP and the scene kit. `extra` adds to (or overrides) what setup() gets: the
 * recording's viewport, the title, the lifts folder. Page errors collect in `errors`. Close the browser
 * when done.
 */
export async function openStage(spec: Spec, dir: string, geometry: Geometry, extra: Record<string, unknown>) {
  const browser = await withChannel((channel) => chromium.launch({ channel, headless: true, args: ['--allow-file-access-from-files'] }));
  const page = await browser.newPage({ viewport: { width: geometry.width, height: geometry.height }, deviceScaleFactor: 1 });
  // Scenes and backdrops run on a virtual clock the render advances frame by frame.
  await page.addInitScript(CLOCK_SCRIPT);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`file://${STAGE}`);
  await page.evaluate((o) => (window as any).setup(o), {
    theme: spec.theme ?? {}, appTheme: appTheme(spec), geometry,
    fontsCss: spec.theme?.fonts ? readFileSync(path.resolve(dir, spec.theme.fonts), 'utf8') : '',
    gsapDir: `file://${path.resolve(import.meta.dirname, '..', 'node_modules', 'gsap', 'dist')}`,
    kitJs: kitScript(),
    ...extra,
  });
  return { browser, page, errors };
}

export interface StageIssues {
  /** Layout problems: text that overflows, overlaps or leaves the safe area. */
  errors: string[];
  warnings: { palette: string[]; legibility: string[]; fill: string[]; motion: string[] };
}

/** Draws one stage state and runs the stage's own checks on it. */
export async function stageIssues(page: Page, state: object): Promise<StageIssues> {
  await page.evaluate((s) => (window as any).draw(s), state);
  return page.evaluate(() => {
    const w = window as any;
    return { errors: w.layoutIssues(), warnings: { palette: w.paletteIssues(), legibility: w.legibilityIssues(), fill: w.fillIssues(), motion: [] } };
  });
}

/**
 * A scene's checks: where it holds still inside the safe area for longer than the style allows
 * (`motion`), then the stage's checks on it settled, at scene time `settled` (7.5/8 of the way by
 * default). `state(t)` is the stage state at scene time t.
 */
export async function checkScene(page: Page, state: (t: number) => object, duration: number, style: string | undefined, opts: { safe: Geometry['safe']; settled?: number }): Promise<StageIssues> {
  const motion = describeHolds(await staticHolds(page, state, duration, holdLimit(style), opts.safe));
  const issues = await stageIssues(page, state(opts.settled ?? (duration * 7.5) / 8));
  issues.warnings.motion = motion;
  return issues;
}
