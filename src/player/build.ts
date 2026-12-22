import { buildSync } from 'esbuild';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** A view (player, plan) as one self-contained HTML file: its script bundled and inlined (the sandbox loads nothing else). */
export function buildView(name: 'player' | 'plan' | 'brief'): string {
  const dir = import.meta.dirname;
  const js = buildSync({
    entryPoints: [path.join(dir, `${name}.ts`)],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    write: false,
  }).outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  return readFileSync(path.join(dir, `${name}.html`), 'utf8').replace('/*PLAYER_JS*/', () => js);
}

export const buildPlayer = () => buildView('player');
