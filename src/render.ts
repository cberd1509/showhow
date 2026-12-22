import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { CACHE_DIR } from './home.ts';
import { loadSpec, type Spec } from './spec.ts';
import { outputDir, outputName } from './paths.ts';
import { GEOMETRY } from './format.ts';
import { checkScene, openStage, stageDrawer, stageIssues, type StageIssues } from './stage.ts';
import { plainSay, readLines } from './voice.ts';
import { Timeline, captionsOf, type Placed } from './timeline.ts';
import type { Capture } from './record.ts';

const FPS = 30;
const ASSETS = path.resolve(import.meta.dirname, '..', 'assets');
// Shared across tutorials: the same prompt and length is the same track.
const MUSIC_CACHE = path.join(CACHE_DIR, 'music');

export async function render(file: string, opts: { compress?: boolean } = {}) {
  const { spec, dir } = loadSpec(file);
  const lines = readLines(file);
  const out = outputDir(file);
  const cap: Capture = JSON.parse(readFileSync(path.join(out, 'capture', 'capture.json'), 'utf8'));
  const tl = new Timeline(spec, cap, lines, dir);
  const total = Math.ceil(tl.duration * FPS);
  console.log(`render: ${tl.duration.toFixed(1)}s, ${total} frames`);

  const geo = GEOMETRY[spec.format ?? 'landscape'];
  const { browser, page } = await openStage(spec, dir, geo, {
    ...cap.viewport, title: spec.badge ?? (spec.style === 'trailer' ? '' : spec.title),
    liftDir: `file://${path.join(out, 'capture', 'lifts')}`,
  });

  const still = new Timeline(spec, cap, lines, dir);
  // The poster: the intro card fully settled, beside the key moment.
  const first = tl.steps.find((p) => p.step.card);
  const keyStep = spec.poster?.image ?? (first?.step.card?.image || undefined) ?? tl.steps.find((p) => p.n)?.step.id;
  const { image: _, ...posterText } = stripUndefined(spec.poster ?? {});
  const poster = { ...(first ? still.cardState(first, 12, 1) : { title: spec.title, start: 1 }), ...posterText, ...tl.shot(keyStep), age: 12, alpha: 1, bullets: [] };

  // Before spending minutes on frames: every card, chip and the poster,
  // settled, must lay out cleanly.
  const cams = new Timeline(spec, cap, lines, dir);
  let camFrame = 1, camState = cams.state(0);
  const cameraAt = (t: number) => {
    for (const n = Math.round(t * FPS); camFrame <= n; camFrame++) camState = cams.state(camFrame / FPS);
    return camState;
  };
  // The corner character standing in its corner at t (not mid-entrance or mid-exit), for the checks.
  const atRest = (p: Placed, t: number) => {
    const c = still.characterState(still.steps[tl.steps.indexOf(p)], t);
    return { ...c, age: Math.min(Math.max(c.age, 1.4), Math.max(1.4, c.duration - 1.3)), alpha: 1 };
  };
  const rest = { camera: { scale: 1, cx: cap.viewport.width / 2, cy: cap.viewport.height / 2 }, t: 4 };
  const layouts: [string, object][] = [
    ...tl.steps.filter((p) => p.step.card).map((p): [string, object] => [`card "${p.step.id}"`, { ...rest, card: still.cardState(p, 12, 1) }]),
    ...tl.steps.filter((p) => p.n).map((p): [string, object] => [`step "${p.step.id}"`, { ...rest, chip: { n: p.n, title: p.step.title, alpha: 1 } }]),
    // The corner character with its step's ring, settled, under the camera the video really has then
    // (the camera is a spring: a timeline of its own is stepped frame by frame, as the render does).
    ...tl.steps.filter((p) => tl.hasCharacter(p) && !p.step.card && !p.step.scene).map((p): [string, object] => {
      const st = cameraAt(Math.max(p.start, p.end - 0.4));
      return [`character on "${p.step.id}"`, { ...rest, camera: st.camera, ring: st.ring, character: st.character }];
    }),
    // A host over a card: off its text and its screenshot.
    ...tl.steps.filter((p) => p.step.card && tl.hasCharacter(p)).map((p): [string, object] => [`character on card "${p.step.id}"`, { ...rest, card: still.cardState(p, 12, 1), character: atRest(p, p.end - 0.4) }]),
    ['poster', { ...rest, card: poster }],
  ];
  const problems: string[] = [];
  const report = (what: string, { errors, warnings }: StageIssues) => {
    for (const issue of errors) problems.push(`${what}: ${issue}`);
    for (const [kind, list] of Object.entries(warnings)) for (const w of list) console.warn(`render: ${kind}: ${what}: ${w}`);
  };
  for (const [what, state] of layouts) report(what, await stageIssues(page, state));
  // Scenes, settled just before they end; and where one freezes: a warning, not a failure (an end card may hold on purpose).
  const scenes = tl.steps.filter((p) => p.step.scene);
  for (const p of scenes) {
    const len = p.end - p.start;
    const settled = Math.max(0, len - 0.2);
    // A host over the scene is checked with it settled; its motion would hide a frozen scene, so not before.
    const host = tl.hasCharacter(p) ? { character: atRest(p, p.start + settled) } : {};
    report(`scene "${p.step.id}"`, await checkScene(page, (t) => ({ ...rest, scene: still.sceneState(p, t, 1) }), len, spec.style, { safe: geo.safe, settled, extra: host }));
  }
  if (problems.length) {
    await browser.close();
    throw new Error(`layout check failed — shorten the text or change the card:\n  ${problems.join('\n  ')}`);
  }
  console.log(`render: layout check passed (${layouts.length + scenes.length} cards, chips and poster)`);

  // Sounds a scene schedules land at its time in the video.
  for (const p of tl.steps.filter((x) => x.step.scene)) {
    const cues = (await page.evaluate((s) => (window as any).sceneSounds(s), still.sceneState(p, 0, 0))) as { t: number; name: string; volume?: number }[];
    for (const c of cues) {
      const file = /[./]/.test(c.name) ? path.resolve(dir, c.name) : path.join(ASSETS, 'sfx', `${c.name}.ogg`);
      if (!existsSync(file)) throw new Error(`scene "${p.step.id}": no sound "${c.name}" (built in: ${readdirSync(path.join(ASSETS, 'sfx')).map((f) => f.replace('.ogg', '')).join(', ')})`);
      if (c.t < p.end - p.start) tl.sounds.push({ kind: 'sfx', t: p.start + Math.max(0, c.t), file, volume: c.volume });
    }
  }

  const silent = path.join(out, 'work', 'video.mp4');
  mkdirSync(path.dirname(silent), { recursive: true });
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', silent], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise<void>((res, rej) => ff.on('close', (code) => (code ? rej(new Error(`ffmpeg exited ${code}`)) : res())));

  const started = Date.now();
  const drawFrame = stageDrawer(page);
  for (let n = 0; n < total; n++) {
    await drawFrame(tl.state(n / FPS));
    const jpg = await page.screenshot({ type: 'jpeg', quality: 95 });
    if (!ff.stdin.write(jpg)) await new Promise((r) => ff.stdin.once('drain', r));
    if (n % (FPS * 10) === 0 && n) console.log(`render: ${(n / FPS).toFixed(0)}s (${((Date.now() - started) / n).toFixed(0)} ms/frame)`);
  }
  ff.stdin.end();
  await done;

  // Stills for the guide and the poster, from the same stage, camera at rest.
  const guideDir = path.join(out, 'guide');
  rmSync(guideDir, { recursive: true, force: true });
  mkdirSync(guideDir, { recursive: true });
  const shots: Record<string, string> = {};
  for (const p of tl.steps.filter((x) => x.n)) {
    const target = cap.events.find((e) => e.type === 'target' && e.step === p.step.id);
    const t = target && 't' in target ? tl.out(target.t + 0.6) : p.end - 0.3;
    const s = still.state(Math.min(t, p.end - 0.05), { stillCamera: true });
    s.caption = undefined;
    s.chip = undefined;
    s.ripple = undefined;
    if (target && target.type === 'target') s.ring = { ...target.box, alpha: 1, label: target.label };
    await page.evaluate((st) => (window as any).draw(st), s);
    const shot = path.join(guideDir, `${String(p.n).padStart(2, '0')}-${p.step.id}.png`);
    await page.locator('#window').screenshot({ path: shot });
    shots[p.step.id] = shot;
  }  // Scenes go into the guide as they look when settled.
  for (const p of tl.steps.filter((x) => x.step.scene)) {
    await page.evaluate((st) => (window as any).draw(st), { camera: { scale: 1, cx: cap.viewport.width / 2, cy: cap.viewport.height / 2 }, t: 4, scene: still.sceneState(p, Math.max(0, p.end - p.start - 0.2), 1) });
    const shot = path.join(guideDir, `scene-${p.step.id}.png`);
    await page.screenshot({ path: shot });
    shots[p.step.id] = shot;
  }

  await page.evaluate((s) => (window as any).draw(s), { camera: { scale: 1, cx: 0, cy: 0 }, card: poster, t: 4 });
  await page.screenshot({ path: path.join(out, 'poster.jpg'), type: 'jpeg', quality: 92 });
  await browser.close();

  const name = outputName(file, spec.output?.name);
  // Older renders named everything tutorial.*: don't leave those next to the new files.
  if (name !== 'tutorial') for (const ext of ['mp4', 'srt', 'vtt']) rmSync(path.join(out, `tutorial.${ext}`), { force: true });
  const video = path.join(out, `${name}.mp4`);
  await mixAudio(spec, tl, silent, video, out);
  writeCaptions(tl, lines, out, name);
  embedChapters(tl, video);
  const setting = spec.output?.compress;
  if (opts.compress ?? setting !== false) compress(video, path.join(out, 'work', 'master.mp4'), typeof setting === 'number' ? setting : 20);
  writeGuide(spec, tl, shots, out, name);
  console.log(`render: done in ${((Date.now() - started) / 1000).toFixed(0)}s\n  ${video}\n  ${path.join(out, `${name}.srt`)}\n  ${path.join(out, 'guide.md')}`);
}

async function mixAudio(spec: Spec, tl: Timeline, silent: string, video: string, out: string) {
  const inputs: string[] = ['-i', silent];
  const parts: string[] = [];
  const voice: string[] = [];
  const sfx: string[] = [];
  let i = 1;
  const add = (file: string, t: number, volume: number, into: string[], after = '') => {
    inputs.push('-i', file);
    const ms = Math.max(0, Math.round(t * 1000));
    parts.push(`[${i}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${volume}${after},adelay=${ms}|${ms}[a${i}]`);
    into.push(`[a${i}]`);
    i++;
  };
  const gains = await levelGains(tl.sounds.flatMap((s) => (s.kind === 'voice' ? [s.file!] : [])));
  for (const s of tl.sounds) {
    if (s.kind === 'voice') add(s.file!, s.t, gains.get(s.file!)!, voice, ',alimiter=limit=0.89:level=false');
    else if (s.kind === 'click') add(path.join(ASSETS, 'click.ogg'), s.t, 0.35, sfx);
    else if (s.kind === 'sfx') add(s.file!, s.t, s.volume ?? 0.3, sfx);
    else add(path.join(ASSETS, `keypress-00${1 + Math.floor(Math.random() * 4)}.wav`), s.t, 0.12, sfx);
  }
  const bus = (labels: string[], name: string) =>
    parts.push(labels.length > 1 ? `${labels.join('')}amix=inputs=${labels.length}:normalize=0:dropout_transition=0[${name}]` : `${labels[0]}anull[${name}]`);

  const final: string[] = [];
  if (voice.length) bus(voice, 'voice');
  if (sfx.length) {
    bus(sfx, 'sfx');
    final.push('[sfx]');
  }
  const music = await musicFile(spec, tl.duration, out);
  if (music) {
    const d = tl.duration.toFixed(3);
    inputs.push('-stream_loop', '-1', '-i', music);
    // A bed, not a soundtrack: fades at both ends, and dips while anyone speaks.
    parts.push(`[${i}:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${d},volume=${spec.music?.volume ?? 0.22},afade=t=in:d=1.2,afade=t=out:st=${Math.max(0, tl.duration - 2.5).toFixed(3)}:d=2.5[bed]`);
    if (voice.length) {
      parts.push('[voice]asplit=2[vo][key]');
      parts.push(`[bed][key]sidechaincompress=threshold=0.015:ratio=${spec.music?.duck ?? 8}:attack=40:release=600:makeup=1[ducked]`);
      final.push('[vo]', '[ducked]');
    } else final.push('[bed]');
    i++;
  } else if (voice.length) final.push('[voice]');

  if (!final.length) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', silent, '-c', 'copy', video]);
    return;
  }
  parts.push(`${final.join('')}amix=inputs=${final.length}:normalize=0:dropout_transition=0[premix]`);

  // Two-pass loudness: measure, then one linear gain to -16 LUFS (voice-led
  // web video), true peak under -1.5 dB. Linear keeps the ducking intact.
  const target = 'I=-16:TP=-1.5:LRA=11';
  const script = path.join(path.dirname(silent), 'mix.txt');
  writeFileSync(script, [...parts, `[premix]loudnorm=${target}:print_format=json[mix]`].join(';\n'));
  const pass1 = spawnSync('ffmpeg', ['-y', '-hide_banner', ...inputs, '-/filter_complex', script, '-map', '[mix]', '-t', tl.duration.toFixed(3), '-f', 'null', '-'], { encoding: 'utf8' });
  // ffmpeg 7.0 added `-/filter_complex <file>`; 8.0 removed the old `-filter_complex_script`.
  if (pass1.status !== 0) throw new Error(`ffmpeg loudness pass failed (ffmpeg 7.0 or newer is needed): ${pass1.error?.message ?? pass1.stderr.trim().split('\n').slice(-3).join(' ')}`);
  const m = JSON.parse(pass1.stderr.slice(pass1.stderr.lastIndexOf('{'), pass1.stderr.lastIndexOf('}') + 1));
  const measured = `measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  writeFileSync(script, [...parts, `[premix]loudnorm=${target}:${measured},aresample=48000[mix]`].join(';\n'));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-/filter_complex', script, '-map', '0:v', '-map', '[mix]',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-t', tl.duration.toFixed(3), video]);
}

/**
 * The music bed: a file, or ElevenLabs Music from a prompt. Generated a few
 * seconds long in 10s steps and cached by prompt, so re-renders and small
 * timing changes reuse it; shorter-than-video tracks loop.
 */
async function musicFile(spec: Spec, duration: number, out: string): Promise<string | undefined> {
  const m = spec.music;
  if (!m) return undefined;
  if (m.file) return path.resolve(path.dirname(path.dirname(out)), m.file); // relative to the spec
  if (!m.prompt) return undefined;
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) {
    console.warn('render: music.prompt needs ELEVENLABS_API_KEY; rendering without music');
    return undefined;
  }
  const length = Math.min(600, Math.ceil((duration + 3) / 10) * 10);
  const hash = createHash('sha1').update(m.prompt).digest('hex').slice(0, 12);
  mkdirSync(MUSIC_CACHE, { recursive: true });
  // Any track already made from this prompt that is long enough: one prompt,
  // one song, so every video in a series (and every language) shares it.
  const cached = readdirSync(MUSIC_CACHE)
    .map((f) => f.match(new RegExp(`^${hash}-(\\d+)s\\.mp3$`)))
    .filter((x): x is RegExpMatchArray => !!x && Number(x[1]) >= length)
    .sort((a, b) => Number(a[1]) - Number(b[1]))[0];
  if (cached) return path.join(MUSIC_CACHE, cached[0]);
  const file = path.join(MUSIC_CACHE, `${hash}-${length}s.mp3`);
  // A shorter track from the same prompt is extended rather than paid for
  // again: repeats joined with a long crossfade, so there is no seam.
  const shorter = readdirSync(MUSIC_CACHE)
    .map((f) => f.match(new RegExp(`^${hash}-(\\d+)s\\.mp3$`)))
    .filter((x): x is RegExpMatchArray => !!x && Number(x[1]) >= 60)
    .sort((a, b) => Number(b[1]) - Number(a[1]))[0];
  if (shorter) {
    const src = path.join(MUSIC_CACHE, shorter[0]);
    const fade = 6;
    const copies = Math.ceil((length - fade) / (Number(shorter[1]) - fade));
    const ins = Array.from({ length: copies }, () => ['-i', src]).flat();
    let graph = '[0:a]anull[m0]';
    for (let k = 1; k < copies; k++) graph += `;[m${k - 1}][${k}:a]acrossfade=d=${fade}:c1=tri:c2=tri[m${k}]`;
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...ins, '-filter_complex', graph, '-map', `[m${copies - 1}]`, '-t', String(length), '-b:a', '160k', file]);
    console.log(`render: extended the ${shorter[1]}s track to ${length}s (no new composition)`);
    return file;
  }
  console.log(`render: composing ${length}s of music`);
  const res = await fetch('https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128', {
    method: 'POST',
    headers: { 'xi-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: m.prompt, music_length_ms: length * 1000, force_instrumental: true }),
  });
  if (!res.ok) throw new Error(`ElevenLabs music ${res.status}: ${(await res.text()).slice(0, 300)}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

/**
 * A web-sized copy: x264 at the given CRF, slow preset (UI video is mostly
 * still, which x264 compresses very well), 128k audio, chapters kept. The
 * master moves to work/; if the copy is not smaller, the master stays.
 */
function compress(video: string, master: string, crf: number) {
  const small = video.replace(/\.mp4$/, '.small.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', video, '-map', '0:v', '-map', '0:a', '-map_metadata', '0', '-map_chapters', '0',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', small]);
  const before = statSync(video).size;
  const after = statSync(small).size;
  if (after >= before) {
    rmSync(small);
    console.log('render: compression saved nothing; keeping the master');
    return;
  }
  renameSync(video, master);
  renameSync(small, video);
  const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
  console.log(`render: compressed ${mb(before)} → ${mb(after)} (CRF ${crf}); master in ${path.relative(path.dirname(path.dirname(master)), master)}`);
}

/** Chapters inside the MP4 itself: QuickTime, VLC, IINA and most players show them (YouTube does not). */
function embedChapters(tl: Timeline, video: string) {
  const meta = [';FFMETADATA1', ...tl.chapters().map((c) => `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${Math.round(c.start * 1000)}\nEND=${Math.round(c.end * 1000)}\ntitle=${c.title.replace(/[=;#\\\n]/g, (m) => `\\${m}`)}`)].join('\n');
  const metaFile = `${video}.chapters.txt`;
  const tmp = video.replace(/\.mp4$/, '.tmp.mp4');
  writeFileSync(metaFile, meta + '\n');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', video, '-i', metaFile, '-map', '0', '-map_metadata', '1', '-map_chapters', '1', '-c', 'copy', '-movflags', '+faststart', tmp]);
  renameSync(tmp, video);
  rmSync(metaFile);
}

const stripUndefined = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

function writeCaptions(tl: Timeline, lines: ReturnType<typeof readLines>, out: string, name: string) {
  const groups = captionsOf(tl, lines);
  const stamp = (t: number, sep: string) => {
    const ms = Math.round(t * 1000);
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(ms % 1000).padStart(3, '0')}`;
  };
  writeFileSync(path.join(out, `${name}.srt`), groups.map((g, i) => `${i + 1}\n${stamp(g.t0, ',')} --> ${stamp(g.t1, ',')}\n${g.text}\n`).join('\n'));
  writeFileSync(path.join(out, `${name}.vtt`), `WEBVTT\n\n${groups.map((g) => `${stamp(g.t0, '.')} --> ${stamp(g.t1, '.')}\n${g.text}\n`).join('\n')}`);
  // YouTube reads chapters from the description, under its rules; players
  // that read WebVTT chapter tracks get the full list.
  const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const yt = tl.chapters({ youtube: true });
  writeFileSync(path.join(out, 'chapters.txt'), yt.map((c) => `${mmss(c.start)} ${c.title}`).join('\n') + '\n');
  if (yt.length < 3) console.warn(`render: ${yt.length} chapter(s) — YouTube needs at least 3 of 10s or more to show them`);
  const all = tl.chapters();
  writeFileSync(path.join(out, 'chapters.vtt'), `WEBVTT\n\n${all.map((c, i) => `${i + 1}\n${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.title}\n`).join('\n')}`);
}

function writeGuide(spec: ReturnType<typeof loadSpec>['spec'], tl: Timeline, shots: Record<string, string>, out: string, name: string) {
  const md = [`# ${spec.title}`, ''];
  const intro = tl.steps[0]?.step.card;
  if (intro?.subtitle) md.push(intro.subtitle, '');
  if (tl.steps[0]?.step.guide) md.push(tl.steps[0].step.guide.trim(), '');
  md.push(`![Video](${name}.mp4)`, '');
  const grouped = tl.steps.some((p) => p.step.chapter);
  let chapter: string | undefined;
  for (const p of tl.steps.slice(1)) {
    const step = p.step;
    // Chapters become sections, so a long guide reads as one.
    if (grouped && step.chapter && step.chapter !== chapter) {
      chapter = step.chapter;
      md.push(`## ${chapter}`, '');
    }
    const h = grouped ? '###' : '##';
    if (p.n) {
      md.push(`${h} ${p.n}. ${step.title}`, '');
      if (step.say) md.push(plainSay(step.say), '');
      const shot = shots[step.id];
      if (shot) md.push(`![${step.title}](${path.relative(out, shot)})`, '');
    } else if (step.scene) {
      if (step.title) md.push(`${h} ${step.title}`, '');
      if (step.say) md.push(plainSay(step.say), '');
      const shot = shots[step.id];
      if (shot) md.push(`![${step.title ?? step.id}](${path.relative(out, shot)})`, '');
    } else if (step.card && step.card.style !== 'chapter') {
      md.push(`${h} ${step.card.title}`, '');
      if (step.card.subtitle) md.push(step.card.subtitle, '');
      (step.card.bullets ?? []).forEach((b, i) => md.push(`${(step.card!.start ?? 1) + i}. ${b}`));
      if (step.card.bullets?.length) md.push('');
      if (step.say && !step.guide) md.push(plainSay(step.say), '');
    }
    if (step.guide) md.push(step.guide.trim(), '');
  }
  if (spec.facts?.length) {
    md.push('---', '', '<details><summary>Sources</summary>', '');
    for (const f of spec.facts) md.push(`- ${f.text} — *${f.source}*`);
    md.push('', '</details>', '');
  }
  writeFileSync(path.join(out, 'guide.md'), md.join('\n'));
}

/**
 * The gain that brings one voice line to the narration's level. Voices from different providers and
 * models (Eleven v3, Flash, Deepgram) come out several dB apart, so a dialogue would jump in volume
 * between speakers; the final loudnorm only sets the level of the whole mix. Matched on mean volume,
 * at most +15 dB so a near-silent file is not blown up; a limiter after it catches the peaks.
 */
const LINE_LEVEL = -15;
async function levelGains(files: string[]): Promise<Map<string, number>> {
  const unique = [...new Set(files)];
  const gains = await Promise.all(unique.map(levelGain));
  return new Map(unique.map((f, i) => [f, gains[i]]));
}
function levelGain(file: string): Promise<number> {
  return new Promise((resolve) => {
    let log = '';
    const ff = spawn('ffmpeg', ['-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-']);
    ff.stderr.on('data', (d) => (log += d));
    const done = () => {
      const mean = Number(log.match(/mean_volume: (-?[\d.]+) dB/)?.[1]);
      const db = Number.isFinite(mean) ? Math.min(15, LINE_LEVEL - mean) : 0;
      resolve(Number((10 ** (db / 20)).toFixed(3)));
    };
    ff.on('close', done);
    ff.on('error', done);
  });
}
