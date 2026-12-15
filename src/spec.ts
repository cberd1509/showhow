import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { GEOMETRY } from './format.ts';
import { parse } from 'yaml';
import { merge } from './merge.ts';

/** How a step finds an element. The first key present wins. */
export interface Target {
  role?: string;
  name?: string;
  exact?: boolean;
  text?: string;
  label?: string;
  placeholder?: string;
  testId?: string;
  css?: string;
  nth?: number;
}

export type HighlightStyle = 'ring' | 'circle' | 'underline' | 'arrow';

/** A point inside an element's box, as fractions of its width and height (0,0 is the top left). */
export interface Point {
  x: number;
  y: number;
}

export type Action =
  | { goto: string }
  | { click: Target; sync?: string }
  | { hover: Target; sync?: string }
  /**
   * Rings the element from the `sync` word. `style` draws a hand-made callout instead of the ring:
   * `circle` loops around it, `underline` scribbles under it, `arrow` swoops in at it; `color` (CSS)
   * defaults to the theme's accent. A `label` is handwritten beside a drawn callout.
   */
  | { highlight: Target; sync?: string; label?: string; style?: HighlightStyle; color?: string }
  | { type: string; into?: Target; sync?: string }
  | { press: string; sync?: string }
  | { scroll: Target; sync?: string }
  /**
   * Presses on the target and drags: on a canvas (draw a shape, connect two), a slider, a card to a column.
   * `from`/`to` are points inside the target's box as fractions (0–1, default the centre); `to` may
   * instead be another target, to drop on its centre. The pointer lands on `from` on the `sync` word.
   */
  | { drag: Target; from?: Point; to: Point | Target; sync?: string }
  | { wait: number }
  | { waitFor: Target }
  | { waitForUrl: string }
  /**
   * Copies the element, as shown, for scenes to animate (`showhow.lift(as)`). Off the clock; nothing
   * visible happens. `container: true` climbs from the target (e.g. a heading) to the card that holds it.
   */
  | { lift: Target; as: string; container?: boolean };

/**
 * The field behind cards and scenes. A built-in shader by name (see the skill for the list), or:
 * `{ shader: x.frag }` a fragment shader of your own; `{ html: x.html }` any page; `{ react: X.jsx,
 * props }` a React component (e.g. a React Bits background, `showhow add reactbits:Name`);
 * `{ hyperframes: block.html, vars }` a HyperFrames block (`showhow add hyperframes:name`). Pages run on
 * a virtual clock, so their own animation renders frame by frame.
 */
export type Backdrop =
  | string
  | { shader: string }
  | { html: string }
  | { react: string; props?: Record<string, unknown>; export?: string }
  | { hyperframes: string; vars?: Record<string, unknown> };

export interface Voice {
  /** `deepgram`: Deepgram Aura (`voice` is the model, key in DEEPGRAM_API_KEY), to match a product that speaks with it. */
  provider?: 'elevenlabs' | 'deepgram' | 'say';
  voice?: string;
  model?: string;
  language?: string;
  /** ElevenLabs voice settings, to match a voice as another product plays it. Not for eleven_v3 beyond `stability`. */
  settings?: { stability?: number; similarity_boost?: number; style?: number; use_speaker_boost?: boolean };
  /** Playback pace, pitch kept (1.2 is 20% faster). Applied to the cached audio: changing it costs nothing. */
  speed?: number;
  /** Written form → spoken form. Scripts and captions keep the written one. */
  pronounce?: Record<string, string>;
}

/** A mascot's look (see src/kit/character.ts). */
export interface CharacterLook {
  name?: string;
  body?: 'blob' | 'round' | 'pill' | 'drop' | 'box';
  colors?: { body?: string; accent?: string; ink?: string; outline?: string };
  eyes?: 'dot' | 'oval' | 'arc';
  brows?: boolean;
  accessory?: 'sprout' | 'antenna' | 'headset' | 'none';
  arms?: boolean;
  feet?: boolean;
  mood?: 'neutral' | 'happy' | 'curious' | 'surprised' | 'proud';
}

export interface Step {
  id: string;
  /** Short title, shown as the step chip and the guide heading. */
  title?: string;
  /** Narration for this step. */
  say?: string;
  /** Another speaker for this step (a dialogue): what it sets replaces the spec's `voice`, the rest is kept. */
  voice?: Voice;
  do?: Action[];
  /** A full-screen card instead of the app (intro, outro, steps not recorded). */
  /**
   * On a recorded step: the video's character (theme.character) small in a screen corner, above the
   * captions, speaking the narration. It points at each of the step's highlights as it lands (its `sync`
   * word), then looks back at the viewer; `point: false` keeps it still. Consecutive steps with a
   * character share one: it drops in when the run starts and waves and hops out when it ends.
   * Under the spec's `host`, every step has it already: here `mood` and `point` tune it for this step,
   * and `corner` moves it (a new run).
   */
  character?: { corner?: 'br' | 'bl'; point?: boolean; mood?: CharacterLook['mood'] };
  card?: {
    kicker?: string;
    title: string;
    /** Words of the title drawn in the accent gradient. */
    highlight?: string;
    subtitle?: string;
    bullets?: string[];
    start?: number;
    /** `chapter`: a short numbered section opener. */
    style?: 'chapter';
    /** The product shot beside the text: a step id, or false. Defaults to the nearest recorded step. */
    image?: string | false;
  };
  /**
   * A graphic the app has no screen for: an HTML page (relative to the spec) that defines
   * `window.showhowScene({ t, duration, data, theme })` and draws itself as a pure function of t.
   * Rendered full-frame like a card; `data` is passed through.
   */
  scene?: {
    html?: string;
    data?: unknown;
    /** A React component as the scene (props passed in), running on the virtual clock. */
    react?: string;
    props?: Record<string, unknown>;
    export?: string;
    /** A HyperFrames block as the scene: its timeline is seeked like a scene's. */
    hyperframes?: string;
    vars?: Record<string, unknown>;
  };
  /** Groups steps into a chapter (video chapters, YouTube timestamps). The first step of a run starts it. */
  chapter?: string;
  /** Markdown for the written guide only: the detail a reader wants and a viewer would not sit through. */
  guide?: string;
  /** Override the automatic camera: 1 keeps the full frame. */
  zoom?: number;
  /** This card's or scene's backdrop, instead of theme.backdrop. */
  backdrop?: Backdrop;
  /**
   * How this step comes in from the one before: a type (`push`) or `{ type, dir, duration }`. Left out,
   * the old behaviour (a dissolve over page loads and onto or off cards and scenes, a cut between two).
   * `match` (two scenes) flies the `from` element of the scene before onto this scene's `to` element.
   */
  transition?: TransitionType | Transition;
}

export interface Host {
  corner?: 'br' | 'bl';
  except?: string[];
  point?: boolean;
}

export type TransitionType = 'cut' | 'fade' | 'push' | 'zoom' | 'wipe' | 'match';
export type TransitionDir = 'left' | 'right' | 'up' | 'down';

export interface Transition {
  type: TransitionType;
  /** `push`: the way both frames travel (default left: the next comes in from the right). `wipe`: the panel's way (default right). */
  dir?: TransitionDir;
  /** Seconds (default 0.5; wipe 0.7, match 0.6), from this step's start. */
  duration?: number;
  /** `match`: a CSS selector in the previous scene, and one in this scene. */
  from?: string;
  to?: string;
}

export const TRANSITION_SECONDS: Record<TransitionType, number> = { cut: 0, fade: 0.5, push: 0.5, zoom: 0.5, wipe: 0.7, match: 0.6 };

/** A step's transition in object form (validated by loadSpec), or undefined when it sets none. */
export function transitionOf(step: Step): Transition | undefined {
  const t = step.transition;
  return typeof t === 'string' ? { type: t } : t;
}

/** Throws on a transition the renderer cannot draw, naming the step and what is wrong. */
function checkTransition(step: Step, prev: Step | undefined, file: string) {
  if (step.transition === undefined) return;
  const where = `${file}: step "${step.id}" transition`;
  const types = Object.keys(TRANSITION_SECONDS);
  const t = transitionOf(step);
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error(`${where}: give a type (${types.join(', ')}) or { type, dir, duration }`);
  const unknown = Object.keys(t).filter((k) => !['type', 'dir', 'duration', 'from', 'to'].includes(k));
  if (unknown.length) throw new Error(`${where}: unknown ${unknown.map((k) => `"${k}"`).join(', ')} (it takes type, dir, duration, and for match from and to)`);
  if (!types.includes(t.type)) throw new Error(`${where}: unknown type "${t.type}" (one of ${types.join(', ')})`);
  if (t.dir !== undefined) {
    if (t.type !== 'push' && t.type !== 'wipe') throw new Error(`${where}: dir is for push and wipe, not ${t.type}`);
    if (!['left', 'right', 'up', 'down'].includes(t.dir)) throw new Error(`${where}: dir "${t.dir}" is not left, right, up or down`);
  }
  if (t.duration !== undefined && (typeof t.duration !== 'number' || !(t.duration > 0) || t.duration > 3)) throw new Error(`${where}: duration must be seconds, above 0 and at most 3 (got ${JSON.stringify(t.duration)})`);
  if (t.type === 'cut' && t.duration !== undefined) throw new Error(`${where}: a cut has no duration`);
  if (t.type === 'match') {
    for (const k of ['from', 'to'] as const) if (typeof t[k] !== 'string' || !t[k]!.trim()) throw new Error(`${where}: match needs ${k}, a CSS selector in the ${k === 'from' ? 'previous' : "step's own"} scene`);
    if (!step.scene || !prev?.scene) throw new Error(`${where}: match flies an element from one scene to the next, so "${step.id}" and the step before it${prev ? ` ("${prev.id}")` : ''} must both be scenes`);
  } else if (t.from !== undefined || t.to !== undefined) throw new Error(`${where}: from and to are for match, not ${t.type}`);
  if (!prev && t.type !== 'cut' && t.type !== 'fade') throw new Error(`${where}: the first step has nothing to come in from`);
}

/** Throws on a `host` that cannot be drawn: no mascot to host with, an unknown key, corner or step. */
function checkHost(spec: Spec, ids: Set<string>, file: string) {
  const h = spec.host;
  if (h === undefined) return;
  const where = `${file}: host`;
  if (!h || typeof h !== 'object' || Array.isArray(h)) throw new Error(`${where}: give { corner, except, point } (or leave host out)`);
  if (!spec.theme?.character) throw new Error(`${where}: the host is the video's mascot: set theme.character first (preview it with \`showhow character\`)`);
  const unknown = Object.keys(h).filter((k) => !['corner', 'except', 'point'].includes(k));
  if (unknown.length) throw new Error(`${where}: unknown ${unknown.map((k) => `"${k}"`).join(', ')} (it takes corner, except and point)`);
  if (h.corner !== undefined && h.corner !== 'br' && h.corner !== 'bl') throw new Error(`${where}: corner "${h.corner}" is not br or bl`);
  if (h.point !== undefined && typeof h.point !== 'boolean') throw new Error(`${where}: point is true or false`);
  if (h.except !== undefined && (!Array.isArray(h.except) || h.except.some((x) => typeof x !== 'string'))) throw new Error(`${where}: except is a list of step ids`);
  const missing = (h.except ?? []).filter((x) => !ids.has(x));
  if (missing.length) throw new Error(`${where}: except names no step ${missing.map((x) => `"${x}"`).join(', ')}`);
}

export interface Spec {
  /** Another spec this one overrides: a translation, a variant. Steps merge by id, their actions by position. */
  extends?: string;
  title: string;
  app: string;
  profile?: string;
  /**
   * A local app to start first (a dev server, a demo): run in the spec's folder (or `cwd`), waited for
   * until `url` (default: `app`) answers, stopped at the end. Skipped if something already answers.
   */
  serve?: { command: string; url?: string; cwd?: string; timeout?: number };
  /** A visible window. Needed for sites that turn headless browsers away. */
  headed?: boolean;
  /**
   * Start every probe and recording from an empty browser profile (no cookies, no site storage), for
   * public apps that keep state in the browser: a canvas, a cart, a dismissed banner. Not with `login`.
   */
  fresh?: boolean;
  viewport?: { width: number; height: number; scale: number };
  voice?: Voice;
  /** Seconds of silence after each spoken line (default 0.6). A dialogue wants about 0.3. */
  pause?: number;
  /** A bed under the narration: generated from `prompt` (ElevenLabs) or a `file`. Ducks under the voice. */
  /** How much the bed dips under the voice (compressor ratio, default 8; a trailer wants ~3). */
  music?: { prompt?: string; file?: string; volume?: number; duck?: number };
  /**
   * `trailer`: value, not procedure. No step chips or numbers, no cursor or click ripples, a tighter
   * camera and a slow push on wide shots. Default `tutorial`.
   */
  style?: 'tutorial' | 'trailer';
  /** `vertical` renders 1080×1920 (Reels, Shorts, TikTok); recorded footage becomes a moving portrait crop. */
  format?: 'landscape' | 'vertical';
  /** A small label pinned top right over recorded footage, e.g. "Datos de ejemplo". Replaces the title there. */
  badge?: string;
  theme?: {
    background?: string; background2?: string; accent?: string; text?: string; font?: string;
    /** Text on the accent colour (labels, tags). Default white. */
    onAccent?: string;
    /** The brand's display face for titles (cards, scene headings); `font` is for body text and captions. */
    headingFont?: string;
    /**
     * The brand's other colours (secondary, highlights). With background, accent and text, they are the
     * palette: render warns when a scene or card shows saturated colours outside it.
     */
    palette?: string[];
    /** Behind every card and scene, unless a step picks another. Default `aurora`. */
    backdrop?: Backdrop;
    /** The app's own look, as probe reads it: handed to scenes as theme.app*. */
    app?: { background?: string; surface?: string; text?: string; muted?: string; accent?: string; font?: string; headingFont?: string; radius?: string };
    /** A CSS file of @font-face rules (probe writes one), so the app's fonts render without the app. */
    fonts?: string;
    /**
     * The video's mascot, drawn by kit.character and the showhow:character scene: one body shape and a
     * face, in the theme's colours unless `colors` says otherwise (body: accent; accent: palette[0];
     * ink: the text or background colour, whichever reads on the body). Preview: `showhow character`.
     */
    character?: CharacterLook;
  };
  /**
   * The mascot (theme.character) as the video's narrator: in its corner on every step, recorded, scene
   * and card alike, one character from the start to the end that never hops out between steps. It
   * speaks the narrator's lines (a step with its own `voice` is someone else talking: it listens),
   * points at highlights on recorded steps and idles over scenes. `except` lists steps it leaves for
   * (another character or a real person in focus, a scene showing the mascot large); scenes that draw
   * the character themselves (`showhow:character`, or an html, react or hyperframes scene whose file, or
   * a local script or module it loads, calls `character(`) are left out on their own; any other way of
   * drawing it needs `except`. `corner` defaults to br, `point: false` keeps it from pointing anywhere.
   */
  host?: Host;
  privacy?: { blur?: string[] };
  mock?: {
    text?: { find: string; replace: string }[];
    /** `texts` relabels the Nth match with the Nth entry: lists of chats, projects, people. */
    set?: { selector: string; text?: string; texts?: string[]; attr?: string; value?: string }[];
    hide?: string[];
    /**
     * `json` answers without the network (inline or a fixture file; `{param}` in the path); `patch`
     * overrides fields of the real response. `:name` URL segments capture; `from`/`until` limit a
     * route to a window of steps. Writes (POST, PUT…) are only mocked when `method` names them.
     */
    routes?: { url: string; method?: string; status?: number; json?: unknown; patch?: unknown; from?: string; until?: string }[];
  };
  /**
   * Where the claims come from, beyond what the app shows: facts the person gave, docs, an API's
   * own description (an MCP server's tool list, an OpenAPI file). For the record and the guide.
   */
  facts?: { text: string; source: string }[];
  /**
   * `name`: what the video and captions are called (default: the spec's file name).
   * `compress: false` keeps the high-quality master as the video; a number sets the CRF (default 20).
   */
  output?: { name?: string; compress?: boolean | number };
  /** The thumbnail: an intro-style card. Defaults to the first card, with the key moment's screenshot. */
  poster?: { kicker?: string; title?: string; highlight?: string; subtitle?: string; image?: string };
  steps: Step[];
}


export function loadSpec(file: string): { spec: Spec; dir: string } {
  const spec = read(path.resolve(file));
  if (!spec?.steps?.length) throw new Error(`${file}: no steps`);
  const ids = new Set<string>();
  for (const s of spec.steps) {
    if (!s.id) throw new Error(`${file}: a step has no id`);
    if (ids.has(s.id)) throw new Error(`${file}: duplicate step id "${s.id}"`);
    ids.add(s.id);
  }
  // An image that names no step would silently leave the card or poster without its picture.
  const images = [...spec.steps.map((s) => s.card?.image), spec.poster?.image].filter((x): x is string => typeof x === 'string');
  for (const image of images) if (!ids.has(image)) throw new Error(`${file}: image "${image}" is not a step id`);
  spec.steps.forEach((s, i) => checkTransition(s, spec.steps[i - 1], file));
  checkHost(spec, ids, file);
  spec.viewport ??= GEOMETRY[spec.format ?? 'landscape'].viewport;
  if (spec.format === 'vertical' && spec.viewport.width > spec.viewport.height && spec.steps.some((s) => s.do?.length && !s.card && !s.scene))
    console.warn(`${file}: a vertical video recorded at a landscape viewport (${spec.viewport.width}×${spec.viewport.height}) shows a cropped slice of each page; leave \`viewport\` out (it records at ${GEOMETRY.vertical.viewport.width}×${GEOMETRY.vertical.viewport.height}) or set a portrait one`);
  spec.profile ??= new URL(spec.app).hostname;
  const dir = path.dirname(path.resolve(file));
  // A goto without a scheme is a file next to the spec (a local HTML report, a prototype).
  for (const step of spec.steps) for (const act of step.do ?? []) if ('goto' in act && !/^[a-z][a-z0-9+.-]*:/i.test(act.goto)) act.goto = pathToFileURL(path.resolve(dir, act.goto)).href;
  return { spec, dir };
}

/**
 * In a YAML flow mapping (`{ title: A, b }`) an unquoted comma ends the value: `b` becomes a key with no
 * value and the text is silently cut. A null-valued key containing a space is almost always that.
 */
function warnCutText(node: unknown, file: string, at = '') {
  if (Array.isArray(node)) return node.forEach((v, i) => warnCutText(v, file, `${at}[${i}]`));
  if (typeof node !== 'object' || node === null) return;
  for (const [k, v] of Object.entries(node)) {
    if (v === null && /\s/.test(k)) console.warn(`${path.basename(file)}: "${k}" at ${at || 'top'} looks like text cut by an unquoted comma; quote the value`);
    else warnCutText(v, file, at ? `${at}.${k}` : k);
  }
}

function read(file: string): Spec {
  const own = parse(readFileSync(file, 'utf8')) as Spec;
  warnCutText(own, file);
  if (!own.extends) return own;
  const base = read(path.resolve(path.dirname(file), own.extends));
  const { steps: overrides = [], extends: _, ...rest } = own;
  const merged = merge(base, rest) as Spec;
  // A base without steps is shared settings (app, mocks, theme): the steps are all this file's.
  if (!base.steps?.length) {
    merged.steps = overrides;
    return merged;
  }
  merged.steps = base.steps.map((step) => {
    const o = overrides.find((x) => x.id === step.id);
    return o ? (merge(step, o) as Step) : step;
  });
  const unknown = overrides.filter((o) => !base.steps.some((s) => s.id === o.id));
  if (unknown.length) throw new Error(`${file}: no step ${unknown.map((u) => `"${u.id}"`).join(', ')} in ${own.extends}`);
  return merged;
}

export function actionKind(a: Action): string {
  return Object.keys(a).find((k) => !['sync', 'into', 'label', 'as', 'container', 'from', 'to'].includes(k))!;
}

export function actionTarget(a: Action): Target | undefined {
  if ('click' in a) return a.click;
  if ('hover' in a) return a.hover;
  if ('highlight' in a) return a.highlight;
  if ('scroll' in a) return a.scroll;
  if ('drag' in a) return a.drag;
  if ('type' in a) return a.into;
  return undefined;
}
