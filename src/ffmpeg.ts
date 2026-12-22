import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CACHE_DIR } from './home.ts';

/**
 * showhow calls `ffmpeg` and `ffprobe` by name everywhere, so making them available is a matter of
 * putting a good pair first on PATH. A good pair is version 7 or newer (`-/filter_complex`). Order:
 * SHOWHOW_FFMPEG_DIR, PATH, the usual install folders (an app launched from the Dock has a short PATH),
 * then a static build downloaded once into the cache, checked against a pinned sha256.
 */
const EXE = process.platform === 'win32' ? '.exe' : '';
const MIN_MAJOR = 7;

type Asset = { url: string; sha256: string };
const RIEDL = 'https://ffmpeg.martin-riedl.de/download';
const BUILDS: Record<string, { version: string; ffmpeg: Asset; ffprobe?: Asset }> = {
  'darwin-arm64': {
    version: '9.1',
    ffmpeg: { url: `${RIEDL}/macos/arm64/1795207104_9.1/ffmpeg.zip`, sha256: '1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1' },
    ffprobe: { url: `${RIEDL}/macos/arm64/1795207104_9.1/ffprobe.zip`, sha256: '6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd' },
  },
  'darwin-x64': {
    version: '9.1',
    ffmpeg: { url: `${RIEDL}/macos/amd64/1795212433_9.1/ffmpeg.zip`, sha256: '35b3d82cccc2c1d644d49d15f5e57eb913a08ef68f798042c90eecec62c51f1e' },
    ffprobe: { url: `${RIEDL}/macos/amd64/1795212433_9.1/ffprobe.zip`, sha256: '41ca7b7cba7992e33f1da3f1bf54db8ec103a4d387b1bfac3162062e8b1074ad' },
  },
  'linux-x64': {
    version: '9.1',
    ffmpeg: { url: `${RIEDL}/linux/amd64/1795205506_9.1/ffmpeg.zip`, sha256: '707d4fa675932cc310e39e1506ac9224049786119689e345fed1c453a8a0896e' },
    ffprobe: { url: `${RIEDL}/linux/amd64/1795205506_9.1/ffprobe.zip`, sha256: '5e4c53c9c86d6371027efa83d62c2cea00e02ded0234d8cc952d06c9259e4b33' },
  },
  'linux-arm64': {
    version: '9.1',
    ffmpeg: { url: `${RIEDL}/linux/arm64/1795204341_9.1/ffmpeg.zip`, sha256: 'e42242dd20b01cf9fe6cff1902b6e5e72be07c2b551d95abc8f332cdb0ff7d86' },
    ffprobe: { url: `${RIEDL}/linux/arm64/1795204341_9.1/ffprobe.zip`, sha256: 'a1561aa2136bce9f51dac9b13be4480466a3031f82907d551619dcdc3b867ccc' },
  },
  // One zip with both programs (gyan.dev essentials, includes libx264).
  'win32-x64': {
    version: '8.0',
    ffmpeg: { url: 'https://github.com/GyanD/codexffmpeg/releases/download/8.0/ffmpeg-8.0-essentials_build.zip', sha256: '647e467caf82b9fa200a562769b5ff4d736aaf725804ed2c64ea9752106fa569' },
  },
};

const COMMON_DIRS = process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];

function major(dir: string | undefined): number {
  const bin = dir ? path.join(dir, `ffmpeg${EXE}`) : `ffmpeg${EXE}`;
  const r = spawnSync(bin, ['-hide_banner', '-version'], { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout) return 0;
  const m = r.stdout.match(/ffmpeg version n?(\d+)\./);
  return m ? Number(m[1]) : 0;
}

function hasProbe(dir: string | undefined): boolean {
  const bin = dir ? path.join(dir, `ffprobe${EXE}`) : `ffprobe${EXE}`;
  return spawnSync(bin, ['-version'], { stdio: 'ignore' }).status === 0;
}

function prepend(dir: string) {
  const parts = (process.env.PATH ?? '').split(path.delimiter).filter((p) => p && path.resolve(p) !== path.resolve(dir));
  process.env.PATH = [dir, ...parts].join(path.delimiter);
}

/** Where the ffmpeg in use lives ('PATH' when it was already there), downloading it if need be. */
export async function ensureFfmpeg(log: (s: string) => void = () => {}): Promise<string> {
  const pinned = process.env.SHOWHOW_FFMPEG_DIR;
  if (pinned) {
    prepend(pinned);
    return pinned;
  }
  const system = !process.env.SHOWHOW_FFMPEG_DOWNLOAD; // set it to always use the downloaded build
  if (system && major(undefined) >= MIN_MAJOR && hasProbe(undefined)) return 'PATH';
  for (const dir of system ? COMMON_DIRS : []) {
    if (existsSync(path.join(dir, 'ffmpeg')) && major(dir) >= MIN_MAJOR && hasProbe(dir)) {
      prepend(dir);
      return dir;
    }
  }
  const key = `${process.platform}-${process.arch}`;
  const build = BUILDS[key];
  if (!build) throw new Error(`ffmpeg ${MIN_MAJOR}+ is needed and there is no download for ${key}: install ffmpeg and retry`);
  const dir = path.join(CACHE_DIR, 'bin', `ffmpeg-${build.version}-${key}`);
  if (!(major(dir) >= MIN_MAJOR && hasProbe(dir))) {
    log(`Downloading ffmpeg ${build.version} for ${key} (once, about 60-100 MB)…`);
    await install(build, dir);
    if (!(major(dir) >= MIN_MAJOR && hasProbe(dir))) throw new Error(`the downloaded ffmpeg in ${dir} does not run`);
    log(`ffmpeg ready: ${dir}`);
  }
  prepend(dir);
  return dir;
}

async function install(build: (typeof BUILDS)[string], dir: string) {
  const tmp = `${dir}.part-${process.pid}`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  try {
    for (const [i, asset] of [build.ffmpeg, build.ffprobe].filter((a): a is Asset => !!a).entries()) {
      const zip = path.join(tmp, `${i}.zip`);
      await download(asset, zip);
      unzip(zip, tmp);
      rmSync(zip);
    }
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const name of [`ffmpeg${EXE}`, `ffprobe${EXE}`]) {
      const found = find(tmp, name);
      if (!found) throw new Error(`${name} not found in the ffmpeg download`);
      renameSync(found, path.join(dir, name));
      chmodSync(path.join(dir, name), 0o755);
    }
    if (process.platform === 'darwin') spawnSync('xattr', ['-dr', 'com.apple.quarantine', dir], { stdio: 'ignore' });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

async function download(asset: Asset, file: string) {
  const res = await fetch(asset.url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`ffmpeg download failed: ${res.status} ${asset.url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const sum = createHash('sha256').update(buf).digest('hex');
  if (sum !== asset.sha256) throw new Error(`ffmpeg download checksum mismatch (${asset.url}): got ${sum}`);
  writeFileSync(file, buf);
}

function unzip(zip: string, into: string) {
  // bsdtar reads zip on macOS and Windows 10+; Linux has unzip more often than a zip-capable tar.
  const r = process.platform === 'linux'
    ? spawnSync('unzip', ['-oq', zip, '-d', into], { encoding: 'utf8' })
    : spawnSync('tar', ['-xf', zip, '-C', into], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`could not unpack ${zip}: ${r.error?.message ?? r.stderr}`);
}

function find(dir: string, name: string): string | undefined {
  for (const entry of readdirSync(dir)) {
    const p = path.join(dir, entry);
    if (statSync(p).isDirectory()) {
      const hit = find(p, name);
      if (hit) return hit;
    } else if (entry === name) return p;
  }
}
