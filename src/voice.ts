import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CACHE_DIR } from './home.ts';
import { loadSpec, type Step, type Voice } from './spec.ts';
import { outputDir } from './paths.ts';

export interface Word {
  word: string;
  start: number;
  end: number;
}

export interface Line {
  step: string;
  file: string;
  duration: number;
  words: Word[];
}

const ELEVEN_DEFAULT_VOICE = 'XrExE9yKIg1WjnnlVkGX'; // Matilda: clear, informative
const SAY_DEFAULT_VOICE = 'Samantha'; // macOS say
// Eleven v3: the most natural, expressive model (and it reads audio tags like [laughs], [whispers]).
const ELEVEN_DEFAULT_MODEL = 'eleven_v3';

/**
 * One audio file per step, with word timings. Cached by the exact text and
 * voice, so editing one line re-generates one line and nothing else.
 */
const VOICE_CACHE = path.join(CACHE_DIR, 'voice');

export async function voice(file: string): Promise<Line[]> {
  const { spec } = loadSpec(file);
  const dir = path.join(outputDir(file), 'voice');
  mkdirSync(dir, { recursive: true });
  const spoken = spec.steps.filter((s) => s.say);
  const speakers = spoken.map((s) => speakerOf(spec.voice, s));

  const raw: Line[] = [];
  for (const [i, step] of spoken.entries()) {
    const speaker = speakers[i];
    const { provider, model, pronounce } = speaker;
    const text = speakable(step, speaker);
    const tuned = speaker.settings ? [speaker.settings] : [];
    const key = createHash('sha1')
      .update(JSON.stringify([provider, speaker.voice, model, speaker.language, text, ...tuned]))
      .digest('hex')
      .slice(0, 12);
    const base = path.join(dir, `${step.id}-${key}`);
    const meta = `${base}.json`;
    if (existsSync(meta)) {
      raw.push(JSON.parse(readFileSync(meta, 'utf8')));
      continue;
    }
    // Shared across specs (a translation's unchanged lines, a vertical cut of the same script): the
    // same line with the same neighbours (they shape the intonation) is the same audio. Paid once.
    // Another speaker's line is not context for this one: it would bend the voice towards a stranger's.
    const neighbour = (j: number) => {
      const other = speakers[j];
      return other && other.voice === speaker.voice ? speakable(spoken[j], other) : undefined;
    };
    const prev = neighbour(i - 1);
    const next = neighbour(i + 1);
    const sharedKey = createHash('sha1').update(JSON.stringify([provider, speaker.voice, model, speaker.language, text, prev, next, ...tuned])).digest('hex');
    const shared = path.join(VOICE_CACHE, sharedKey);
    if (existsSync(`${shared}.json`)) {
      const cached: Line = JSON.parse(readFileSync(`${shared}.json`, 'utf8'));
      const audio = `${base}${path.extname(cached.file)}`;
      copyFileSync(cached.file, audio);
      const line = { ...cached, step: step.id, file: audio };
      writeFileSync(meta, JSON.stringify(line, null, 2));
      raw.push(line);
      continue;
    }
    console.log(`voice: ${step.id} (${provider})`);
    const line =
      provider === 'elevenlabs'
        ? await eleven(speaker, step.id, text, base, prev, next)
        : provider === 'deepgram'
          ? await deepgram(speaker, step.id, text, base)
          : say(speaker, step.id, text, base);
    line.words = untag(unpronounce(line.words, pronounce));
    writeFileSync(meta, JSON.stringify(line, null, 2));
    mkdirSync(VOICE_CACHE, { recursive: true });
    const keep = `${shared}${path.extname(line.file)}`;
    copyFileSync(line.file, keep);
    writeFileSync(`${shared}.json`, JSON.stringify({ ...line, file: keep }, null, 2));
    raw.push(line);
  }
  const lines = raw.map((line, i) => paced(line, speakers[i].speed));
  writeFileSync(path.join(dir, 'lines.json'), JSON.stringify(lines, null, 2));
  const total = lines.reduce((n, l) => n + l.duration, 0);
  console.log(`voice: ${lines.length} lines, ${total.toFixed(1)}s of narration`);
  return lines;
}

/** Who says a step: its own `voice` over the spec's, with the defaults filled in. */
type Speaker = Omit<Voice, 'provider' | 'pronounce'> & { provider: NonNullable<Voice['provider']>; pronounce: [string, string][] };

export function speakerOf(base: Voice | undefined, step: Step): Speaker {
  // A step on another provider than the spec's takes none of its voice, model or settings: they name
  // another provider's things. Pace, language and pronunciations still carry over.
  const other = !!step.voice?.provider && step.voice.provider !== (base?.provider ?? 'elevenlabs');
  const { voice: _v, model: _m, settings: _s, ...shared } = base ?? {};
  const v = { ...(other ? shared : base), ...step.voice };
  // ElevenLabs unless the spec asks for the macOS voice (a local draft only: it sounds robotic).
  const provider = v.provider ?? 'elevenlabs';
  // The model actually used, in the cache key: a new default re-voices instead of reusing old audio.
  const model = provider === 'elevenlabs' ? v.model ?? ELEVEN_DEFAULT_MODEL : undefined;
  return { ...v, provider, model, pronounce: Object.entries({ ...base?.pronounce, ...step.voice?.pronounce }) };
}

/** The voice a speaker gets when it names none (Deepgram has no default: it must name one). */
export function defaultVoice(provider: Speaker['provider']): string | undefined {
  return provider === 'elevenlabs' ? ELEVEN_DEFAULT_VOICE : provider === 'say' ? SAY_DEFAULT_VOICE : undefined;
}

/** The line played faster or slower, pitch kept, its word timings with it. The original audio stays cached. */
function paced(line: Line, speed = 1): Line {
  if (speed === 1) return line;
  if (!(speed >= 0.5 && speed <= 2)) throw new Error(`voice speed ${speed}: use 0.5 to 2`);
  const { dir, name } = path.parse(line.file);
  const file = path.join(dir, `${name}-x${speed}.wav`);
  if (!existsSync(file)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', line.file, '-af', `atempo=${speed}`, file]);
  return { ...line, file, duration: probeDuration(file), words: line.words.map((w) => ({ ...w, start: w.start / speed, end: w.end / speed })) };
}

/** The line as the speaker reads it. [audio tags] direct Eleven v3's delivery; any other voice would read them aloud. */
function speakable(step: Step, { model, pronounce }: Speaker): string {
  return pronounce.reduce((t, [w, sp]) => t.split(w).join(sp), model === 'eleven_v3' ? step.say!.trim() : plainSay(step.say!));
}

export function readLines(file: string): Map<string, Line> {
  const p = path.join(outputDir(file), 'voice', 'lines.json');
  if (!existsSync(p)) throw new Error('no narration yet: run `showhow voice` first');
  const lines: Line[] = JSON.parse(readFileSync(p, 'utf8'));
  return new Map(lines.map((l) => [l.step, l]));
}

async function eleven({ voice = ELEVEN_DEFAULT_VOICE, model, language, settings }: Speaker, step: string, text: string, base: string, prev?: string, next?: string): Promise<Line> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error('no ElevenLabs key: run `showhow key` in your own terminal (or `voice: { provider: say }` for a rough local draft)');
  const v3 = model === 'eleven_v3';
  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${voice}/with-timestamps?output_format=mp3_44100_128`,
    {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({
        text,
        model_id: model,
        language_code: language,
        // Neighbouring lines keep the intonation continuous across steps (older models; v3 doesn't take them).
        ...(v3 ? {} : { previous_text: prev, next_text: next }),
        // v3's stability is one of 0 (creative), 0.5 (natural), 1 (robust); the rest are earlier models' knobs.
        voice_settings: { ...(v3 ? { stability: 0.5 } : { stability: 0.5, similarity_boost: 0.75, style: 0.15, use_speaker_boost: true }), ...settings },
      }),
    },
  );
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = (await res.json()) as {
    audio_base64: string;
    alignment: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };
  };
  const out = `${base}.mp3`;
  writeFileSync(out, Buffer.from(body.audio_base64, 'base64'));
  const a = body.alignment;
  return { step, file: out, duration: probeDuration(out), words: wordsFromChars(a.characters, a.character_start_times_seconds, a.character_end_times_seconds) };
}

/** macOS fallback: no timings come back, so words are spread by length. */
function say({ voice = SAY_DEFAULT_VOICE }: Speaker, step: string, text: string, base: string): Line {
  const aiff = `${base}.aiff`;
  const out = `${base}.wav`;
  execFileSync('say', ['-v', voice, '-o', aiff, text]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', aiff, '-ar', '44100', out]);
  const duration = probeDuration(out);
  return { step, file: out, duration, words: spread(text, 0, duration) };
}

/**
 * Deepgram Aura, for a line in the voice a product really uses on its calls (`voice` is the model,
 * e.g. aura-2-celeste-es). The key comes from DEEPGRAM_API_KEY. No timings come back: the words are
 * spread by length over the speech, between the silence at each end.
 */
async function deepgram({ voice }: Speaker, step: string, text: string, base: string): Promise<Line> {
  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) throw new Error('no Deepgram key: set DEEPGRAM_API_KEY for a `provider: deepgram` voice');
  if (!voice) throw new Error(`voice for step ${step}: a Deepgram model name, e.g. aura-2-celeste-es`);
  const res = await fetch(`https://api.deepgram.com/v1/speak?model=${encodeURIComponent(voice)}&encoding=linear16&sample_rate=44100&container=wav`, {
    method: 'POST',
    headers: { Authorization: `Token ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(`Deepgram ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const out = `${base}.wav`;
  writeFileSync(out, Buffer.from(await res.arrayBuffer()));
  const duration = probeDuration(out);
  const [from, to] = speechBounds(out, duration);
  return { step, file: out, duration, words: spread(text, from, to) };
}

/** Where speech starts and ends, from ffmpeg's silence detection; the whole file if it finds none. */
function speechBounds(file: string, duration: number): [number, number] {
  const log = spawnSync('ffmpeg', ['-i', file, '-af', 'silencedetect=noise=-40dB:d=0.15', '-f', 'null', '-'], { encoding: 'utf8' }).stderr ?? '';
  const starts = [...log.matchAll(/silence_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  const from = starts[0] !== undefined && starts[0] < 0.05 && ends[0] !== undefined ? ends[0] : 0;
  const last = starts.at(-1);
  // Newer ffmpeg closes a silence that runs to the end of the file with a silence_end at the duration: that is still trailing silence.
  const closed = ends.length >= starts.length && ends.at(-1)! > last! && duration - ends.at(-1)! > 0.05;
  const to = last !== undefined && last > from && duration - last < 1.5 && !closed ? last : duration;
  return [from, to];
}

/** Words spread over [from, to] by their length: for voices that return no timings. */
function spread(text: string, from: number, to: number): Word[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  const chars = tokens.reduce((n, w) => n + w.length + 1, 0);
  let t = from;
  return tokens.map((word) => {
    const d = ((word.length + 1) / chars) * (to - from);
    const w = { word, start: t, end: t + d };
    t += d;
    return w;
  });
}

/** Folds spoken runs ("api dot example dot com") back into the written word, keeping its timing. */
function unpronounce(words: Word[], pronounce: [string, string][]): Word[] {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  let out = words;
  for (const [written, spoken] of pronounce) {
    const target = spoken.split(/\s+/).map(norm).filter(Boolean);
    const next: Word[] = [];
    for (let i = 0; i < out.length; i++) {
      const run = out.slice(i, i + target.length);
      if (run.length === target.length && run.every((w, j) => norm(w.word) === target[j])) {
        const trail = run[run.length - 1].word.match(/[^\p{L}\p{N}]+$/u)?.[0] ?? '';
        next.push({ word: written + trail, start: run[0].start, end: run[run.length - 1].end });
        i += target.length - 1;
      } else next.push(out[i]);
    }
    out = next;
  }
  return out;
}

function wordsFromChars(chars: string[], starts: number[], ends: number[]): Word[] {
  const words: Word[] = [];
  let cur: Word | null = null;
  chars.forEach((c, i) => {
    if (/\s/.test(c)) {
      if (cur) words.push(cur);
      cur = null;
    } else if (!cur) cur = { word: c, start: starts[i], end: ends[i] };
    else {
      cur.word += c;
      cur.end = ends[i];
    }
  });
  if (cur) words.push(cur);
  return words;
}

export function probeDuration(file: string): number {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  return Number(out.toString().trim());
}

/** When `word` is first spoken in the line (case and punctuation ignored). */
export function wordTime(line: Line | undefined, word: string): number | undefined {
  if (!line) return undefined;
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const target = word.split(/\s+/).map(norm);
  for (let i = 0; i + target.length <= line.words.length; i++) {
    if (target.every((w, j) => norm(line.words[i + j].word) === w)) return line.words[i].start;
  }
  return undefined;
}

/** Eleven v3 audio tags ([excited], [speaking softly]) shape the delivery; they aren't words to caption. */
function untag(words: Line['words']): Line['words'] {
  let inside = false;
  return words.filter((w) => {
    const open = w.word.startsWith('[');
    if (open) inside = true;
    const keep = !inside;
    if (w.word.includes(']')) inside = false;
    return keep;
  });
}

/** The narration as text, without audio tags: for the guide. */
export const plainSay = (s: string) => s.replace(/\[[^\]]*\]\s*/g, '').trim();
