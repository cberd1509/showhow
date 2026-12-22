import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { CACHE_DIR, PROFILES_DIR } from './home.ts';

/**
 * showhow as an MCP server, for Claude Desktop (a .mcpb extension) or any MCP client. It runs the same
 * commands as the CLI, in this process: Desktop's built-in Node refuses to start another Node, and it
 * needs none. stdout is the protocol, so everything the commands print goes to the job's log (and to
 * stderr, which Desktop keeps in its MCP log).
 *
 * Every command is a job. A call waits up to WAIT_MS for it; a longer one (a make takes minutes) answers
 * with its id, and showhow_job reports progress and, at the end, the files and a look at the result.
 */
const TOOL = path.resolve(import.meta.dirname, '..');
const WAIT_MS = 45_000;
const WORKSPACE = path.resolve(expand(clean(process.env.SHOWHOW_WORKSPACE) ?? path.join(homedir(), 'Documents', 'showhow')));
mkdirSync(WORKSPACE, { recursive: true });

loadKeys();

// ---------- logging: nothing may reach stdout but the protocol ----------

type Job = { id: string; what: string; spec?: string; started: number; ended?: number; log: string[]; error?: string; done: Promise<void> };
const jobs = new Map<string, Job>();
let current: Job | undefined;
let counter = 0;

for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
  console[level] = (...args: unknown[]) => {
    const text = args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : JSON.stringify(a))).join(' ');
    current?.log.push(text);
    process.stderr.write(`${text}\n`);
  };
}

function start(what: string, spec: string | undefined, run: () => Promise<unknown>): Job {
  if (current && !current.ended) throw new Error(`busy: job ${current.id} (${current.what}) is still running. Check it with showhow_job; one job runs at a time.`);
  const job: Job = { id: `job-${++counter}`, what, spec, started: Date.now(), log: [], done: Promise.resolve() };
  current = job;
  jobs.set(job.id, job);
  job.done = (async () => {
    try {
      if (signIn) {
        await signIn.close();
        console.log(`closed the sign-in window; the session of profile "${signIn.profile}" is saved`);
        signIn = undefined;
      }
      await (await import('./ffmpeg.ts')).ensureFfmpeg((s) => console.log(s));
      await run();
    } catch (err) {
      job.error = err instanceof Error ? err.message : String(err);
      console.error(`showhow: ${job.error}`);
    } finally {
      job.ended = Date.now();
    }
  })();
  return job;
}

async function waitFor(job: Job, ms = WAIT_MS) {
  await Promise.race([job.done, new Promise((r) => setTimeout(r, ms))]);
}

// ---------- paths: everything stays in the workspace ----------

function clean(v: string | undefined): string | undefined {
  // An unset optional user_config can arrive empty or as its own placeholder.
  return v && !v.startsWith('${') ? v : undefined;
}

function expand(p: string): string {
  return p.startsWith('~') ? path.join(homedir(), p.slice(1)) : p;
}

function inWorkspace(p: string): string {
  const abs = path.resolve(WORKSPACE, expand(p));
  const rel = path.relative(WORKSPACE, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`${p} is outside the showhow workspace (${WORKSPACE})`);
  return abs;
}

function spec(p: string): string {
  const abs = inWorkspace(p);
  if (!existsSync(abs)) throw new Error(`no spec at ${abs}: write it with showhow_write_file first`);
  return abs;
}

function loadKeys() {
  for (const name of ['ELEVENLABS_API_KEY', 'DEEPGRAM_API_KEY']) {
    if (!clean(process.env[name])) delete process.env[name];
    else process.env.SHOWHOW_KEY_FROM ??= 'the extension settings';
  }
  const file = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'showhow', '.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || !m[2] || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    if (m[1] === 'ELEVENLABS_API_KEY') process.env.SHOWHOW_KEY_FROM = `config: ${file}`;
  }
}

// ---------- results ----------

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

/** A picture Claude can look at: a JPEG at most 1600 px wide, from an image or a frame of a video. */
function picture(file: string, at?: number): Content | undefined {
  if (!existsSync(file)) return undefined;
  const tmp = mkdtempSync(path.join(tmpdir(), 'showhow-view-'));
  try {
    const out = path.join(tmp, 'view.jpg');
    const video = /\.(mp4|mov|webm|mkv)$/i.test(file);
    const args = ['-y', '-loglevel', 'error', ...(video ? ['-ss', String(at ?? 1)] : []), '-i', file, '-frames:v', '1', '-vf', "scale='min(1600,iw)':-2", '-q:v', '4', out];
    const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
    if (r.status !== 0 || !existsSync(out)) return { type: 'text', text: `(could not read ${file}: ${r.stderr?.trim() || r.error?.message})` };
    return { type: 'image', data: readFileSync(out).toString('base64'), mimeType: 'image/jpeg' };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const FILE_RE = /((?:\/|[A-Za-z]:\\)[^\s'"`()]+\.(?:jpg|jpeg|png|mp4))/gi;

function report(job: Job, { images = 2, tail = 120 }: { images?: number; tail?: number } = {}): { content: Content[]; isError?: boolean } {
  const state = !job.ended ? 'running' : job.error ? 'failed' : 'done';
  const secs = (((job.ended ?? Date.now()) - job.started) / 1000).toFixed(0);
  const lines = job.log.length > tail ? [`… ${job.log.length - tail} earlier lines`, ...job.log.slice(-tail)] : job.log;
  const head = `${job.id} · ${job.what}${job.spec ? ` · ${path.relative(WORKSPACE, job.spec)}` : ''} · ${state} after ${secs}s`;
  const hint = state === 'running' ? '\n\nStill running: call showhow_job again in a little while (it waits up to 45 s for news).' : '';
  const content: Content[] = [{ type: 'text', text: `${head}\n\n${lines.join('\n')}${hint}` }];
  if (state === 'done' && images) {
    const files = [...new Set(job.log.join('\n').match(FILE_RE) ?? [])].filter((f) => existsSync(f));
    const stills = files.filter((f) => !/\.mp4$/i.test(f)).slice(0, images);
    const video = files.find((f) => /\.mp4$/i.test(f));
    for (const f of stills) {
      const p = picture(f);
      if (p) content.push(p);
    }
    if (video && !stills.length) {
      const p = picture(video, 2);
      if (p) content.push(p);
    }
  }
  return { content, isError: state === 'failed' };
}

async function runAndReport(what: string, file: string | undefined, run: () => Promise<unknown>, opts?: { images?: number }) {
  const job = start(what, file, run);
  await waitFor(job);
  return report(job, opts);
}

function text(t: string, isError = false) {
  return { content: [{ type: 'text' as const, text: t }], isError };
}

function guarded<A>(fn: (a: A) => Promise<{ content: Content[]; isError?: boolean }>) {
  return async (a: A) => {
    try {
      return await fn(a);
    } catch (err) {
      return text(err instanceof Error ? err.message : String(err), true);
    }
  };
}

// ---------- the server ----------

const server = new McpServer(
  { name: 'showhow', version: JSON.parse(readFileSync(path.join(TOOL, 'package.json'), 'utf8')).version },
  {
    instructions:
      'showhow makes narrated tutorial videos, product trailers and written guides of any web app from the live app. ' +
      'Before anything else in a showhow task, call showhow_guide and follow it: it is the full workflow. ' +
      'The person makes the decisions, as in a conversation with a video producer: ' +
      '(0) Every request is a NEW video. Never answer one by playing or reusing a video from an earlier chat or already in the workspace: if a similar one exists, mention it in the brief as an option ("start fresh, or edit the existing one?") and let the person choose. ' +
      '(1) BRIEF: take a quick look at the app, then call showhow_voice_samples (playable voice samples) and showhow_brief (a dialog with your questions, each with choices and a suggested default, and the voice), and use the answers it returns. Never fill the brief in yourself. ' +
      '(2) PLAN: after discovery, show the plan with showhow_plan (a card with Approve / Request changes) and stop until they answer. Never voice, record or make before they approve. ' +
      '(3) Show progress: share probe screenshots of what you found; before a long render say what will happen. ' +
      '(4) DELIVER: play the video with showhow_play, say what to check, and offer concrete next changes. ' +
      `Specs and outputs live in the workspace folder ${WORKSPACE}; paths you pass are relative to it.`,
  },
);

server.registerTool('showhow_guide', {
  title: 'Read the showhow workflow',
  description: 'The full showhow workflow and spec format. Read it first, before any other showhow tool, whenever someone asks for a tutorial, walkthrough, trailer, guide or stakeholder video of a web app.',
  annotations: { readOnlyHint: true },
}, guarded(async () => {
  const skill = readFileSync(path.join(TOOL, 'skills', 'showhow', 'SKILL.md'), 'utf8').replace(/^---[\s\S]*?---\n/, '');
  return text(`${PREFACE}\n\n---\n\n${skill}`);
}));

server.registerTool('showhow_setup', {
  title: 'Check showhow is ready',
  description: 'Checks what showhow needs: ffmpeg (downloaded on first use), Chrome or Edge, the ElevenLabs key, the workspace and saved sign-in profiles.',
  annotations: { readOnlyHint: true },
}, guarded(async () => {
  const lines: string[] = [];
  try {
    const dir = await (await import('./ffmpeg.ts')).ensureFfmpeg((s) => lines.push(s));
    const v = spawnSync('ffmpeg', ['-hide_banner', '-version'], { encoding: 'utf8' }).stdout.split('\n')[0];
    lines.push(`ffmpeg: ok (${v}; ${dir === 'PATH' ? 'from PATH' : dir})`);
  } catch (err) {
    lines.push(`ffmpeg: MISSING (${err instanceof Error ? err.message : err})`);
  }
  const { chromium } = await import('playwright');
  const browsers: string[] = [];
  for (const channel of ['chrome', 'msedge']) {
    try {
      const b = await chromium.launch({ channel, headless: true });
      await b.close();
      browsers.push(channel);
    } catch {}
  }
  lines.push(`browser: ${browsers.length ? `ok (${browsers.join(', ')})` : 'MISSING: install Google Chrome or Microsoft Edge'}`);
  lines.push(`ElevenLabs key: ${process.env.ELEVENLABS_API_KEY ? `set (${process.env.SHOWHOW_KEY_FROM})` : 'NOT SET: add it in Settings > Extensions > showhow (narration falls back to the system voice)'}`);
  lines.push(`Deepgram key: ${process.env.DEEPGRAM_API_KEY ? 'set' : 'not set (optional)'}`);
  lines.push(`workspace: ${WORKSPACE}`);
  const profiles = existsSync(PROFILES_DIR) ? readdirSync(PROFILES_DIR).filter((d) => !d.startsWith('.')) : [];
  lines.push(`sign-in profiles: ${profiles.length ? profiles.join(', ') : 'none yet'} (${PROFILES_DIR})`);
  lines.push(`cache: ${CACHE_DIR}`);
  const examples = readdirSync(path.join(TOOL, 'examples')).filter((d) => statSync(path.join(TOOL, 'examples', d)).isDirectory());
  lines.push(`bundled examples (showhow_example): ${examples.join(', ')}`);
  return text(lines.join('\n'));
}));

server.registerTool('showhow_list_files', {
  title: 'List workspace files',
  description: 'Lists files in a folder of the showhow workspace (default: its root), with sizes. Output folders are listed too.',
  inputSchema: { dir: z.string().optional().describe('Folder relative to the workspace'), depth: z.number().int().min(1).max(4).optional() },
  annotations: { readOnlyHint: true },
}, guarded(async ({ dir, depth }) => {
  const root = inWorkspace(dir ?? '.');
  const out: string[] = [];
  const walk = (d: string, level: number) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = path.join(d, e.name);
      const rel = path.relative(WORKSPACE, p);
      if (e.isDirectory()) {
        out.push(`${rel}/`);
        if (level < (depth ?? 2)) walk(p, level + 1);
      } else out.push(`${rel}  (${(statSync(p).size / 1024).toFixed(0)} KB)`);
      if (out.length > 400) return;
    }
  };
  walk(root, 1);
  return text(`${WORKSPACE}\n${out.join('\n') || '(empty)'}`);
}));

server.registerTool('showhow_read_file', {
  title: 'Read a workspace file',
  description: 'Reads a text file in the showhow workspace: a spec, aria.yaml or requests.json from a probe, guide.md, captions…',
  inputSchema: { path: z.string(), offset: z.number().int().min(1).optional().describe('First line, from 1'), limit: z.number().int().min(1).optional() },
  annotations: { readOnlyHint: true },
}, guarded(async ({ path: p, offset, limit }) => {
  const abs = inWorkspace(p);
  const lines = readFileSync(abs, 'utf8').split('\n');
  const from = (offset ?? 1) - 1;
  const slice = lines.slice(from, limit ? from + limit : undefined);
  const more = from + slice.length < lines.length ? `\n… ${lines.length - from - slice.length} more lines (offset ${from + slice.length + 1})` : '';
  return text(slice.join('\n') + more);
}));

server.registerTool('showhow_write_file', {
  title: 'Write a workspace file',
  description: 'Creates or replaces a text file in the showhow workspace: a spec (.yaml), a mock fixture (.json), a custom scene (.html)… Folders are created as needed.',
  inputSchema: { path: z.string(), content: z.string() },
  annotations: { destructiveHint: false },
}, guarded(async ({ path: p, content }) => {
  const abs = inWorkspace(p);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  return text(`wrote ${abs} (${content.length} chars)`);
}));

server.registerTool('showhow_example', {
  title: 'Copy a bundled example',
  description: 'Copies one of showhow\'s examples (spec, scenes, assets) into the workspace under examples/<name>, to show what a spec looks like or to render a known-good video.',
  inputSchema: { name: z.string().describe('Example folder name, as showhow_setup lists them') },
}, guarded(async ({ name }) => {
  const from = path.join(TOOL, 'examples', path.basename(name));
  if (!existsSync(from)) return text(`no example ${name}`, true);
  const to = inWorkspace(path.join('examples', path.basename(name)));
  cpSync(from, to, { recursive: true, filter: (s) => !s.includes('showhow-output') });
  const files = readdirSync(to).filter((f) => /\.ya?ml$/.test(f));
  return text(`copied to ${to}\nspecs: ${files.map((f) => path.join('examples', path.basename(name), f)).join(', ')}`);
}));

let signIn: { profile: string; close: () => Promise<void> } | undefined;

server.registerTool('showhow_login', {
  title: 'Sign in to an app',
  description: 'action "open": opens a visible Chrome window on a named profile so the PERSON signs in by hand (passwords, codes, SSO); never type credentials for them. Tell them to say when they are signed in. action "finish": once they say so, closes that window and saves the session for recordings (they do not need to close or quit anything).',
  inputSchema: { action: z.enum(['open', 'finish']).optional(), profile: z.string().optional().describe('Profile name, used as `profile:` in the spec'), urls: z.array(z.url()).optional() },
}, guarded(async ({ action, profile, urls }) => {
  if (action === 'finish') {
    if (!signIn) return text('No sign-in window is open.');
    const done = signIn;
    signIn = undefined;
    await done.close();
    return text(`Saved the signed-in session in profile "${done.profile}". Recordings with profile: ${done.profile} reuse it.`);
  }
  if (!profile || !urls?.length) return text('open needs a profile and at least one URL', true);
  if (signIn) await signIn.close().catch(() => {});
  const { launch } = await import('./browser.ts');
  const context = await launch({ profile, headless: false });
  const first = context.pages()[0] ?? (await context.newPage());
  await first.goto(urls[0]);
  for (const url of urls.slice(1)) await (await context.newPage()).goto(url);
  signIn = { profile, close: () => context.close().catch(() => {}) };
  context.on('close', () => { if (signIn?.profile === profile) signIn = undefined; });
  return text(`A Chrome window is open on ${urls.join(', ')} (profile "${profile}"). Ask the person to sign in there and tell you when they are done; then call showhow_login with action "finish". They should not type passwords in the chat.`);
}));

server.registerTool('showhow_probe', {
  title: 'See what is on screen',
  description: 'Replays the spec\'s steps fast up to `after` (or opens `url`), then returns what is on screen: the ARIA snapshot (roles and names that steps target), a screenshot, the JSON requests (for mocks) and the app\'s colours and fonts.',
  inputSchema: { spec: z.string().describe('Spec path in the workspace'), after: z.string().optional(), url: z.string().optional(), headed: z.boolean().optional() },
  annotations: { readOnlyHint: true },
}, guarded(async ({ spec: s, after, url, headed }) => {
  const file = spec(s);
  return runAndReport('probe', file, async () => (await import('./probe.ts')).probe(file, { after, url, headed }), { images: 1 });
}));

server.registerTool('showhow_scene', {
  title: 'Preview one scene',
  description: 'Renders one motion-graphics step alone and returns a sheet of stills plus its sounds and the layout, palette, fill, motion and legibility checks.',
  inputSchema: { spec: z.string(), step: z.string().describe('The step id') },
  annotations: { readOnlyHint: true },
}, guarded(async ({ spec: s, step }) => {
  const file = spec(s);
  return runAndReport(`scene ${step}`, file, async () => (await import('./scene.ts')).previewScene(file, step), { images: 1 });
}));

server.registerTool('showhow_character', {
  title: 'Preview the mascot',
  description: 'Draws the spec\'s character (theme.character): a sheet of its moods and gestures, to approve before it appears in a video.',
  inputSchema: { spec: z.string() },
  annotations: { readOnlyHint: true },
}, guarded(async ({ spec: s }) => {
  const file = spec(s);
  return runAndReport('character', file, async () => (await import('./charsheet.ts')).characterSheet(file), { images: 1 });
}));

server.registerTool('showhow_run', {
  title: 'Voice, record, render or make',
  description: 'Runs a step of the pipeline on a spec: voice (narration, cached by text; costs ElevenLabs characters), record (drives the app, paced by the narration), render (video, captions, chapters, guide.md), or make (all three). Takes minutes: answers with a job id, then use showhow_job.',
  inputSchema: {
    spec: z.string(),
    command: z.enum(['make', 'voice', 'record', 'render']),
    compress: z.boolean().optional().describe('Compress the final video for the web (default true)'),
    headed: z.boolean().optional().describe('Show the browser while recording'),
    plan_approved: z.boolean().optional().describe('true only once the person approved the plan (showhow_plan) in this chat, by the button or in words'),
  },
}, guarded(async ({ spec: s, command, compress, headed, plan_approved }) => {
  const file = spec(s);
  if (command !== 'render' && !plan_approved) {
    return text('Not started: voice, record and make need the person\'s approval of the plan. Show it with showhow_plan (brief + beats), wait for them to approve, then call again with plan_approved: true.', true);
  }
  return runAndReport(command, file, async () => {
    if (command === 'voice' || command === 'make') await (await import('./voice.ts')).voice(file);
    if (command === 'record' || command === 'make') await (await import('./record.ts')).record(file, { headed: !!headed });
    if (command === 'render' || command === 'make') await (await import('./render.ts')).render(file, { compress });
  });
}));

server.registerTool('showhow_job', {
  title: 'Job progress',
  description: 'Progress of a showhow job (the latest if no id): its log so far and, when it is done, its files and a look at the result. Waits up to 45 s for the job to finish before answering.',
  inputSchema: { id: z.string().optional(), wait: z.boolean().optional().describe('Wait up to 45 s for it to end (default true)') },
  annotations: { readOnlyHint: true },
}, guarded(async ({ id, wait }) => {
  const job = id ? jobs.get(id) : current;
  if (!job) return text(id ? `no job ${id}` : 'no job has run yet', true);
  if (wait !== false && !job.ended) await waitFor(job);
  return report(job);
}));

server.registerTool('showhow_view', {
  title: 'Look at an image or video frame',
  description: 'Returns an image from the workspace to look at: a probe screenshot, a scene sheet, a guide screenshot, the poster, or a frame of a rendered video at `at` seconds.',
  inputSchema: { path: z.string(), at: z.number().min(0).optional().describe('Seconds into a video') },
  annotations: { readOnlyHint: true },
}, guarded(async ({ path: p, at }) => {
  const abs = inWorkspace(p);
  const pic = picture(abs, at);
  return pic ? { content: [pic] } : text(`no file at ${abs}`, true);
}));

server.registerTool('showhow_open', {
  title: 'Open on this computer',
  description: 'Opens a workspace file in its default app (the video in the player, guide.md in an editor) or a folder in Finder/Explorer, for the person to see.',
  inputSchema: { path: z.string() },
}, guarded(async ({ path: p }) => {
  const abs = inWorkspace(p);
  if (!existsSync(abs)) return text(`no file at ${abs}`, true);
  const [cmd, args] = process.platform === 'darwin' ? ['open', [abs]] : process.platform === 'win32' ? ['explorer', [abs]] : ['xdg-open', [abs]];
  spawn(cmd, args as string[], { detached: true, stdio: 'ignore' }).unref();
  return text(`opened ${abs}`);
}));

// ---------- the video player, shown in the chat (MCP Apps) ----------

const PLAYER_URI = 'ui://showhow/player.html';
const PLAN_URI = 'ui://showhow/plan.html';
const BRIEF_URI = 'ui://showhow/brief.html';
const APP_MIME = 'text/html;profile=mcp-app';
const views = new Map<string, string>();

async function view(name: 'player' | 'plan' | 'brief'): Promise<string> {
  const cached = views.get(name);
  if (cached) return cached;
  const built = path.join(import.meta.dirname, `${name}.html`);
  // Running from source there is no built file: bundle the view now.
  const html = existsSync(built) ? readFileSync(built, 'utf8') : (await import('./player/build.ts')).buildView(name);
  views.set(name, html);
  return html;
}

for (const [name, uri] of [['player', PLAYER_URI], ['plan', PLAN_URI], ['brief', BRIEF_URI]] as const) {
  server.registerResource(name, uri, { title: `showhow ${name}`, mimeType: APP_MIME }, async () => ({
    contents: [{ uri, mimeType: APP_MIME, text: await view(name) }],
  }));
}

let briefs = 0;
server.registerTool('showhow_brief', {
  title: 'Ask the person the brief',
  description: 'Asks the person the brief in a dialog (native questions with choices, your suggested default preselected, a voice choice and a notes field), and returns their answers. Call it FIRST in every new video, after a quick look at the app and right after showhow_voice_samples (so they can listen to the voices before choosing). Ask about audience, goal, tone, length and format, language, what may be shown (real data, names), irreversible steps (pay, delete, send), and whether to reuse an existing video if there is one. Do not ask what you can find out yourself. Never fill the brief in yourself.',
  inputSchema: {
    title: z.string().describe('The video, as you understand it so far'),
    findings: z.string().optional().describe('One or two lines on what you saw in the app'),
    language: z.string().optional().describe('Narration language, to suggest voices (e.g. es, en)'),
    voice: z.string().optional().describe('The voice you suggest (id or name)'),
    questions: z.array(z.object({
      id: z.string(), question: z.string(),
      options: z.array(z.object({ label: z.string(), description: z.string().optional() })).min(2).max(5),
      default: z.string().optional().describe('The label of the option you suggest'),
    })).min(1).max(8),
  },
  _meta: { ui: { resourceUri: BRIEF_URI }, 'ui/resourceUri': BRIEF_URI },
}, guarded(async (args) => {
  const id = `brief-${++briefs}`;
  if (server.server.getClientCapabilities()?.elicitation) {
    const voices = (await listVoices(args.language)).slice(0, 12);
    const other = 'Other (write it in the notes)';
    const properties: Record<string, object> = {};
    for (const q of args.questions) {
      const labels = [...q.options.map((o) => o.label), other];
      properties[q.id] = { type: 'string', title: q.question, enum: labels, default: q.default && labels.includes(q.default) ? q.default : labels[0] };
    }
    if (voices.length) {
      const names = voices.map((v) => `${v.name}${v.description ? ` (${v.description})` : ''}`);
      const suggested = voices.findIndex((v) => v.id === args.voice || v.name === args.voice);
      properties.voice = { type: 'string', title: 'Voice (samples above in the chat)', enum: names, default: names[Math.max(0, suggested)] };
    }
    properties.notes = { type: 'string', title: 'Anything else? Other answers, things to show or avoid', default: '' };
    const message = [args.title, args.findings].filter(Boolean).join('\n\n');
    const r = await server.server.elicitInput({ message, requestedSchema: { type: 'object', properties, required: [] } as never });
    if (r.action !== 'accept' || !r.content) return text(`The person ${r.action === 'decline' ? 'declined' : 'closed'} the brief. Ask what they would like instead; do not proceed on your own defaults.`);
    const c = r.content as Record<string, string>;
    const lines = args.questions.map((q) => `- ${q.question} ${c[q.id] ?? '(no answer)'}`);
    if (c.voice) {
      const v = voices.find((x) => c.voice.startsWith(x.name));
      lines.push(`- Voice: ${v ? `${v.name} (ElevenLabs voice id ${v.id})` : c.voice}`);
    }
    if (c.notes) lines.push(`- Notes: ${c.notes}`);
    const answers = `My answers for "${args.title}" (${id}):\n${lines.join('\n')}`;
    return { content: [{ type: 'text' as const, text: `${answers}\n\nUse these answers (pass them as brief_answers to showhow_plan). Where the answer is "${other}", read the notes or ask.` }], structuredContent: { id, title: args.title, answered: answers } };
  }
  return {
    content: [{ type: 'text' as const, text: `Brief ${id} is shown to the person as a form with a voice picker. Stop and wait for their answers ("My answers for …"). Then discover, and show the plan with showhow_plan.` }],
    structuredContent: { id, ...args },
  };
}));

server.registerTool('showhow_voice_samples', {
  title: 'Voice samples to listen to',
  description: 'Shows the person a card with playable samples of their ElevenLabs voices (those for the narration language first). Call it right before showhow_brief, which then asks which voice they want.',
  inputSchema: { language: z.string().optional() },
  annotations: { readOnlyHint: true },
  _meta: { ui: { resourceUri: BRIEF_URI }, 'ui/resourceUri': BRIEF_URI },
}, guarded(async ({ language }) => {
  if (!server.server.getClientCapabilities()?.elicitation) {
    return text('Not needed in this app: it has no native question dialogs, so showhow_brief shows a form in the chat that already includes the voice samples. Call showhow_brief now.', true);
  }
  const voices = await listVoices(language);
  return {
    content: [{ type: 'text' as const, text: `Showing ${Math.min(12, voices.length)} voice samples. Now call showhow_brief; its voice question lists the same voices.` }],
    structuredContent: { id: 'voices', title: 'Voices', samples: true, language },
  };
}));

async function listVoices(language?: string) {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return [];
  if (!voiceList) {
    const res = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key } });
    if (!res.ok) return [];
    const body = (await res.json()) as { voices: { voice_id: string; name: string; preview_url?: string; labels?: Record<string, string> }[] };
    voiceList = body.voices.map((v) => ({
      id: v.voice_id, name: v.name.split(' - ')[0], preview: v.preview_url, language: v.labels?.language,
      description: [v.labels?.gender, v.labels?.age, v.labels?.accent, v.labels?.descriptive ?? v.labels?.description, v.labels?.use_case].filter(Boolean).join(' · '),
    }));
  }
  const lang = (language ?? '').toLowerCase().slice(0, 2);
  return [...voiceList].sort((a, b) => Number((b.language ?? '').startsWith(lang)) - Number((a.language ?? '').startsWith(lang)));
}

let voiceList: { id: string; name: string; description: string; preview?: string; language?: string }[] | undefined;
server.registerTool('showhow_voices', {
  title: 'Voices for the brief form',
  description: 'Used by the showhow brief form to list voices. Not for the model.',
  inputSchema: { language: z.string().optional() },
  annotations: { readOnlyHint: true },
  _meta: { ui: { visibility: ['app'] } },
}, guarded(async ({ language }) => {
  if (!process.env.ELEVENLABS_API_KEY) return text('No ElevenLabs key: narration will use the system voice. Add a key in Settings > Extensions > showhow.');
  const voices = await listVoices(language);
  if (!voices.length) return text('Could not list ElevenLabs voices.', true);
  return { content: [{ type: 'text' as const, text: `${voices.length} voices` }], structuredContent: { voices: voices.slice(0, 12).map(({ preview: _p, language: _l, ...v }) => v) } };
}));

server.registerTool('showhow_voice_preview', {
  title: 'Voice sample for the brief form',
  description: 'Used by the showhow brief form to play a voice sample. Not for the model.',
  inputSchema: { voice: z.string() },
  annotations: { readOnlyHint: true },
  _meta: { ui: { visibility: ['app'] } },
}, guarded(async ({ voice }) => {
  const url = voiceList?.find((v) => v.id === voice)?.preview;
  if (!url) return text('no preview for that voice', true);
  const res = await fetch(url);
  if (!res.ok) return text(`preview failed (${res.status})`, true);
  const data = Buffer.from(await res.arrayBuffer()).toString('base64');
  return { content: [{ type: 'text' as const, text: 'sample' }], structuredContent: { data } };
}));

let plans = 0;
server.registerTool('showhow_plan', {
  title: 'Show the video plan for approval',
  description: 'Shows the person the video plan as a card in the chat: the brief (audience, goal, tone, language, length, format, shape, what gets mocked or not clicked) and the beat table, with Approve and Request changes buttons. Call it after the brief and discovery, before any voice/record/make, and again after each change they ask for. Then STOP and wait for their answer.',
  inputSchema: {
    title: z.string().describe('The video title'),
    brief: z.object({
      audience: z.string(), goal: z.string(), shape: z.string().describe('Tutorial, deep-dive guide, marketing video or executive trailer'),
      tone: z.string().optional(), language: z.string(), voice: z.string().optional(), length: z.string(), format: z.string().describe('landscape, vertical or both'),
      privacy: z.string().describe('What is mocked or hidden'), 'not clicked': z.string().optional().describe('Irreversible steps only highlighted'),
    }),
    beats: z.array(z.object({ beat: z.string(), says: z.string().describe('The narration line, in the video language'), tool: z.string().describe('recorded step, card, iso, flow, stats, icons, character…') })).min(1),
    questions: z.array(z.string()).optional().describe('Anything still open, each with the default you will use'),
    brief_answers: z.string().describe('The person\'s answers to showhow_brief, quoted from their message ("My answers for …"). Required: ask the brief first.'),
  },
  _meta: { ui: { resourceUri: PLAN_URI }, 'ui/resourceUri': PLAN_URI },
}, guarded(async ({ title, brief, beats, questions, brief_answers }) => {
  if (!brief_answers || brief_answers.trim().length < 20) return text('Ask the brief first: call showhow_brief, wait for the person\'s answers, then pass them here as brief_answers.', true);
  const id = `plan-${++plans}`;
  const lines = beats.map((b, i) => `${i + 1}. ${b.beat} (${b.tool}): ${b.says}`).join('\n');
  return {
    content: [{ type: 'text' as const, text: `Plan ${id} is shown to the person with Approve / Request changes buttons. Wait for their answer before voice, record or make.\n\n${title}\n${lines}` }],
    structuredContent: { id, title, brief, beats, questions },
  };
}));

function latestVideo(): string | undefined {
  for (const job of [...jobs.values()].reverse()) {
    const hit = [...new Set(job.log.join('\n').match(FILE_RE) ?? [])].find((f) => /\.mp4$/i.test(f) && !/[\\/]work[\\/]/.test(f) && existsSync(f));
    if (hit) return hit;
  }
}

server.registerTool('showhow_play', {
  title: 'Play a video in the chat',
  description: 'Shows a rendered video in the chat with a player, so the person can watch it right here. Call it when a video made in THIS conversation is done (after showhow_run make/render), or when the person asks to see a specific existing video. Never use it to answer a request for a new video with an old one: ask first. Without `path`, plays the latest video rendered by this server.',
  inputSchema: { path: z.string().optional().describe('The .mp4 in the workspace') },
  annotations: { readOnlyHint: true },
  _meta: { ui: { resourceUri: PLAYER_URI }, 'ui/resourceUri': PLAYER_URI },
}, guarded(async ({ path: p }) => {
  const abs = p ? inWorkspace(p) : latestVideo();
  if (!abs || !existsSync(abs)) return text(p ? `no video at ${p}` : 'no video rendered in this session yet: give the path of an .mp4 in the workspace', true);
  if (!/\.mp4$/i.test(abs)) return text('showhow_play plays .mp4 files', true);
  const size = statSync(abs).size;
  const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', abs], { encoding: 'utf8' });
  const duration = Number(probe.stdout?.trim()) || undefined;
  const rel = path.relative(WORKSPACE, abs);
  const name = path.basename(abs, '.mp4');
  const subtitle = [duration ? `${duration.toFixed(1)} s` : '', `${(size / 1e6).toFixed(1)} MB`].filter(Boolean).join(' · ');
  return {
    content: [{ type: 'text' as const, text: `Showing ${abs} in the chat (${subtitle}). The captions (.srt/.vtt), chapters and guide.md are in the same folder.` }],
    structuredContent: { path: rel, size, title: name, duration, subtitle },
  };
}));

server.registerTool('showhow_video_chunk', {
  title: 'Video bytes for the player',
  description: 'Used by the showhow player to load a video. Not for the model.',
  inputSchema: { path: z.string(), offset: z.number().int().min(0), length: z.number().int().min(1).max(4_000_000) },
  annotations: { readOnlyHint: true },
  _meta: { ui: { visibility: ['app'] } },
}, guarded(async ({ path: p, offset, length }) => {
  const abs = inWorkspace(p);
  if (!/\.mp4$/i.test(abs)) return text('only .mp4 files', true);
  const { openSync, readSync, closeSync } = await import('node:fs');
  const fd = openSync(abs, 'r');
  try {
    const buf = Buffer.alloc(length);
    const n = readSync(fd, buf, 0, length, offset);
    return { content: [{ type: 'text' as const, text: `${n} bytes at ${offset}` }], structuredContent: { data: buf.subarray(0, n).toString('base64'), bytes: n } };
  } finally {
    closeSync(fd);
  }
}));

const PREFACE = `# showhow in Claude Desktop

You are running showhow through its Desktop extension, not a terminal. Wherever the guide below says to run a \`showhow …\` command, use the tool instead:

| Guide says | Use |
|---|---|
| showhow login --profile <p> <url…> | showhow_login open, then finish when the person says they signed in |
| showhow probe <spec> [--after/--url] | showhow_probe (returns the ARIA tree and a screenshot) |
| showhow scene <spec> <step> | showhow_scene |
| showhow character <spec> | showhow_character |
| showhow voice / record / render / make <spec> | showhow_run (a job; follow it with showhow_job) |
| showhow key / key --status | showhow_setup (keys are set in Settings > Extensions > showhow) |
| showhow add … | not available here: write the scene's HTML with showhow_write_file |
| the brief questions and the voice | showhow_brief (stop and wait for their answers) |
| the brief and beat plan, for approval | showhow_plan (stop and wait for Approve / Request changes) |
| editing files, reading probe output | showhow_write_file, showhow_read_file, showhow_list_files |
| looking at a still, the poster, a video frame | showhow_view |

- Workspace: ${WORKSPACE}. Put each video's spec in its own folder, e.g. \`invite-teammate/invite-teammate.yaml\`; outputs land in \`showhow-output/\` next to it.
- Start with showhow_setup (it also downloads ffmpeg the first time).
- Every request is a new video. If the workspace already has a similar one (from another chat), say so in the brief and ask whether to start fresh or edit it; never just play the old one.
- The person cannot run terminal commands for you; anything needing their hands (signing in) goes through a tool that opens a window for them.
- When the video is done, look at it (showhow_view on the poster and a few frames), then call showhow_play so the person watches it right here in the chat, and give them the folder path. Use showhow_open only if they ask to open it on their computer.
- \`serve:\` in a spec starts a local demo server with a shell command; it needs that program (for example Node.js) installed on this computer.`;

await server.connect(new StdioServerTransport());
console.error(`showhow MCP server ready; workspace ${WORKSPACE}`);
