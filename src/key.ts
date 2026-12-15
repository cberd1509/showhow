import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

/** Per-user settings, outside the tool's folder: a plugin update replaces that folder. */
export const CONFIG_ENV = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'showhow', '.env');
/**
 * Each voice provider's key: its variable, how to ask for it, the command that sets it, what to use
 * without it, the variable saying where a set key came from, and a call that checks it (401 = rejected).
 */
const PROVIDERS = {
  elevenlabs: { name: 'ELEVENLABS_API_KEY', label: 'ElevenLabs', where: 'elevenlabs.io → Developers → API Keys', cmd: 'showhow key', fallback: ', or use voice: { provider: say }', fromEnv: 'SHOWHOW_KEY_FROM', check: (k: string) => fetch('https://api.elevenlabs.io/v1/user', { headers: { 'xi-api-key': k } }) },
  deepgram: { name: 'DEEPGRAM_API_KEY', label: 'Deepgram', where: 'console.deepgram.com → API Keys', cmd: 'showhow key deepgram', fallback: '', fromEnv: undefined, check: (k: string) => fetch('https://api.deepgram.com/v1/projects', { headers: { Authorization: `Token ${k}` } }) },
} as const;

/**
 * `showhow key [elevenlabs|deepgram]`: the person types a voice provider's key into their own terminal, hidden, and it is saved
 * to the per-user config (mode 600). It never passes through an agent's conversation.
 * `--status` says whether a key is set and where from, without showing it; `--remove` deletes it.
 */
export async function key(opts: { status?: boolean; remove?: boolean }, provider = 'elevenlabs') {
  if (!(provider in PROVIDERS)) throw new Error(`showhow key ${provider}: unknown provider (${Object.keys(PROVIDERS).join(', ')})`);
  const { name: NAME, label, where, cmd, fallback, fromEnv, check } = PROVIDERS[provider as keyof typeof PROVIDERS];
  if (opts.status) {
    const from = fromEnv ? process.env[fromEnv] : undefined;
    console.log(process.env[NAME] ? `key: ${label} set (${from ?? 'environment or config'})` : `key: ${label} not set — run \`${cmd}\` in your own terminal${fallback}`);
    return;
  }
  if (opts.remove) {
    write(lines().filter((l) => !l.startsWith(`${NAME}=`)));
    console.log(`key: ${label} key removed from ${CONFIG_ENV}`);
    return;
  }
  if (!process.stdin.isTTY) throw new Error('`showhow key` asks for the key with hidden input: run it in your own terminal, not through an agent');
  const value = (await hidden(`${label} API key (${where}; input hidden): `)).trim();
  if (!value) throw new Error('no key entered');
  const res = await check(value);
  if (res.status === 401) throw new Error(`${label} rejected that key (401); nothing saved`);
  write([...lines().filter((l) => !l.startsWith(`${NAME}=`)), `${NAME}=${value}`]);
  console.log(`key: saved to ${CONFIG_ENV} (only you can read it)${res.ok ? '' : ` — note: ${label} answered ${res.status} to a test call; the key may lack that read permission, which is fine for voice`}`);
}

function lines(): string[] {
  return existsSync(CONFIG_ENV) ? readFileSync(CONFIG_ENV, 'utf8').split('\n').filter(Boolean) : [];
}

function write(list: string[]) {
  mkdirSync(path.dirname(CONFIG_ENV), { recursive: true, mode: 0o700 });
  writeFileSync(CONFIG_ENV, list.length ? `${list.join('\n')}\n` : '', { mode: 0o600 });
  chmodSync(CONFIG_ENV, 0o600);
}

function hidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    process.stdout.write(prompt);
    out._writeToOutput = (s: string) => { if (s.includes('\n') || s.includes('\r')) process.stdout.write('\n'); };
    rl.question('', (answer) => { rl.close(); resolve(answer); });
  });
}
