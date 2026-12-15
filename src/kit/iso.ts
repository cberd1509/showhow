// A small isometric drawing kit: project 3D points, extrude plans into shaded solids, ticks, depth sort,
// SVG out. Reduced from anatomy's kit/iso-kit.mjs by Ryan (https://github.com/wheresryan22/anatomy),
// MIT License, Copyright (c) 2026 Ryan. Kept: the projection, extrude (outline, creases, four light
// shades), slab, cylinder, ticks and fitProjection; added: theme colours and a parts → SVG helper with
// depth sort and explode. Bundled for scenes by src/kitbundle.ts and exposed as kit.iso.

export type Point3 = readonly [number, number, number];
export type Flat = readonly [number, number];
export type Projection = { origin: Flat; scale: number; azimuth?: number; elevation?: number };
export type Plan = { x: number; y: number; w: number; d: number; r?: number };

export const AZIMUTH = 45;
export const ELEVATION = 30;
const SHADES = 4;
const RAD = Math.PI / 180;
const UNIT = Math.sqrt(1.6);

export function cameraOf({ scale, azimuth = AZIMUTH, elevation = ELEVATION }: Projection) {
  const a = azimuth * RAD, e = elevation * RAD;
  return { sinA: Math.sin(a), cosA: Math.cos(a), sinE: Math.sin(e), cosE: Math.cos(e), k: scale * UNIT };
}

/** A world point (x, y on the floor, z up) on screen. */
export function project([x, y, z]: Point3, p: Projection): Flat {
  const { sinA, cosA, sinE, cosE, k } = cameraOf(p);
  return [p.origin[0] + (x * sinA - y * cosA) * k, p.origin[1] + ((x * cosA + y * sinA) * sinE - z * cosE) * k];
}
export function towardViewer(p: Projection): Flat {
  const { sinA, cosA } = cameraOf(p);
  return [cosA, sinA];
}
/** Larger is nearer the viewer: paint in ascending order. */
export function depthOf([x, y, z]: Point3, p: Projection) {
  const { sinA, cosA, sinE, cosE } = cameraOf(p);
  return (x * cosA + y * sinA) * cosE + z * sinE;
}

const tenth = (v: number) => { const t = (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, ''); return t === '-0' ? '0' : t; };
export function pathOf(points: ReadonlyArray<Flat>, closed = false) {
  if (!points.length) return '';
  return points.map(([x, y], i) => `${i ? 'L' : 'M'}${tenth(x)} ${tenth(y)}`).join('') + (closed ? 'Z' : '');
}

export function roundedPlan({ x, y, w, d, r = 0 }: Plan, steps = 8): Flat[] {
  const radius = Math.max(0, Math.min(r, w / 2, d / 2));
  const corners: Array<[number, number, number]> = [[x + w - radius, y + radius, -90], [x + w - radius, y + d - radius, 0], [x + radius, y + d - radius, 90], [x + radius, y + radius, 180]];
  const out: Flat[] = [];
  for (const [cx, cy, start] of corners) {
    const count = radius > 0 ? steps : 0;
    for (let s = 0; s <= count; s++) {
      const a = (start + (count ? (90 * s) / count : 45)) * RAD;
      out.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a)]);
    }
  }
  return out;
}
export function circleRing(cx: number, cy: number, radius: number, steps = 40): Flat[] {
  return Array.from({ length: steps }, (_, s) => { const a = (s / steps) * Math.PI * 2; return [cx + radius * Math.cos(a), cy + radius * Math.sin(a)] as Flat; });
}

function signedArea(pts: ReadonlyArray<Flat>) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length]; a += ax * by - bx * ay; }
  return a / 2;
}
const oriented = (pts: Flat[]) => (signedArea(pts) < 0 ? [...pts].reverse() : pts);
function convexHull(points: Flat[]): Flat[] {
  const s = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (s.length < 3) return s;
  const cross = (o: Flat, a: Flat, b: Flat) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Flat[] = [], upper: Flat[] = [];
  for (const p of s) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (let i = s.length - 1; i >= 0; i--) { const p = s[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}
function runsOf(flags: boolean[], want: boolean): number[][] {
  const n = flags.length, runs: number[][] = [];
  const start = flags.findIndex((f, i) => f !== flags[(i + n - 1) % n]);
  if (start < 0) return flags[0] === want ? [Array.from({ length: n + 1 }, (_, i) => i % n)] : [];
  let run: number[] | null = null;
  for (let s = 0; s < n; s++) {
    const i = (start + s) % n;
    if (flags[i] === want) { if (!run) run = [i]; run.push((i + 1) % n); }
    else if (run) { runs.push(run); run = null; }
  }
  if (run) runs.push(run);
  return runs;
}

export type Solid = { fill: string; outline: string; crease: string; top: string; shades: string[] };

/** A floor ring pushed up `height` from z: silhouette, outline, top face, and side faces in four light shades. */
export function extrude(ring: Flat[], z: number, height: number, p: Projection): Solid {
  const n = ring.length;
  const counter = signedArea(ring) > 0;
  const [vx, vy] = towardViewer(p);
  const { sinA, cosA } = cameraOf(p);
  const normals = ring.map(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % n];
    const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy) || 1;
    return (counter ? [dy / l, -dx / l] : [-dy / l, dx / l]) as Flat;
  });
  const facing = normals.map(([nx, ny]) => nx * vx + ny * vy > 1e-9);
  const top = ring.map(([x, y]) => project([x, y, z + height], p));
  const bottom = ring.map(([x, y]) => project([x, y, z], p));
  const outline: string[] = [], crease: string[] = [];
  for (const run of runsOf(facing, false)) outline.push(pathOf(run.map((i) => top[i])));
  for (const run of runsOf(facing, true)) {
    crease.push(pathOf(run.map((i) => top[i])));
    if (height > 0) outline.push(pathOf(run.map((i) => bottom[i])));
  }
  if (height > 0) for (let i = 0; i < n; i++) if (facing[(i + n - 1) % n] !== facing[i]) outline.push(pathOf([top[i], bottom[i]]));
  const buckets: string[][] = Array.from({ length: SHADES }, () => []);
  if (height > 0) {
    const [lx, ly] = [-sinA, cosA];
    for (let i = 0; i < n; i++) {
      if (!facing[i]) continue;
      const [nx, ny] = normals[i];
      const shade = Math.min(SHADES - 1, Math.max(0, Math.floor(((nx * lx + ny * ly + 1) / 2) * SHADES)));
      const j = (i + 1) % n;
      buckets[shade].push(pathOf(oriented([top[i], top[j], bottom[j], bottom[i]]), true));
    }
  }
  return { fill: pathOf(convexHull([...top, ...bottom]), true), outline: outline.join(''), crease: crease.join(''), top: pathOf(oriented(top), true), shades: buckets.map((b) => b.join('')) };
}
export const slab = (plan: Plan, z: number, height: number, p: Projection, steps = 8) => extrude(roundedPlan(plan, steps), z, height, p);
export const cylinder = (cx: number, cy: number, radius: number, z: number, height: number, p: Projection, steps = 32) => extrude(circleRing(cx, cy, radius, steps), z, height, p);

export const segment = (a: Point3, b: Point3, p: Projection) => pathOf([project(a, p), project(b, p)]);
export const lineOnTop = (a: Flat, b: Flat, z: number, p: Projection) => segment([a[0], a[1], z], [b[0], b[1], z], p);

/** Ruler ticks along x (or y) on a top face at height z: every `step`, a long one every `every`. */
export function topTicks(from: number, to: number, step: number, every: number, edge: number, z: number, lengths: Flat, p: Projection, axis: 'x' | 'y' = 'x') {
  const minor: string[] = [], major: string[] = [];
  const first = Math.ceil(from / step) * step;
  for (let at = first, i = Math.round(first / step); at <= to + 1e-9; at += step, i++) {
    const big = i % every === 0, l = big ? lengths[1] : lengths[0];
    const a: Flat = axis === 'x' ? [at, edge] : [edge, at], b: Flat = axis === 'x' ? [at, edge + l] : [edge + l, at];
    (big ? major : minor).push(lineOnTop(a, b, z, p));
  }
  return { minor: minor.join(''), major: major.join('') };
}
/** Ticks round a circle on a top face (a dial). */
export function radialTicks(cx: number, cy: number, radius: number, count: number, every: number, z: number, lengths: Flat, p: Projection) {
  const minor: string[] = [], major: string[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2, big = i % every === 0, inner = radius - (big ? lengths[1] : lengths[0]);
    const sx = Math.sin(a), sy = -Math.cos(a);
    (big ? major : minor).push(lineOnTop([cx + sx * inner, cy + sy * inner], [cx + sx * radius, cy + sy * radius], z, p));
  }
  return { minor: minor.join(''), major: major.join('') };
}

/** The projection that fits these world points in a width × height box. */
export function fitProjection(points: Point3[], width: number, height: number, { pad = 24, azimuth = AZIMUTH, elevation = ELEVATION } = {}): Projection {
  const unit: Projection = { origin: [0, 0], scale: 1, azimuth, elevation };
  const flat = points.map((pt) => project(pt, unit));
  const xs = flat.map(([x]) => x), ys = flat.map(([, y]) => y);
  const [l, r, u, d] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((width - pad * 2) / (r - l || 1), (height - pad * 2) / (d - u || 1));
  return { origin: [width / 2 - ((l + r) / 2) * scale, height / 2 - ((u + d) / 2) * scale], scale, azimuth, elevation };
}

// ---- Parts → SVG -----------------------------------------------------------------------------------

/**
 * A part of an object: a slab (a rounded box) or a cylinder, sitting at z with a height. `lift` is
 * how far it moves up when the object explodes (explode 1 = fully apart). `color` is any CSS colour;
 * its sides are shaded from it with one fixed light. `ticks` draws a ruler (slab) or dial (cylinder) on top.
 */
export type Part =
  | { kind: 'slab'; plan: Plan; z: number; h: number; color?: string; lift?: number; ticks?: boolean; label?: string }
  | { kind: 'cylinder'; cx: number; cy: number; r: number; z: number; h: number; color?: string; lift?: number; ticks?: boolean; label?: string };

/**
 * fit: 'pose' (default) fits the object as it stands at this `explode`, so the settled object fills
 * the box and the view pulls back as it opens; 'exploded' fits it fully apart, so the frame never moves.
 */
export type DrawOptions = { width: number; height: number; explode?: number; color?: string; line?: string; pad?: number; projection?: Projection; azimuth?: number; fit?: 'pose' | 'exploded' };

const SHADE_MIX = [46, 58, 70, 82]; // % of the colour (the rest black) per light shade, darkest first

function bounds(part: Part, lift: number): Point3[] {
  const z0 = part.z + lift, z1 = z0 + part.h;
  const [x0, y0, x1, y1] = part.kind === 'slab'
    ? [part.plan.x, part.plan.y, part.plan.x + part.plan.w, part.plan.y + part.plan.d]
    : [part.cx - part.r, part.cy - part.r, part.cx + part.r, part.cy + part.r];
  // All eight corners of the box: any of them can be the top, bottom, left or right extreme on screen.
  return [x0, x1].flatMap((x) => [y0, y1].flatMap((y) => [z0, z1].map((z): Point3 => [x, y, z])));
}

/**
 * Draws parts as one SVG string, back to front. The projection is fitted to the object as posed (or,
 * with fit: 'exploded', fully apart) unless one is given. Returns { svg, projection, anchors }:
 * anchors[i] is each part's top-centre on screen, for labels.
 */
export function draw(parts: Part[], o: DrawOptions) {
  const explode = o.explode ?? 0;
  const k = o.fit === 'exploded' ? 1 : explode;
  const p = o.projection ?? fitProjection(parts.flatMap((pt) => bounds(pt, (pt.lift ?? 0) * k)), o.width, o.height, { pad: o.pad ?? 24, azimuth: o.azimuth });
  const line = o.line ?? 'rgba(0,0,0,.55)';
  const items = parts.map((part, i) => {
    const z = part.z + (part.lift ?? 0) * explode;
    const solid = part.kind === 'slab' ? slab(part.plan, z, part.h, p) : cylinder(part.cx, part.cy, part.r, z, part.h, p);
    const c = part.kind === 'slab' ? [part.plan.x + part.plan.w / 2, part.plan.y + part.plan.d / 2] : [part.cx, part.cy];
    const col = part.color ?? o.color ?? '#888';
    let ticks = '';
    if (part.ticks) {
      const t = part.kind === 'slab'
        ? topTicks(part.plan.x + 4, part.plan.x + part.plan.w - 4, part.plan.w / 24, 4, part.plan.y + 2, z + part.h, [part.plan.d * 0.06, part.plan.d * 0.14], p)
        : radialTicks(part.cx, part.cy, part.r * 0.92, 36, 3, z + part.h, [part.r * 0.06, part.r * 0.14], p);
      ticks = `<path d="${t.minor}" stroke="${line}" stroke-width="1.2" fill="none"/><path d="${t.major}" stroke="${line}" stroke-width="2" fill="none"/>`;
    }
    const svg = `<g data-part="${i}"><path d="${solid.fill}" fill="color-mix(in srgb, ${col} 40%, #000)"/>`
      + solid.shades.map((d, s) => (d ? `<path d="${d}" fill="color-mix(in srgb, ${col} ${SHADE_MIX[s]}%, #000)"/>` : '')).join('')
      + `<path d="${solid.top}" fill="${col}"/>${ticks}`
      + `<path d="${solid.crease}" stroke="color-mix(in srgb, ${col} 55%, #fff)" stroke-width="1.5" fill="none" stroke-linejoin="round"/>`
      + `<path d="${solid.outline}" stroke="${line}" stroke-width="2" fill="none" stroke-linejoin="round"/></g>`;
    // Paint order: lower first, then farther first; a part above another always paints after it.
    return { svg, key: z * 1e3 + depthOf([c[0], c[1], 0], p), anchor: project([c[0], c[1], z + part.h], p) };
  });
  const order = items.map((_, i) => i).sort((a, b) => items[a].key - items[b].key);
  return { svg: order.map((i) => items[i].svg).join(''), projection: p, anchors: items.map((it) => it.anchor) };
}
