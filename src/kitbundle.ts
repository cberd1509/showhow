import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { CACHE_DIR } from './home.ts';
import { pathToFileURL } from 'node:url';
import { buildSync } from 'esbuild';

const KIT = path.resolve(import.meta.dirname, 'kit');
const CACHE = path.join(CACHE_DIR, 'kit');

/**
 * The scene kit's browser code (src/kit: stickers, iso drawing, motion helpers) as one script,
 * bundled with esbuild and cached by its sources. Returns its file URL; the stage loads it into
 * every scene as window.ShowhowKit.
 */
export function kitScript(): string {
  const files = readdirSync(KIT).filter((f) => f.endsWith('.ts')).sort().map((f) => path.join(KIT, f));
  const key = createHash('sha1').update(JSON.stringify(files.map((f) => [f, statSync(f).mtimeMs, statSync(f).size]))).digest('hex').slice(0, 12);
  const out = path.join(CACHE, `kit-${key}.js`);
  if (!existsSync(out)) {
    mkdirSync(CACHE, { recursive: true });
    buildSync({ entryPoints: [path.join(KIT, 'index.ts')], bundle: true, format: 'iife', globalName: 'ShowhowKit', target: 'es2022', outfile: out, logLevel: 'silent' });
  }
  return pathToFileURL(out).href;
}
