import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Where showhow keeps what outlives a run: signed-in browser profiles and the caches (narration costs
 * money, so its cache matters). They live in the person's home, not in the tool's own folder, because a
 * plugin or Desktop extension update replaces that folder. A clone that already has `.profiles` or
 * `.cache` next to the code keeps using them, so nobody has to sign in again or re-pay for narration.
 */
const TOOL = path.resolve(import.meta.dirname, '..');

function pick(env: string | undefined, legacy: string, fresh: string): string {
  if (env) return path.resolve(env);
  return existsSync(legacy) ? legacy : fresh;
}

const home = os.homedir();
const dataRoot = process.env.SHOWHOW_HOME
  ? path.resolve(process.env.SHOWHOW_HOME)
  : path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'showhow');
const cacheRoot = process.env.SHOWHOW_HOME
  ? path.join(dataRoot, 'cache')
  : path.join(process.env.XDG_CACHE_HOME || path.join(home, '.cache'), 'showhow');

export const PROFILES_DIR = pick(process.env.SHOWHOW_PROFILES, path.join(TOOL, '.profiles'), path.join(dataRoot, 'profiles'));
export const CACHE_DIR = pick(process.env.SHOWHOW_CACHE, path.join(TOOL, '.cache'), cacheRoot);
