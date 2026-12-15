// Motion helpers for scenes, all pure functions of time so a seeked frame lands exactly.
// burst and smooth from anatomy's kit/gl.mjs by Ryan (https://github.com/wheresryan22/anatomy), MIT,
// Copyright (c) 2026 Ryan; settle is the closed form of its critically damped spring. The eases are
// fun-isometric's After Effects curves (see motions.ts), registered as GSAP CustomEases by the stage.
import { EASY, OUT, POP, SNAP } from './motions.ts';

export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** 0 → 1 between a and b, eased (smoothstep). */
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** A flash: rises to 1 over `rise` seconds of age, then decays with time constant `fall`. 0 before age 0. */
export const burst = (age: number, rise = 0.12, fall = 0.5) => (age > 0 ? smooth(0, rise, age) * Math.exp(-Math.max(0, age - rise) / fall) : 0);

/**
 * Critically damped approach from `from` to `to`, `age` seconds after it starts: no overshoot, about
 * 99% there after 6.6 × `seconds`. 0-age is `from`; before that it holds `from`.
 */
export const settle = (age: number, seconds = 0.25, from = 0, to = 1) => {
  if (age <= 0) return from;
  const x = age / seconds;
  return to + (from - to) * (1 + x) * Math.exp(-x);
};

/** Cubic béziers (x1, y1, x2, y2): EASY sways and floats, POP pops and slow returns, SNAP slot to slot, OUT dealt in. */
export const EASES = { EASY, POP, SNAP, OUT } as const;
