import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TRANSITION_SECONDS, transitionOf, type Action, type HighlightStyle, type Spec, type Step, type TransitionDir, type TransitionType } from './spec.ts';
import { GEOMETRY } from './format.ts';
import { blockPage, reactPage } from './bundle.ts';
import type { Capture } from './record.ts';
import type { Box, Event } from './runner.ts';
import { defaultVoice, speakerOf, type Line } from './voice.ts';

/**
 * Maps the recording onto the video. Capture time is the wall clock of the
 * recording; output time skips the cuts (page loads). Every visual decision
 * is a function of output time, so any frame can be drawn in any order —
 * except the camera, which is a spring and is advanced frame by frame.
 */

const FADE = 0.35;
/** After a match lands, at most this long for the scene's own element to come in under the box. */
const MATCH_TAIL = 1;
const SCENES = path.resolve(import.meta.dirname, '..', 'scenes');
const CAMERA_OMEGA = 6.5;
const MAX_ZOOM = 1.6;

type Cam = { scale: number; cx: number; cy: number };
// The event of a type; works for shapes shared by several types (step-start | step-end).
type Ev<T extends Event['type']> = Event extends infer E ? (E extends { type: infer K } ? (T extends K ? E & { type: T } : never) : never) : never;

export interface DrawState {
  frame?: string;
  fadeFrom?: string;
  fadeAlpha?: number;
  /** The outgoing frame's own camera, so a dissolve doesn't reframe the old page. */
  fadeCamera?: Cam;
  camera: Cam;
  cursor?: { x: number; y: number; down: boolean };
  ripple?: { x: number; y: number; p: number };
  /** The highlight: a ring, or (a highlight's `style`) a hand-drawn callout drawn on from its cue, `age` s ago. */
  ring?: Box & { alpha: number; label?: string; style?: HighlightStyle; color?: string; age?: number; seed?: number };
  chip?: { n: number; title: string; alpha: number };
  caption?: string;
  card?: CardState;
  scene?: { src: string; age: number; duration: number; alpha: number; data?: unknown; words: { word: string; start: number; end: number }[]; base: string; key?: string; backdrop?: StageBackdrop };
  /**
   * The corner character: one per run of steps that have it (recorded steps that ask for it, or under
   * the spec's `host` every step but the exceptions). `listens`: while another voice speaks, run time.
   */
  character?: { key: string; age: number; alpha: number; corner: 'br' | 'bl'; duration: number; moods: { t: number; mood: string }[]; words: { word: string; start: number; end: number }[]; points: { t: number; dur: number }[]; listens: { t: number; dur: number }[] };
  /** Output time, for anything that just flows (the aurora). */
  t?: number;
  /**
   * A step coming in over the one before (push, zoom, wipe, match, or a dissolve between two full-frame
   * steps): this state is the incoming one; `from` is the outgoing one, drawn first and laid under or
   * beside it as a picture. `p` is how far along (0–1). The stage eases it.
   */
  transition?: TransitionState;
}

export interface TransitionState {
  /** The boundary, for caching what does not change across its frames. */
  key: string;
  type: Exclude<TransitionType, 'cut'>;
  dir?: TransitionDir;
  /** 0–1 across the transition; a match goes on past 1 (up to 1 + tail) while its box hands over to the element. */
  p: number;
  tail?: number;
  from: DrawState;
  /** match: the element's selector in each scene, and the incoming scene settled, where its box is measured (where the morph lands). */
  match?: { from: string; to: string; toScene: NonNullable<DrawState['scene']> };
}

export type CardState = Omit<NonNullable<Step['card']>, 'image'> & {
  alpha: number;
  /** The step's narration, word by word (seconds from the step's start). */
  words?: { word: string; start: number; end: number }[];
  start: number;
  age: number;
  number?: number;
  image?: string;
  ring?: Box;
  backdrop?: StageBackdrop;
};

/** A built-in backdrop's name, a shader file (its path, for caching, and its source), or a page. */
export type StageBackdrop = string | { name: string; src: string } | { url: string };

type PageSource = { html?: string; react?: string; props?: unknown; export?: string; hyperframes?: string; vars?: Record<string, unknown> };

/** A full-frame page (scene or backdrop): a React component, a HyperFrames block, or an HTML file (`showhow:name` is a built-in scene). */
function pageUrl(src: PageSource, specDir: string): string | undefined {
  if (src.react) return reactPage(path.resolve(specDir, src.react), src.props, src.export);
  if (src.hyperframes) return blockPage(path.resolve(specDir, src.hyperframes), src.vars);
  if (!src.html) return undefined;
  return pathToFileURL(src.html.startsWith('showhow:') ? path.join(SCENES, `${src.html.slice(8)}.html`) : path.resolve(specDir, src.html)).href;
}

/** The page a scene step shows. */
export function scenePage(sc: NonNullable<Step['scene']>, specDir: string): string {
  const url = pageUrl(sc, specDir);
  if (!url) throw new Error('a scene needs html, react or hyperframes');
  return url;
}

/** The step's backdrop, else the theme's, else the aurora; a shader file is read for the stage. */
export function resolveBackdrop(spec: Spec, step: Step, specDir: string): StageBackdrop {
  const b = step.backdrop ?? spec.theme?.backdrop ?? 'aurora';
  if (typeof b === 'string') return b;
  if ('shader' in b) {
    const file = path.resolve(specDir, b.shader);
    return { name: file, src: readFileSync(file, 'utf8') };
  }
  return { url: pageUrl(b, specDir)! };
}

export interface Chapter {
  title: string;
  start: number;
  end: number;
}

export interface Placed {
  step: Step;
  start: number;
  end: number;
  capStart: number;
  capEnd: number;
  n?: number;
}

type CharacterRun = Omit<NonNullable<DrawState['character']>, 'age' | 'alpha'> & { first: Placed; last: Placed };

export class Timeline {
  readonly duration: number;
  readonly steps: Placed[] = [];
  readonly sounds: { kind: 'voice' | 'click' | 'key' | 'sfx'; t: number; file?: string; volume?: number }[] = [];
  private segments: { c0: number; c1: number; o0: number }[] = [];
  private frames: Capture['frames'];
  private W: number;
  private H: number;
  private captions: { t0: number; t1: number; text: string }[] = [];
  private cam: Cam;
  private vel = { scale: 0, cx: 0, cy: 0 };
  private camT = 0;
  private camStep?: Placed;
  private fadeCam?: Cam;
  /** The outgoing state of each transition, taken once as it starts. */
  private outgoing = new Map<Placed, DrawState>();

  private spec: Spec;
  private cap: Capture;
  private specDir: string;
  private trailer: boolean;
  /** The page area the window shows at scale 1 (the window covers the page; a portrait one crops it). */
  private vis: { w: number; h: number };
  private lines: Map<string, Line>;
  private runs = new Map<Placed, CharacterRun>();

  constructor(spec: Spec, cap: Capture, lines: Map<string, Line>, specDir = '.') {
    this.spec = spec;
    this.cap = cap;
    this.specDir = specDir;
    this.trailer = spec.style === 'trailer';
    const win = GEOMETRY[spec.format ?? 'landscape'].window;
    const cover = Math.max(win.w / cap.viewport.width, win.h / cap.viewport.height);
    this.vis = { w: win.w / cover, h: win.h / cover };
    this.lines = lines;
    this.W = cap.viewport.width;
    this.H = cap.viewport.height;
    this.cam = { scale: 1, cx: this.W / 2, cy: this.H / 2 };
    this.frames = [...cap.frames].sort((a, b) => a.t - b.t);

    const starts = this.of('step-start');
    const ends = this.of('step-end');
    const c0 = starts[0].t;
    const cEnd = ends[ends.length - 1].t;
    let o = 0;
    let at = c0;
    for (const cut of this.of('cut').filter((c) => c.t1 > c0).sort((a, b) => a.t0 - b.t0)) {
      if (cut.t0 > at) {
        this.segments.push({ c0: at, c1: cut.t0, o0: o });
        o += cut.t0 - at;
      }
      at = Math.max(at, cut.t1);
    }
    this.segments.push({ c0: at, c1: cEnd, o0: o });
    this.duration = o + (cEnd - at) + 0.4;

    let n = 0;
    for (const step of spec.steps) {
      const s = starts.find((e) => e.step === step.id);
      const e = ends.find((x) => x.step === step.id);
      if (!s || !e) continue;
      const placed: Placed = { step, start: this.out(s.t), end: this.out(e.t), capStart: s.t, capEnd: e.t };
      if (step.title && !step.card && !step.scene) placed.n = ++n;
      this.steps.push(placed);

      const line = lines.get(step.id);
      if (line) {
        this.sounds.push({ kind: 'voice', t: placed.start, file: line.file });
        this.captions.push(...captionGroups(line, placed.start));
      }
    }
    for (const c of this.of('click')) if (!this.inCut(c.t)) this.sounds.push({ kind: 'click', t: this.out(c.t) });
    for (const ty of this.of('type')) {
      for (let t = ty.t0; t < ty.t1; t += 0.085) this.sounds.push({ kind: 'key', t: this.out(t) });
    }
  }

  private of<T extends Event['type']>(type: T): Ev<T>[] {
    return this.cap.events.filter((e): e is Ev<T> => e.type === type);
  }

  private inCut(t: number) {
    return this.of('cut').some((c) => t > c.t0 && t < c.t1);
  }

  /** Capture time → output time. Inside a cut, the cut's end. */
  out(t: number): number {
    for (const s of this.segments) if (t <= s.c1) return s.o0 + Math.max(0, t - s.c0);
    const last = this.segments[this.segments.length - 1];
    return last.o0 + (last.c1 - last.c0);
  }

  /** Output time → capture time. */
  capture(t: number): number {
    let seg = this.segments[0];
    for (const s of this.segments) if (t >= s.o0) seg = s;
    return Math.min(seg.c0 + (t - seg.o0), seg.c1);
  }

  private frameAt(c: number): string | undefined {
    let lo = 0;
    let hi = this.frames.length - 1;
    let hit = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.frames[mid].t <= c) {
        hit = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    const f = this.frames[Math.max(0, hit)];
    return f ? `file://${f.file}` : undefined;
  }

  private stepAt(t: number): Placed | undefined {
    const hit = this.steps.find((p) => t >= p.start && t < p.end);
    if (hit) return hit;
    // Between two steps (a few hundredths of a second where one ends before the next starts) the
    // earlier one holds: a gap would show whatever the browser was left on.
    return this.steps.filter((p) => p.start <= t).at(-1) ?? this.steps[0];
  }

  /**
   * The transition into steps[i], if the spec gives one (the first step comes in from nothing). It fits
   * inside the step: a short step shortens it (and a match's hand-over tail), never cuts it off mid-way.
   */
  private transitionInto(i: number) {
    const t = i > 0 ? transitionOf(this.steps[i].step) : undefined;
    if (!t) return undefined;
    const len = this.steps[i].end - this.steps[i].start;
    const duration = Math.min(t.duration ?? TRANSITION_SECONDS[t.type], len);
    return { ...t, duration, tail: t.type === 'match' ? Math.max(0, Math.min(MATCH_TAIL, len - duration)) : 0 };
  }

  /** The old dissolves at the boundary into steps[i] give way to the spec's transition. */
  private ownEntry(i: number) {
    const t = this.transitionInto(i);
    return !!t && t.type !== 'fade';
  }

  /** Drawn as two frames composed on the stage: every type but a cut, and a dissolve between two full-frame steps (the old behaviour cuts). */
  private composed(i: number) {
    const t = this.transitionInto(i);
    if (!t || t.type === 'cut') return undefined;
    const full = (p?: Placed) => !!p && !!(p.step.card || p.step.scene);
    if (t.type === 'fade' && !(full(this.steps[i]) && full(this.steps[i - 1]))) return undefined;
    return t as typeof t & { type: TransitionState['type'] };
  }

  /** Where the camera wants to be: on the latest target, until something makes that box stale. */
  private desired(c: number, t: number, opening = false): Cam {
    let placed = this.stepAt(t);
    // While a card fades out over the next beat, that beat is the one being framed.
    if (opening && placed && (placed.step.card || placed.step.scene)) placed = this.steps[this.steps.indexOf(placed) + 1] ?? placed;
    // A step with no targets of its own is a look at the whole screen.
    const own = placed ? this.of('target').filter((e) => e.t >= placed.capStart && e.t <= placed.capEnd) : [];
    // A portrait window shows a slice of the page: the wide shot is the slice where the step acts on
    // the page now showing (after a navigation, the next target; a box from the last page is stale).
    const shown = Math.max(placed?.capStart ?? 0, ...[...this.of('page'), ...this.of('reset')].map((e) => e.t).filter((x) => x <= c), ...this.of('cut').map((x) => x.t1).filter((x) => x <= c));
    const here = own.find((e) => e.t >= shown) ?? own.filter((e) => e.t <= c).at(-1);
    const slice = this.vis.w < this.W * 0.9 && here ? here.box : null;
    const wide = (scale: number) => {
      const hw = this.vis.w / (2 * scale);
      return { scale, cx: slice ? Math.min(this.W - hw, Math.max(hw, slice.x + Math.min(slice.w, this.vis.w) / 2)) : this.W / 2, cy: this.H / 2 };
    };
    const full = wide(1);
    if (!placed || placed.step.card || placed.step.scene || placed.step.zoom === 1) return full;
    // A trailer never sits still on a wide shot: a slow push across the step.
    const drift = this.trailer && !opening ? wide(1 + 0.06 * Math.min(1, Math.max(0, (t - placed.start) / Math.max(1, placed.end - placed.start)))) : full;
    if (opening) return full;
    if (!own.length) return drift;
    const target = this.of('target').filter((e) => e.t - 0.45 <= c).at(-1);
    if (!target) return drift;
    // A target goes stale with a new tab, a scroll, or a navigation (a cut): its box was on another page.
    const stale = [...this.of('page'), ...this.of('reset')].some((e) => e.t > target.t && e.t <= c) || this.of('cut').some((x) => x.t0 >= target.t && x.t1 <= c);
    if (stale) return drift;
    return this.zoomOn(target.box, placed.step.zoom);
  }

  private zoomOn(b: Box, fixed?: number): Cam {
    // A trailer frames the proof tighter: the element fills more of the shot.
    const fill = this.trailer ? 0.6 : 0.42;
    const max = Math.min(GEOMETRY[this.spec.format ?? 'landscape'].maxZoom ?? Infinity, this.trailer ? 2.1 : MAX_ZOOM);
    const scale = fixed ?? Math.min(max, Math.max(1, Math.min((fill * this.vis.w) / b.w, (fill * this.vis.h) / b.h)));
    const hw = this.vis.w / (2 * scale);
    const hh = this.vis.h / (2 * scale);
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    // Wider (or taller) than the shot: frame from the start, where a row's label is, not the middle.
    const cx = b.w * scale > this.vis.w * 0.9 ? b.x - 16 + hw : b.x + b.w / 2;
    const cy = b.h * scale > this.vis.h * 0.9 ? b.y - 16 + hh : b.y + b.h / 2;
    return { scale, cx: clamp(cx, hw, this.W - hw), cy: clamp(cy, hh, this.H - hh) };
  }

  /** Critically damped spring toward the desired camera. Call with increasing t. */
  private advanceCamera(t: number, c: number, mode?: 'hold' | 'snap'): Cam {
    if (mode === 'hold') {
      this.camT = t;
      return { ...this.cam };
    }
    if (mode === 'snap') {
      this.fadeCam = { ...this.cam };
      // Where this beat starts: its own wide shot (targets come in a beat later).
      this.cam = { ...this.desired(c, t, true) };
      this.vel = { scale: 0, cx: 0, cy: 0 };
      this.camT = t;
      return { ...this.cam };
    }
    const goal = this.desired(c, t);
    const steps = Math.max(1, Math.round((t - this.camT) * 240));
    const dt = (t - this.camT) / steps;
    for (let i = 0; i < steps; i++) {
      for (const k of ['scale', 'cx', 'cy'] as const) {
        const a = CAMERA_OMEGA ** 2 * (goal[k] - this.cam[k]) - 2 * CAMERA_OMEGA * this.vel[k];
        this.vel[k] += a * dt;
        this.cam[k] += this.vel[k] * dt;
      }
    }
    this.camT = t;
    return { ...this.cam };
  }

  state(t: number, opts: { stillCamera?: boolean; bare?: boolean } = {}): DrawState {
    let c = this.capture(t);
    const placed = this.stepAt(t);
    const i = placed ? this.steps.indexOf(placed) : -1;
    // A composed transition: the outgoing beat as it was just before this one started, taken before the
    // camera moves on (the camera is a spring stepped in order). The stage takes it as one picture and
    // holds it: a scene is not replayed underneath, so its clock never runs backwards or restarts.
    const into = placed && !opts.bare && !opts.stillCamera ? this.composed(i) : undefined;
    let from: DrawState | undefined;
    if (placed && into && t < placed.start + into.duration + into.tail) {
      const prev = this.steps[i - 1];
      from = this.outgoing.get(prev);
      if (!from) {
        const saved = { cam: { ...this.cam }, vel: { ...this.vel }, camT: this.camT, camStep: this.camStep, fadeCam: this.fadeCam };
        from = this.state(Math.max(prev.start, placed.start - 0.001), { bare: true });
        Object.assign(this, saved);
        from.caption = undefined;
        this.outgoing.set(prev, from);
      }
    }
    const fullFrame = (p?: Placed) => !!p && !!(p.step.card || p.step.scene);
    // Behind a card or scene the browser shows whatever it was left on (a blank tab, the last page
    // at the wrong zoom). Never let that through: while it fades in, hold the previous beat exactly
    // as it was; while it fades out, the next beat's opening frame is already underneath.
    let camMode: 'hold' | 'snap' | undefined;
    if (placed && fullFrame(placed)) {
      const prev = this.steps[i - 1], next = this.steps[i + 1];
      if (next && !fullFrame(next) && t > placed.end - FADE * 1.5) {
        c = next.capStart + 0.02;
        camMode = 'snap';
      } else if (prev && !fullFrame(prev)) {
        c = prev.capEnd - 0.02;
        camMode = 'hold';
      }
    }
    // A recorded beat that opens on a new page starts from its own framing: the camera does not fly
    // across the new page from where the old one was zoomed. The old page dissolves at its own camera.
    if (placed && !fullFrame(placed) && placed !== this.camStep) {
      const prev = this.steps[i - 1];
      const cut = this.of('cut').some((x) => prev && x.t0 >= prev.capEnd - 0.05 && x.t1 <= placed.capStart + 0.05);
      if (cut || fullFrame(prev)) camMode = 'snap';
      this.camStep = placed;
    }
    const s: DrawState = {
      frame: this.frameAt(c),
      camera: opts.stillCamera ? { scale: 1, cx: this.W / 2, cy: this.H / 2 } : this.advanceCamera(t, c, camMode),
    };

    // Crossfade over a cut, so a page load reads as a transition, not a jump. Not after a card or
    // scene: its own fade-out already brought this page in, and the frame before the cut is whatever
    // sat behind it.
    const afterFull = placed && i > 0 && fullFrame(this.steps[i - 1]) && t - placed.start < FADE * 2;
    // A step with its own transition: no dissolve over the page load it opens on.
    const ownLoad = (seg: { o0: number }) => !!placed && this.ownEntry(i) && seg.o0 >= placed.start - 0.05 && seg.o0 <= placed.start + 0.5;
    for (const seg of afterFull ? [] : this.segments.slice(1).filter((x) => !ownLoad(x))) {
      const k = (t - seg.o0) / FADE;
      if (k >= 0 && k < 1) {
        s.fadeFrom = this.frameAt(seg.o0 > 0 ? this.capture(seg.o0 - 0.001) : seg.c0);
        s.fadeAlpha = 1 - smooth(k);
        if (this.fadeCam && !opts.stillCamera) s.fadeCamera = this.fadeCam;
      }
    }

    const move = this.of('move').filter((m) => m.t0 <= c).at(-1);
    // A new tab starts without a pointer; it reappears with the next move.
    const tabSwitch = move && this.of('page').some((p) => p.t > move.t1 && p.t <= c);
    if (move && !this.trailer && !placed?.step.card && !placed?.step.scene && !tabSwitch) {
      const k = move.t1 > move.t0 ? Math.min(1, (c - move.t0) / (move.t1 - move.t0)) : 1;
      const e = easeInOut(k);
      const down = this.of('click').some((x) => c >= x.t - 0.08 && c <= x.t + 0.06);
      s.cursor = { x: move.from.x + (move.to.x - move.from.x) * e, y: move.from.y + (move.to.y - move.from.y) * e, down };
    }
    const click = this.of('click').filter((x) => x.t <= c && c - x.t < 0.5).at(-1);
    if (click && !this.trailer) s.ripple = { x: click.at.x, y: click.at.y, p: (c - click.t) / 0.5 };

    // The beat whose footage is on screen: the previous one while a card or scene fades in over it.
    const shown = camMode === 'hold' ? this.steps[i - 1] : placed;
    if (shown && !fullFrame(shown)) {
      // The latest box (the element may have moved), faded in from the first. Held as it was at the end.
      const hls = this.of('target').filter((e) => e.kind === 'highlight' && e.t <= c && e.t >= shown.capStart);
      const hl = hls.at(-1);
      // Before a card or scene the ring stays to the end: the scene fading in is its exit, and an
      // early fade would brighten the page just before it is covered.
      const nextFull = fullFrame(this.steps[this.steps.indexOf(shown) + 1]);
      if (hl) {
        s.ring = { ...hl.box, label: hl.label, alpha: fadeInOut(c, hls[0].t, nextFull ? Infinity : shown.capEnd, 0.25) };
        const cue = this.highlightCues(shown).filter((q) => q.t <= hl.t).at(-1);
        const style = cue?.action?.style;
        if (cue && style && style !== 'ring') Object.assign(s.ring, { style, color: cue.action!.color, label: cue.action!.label ?? s.ring.label, age: t - this.out(cue.t), seed: seedOf(`${shown.step.id}:${cue.n}`) });
      }
    }
    if (placed) {
      if (placed.n && placed.step.title && !this.trailer) s.chip = { n: placed.n, title: placed.step.title, alpha: fadeInOut(t, placed.start, placed.end, 0.25) };
      if (placed.step.scene) {
        const i = this.steps.indexOf(placed);
        const prevFull = i > 0 && (this.steps[i - 1].step.card || this.steps[i - 1].step.scene);
        const next = this.steps[i + 1];
        const nextFull = !next || next.step.card || next.step.scene || this.ownEntry(i + 1);
        const alpha = Math.min(i === 0 || prevFull || this.ownEntry(i) ? 1 : smooth((t - placed.start) / FADE), nextFull ? 1 : smooth((placed.end - t) / FADE));
        s.scene = this.sceneState(placed, t - placed.start, Math.max(0, Math.min(1, alpha)));
      }
      if (placed.step.card) {
        const first = placed === this.steps[0];
        const next = this.steps[i + 1];
        const nextIsCard = !next || next.step.card || next.step.scene || this.ownEntry(i + 1);
        const alpha = Math.min(first || this.ownEntry(i) ? 1 : smooth((t - placed.start) / FADE), nextIsCard ? 1 : smooth((placed.end - t) / FADE));
        s.card = this.cardState(placed, t - placed.start, Math.max(0, Math.min(1, alpha)));
      }
    }
    if (this.hasCharacter(placed)) s.character = this.characterState(placed, t);
    s.caption = this.captions.find((g) => t >= g.t0 && t < g.t1)?.text;
    s.t = t;
    if (placed && into && from) {
      const prev = this.steps[i - 1];
      s.transition = {
        key: `${prev.step.id}>${placed.step.id}`, type: into.type, dir: into.dir, p: Math.max(0, (t - placed.start) / into.duration), from,
        tail: into.type === 'match' ? into.tail / into.duration : undefined,
        // The landing box is where the element settles (7.5/8 of the step, as the checks use), not mid-entrance.
        match: into.type === 'match' ? { from: into.from!, to: into.to!, toScene: this.sceneState(placed, ((placed.end - placed.start) * 7.5) / 8, 1) } : undefined,
      };
    }
    return s;
  }

  /**
   * The corner character on a step: its corner, whether it points there, or undefined where it is not
   * drawn. Without a `host`, recorded steps that ask for it; with one, every step but the exceptions
   * and the scenes that draw the character themselves.
   */
  cornerOf(p?: Placed): { corner: 'br' | 'bl'; point: boolean } | undefined {
    if (!p) return undefined;
    const own = p.step.character;
    const host = this.spec.host;
    if (!host) return hasCornerCharacter(p) ? { corner: own!.corner ?? 'br', point: own!.point !== false } : undefined;
    if (host.except?.includes(p.step.id) || this.drawsCharacter(p.step)) return undefined;
    const recorded = !p.step.card && !p.step.scene;
    return { corner: own?.corner ?? host.corner ?? 'br', point: recorded && host.point !== false && own?.point !== false };
  }

  hasCharacter(p?: Placed): p is Placed {
    return !!this.cornerOf(p);
  }

  /**
   * A scene that draws the mascot itself (the character scene, or a page, React component or HyperFrames
   * block calling `character(`, as kit.character or an imported one): no corner one over it. Its own
   * file is read, and the local scripts and modules it loads one level down. A scene that draws it some
   * other way is left out with host.except.
   */
  private drawsOwn = new Map<string, boolean>();
  private drawsCharacter(step: Step): boolean {
    const sc = step.scene;
    const src = sc?.html ?? sc?.react ?? sc?.hyperframes;
    if (!src) return false;
    if (src.startsWith('showhow:')) return src === 'showhow:character';
    let hit = this.drawsOwn.get(src);
    if (hit === undefined) {
      const file = path.resolve(this.specDir, src);
      const read = (f: string) => {
        try {
          return readFileSync(f, 'utf8');
        } catch {
          return '';
        }
      };
      const calls = (text: string) => /\bcharacter\s*\(/.test(text);
      const text = read(file);
      // <script src="x.js"> and relative imports: the files a scene's drawing usually lives in.
      const refs = [...text.matchAll(/(?:\bsrc\s*=\s*|\bfrom\s+|\bimport\s*\(?\s*)["'](\.{0,2}\/?[^"':?#]+\.(?:m?js|jsx|tsx?))["']/g)].map((m) => m[1]);
      hit = calls(text) || refs.some((r) => calls(read(path.resolve(path.dirname(file), r))));
      this.drawsOwn.set(src, hit);
    }
    return hit;
  }

  /** A step spoken by someone other than the narrator: its own voice, differing from the spec's once defaults are filled in. */
  private otherVoice(step: Step): boolean {
    if (!step.voice) return false;
    const a = speakerOf(this.spec.voice, step), b = speakerOf(this.spec.voice, { ...step, voice: undefined });
    return a.provider !== b.provider || (a.voice ?? defaultVoice(a.provider)) !== (b.voice ?? defaultVoice(b.provider));
  }

  /** The corner character: its run of steps (consecutive steps that have it, in one corner), timed from the run's start. */
  characterState(placed: Placed, t: number): NonNullable<DrawState['character']> {
    const { first, last, ...run } = this.characterRun(placed);
    // It enters and exits on its own (a drop in, a wave and a hop out): no fade.
    return { ...run, age: t - first.start, alpha: t >= first.start && t < last.end ? 1 : 0 };
  }

  /** What does not change across a character run's frames, built once per run. */
  private characterRun(placed: Placed): CharacterRun {
    const cached = this.runs.get(placed);
    if (cached) return cached;
    const i = this.steps.indexOf(placed);
    const corner = this.cornerOf(placed)!.corner;
    // A run is one overlay, built once: a step that moves the character to the other corner starts a new one.
    const has = (p?: Placed) => this.cornerOf(p)?.corner === corner;
    let a = i, b = i;
    while (has(this.steps[a - 1])) a--;
    while (has(this.steps[b + 1])) b++;
    const run = this.steps.slice(a, b + 1), first = run[0], last = run.at(-1)!;
    // A host speaks only the narrator's lines; while another voice talks it listens, turned toward the content.
    const other = (p: Placed) => !!this.spec.host && this.otherVoice(p.step);
    const shift = (p: Placed) => (this.lines.get(p.step.id)?.words ?? []).map((w) => ({ ...w, start: w.start + p.start - first.start, end: w.end + p.start - first.start }));
    const words = run.filter((p) => !other(p)).flatMap(shift);
    const listens = run.filter(other).flatMap((p) => {
      const ws = shift(p);
      return ws.length ? [{ t: ws[0].start, dur: ws.at(-1)!.end - ws[0].start + 0.3 }] : [];
    });
    // A point as each highlight lands (its cue), as run time, held until the next one or ~2 s.
    const cues = run.filter((p) => this.cornerOf(p)!.point).flatMap((p) => this.highlightCues(p).map((q) => this.out(q.t) - first.start));
    const points = cues.map((t, k) => ({ t, dur: Math.min(1.9, (cues[k + 1] ?? Infinity) - t - 0.1) })).filter((p) => p.dur > 0.8);
    // Each step's mood from when it starts, as run time: the overlay blends into it.
    const moods = run.flatMap((p) => (p.step.character?.mood ? [{ t: p.start - first.start, mood: p.step.character.mood }] : []));
    const out = { key: `${first.step.id}:${corner}`, corner, duration: last.end - first.start, moods, words, points, listens, first, last };
    for (const p of run) this.runs.set(p, out);
    return out;
  }

  /**
   * A step's highlights, one per highlight action: when its ring lands (capture time) and the action.
   * Re-measures of a moving element stay with their highlight: by the recorded `n`, or (older captures)
   * by their box overlapping the one before (styled only when that maps one-to-one onto the actions).
   */
  highlightCues(p: Placed): { n: number; t: number; action?: Extract<Action, { highlight: unknown }> }[] {
    const actions = (p.step.do ?? []).filter((a): a is Extract<Action, { highlight: unknown }> => 'highlight' in a);
    const cues: { n: number; t: number; action?: (typeof actions)[number]; box: Box; guessed: boolean }[] = [];
    for (const e of this.of('target')) {
      if (e.kind !== 'highlight' || e.t < p.capStart || e.t > p.capEnd) continue;
      const prev = cues.at(-1);
      const n = e.n ?? (prev && overlap(prev.box, e.box) > 0.5 ? prev.n : cues.length);
      if (prev && prev.n === n) { prev.box = e.box; continue; }
      cues.push({ n, t: e.t, action: actions[n], box: e.box, guessed: e.n === undefined });
    }
    // Without a recorded `n` the mapping is a guess: trust it only one-to-one (as many cues as highlight
    // actions); otherwise draw those cues as a plain ring, never another highlight's style.
    const sure = cues.length === actions.length;
    return cues.map(({ box: _, guessed, ...q }) => (guessed && !sure ? { ...q, action: undefined } : q));
  }

  sceneState(placed: Placed, age: number, alpha: number): NonNullable<DrawState['scene']> {
    const sc = placed.step.scene!;
    const words = this.lines.get(placed.step.id)?.words ?? [];
    return { key: placed.step.id, src: this.resolved(placed.step).scene!, base: `file://${path.resolve(this.specDir)}/`, age, duration: placed.end - placed.start, alpha, data: sc.data, words, backdrop: this.backdrop(placed.step) };
  }

  cardState(placed: Placed, age: number, alpha: number): CardState {
    const c = placed.step.card!;
    const { image: _, ...rest } = c;
    const shot = c.style === 'chapter' || c.image === false ? {} : this.shot(c.image || this.nearestRecorded(placed));
    const number = c.style === 'chapter' ? this.steps.filter((p) => p.step.card?.style === 'chapter').indexOf(placed) + 1 : undefined;
    // The narration's word timings, so the title's words can land as they're spoken.
    const words = this.lines.get(placed.step.id)?.words ?? [];
    return { ...rest, start: c.start ?? 1, alpha, age, number, ...shot, words, backdrop: this.backdrop(placed.step) };
  }

  /** The step's backdrop for the stage: a built-in name, or a shader file's source. */
  private backdrop(step: Step): StageBackdrop {
    return this.resolved(step).backdrop;
  }

  /** A step's scene page and backdrop, resolved once (files read, components bundled), not every frame. */
  private pages = new Map<string, { scene?: string; backdrop: StageBackdrop }>();
  private resolved(step: Step) {
    let r = this.pages.get(step.id);
    if (!r) this.pages.set(step.id, (r = { scene: step.scene ? scenePage(step.scene, this.specDir) : undefined, backdrop: resolveBackdrop(this.spec, step, this.specDir) }));
    return r;
  }

  /** The intro shows the first recorded step; any later card, the one before it. */
  private nearestRecorded(placed: Placed): string | undefined {
    const i = this.steps.indexOf(placed);
    const recorded = (p: Placed) => !p.step.card;
    const before = this.steps.slice(0, i).reverse().find(recorded);
    return (before ?? this.steps.find(recorded))?.step.id;
  }

  /** A step's key moment: its highlight (else its first target) settled, ringed. */
  shot(stepId?: string): { image?: string; ring?: Box } {
    const p = this.steps.find((x) => x.step.id === stepId);
    if (!p) return {};
    const own = this.of('target').filter((e) => e.t >= p.capStart && e.t <= p.capEnd);
    const target = own.filter((e) => e.kind === 'highlight').at(-1) ?? own[0];
    const c = target ? Math.min(target.t + 0.6, p.capEnd - 0.05) : p.capEnd - 0.3;
    return { image: this.frameAt(c), ring: target?.box };
  }

  /**
   * Chapters: runs of steps sharing `chapter`, or else the intro and every
   * titled step. `youtube` applies YouTube's rules: the first at 0:00, none
   * under 10 seconds (merged into the one before).
   */
  chapters(opts: { youtube?: boolean } = {}): Chapter[] {
    const grouped = this.steps.some((p) => p.step.chapter);
    const out: Chapter[] = [];
    for (const p of this.steps) {
      const title = grouped ? p.step.chapter : p.n ? p.step.title : p === this.steps[0] ? (p.step.card?.title ?? 'Intro') : undefined;
      if (!title || out.at(-1)?.title === title) continue;
      out.push({ title, start: p.start, end: 0 });
    }
    if (!out.length) out.push({ title: this.spec.title, start: 0, end: 0 });
    out[0].start = 0;
    out.forEach((c, i) => (c.end = out[i + 1]?.start ?? this.duration));
    if (!opts.youtube) return out;
    // Forward: a chapter takes in what follows until it is 10 seconds long.
    const merged: Chapter[] = [];
    for (const c of out) {
      const last = merged.at(-1);
      if (last && last.end - last.start < 10) last.end = c.end;
      else merged.push({ ...c });
    }
    const tail = merged.at(-1)!;
    if (merged.length > 1 && tail.end - tail.start < 10) merged[merged.length - 2].end = merged.pop()!.end;
    return merged;
  }
}

function captionGroups(line: Line, offset: number) {
  const groups: { t0: number; t1: number; text: string }[] = [];
  let cur: Line['words'] = [];
  const flush = () => {
    if (!cur.length) return;
    groups.push({ t0: offset + cur[0].start, t1: offset + cur[cur.length - 1].end + 0.3, text: cur.map((w) => w.word).join(' ') });
    cur = [];
  };
  line.words.forEach((w, i) => {
    cur.push(w);
    const next = line.words[i + 1];
    const pause = next ? next.start - w.end > 0.45 : true;
    if (cur.length >= 8 || pause || (/[.!?;:,]$/.test(w.word) && cur.length >= 4)) flush();
  });
  flush();
  // Hold each group until the next starts, if the gap is short.
  for (let i = 0; i < groups.length - 1; i++) if (groups[i + 1].t0 - groups[i].t1 < 0.5) groups[i].t1 = groups[i + 1].t0;
  return groups;
}

export function captionsOf(tl: Timeline, lines: Map<string, Line>) {
  return tl.steps.flatMap((p) => {
    const line = lines.get(p.step.id);
    return line ? captionGroups(line, p.start) : [];
  });
}

const smooth = (k: number) => {
  const x = Math.max(0, Math.min(1, k));
  return x * x * (3 - 2 * x);
};
const easeInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
/** A recorded step with the corner character (cards and scenes are full frame: no corner). */
const hasCornerCharacter = (p?: Placed): p is Placed => !!p && !!p.step.character && !p.step.card && !p.step.scene;

const fadeInOut = (t: number, a: number, b: number, d: number) => Math.max(0, Math.min(smooth((t - a) / d), smooth((b - t) / d)));

/** Intersection over union of two boxes (0–1): a box nested in a much bigger one scores low. */
function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  const i = w > 0 && h > 0 ? w * h : 0;
  return i / Math.max(1, a.w * a.h + b.w * b.h - i);
}

/** A stable small number from a string: the same callout wobbles the same way every frame and render. */
function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000;
}
