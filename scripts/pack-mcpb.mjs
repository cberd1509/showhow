// Packs showhow as a Claude Desktop extension (.mcpb): the compiled code, the tracked runtime files
// (scenes, assets, the skill, the public examples) and production node_modules. Desktop runs it on its
// built-in Node, so the person installs nothing but the extension; ffmpeg downloads on first use.
//
//   node scripts/pack-mcpb.mjs          → showhow-<version>-<platform>-<arch>.mcpb
//
// esbuild's native binary is per platform, so each platform's bundle is packed on that platform.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const stage = path.join(root, 'build', 'mcpb');
const target = `${process.platform}-${process.arch}`;
const out = path.join(root, 'build', `showhow-${pkg.version}-${target}.mcpb`);
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

run('node', ['scripts/build.mjs']);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

// Only files git tracks: never local outputs, private examples, profiles or caches.
const tracked = execFileSync('git', ['ls-files', 'scenes', 'assets', 'skills', 'examples', 'LICENSE', 'README.md', 'package.json', 'package-lock.json'], { cwd: root, encoding: 'utf8' })
  .split('\n').filter(Boolean);
for (const f of tracked) {
  mkdirSync(path.dirname(path.join(stage, f)), { recursive: true });
  cpSync(path.join(root, f), path.join(stage, f));
}
cpSync(path.join(root, 'dist'), path.join(stage, 'dist'), { recursive: true });
if (existsSync(path.join(root, 'mcpb', 'icon.png'))) cpSync(path.join(root, 'mcpb', 'icon.png'), path.join(stage, 'icon.png'));

const manifest = JSON.parse(readFileSync(path.join(root, 'mcpb', 'manifest.json'), 'utf8'));
manifest.version = pkg.version;
writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2));

run('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], stage);
// esbuild normally checks its binary in a postinstall script; run that check here instead.
run('node', ['node_modules/esbuild/install.js'], stage);

run('npx', ['-y', '@anthropic-ai/mcpb', 'validate', 'manifest.json'], stage);
rmSync(out, { force: true });
run('npx', ['-y', '@anthropic-ai/mcpb', 'pack', stage, out]);
console.log(`\n${path.relative(root, out)}`);
