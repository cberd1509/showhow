// Compiles showhow to plain JavaScript in dist/, for runtimes that do not run TypeScript (Claude
// Desktop's built-in Node, older Node versions). The repo itself keeps running src/*.ts directly.
import { build } from 'esbuild';
import { cpSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
rmSync(dist, { recursive: true, force: true });

await build({
  entryPoints: [path.join(root, 'src', 'cli.ts'), path.join(root, 'src', 'mcp.ts')],
  outdir: dist,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  packages: 'external',
  logLevel: 'warning',
});

// Read at runtime next to the code (import.meta.dirname): the stage pages and the kit, which is
// bundled for the browser on first use.
for (const f of readdirSync(path.join(root, 'src'))) if (f.endsWith('.html')) cpSync(path.join(root, 'src', f), path.join(dist, f));
cpSync(path.join(root, 'src', 'kit'), path.join(dist, 'kit'), { recursive: true });
const { buildView } = await import("../src/player/build.ts");
for (const v of ["player", "plan", "brief"]) writeFileSync(path.join(dist, `${v}.html`), buildView(v));
console.log(`built ${path.relative(root, dist)}/`);
