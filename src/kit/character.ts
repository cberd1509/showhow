// A character rig for scenes: a mascot drawn as SVG and posed as a pure function of scene time, so the
// render can seek it to any frame. It breathes, blinks, sways, speaks the narration (visemes from the
// current word's letters, amplitude from the word timings), gestures with two-bone IK arms, changes
// mood, and enters and leaves with squash and stretch. Bundled for scenes by src/kitbundle.ts and
// exposed as kit.character(el, look). Our own code; the body shapes generalise a hand-made mascot's
// bumpy circle, and the viseme set follows the common Preston Blair / Rhubarb mouth chart.

export type BodyKind = 'blob' | 'round' | 'pill' | 'drop' | 'box';
export type Look = {
  name?: string;
  body?: BodyKind;
  colors?: { body?: string; accent?: string; ink?: string; outline?: string };
  eyes?: 'dot' | 'oval' | 'arc';
  brows?: boolean;
  accessory?: 'sprout' | 'antenna' | 'headset' | 'none';
  arms?: boolean;
  feet?: boolean;
  /** The mood it starts in (default neutral). */
  mood?: Mood;
};
export type Mood = 'neutral' | 'happy' | 'curious' | 'surprised' | 'proud';
export type Act = 'wave' | 'point' | 'nod' | 'think' | 'celebrate' | 'shrug' | 'listen';
export type Move = 'drop' | 'pop' | 'slide' | 'hop';
type Word = { word: string; start: number; end: number };
/** What the scene gives the rig: the narration's words and the kit's mouth and blink (else built-in ones). */
export type Env = {
  words?: () => Word[];
  mouth?: (t: number) => number;
  blink?: (t: number, seed?: number) => boolean;
  sfx?: (t: number, name: string, volume?: number) => void;
};
type Timeline = { to: (target: object, vars: object, position?: number) => unknown } | null | undefined;

export const MOODS: Mood[] = ['neutral', 'happy', 'curious', 'surprised', 'proud'];
export const ACTS: Act[] = ['wave', 'point', 'nod', 'think', 'celebrate', 'shrug', 'listen'];
export const MOVES: Move[] = ['drop', 'pop', 'slide', 'hop'];

import { clamp01, smooth as smoothstep } from './ease.ts';
import { pathOf } from './iso.ts';

const NS = 'http://www.w3.org/2000/svg';
const TAU = Math.PI * 2;
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const smooth = (x: number) => smoothstep(0, 1, x);
const expoOut = (x: number) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp01(x)));
const f1 = (v: number) => (Math.round(v * 10) / 10).toString();

// ---- Body shapes: outlines sampled around (0, 0), y down ----------------------------------------------

type Shape = { pts: [number, number][]; hw: number; hh: number; faceY: number };
function superellipse(rx: number, ry: number, n: number, warp = 0): [number, number][] {
  return Array.from({ length: 144 }, (_, i) => {
    const t = (i / 144) * TAU, c = Math.cos(t), s = Math.sin(t);
    const y = ry * Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
    return [rx * Math.sign(c) * Math.pow(Math.abs(c), 2 / n) * (1 + warp * (y / ry)), y];
  });
}
function shapeOf(kind: BodyKind): Shape {
  let pts: [number, number][];
  let faceY = -4;
  if (kind === 'blob') {
    // A circle with soft bumps, like moss or a cloud.
    pts = Array.from({ length: 144 }, (_, i) => {
      const t = (i / 144) * TAU, r = 64 + 3.2 * Math.sin(15 * t) + 1.3 * Math.sin(45 * t + 1);
      return [r * Math.cos(t), r * Math.sin(t)];
    });
    faceY = -6;
  } else if (kind === 'pill') { pts = superellipse(52, 80, 3.4); faceY = -18; }
  else if (kind === 'box') { pts = superellipse(64, 58, 6); faceY = -6; }
  else if (kind === 'drop') {
    // A teardrop, tip up.
    pts = Array.from({ length: 144 }, (_, i) => { const t = (i / 144) * TAU; return [86 * Math.sin(t) * Math.sin(t / 2), -74 * Math.cos(t)]; });
    faceY = 16;
  } else { pts = superellipse(66, 62, 2.3, 0.06); faceY = -4; }
  const hw = Math.max(...pts.map((p) => Math.abs(p[0])));
  const hh = Math.max(...pts.map((p) => p[1]));
  return { pts, hw, hh, faceY };
}
/** The body's half-width at height y (its widest point within ±6). */
/** Half-width of the outline at height y: where its edges cross y (sampled points are sparse along flat sides). */
const widthAt = (s: Shape, y: number) => {
  // The widest sample near y (what round bodies have always used), widened to the exact edge crossing.
  let w = Math.max(10, ...s.pts.filter((p) => Math.abs(p[1] - y) < 6).map((p) => Math.abs(p[0])));
  s.pts.forEach((a, i) => {
    const b = s.pts[(i + 1) % s.pts.length];
    if ((a[1] - y) * (b[1] - y) > 0 || a[1] === b[1]) return;
    w = Math.max(w, Math.abs(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])));
  });
  return w;
};

// ---- Faces: moods and visemes as numbers, so they blend ------------------------------------------------

type Face = { browL: number; browR: number; browTilt: number; eyeOpen: number; happyEyes: number; smile: number; mouthO: number; cheeks: number; tilt: number; lookX: number; lookY: number };
const FACES: Record<Mood, Face> = {
  neutral: { browL: 0, browR: 0, browTilt: 0, eyeOpen: 1, happyEyes: 0, smile: 0.45, mouthO: 0, cheeks: 0.45, tilt: 0, lookX: 0, lookY: 0 },
  happy: { browL: -3, browR: -3, browTilt: -2, eyeOpen: 0.95, happyEyes: 1, smile: 1, mouthO: 0, cheeks: 0.85, tilt: -2, lookX: 0, lookY: 0 },
  curious: { browL: -7, browR: 1, browTilt: 4, eyeOpen: 1.12, happyEyes: 0, smile: 0.15, mouthO: 0, cheeks: 0.35, tilt: 6, lookX: 0.4, lookY: -0.2 },
  surprised: { browL: -9, browR: -9, browTilt: -3, eyeOpen: 1.4, happyEyes: 0, smile: 0, mouthO: 9, cheeks: 0.25, tilt: 0, lookX: 0, lookY: 0 },
  proud: { browL: -2, browR: -2, browTilt: 3, eyeOpen: 0.62, happyEyes: 0, smile: 0.9, mouthO: 0, cheeks: 0.7, tilt: -4, lookX: 0, lookY: -0.3 },
};
const blendFace = (a: Face, b: Face, k: number): Face => Object.fromEntries(Object.keys(a).map((key) => [key, lerp(a[key as keyof Face], b[key as keyof Face], k)])) as Face;

/** Mouth shapes: X rest, A lips pressed (m b p), B teeth and most consonants (e i s t), D wide (a), E round (o), F pucker (u w). */
const VISEMES = { X: { w: 11, h: 0 }, A: { w: 9, h: 0.3 }, B: { w: 11, h: 4.5 }, D: { w: 12.5, h: 13 }, E: { w: 8, h: 11 }, F: { w: 5.5, h: 6.5 } };
type Viseme = keyof typeof VISEMES;
function visemeOf(ch: string): Viseme {
  const c = ch.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if ('mbp'.includes(c)) return 'A';
  if (c === 'a') return 'D';
  if (c === 'o') return 'E';
  if ('uwq'.includes(c)) return 'F';
  return 'B';
}
/** The viseme at a point p (0–1) through a word: its letters spread over the word, vowels held twice as long. */
function visemeIn(word: string, p: number): Viseme {
  const letters = [...word.replace(/[^\p{L}]/gu, '')];
  if (!letters.length) return 'B';
  const weights = letters.map((c) => (/[aeiouyáéíóúü]/i.test(c) ? 2 : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  for (let i = 0; i < letters.length; i++) { acc += weights[i] / total; if (p < acc) return visemeOf(letters[i]); }
  return visemeOf(letters.at(-1)!);
}

// ---- Voice helpers: the stage's kit.mouth and kit.blink, and the rig's own when it has no kit -----------

/** How open a speaking mouth is (0–1) at time t: shut between words, about once per syllable within one. */
export function mouthAt(words: Word[], t: number) {
  const w = words.find((x) => t >= x.start && t < x.end);
  if (!w) return 0;
  const syl = Math.max(1, (w.word.match(/[aeiouyáéíóúü]+/gi) || []).length);
  const p = (t - w.start) / Math.max(0.05, w.end - w.start);
  return 0.25 + 0.75 * Math.abs(Math.sin(Math.PI * syl * p));
}
/** Eyes shut for ~0.12 s every 2.8–4.4 s, the same on every render. */
export function blinkAt(t: number, seed = 1) {
  let at = 1.2 + (seed % 7) * 0.31;
  for (let i = 0; at <= t; i++) {
    if (t < at + 0.12) return true;
    at += 2.8 + 1.6 * Math.abs(Math.sin(i * 12.9898 + seed));
  }
  return false;
}

// ---- Arms: two bones, solved by the law of cosines -----------------------------------------------------

type V = [number, number];
/** Elbow and hand for a shoulder s reaching for target h, bones a and b; the elbow bends away from the body. */
function ik(s: V, h: V, a: number, b: number, outward: number): { e: V; h: V } {
  const dx = h[0] - s[0], dy = h[1] - s[1];
  const d = Math.max(1e-3, Math.min(Math.hypot(dx, dy), a + b - 0.01));
  const ang = Math.atan2(dy, dx);
  const phi = Math.acos(Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d))));
  const hand: V = [s[0] + Math.cos(ang) * d, s[1] + Math.sin(ang) * d];
  const e1: V = [s[0] + Math.cos(ang + phi) * a, s[1] + Math.sin(ang + phi) * a];
  const e2: V = [s[0] + Math.cos(ang - phi) * a, s[1] + Math.sin(ang - phi) * a];
  // Outward first; for a hand raised above the shoulder, the elbow also prefers to stay low.
  const score = (e: V) => e[0] * outward + e[1] * 0.35;
  return { e: score(e1) >= score(e2) ? e1 : e2, h: hand };
}

// ---- The rig ---------------------------------------------------------------------------------------

type Ev = { t0: number; dur: number };
type GestureEv = Ev & { act: Act; target?: V; side?: 1 | -1 };
type Pose = { x: number; y: number; rot: number; sx: number; sy: number; alpha: number };
const GESTURE_DUR: Record<Act, number> = { wave: 1.7, point: 1.9, nod: 1.1, think: 2.2, celebrate: 1.5, shrug: 1.3, listen: 3 };
const MOVE_DUR: Record<Move, number> = { drop: 1.0, pop: 0.75, slide: 0.85, hop: 1.1 };

export type Character = {
  svg: SVGSVGElement;
  look: Required<Omit<Look, 'name' | 'mood'>> & { name?: string; colors: { body: string; accent: string; ink: string } };
  enter: (tl: Timeline, move?: Move, t?: number) => Character;
  exit: (tl: Timeline, move?: Move, t?: number) => Character;
  say: (tl: Timeline, o?: { from?: number; to?: number }) => Character;
  do: (tl: Timeline, act: Act, t?: number, o?: { dur?: number }) => Character;
  point: (tl: Timeline, target: { left: number; top: number; width: number; height: number } | { x: number; y: number }, t?: number, o?: { dur?: number }) => Character;
  mood: (tl: Timeline, mood: Mood, t?: number) => Character;
  /** Re-aim every point gesture at a screen point (for a target that moves, e.g. under a camera); call before draw. */
  aim: (x: number, y: number) => void;
  draw: (t: number) => void;
};

/**
 * character(el, look, env): draws a character filling `el` (an SVG 200×240 units, feet at the bottom
 * centre, overflow visible) and returns its controls. Every method schedules on scene time; draw(t)
 * paints the pose at t and depends on nothing else, so any frame can be drawn in any order.
 */
export function character(el: HTMLElement, lookIn: Look = {}, env: Env = {}): Character {
  // Colours go into SVG attributes: only CSS colours pass.
  const css = (c?: string) => (c && typeof CSS !== 'undefined' && CSS.supports('color', c) ? c : undefined);
  const colors = { body: css(lookIn.colors?.body) ?? '#6d5efc', accent: css(lookIn.colors?.accent) ?? '#ffb347', ink: css(lookIn.colors?.ink) ?? '#1d1f24' };
  const look = { name: lookIn.name, body: lookIn.body ?? 'round', colors, eyes: lookIn.eyes ?? 'oval', brows: lookIn.brows ?? true, accessory: lookIn.accessory ?? 'none', arms: lookIn.arms ?? true, feet: lookIn.feet ?? true } as Character['look'];
  if (!['blob', 'round', 'pill', 'drop', 'box'].includes(look.body)) throw new Error(`character: no body "${look.body}" (blob, round, pill, drop, box)`);
  const words = env.words ?? (() => []);
  const mouthAmp = env.mouth ?? ((t: number) => mouthAt(words(), t));
  const blink = env.blink ?? blinkAt;
  const sh = shapeOf(look.body);
  const FEET = look.feet ? 12 : 0;
  const GROUND = 226;
  const bodyBase = -(sh.hh + FEET);          // body centre, relative to the feet point
  const eyeW = sh.hw * 0.34, eyeY = sh.faceY, mouthY = sh.faceY + 21;
  const shoulderY = sh.hh * 0.2;
  const shoulderX = widthAt(sh, shoulderY) * 0.9;
  const topY = Math.min(...sh.pts.map((p) => p[1]));
  const L1 = 28, L2 = 27;
  const shade = `color-mix(in srgb, ${colors.body} 72%, #000)`;
  // An outline (colors.outline) separates a dark body from its own arms and from a dark ground.
  const ol = css(lookIn.colors?.outline);
  const olStroke = ol ? ` stroke="${ol}" stroke-width="4" stroke-linejoin="round"` : '';
  const mouthFill = `color-mix(in srgb, ${colors.ink} 82%, ${colors.accent})`;

  // ---- The SVG, built once; draw() only sets attributes.
  const svg = document.createElementNS(NS, 'svg') as SVGSVGElement;
  svg.setAttribute('viewBox', '0 0 200 240');
  svg.setAttribute('overflow', 'visible');
  Object.assign(svg.style, { width: '100%', height: '100%', display: 'block', overflow: 'visible' });
  const accessory = (() => {
    if (look.accessory === 'sprout') return `<g class="acc"><path d="M0 2 C0 -10 -1 -18 1 -30" stroke="${shade}" stroke-width="5" fill="none" stroke-linecap="round"/>
      <path d="M0 -24 C-14 -42 -36 -40 -42 -29 C-30 -18 -12 -16 0 -24Z" fill="${colors.accent}"/>
      <path d="M1 -30 C13 -49 38 -49 44 -36 C32 -23 13 -21 1 -30Z" fill="color-mix(in srgb, ${colors.accent} 70%, #fff)"/></g>`;
    if (look.accessory === 'antenna') return `<g class="acc"><path d="M0 2 Q-2 -16 0 -30" stroke="${shade}" stroke-width="4.5" fill="none" stroke-linecap="round"/>
      <circle cx="0" cy="-36" r="12" fill="${colors.accent}" opacity=".25"/><circle cx="0" cy="-36" r="7.5" fill="${colors.accent}"/><circle cx="-2.4" cy="-38.4" r="2.4" fill="#fff" opacity=".8"/></g>`;
    return '';
  })();
  const hw = sh.hw;
  const headset = look.accessory === 'headset' ? `<g class="headset">
      <path d="M${f1(-hw * 0.93)} ${f1(eyeY - 2)} C${f1(-hw * 0.9)} ${f1(topY - 34)} ${f1(hw * 0.9)} ${f1(topY - 34)} ${f1(hw * 0.93)} ${f1(eyeY - 2)}" stroke="${colors.ink}" stroke-width="6" fill="none" stroke-linecap="round"/>
      <rect x="${f1(-hw - 9)}" y="${f1(eyeY - 18)}" width="18" height="32" rx="8" fill="${colors.accent}" stroke="${colors.ink}" stroke-width="2.5"/>
      <rect x="${f1(hw - 9)}" y="${f1(eyeY - 18)}" width="18" height="32" rx="8" fill="${colors.accent}" stroke="${colors.ink}" stroke-width="2.5"/>
      <path d="M${f1(hw - 2)} ${f1(eyeY + 10)} Q${f1(hw - 6)} ${f1(mouthY + 10)} ${f1(eyeW * 0.7)} ${f1(mouthY + 6)}" stroke="${colors.ink}" stroke-width="3" fill="none" stroke-linecap="round"/>
      <circle cx="${f1(eyeW * 0.62)}" cy="${f1(mouthY + 6)}" r="4.5" fill="${colors.ink}"/></g>` : '';
  const arm = (side: string) => look.arms ? `<g class="arm-${side}">${ol ? `<path class="bone-o" stroke="${ol}" stroke-width="15" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` : ''}<path class="bone" stroke="${shade}" stroke-width="9" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle class="hand" r="8.5" fill="${colors.body}" stroke="${ol ?? shade}" stroke-width="${ol ? 3.5 : 2.5}"/></g>` : '';
  svg.innerHTML = `<ellipse class="shadow" cx="100" cy="${GROUND + 2}" rx="${f1(hw * 0.86)}" ry="7" fill="#000" opacity=".18"/>
    <g class="root">
      ${look.feet ? `<ellipse class="foot-l" cx="${f1(-hw * 0.38)}" cy="-6" rx="16" ry="8.5" fill="${shade}"${olStroke}/><ellipse class="foot-r" cx="${f1(hw * 0.38)}" cy="-6" rx="16" ry="8.5" fill="${shade}"${olStroke}/>` : ''}
      <g class="body">
        <g class="acc-pivot" transform="translate(0 ${f1(topY + 4)})">${accessory}</g>
        ${arm('back')}
        <path d="${pathOf(sh.pts, true)}" fill="${colors.body}"${olStroke}/>
        <ellipse cx="${f1(-hw * 0.42)}" cy="${f1(-sh.hh * 0.62)}" rx="${f1(hw * 0.3)}" ry="${f1(sh.hh * 0.16)}" transform="rotate(-24 ${f1(-hw * 0.42)} ${f1(-sh.hh * 0.62)})" fill="#fff" opacity=".16"/>
        <g class="face">
          <ellipse class="cheek" cx="${f1(-eyeW - 11)}" cy="${f1(eyeY + 14)}" rx="9" ry="5" fill="${colors.accent}"/>
          <ellipse class="cheek" cx="${f1(eyeW + 11)}" cy="${f1(eyeY + 14)}" rx="9" ry="5" fill="${colors.accent}"/>
          <g class="eye-l"><ellipse class="ball" fill="${colors.ink}"/><circle class="glint" r="2.6" fill="#fff"/><path class="lid" stroke="${colors.ink}" stroke-width="3.6" fill="none" stroke-linecap="round"/></g>
          <g class="eye-r"><ellipse class="ball" fill="${colors.ink}"/><circle class="glint" r="2.6" fill="#fff"/><path class="lid" stroke="${colors.ink}" stroke-width="3.6" fill="none" stroke-linecap="round"/></g>
          ${look.brows ? `<path class="brow-l" stroke="${colors.ink}" stroke-width="3.4" stroke-linecap="round" fill="none"/><path class="brow-r" stroke="${colors.ink}" stroke-width="3.4" stroke-linecap="round" fill="none"/>` : ''}
          <path class="mouth" fill="${mouthFill}" stroke="${colors.ink}" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/>
          <ellipse class="tongue" fill="${colors.accent}"/>
        </g>
        ${headset}
        ${arm('front')}
      </g>
    </g>`;
  el.appendChild(svg);
  const q = (s: string) => svg.querySelector(s) as SVGElement | null;
  const armOf = (g: SVGElement | null) => g && { bone: g.querySelector('.bone')!, boneO: g.querySelector('.bone-o'), hand: g.querySelector('.hand')! };
  const parts = {
    shadow: q('.shadow')!, root: q('.root')!, body: q('.body')!, acc: q('.acc'), face: q('.face')!,
    cheeks: [...svg.querySelectorAll('.cheek')] as SVGElement[], mouth: q('.mouth')!, tongue: q('.tongue')!,
    eyes: [q('.eye-l')!, q('.eye-r')!].map((e) => ({ ball: e.querySelector('.ball')!, glint: e.querySelector('.glint')!, lid: e.querySelector('.lid')! })),
    brows: [q('.brow-l'), q('.brow-r')], feet: [q('.foot-l'), q('.foot-r')],
    arms: { back: armOf(q('.arm-back')), front: armOf(q('.arm-front')) },
  };

  // Offscreen distances (in rig units) for entrances and exits, from where the element sits.
  const box = el.getBoundingClientRect();
  const unit = Math.max(1e-3, box.width / 200);
  const vw = el.ownerDocument.defaultView?.innerWidth ?? 1920;
  const fromRight = box.left + box.width / 2 > vw / 2;
  const offY = (box.top + box.height) / unit + 60;
  const offX = (fromRight ? vw - box.left : box.right) / unit + 40;
  const side = fromRight ? 1 : -1;

  // ---- What is scheduled.
  let enterEv: (Ev & { move: Move }) | null = null;
  let exitEv: (Ev & { move: Move }) | null = null;
  const moods: { t0: number; mood: Mood }[] = [{ t0: -1, mood: lookIn.mood ?? 'neutral' }];
  const gestures: GestureEv[] = [];
  let speak: { from: number; to: number } | null = null;
  const extend = (tl: Timeline, end: number) => { tl?.to({}, { duration: 0.001 }, Math.max(0, end)); };

  // ---- Pose: a pure function of t.
  const moveBy = (m: Move, u: number, out: boolean): Pose => {
    const p: Pose = { x: 0, y: 0, rot: 0, sx: 1, sy: 1, alpha: 1 };
    if (m === 'drop') {
      if (!out) {
        if (u < 0.42) { const k = u / 0.42; p.y = -offY * (1 - k * k); p.sy = 1.14; p.sx = 0.9; }
        else { const v = u - 0.42, a = 0.3 * Math.exp(-6.5 * v) * Math.cos(15 * v); p.sy = 1 - a; p.sx = 1 + a * 0.8; }
      } else {
        if (u < 0.16) { const a = 0.22 * Math.sin((u / 0.16) * Math.PI / 2); p.sy = 1 - a; p.sx = 1 + a * 0.7; }
        else { const k = (u - 0.16) / 0.5; p.y = -offY * k * k; p.sy = 1.15; p.sx = 0.9; }
      }
    } else if (m === 'pop') {
      const s = out ? Math.max(0, 1 - Math.pow(u / 0.5, 2) * (1 + 1.6 * (1 - u / 0.5))) : 1 - Math.exp(-7 * u) * Math.cos(13 * u);
      p.sx = p.sy = Math.max(0, s); p.alpha = out ? clamp01(1 - (u - 0.35) / 0.15) : clamp01(u * 8);
    } else if (m === 'slide') {
      const k = out ? Math.pow(clamp01(u / 0.7), 3) : 1 - expoOut(u / 0.8);
      p.x = side * offX * k;
      p.rot = out ? side * 10 * k : -side * 14 * Math.exp(-5 * u) * Math.sin(9 * u) + side * 12 * k;
    } else {
      // Hop: two arcs from (or to) the near edge, squashing on each landing.
      const k = out ? clamp01(u / 1.0) : 1 - clamp01(u / 1.0);
      p.x = side * offX * (out ? k * k : k * (0.6 + 0.4 * k));
      const ph = u * 2;
      const arc = Math.abs(Math.sin(Math.PI * ph));
      p.y = -70 * arc * (out ? 1 : 1 - clamp01(u - 0.9) * 10);
      const land = 0.22 * Math.exp(-18 * Math.min(ph % 1, 1 - (ph % 1)) / 2) * (u < 1 ? 1 : 0);
      p.sy = 1 - land * (arc < 0.15 ? 1 : 0) + arc * 0.08; p.sx = 2 - p.sy;
      if (!out && u >= 1) { const v = u - 1, a = 0.2 * Math.exp(-7 * v) * Math.cos(15 * v); p.sy = 1 - a; p.sx = 1 + a * 0.7; }
    }
    return p;
  };
  const rootPose = (t: number): Pose => {
    if (enterEv && t < enterEv.t0) return { x: 0, y: 0, rot: 0, sx: 1, sy: 1, alpha: 0 };
    if (exitEv && t >= exitEv.t0) {
      const u = t - exitEv.t0;
      if (u >= exitEv.dur) return { x: 0, y: 0, rot: 0, sx: 1, sy: 1, alpha: 0 };
      return moveBy(exitEv.move, u, true);
    }
    if (enterEv && t < enterEv.t0 + enterEv.dur + 0.6) return moveBy(enterEv.move, t - enterEv.t0, false);
    return { x: 0, y: 0, rot: 0, sx: 1, sy: 1, alpha: 1 };
  };
  const faceAt = (t: number): Face => {
    let face = FACES[moods[0].mood];
    for (let i = 1; i < moods.length; i++) {
      const m = moods[i];
      if (t < m.t0) break;
      face = blendFace(face, FACES[m.mood], smooth((t - m.t0) / 0.35));
    }
    return face;
  };
  const weightOf = (g: GestureEv, t: number) => {
    const u = t - g.t0;
    if (u <= 0 || u >= g.dur) return 0;
    return smooth(u / 0.28) * smooth((g.dur - u) / 0.32);
  };
  const shoulder = (s: 1 | -1): V => [s * shoulderX, shoulderY];
  const rest = (s: 1 | -1, t: number): V => [s * (shoulderX + 12), shoulderY + 40 + 1.5 * Math.sin(t * 1.9 + s)];

  type Rig = { hands: Record<'1' | '-1', V>; lean: number; dy: number; face: Partial<Face>; nod: number };
  const gesturePose = (t: number, base?: Face): Rig => {
    const baseFace = () => (base ??= faceAt(t));
    const hands: Record<'1' | '-1', V> = { '1': rest(1, t), '-1': rest(-1, t) };
    const r: Rig = { hands, lean: 0, dy: 0, face: {}, nod: 0 };
    const reach = (s: 1 | -1, target: V, w: number) => { hands[String(s) as '1' | '-1'] = [lerp(hands[String(s) as '1' | '-1'][0], target[0], w), lerp(hands[String(s) as '1' | '-1'][1], target[1], w)]; };
    for (const g of gestures) {
      const w = weightOf(g, t);
      if (!w) continue;
      const u = t - g.t0;
      const setFace = (f: Partial<Face>) => { for (const [k, v] of Object.entries(f)) r.face[k as keyof Face] = lerp((r.face[k as keyof Face] as number | undefined) ?? baseFace()[k as keyof Face], v as number, w); };
      if (g.act === 'wave') {
        const s = side === 1 ? -1 : 1;   // the hand away from the near edge waves
        const S = shoulder(s);
        reach(s, [S[0] + s * (30 + 13 * Math.sin(u * TAU * 2.3)), S[1] - 50 - 4 * Math.abs(Math.cos(u * TAU * 2.3))], w);
        r.lean += -s * 3 * w;
        setFace({ smile: 1, cheeks: 0.8 });
      } else if (g.act === 'point' && g.target) {
        const s = g.side ?? 1, S = shoulder(s);
        const dx = g.target[0] - S[0], dy = g.target[1] - S[1], d = Math.hypot(dx, dy) || 1;
        // A jab: out past full reach, then settle.
        const ext = (L1 + L2) * (0.88 + 0.1 * (1 - Math.exp(-9 * u) * Math.cos(12 * u)));
        reach(s, [S[0] + (dx / d) * ext, S[1] + (dy / d) * ext], w);
        r.lean += s * 4 * w;
        setFace({ lookX: Math.max(-1, Math.min(1, dx / d)), lookY: Math.max(-1, Math.min(1, dy / d)) * 0.7, browL: -3, browR: -3 });
      } else if (g.act === 'nod') {
        r.nod += 6 * Math.max(0, Math.sin(u * TAU * 1.7)) * w;
        setFace({ lookY: 0.4, smile: 0.7 });
      } else if (g.act === 'think') {
        const s = side === 1 ? -1 : 1;
        reach(s, [s * eyeW * 0.6, mouthY + 14], w);
        r.lean += s * 2.5 * w;
        setFace({ lookX: -s * 0.6, lookY: -0.8, browL: s > 0 ? -1 : -7, browR: s > 0 ? -7 : -1, smile: 0.05, tilt: s * 5 });
      } else if (g.act === 'celebrate') {
        const shake = 6 * Math.sin(u * 15);
        reach(1, [shoulderX + 22, shoulderY - 62 + shake], w);
        reach(-1, [-shoulderX - 22, shoulderY - 62 - shake], w);
        r.dy += -26 * Math.abs(Math.sin(Math.min(u, 1.05) * Math.PI * 1.9)) * w;
        setFace({ happyEyes: 1, smile: 1, mouthO: 7, cheeks: 1 });
      } else if (g.act === 'listen') {
        // Someone else is talking: eyes and head turn in, toward the middle of the screen, with a slow nod now and then.
        r.lean += -side * 2 * w;
        r.nod += 3 * Math.max(0, Math.sin(u * TAU * 0.45)) * w;
        setFace({ lookX: -side * 0.95, lookY: 0.1, tilt: -side * 5, smile: 0.55, browL: -2, browR: -2 });
      } else if (g.act === 'shrug') {
        reach(1, [shoulderX + 40, shoulderY - 4], w);
        reach(-1, [-shoulderX - 40, shoulderY - 4], w);
        r.dy += -5 * w;
        setFace({ browL: -8, browR: -8, smile: 0.05, tilt: 6, lookY: -0.2 });
      }
    }
    return r;
  };
  // The body's own idle (breath, sway) plus what gestures add; used for follow-through too.
  const bodyAt = (t: number, face?: Face) => {
    const g = gesturePose(t, face);
    const talking = speak && t >= speak.from && t <= speak.to && mouthAmp(t) > 0;
    return { g, sway: 1.4 * Math.sin((t * TAU) / 5.3) + g.lean, breath: Math.sin((t * TAU) / 3.4), bob: talking ? 1.6 * Math.sin(t * 9) : 0 };
  };

  const setT = (n: Element | null, v: string) => n?.setAttribute('transform', v);
  const draw = (t: number) => {
    const p = rootPose(t);
    svg.style.opacity = String(p.alpha);
    if (p.alpha <= 0) return;
    const base = faceAt(t);
    const b = bodyAt(t, base);
    const face = { ...base, ...b.g.face } as Face;
    setT(parts.root, `translate(${f1(100 + p.x)} ${f1(GROUND + p.y + b.g.dy)}) rotate(${f1(p.rot)}) scale(${p.sx.toFixed(3)} ${p.sy.toFixed(3)})`);
    // The shadow stays on the ground, smaller the higher the character is.
    const lift = clamp01(-(p.y + b.g.dy) / 220);
    parts.shadow.setAttribute('transform', `translate(${f1(100 + p.x)} 0) scale(${(1 - lift * 0.6).toFixed(3)} 1) translate(-100 0)`);
    parts.shadow.setAttribute('opacity', (0.18 * (1 - lift * 0.7) * p.alpha).toFixed(3));
    const bx = 1 - 0.012 * b.breath, by = 1 + 0.018 * b.breath + (face.tilt < -2 ? 0.015 : 0);
    // Body pivots at its bottom (just above the feet).
    setT(parts.body, `translate(0 ${f1(-FEET + b.bob)}) rotate(${f1(b.sway)}) scale(${bx.toFixed(4)} ${by.toFixed(4)}) translate(0 ${f1(-sh.hh)})`);
    // Feet: lift a little off the ground in the air.
    for (const ft of parts.feet) if (ft) setT(ft, `translate(0 ${f1(Math.min(0, (p.y + b.g.dy) * 0.04))})`);

    // Accessory follow-through: it lags the body's motion (sampled at t and t − 0.05), and sways on its own.
    if (parts.acc) {
      const back = bodyAt(t - 0.05), pb = rootPose(t - 0.05);
      const vx = (p.x - pb.x) / 0.05, vy = (p.y + b.g.dy - pb.y - back.g.dy) / 0.05, vr = (b.sway + p.rot - back.sway - pb.rot) / 0.05;
      const ang = Math.max(-28, Math.min(28, -vx * 0.02 - vr * 0.5 + Math.sign(vx || 1) * Math.min(14, Math.abs(vy) * 0.01) + 4 * Math.sin((t * TAU) / 2.2)));
      setT(parts.acc, `rotate(${f1(ang)})`);
    }

    // Face: head tilt and nod move the features together.
    setT(parts.face, `translate(${f1(face.lookX * 2)} ${f1(face.lookY * 1.5 + b.g.nod)}) rotate(${f1(face.tilt)} 0 ${f1(eyeY)})`);
    const shut = blink(t, 3);
    for (const [i, { ball, glint, lid }] of parts.eyes.entries()) {
      const s = i ? 1 : -1, cx = s * eyeW + face.lookX * 3, cy = eyeY + face.lookY * 2.5;
      const [rx, ry] = look.eyes === 'dot' ? [5.6, 5.6] : [7.4, 9.6];
      const arcEyes = look.eyes === 'arc' || face.happyEyes > 0.5;
      const open = !shut && !arcEyes;
      ball.setAttribute('cx', f1(cx)); ball.setAttribute('cy', f1(cy));
      ball.setAttribute('rx', f1(rx)); ball.setAttribute('ry', f1(Math.max(1, ry * face.eyeOpen)));
      glint.setAttribute('cx', f1(cx + 2.4)); glint.setAttribute('cy', f1(cy - ry * face.eyeOpen * 0.35));
      ball.setAttribute('opacity', open ? '1' : '0'); glint.setAttribute('opacity', open ? '1' : '0');
      // Shut: a lid curve; happy (or arc eyes): an upturned arc.
      const w = rx + 1.5;
      lid.setAttribute('d', shut ? `M${f1(cx - w)} ${f1(cy)} Q${f1(cx)} ${f1(cy + 7)} ${f1(cx + w)} ${f1(cy)}` : `M${f1(cx - w)} ${f1(cy + 3)} Q${f1(cx)} ${f1(cy - 8)} ${f1(cx + w)} ${f1(cy + 3)}`);
      lid.setAttribute('opacity', open ? '0' : '1');
      const brow = parts.brows[i];
      if (brow) {
        const by2 = cy - ry * Math.max(0.8, face.eyeOpen) - 8 + (i ? face.browR : face.browL);
        const tilt = s * face.browTilt;
        brow.setAttribute('d', `M${f1(cx - 8)} ${f1(by2 + tilt)} Q${f1(cx)} ${f1(by2 - 3)} ${f1(cx + 8)} ${f1(by2 - tilt)}`);
      }
    }
    for (const c of parts.cheeks) c.setAttribute('opacity', (0.5 * face.cheeks).toFixed(3));

    // Mouth: the viseme of the word being said, opened by the narration's amplitude, smoothed over 70 ms.
    const shapeAt = (tt: number) => {
      if (!speak || tt < speak.from || tt > speak.to) return { w: VISEMES.X.w, h: 0 };
      const a = mouthAmp(tt);
      if (a <= 0) return { w: VISEMES.X.w, h: 0 };
      const wd = words().find((x) => tt >= x.start && tt < x.end);
      const v = VISEMES[wd ? visemeIn(wd.word, (tt - wd.start) / Math.max(0.05, wd.end - wd.start)) : 'B'];
      return { w: v.w, h: v.h * (0.45 + 0.55 * a) };
    };
    const ms = [shapeAt(t), shapeAt(t - 0.035), shapeAt(t - 0.07)];
    const mw = (ms[0].w * 2 + ms[1].w + ms[2].w) / 4 + (face.smile - 0.45) * 3;
    const mh = Math.max((ms[0].h * 2 + ms[1].h + ms[2].h) / 4, face.mouthO);
    const sm = face.smile * 7 * (1 - Math.min(1, mh / 10));
    if (mh < 1.2) {
      parts.mouth.setAttribute('d', `M${f1(-mw)} ${f1(mouthY - sm * 0.3)} Q0 ${f1(mouthY + sm)} ${f1(mw)} ${f1(mouthY - sm * 0.3)}`);
      parts.mouth.setAttribute('fill', 'none');
      parts.tongue.setAttribute('opacity', '0');
    } else {
      const w = mw * (mh > 9 && mw < 9 ? 0.9 : 1);
      parts.mouth.setAttribute('d', `M${f1(-w)} ${f1(mouthY - sm * 0.2)} Q0 ${f1(mouthY - mh * 0.35 + sm * 0.25)} ${f1(w)} ${f1(mouthY - sm * 0.2)} Q0 ${f1(mouthY + mh * 1.6 + sm * 0.6)} ${f1(-w)} ${f1(mouthY - sm * 0.2)}Z`);
      parts.mouth.setAttribute('fill', mouthFill);
      const show = clamp01((mh - 5) / 4);
      parts.tongue.setAttribute('cx', '0'); parts.tongue.setAttribute('cy', f1(mouthY + mh * 0.55));
      parts.tongue.setAttribute('rx', f1(w * 0.5)); parts.tongue.setAttribute('ry', f1(Math.max(0.5, mh * 0.2)));
      parts.tongue.setAttribute('opacity', show.toFixed(2));
    }

    // Arms: each hand to its target, the elbow solved by IK.
    if (look.arms) {
      for (const s of [1, -1] as const) {
        const node = (s === 1) === (side === 1) ? parts.arms.back : parts.arms.front;
        if (!node) continue;
        const S = shoulder(s);
        const { e, h } = ik(S, b.g.hands[String(s) as '1' | '-1'], L1, L2, s);
        const c: V = [2 * e[0] - (S[0] + h[0]) / 2, 2 * e[1] - (S[1] + h[1]) / 2];
        const d = `M${f1(S[0])} ${f1(S[1])} Q${f1(c[0])} ${f1(c[1])} ${f1(h[0])} ${f1(h[1])}`;
        node.bone.setAttribute('d', d); node.boneO?.setAttribute('d', d);
        node.hand.setAttribute('cx', f1(h[0])); node.hand.setAttribute('cy', f1(h[1]));
      }
    }
  };

  // Screen point → rig units in the body's frame (at rest), for pointing.
  const toBody = (x: number, y: number): V => {
    const m = svg.getScreenCTM();
    if (!m) return [x, y];
    const pt = new DOMPoint(x, y).matrixTransform(m.inverse());
    return [pt.x - 100, pt.y - GROUND + FEET + sh.hh];
  };

  const c: Character = {
    svg, look,
    enter(tl, move = 'drop', t = 0) {
      if (!MOVE_DUR[move]) throw new Error(`character: no entrance "${move}" (${MOVES.join(', ')})`);
      enterEv = { t0: t, dur: MOVE_DUR[move], move };
      env.sfx?.(t + (move === 'drop' ? 0.42 : move === 'hop' ? 0.5 : 0.05), move === 'drop' ? 'thud' : move === 'pop' ? 'pop' : 'slide', 0.25);
      extend(tl, t + MOVE_DUR[move] + 0.6);
      return c;
    },
    exit(tl, move = 'hop', t = 0) {
      if (!MOVE_DUR[move]) throw new Error(`character: no exit "${move}" (${MOVES.join(', ')})`);
      exitEv = { t0: t, dur: MOVE_DUR[move], move };
      extend(tl, t + MOVE_DUR[move]);
      return c;
    },
    say(tl, o = {}) {
      const ws = words();
      speak = { from: o.from ?? 0, to: o.to ?? (ws.at(-1)?.end ?? 0) + 0.5 };
      extend(tl, speak.to);
      return c;
    },
    do(tl, act, t = 0, o = {}) {
      if (!GESTURE_DUR[act]) throw new Error(`character: no gesture "${act}" (${ACTS.join(', ')})`);
      if (act === 'point') throw new Error('character: point needs a target: c.point(tl, rect, t)');
      gestures.push({ act, t0: t, dur: o.dur ?? GESTURE_DUR[act] });
      extend(tl, t + (o.dur ?? GESTURE_DUR[act]));
      return c;
    },
    point(tl, target, t = 0, o = {}) {
      const [x, y] = 'x' in target ? [target.x, target.y] : [target.left + target.width / 2, target.top + target.height / 2];
      const tb = toBody(x, y);
      gestures.push({ act: 'point', t0: t, dur: o.dur ?? GESTURE_DUR.point, target: tb, side: tb[0] >= 0 ? 1 : -1 });
      extend(tl, t + (o.dur ?? GESTURE_DUR.point));
      return c;
    },
    mood(tl, mood, t = 0) {
      if (!FACES[mood]) throw new Error(`character: no mood "${mood}" (${MOODS.join(', ')})`);
      moods.push({ t0: t, mood });
      moods.sort((a, b) => a.t0 - b.t0);
      extend(tl, t + 0.4);
      return c;
    },
    aim(x, y) {
      if (!gestures.some((g) => g.act === 'point')) return;
      const tb = toBody(x, y);
      for (const g of gestures) if (g.act === 'point') { g.target = tb; g.side = tb[0] >= 0 ? 1 : -1; }
    },
    draw,
  };
  draw(0);
  return c;
}
