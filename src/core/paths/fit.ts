import { cornerPoint, type PathPoint, type Pt, type SubPath } from './path';

/*
 * Proložení bodů Bézierovými křivkami (Schneiderův algoritmus, Graphics Gems 1990) – Volné pero a převod výběru
 * na cestu; trasování obrysu masky (hrany mezi vybranými a nevybranými pixely). Čisté funkce bez DOM.
 */

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Pt, k: number): Pt => ({ x: a.x * k, y: a.y * k });
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const norm = (a: Pt): Pt => {
  const l = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / l, y: a.y / l };
};

type Cubic = [Pt, Pt, Pt, Pt];

function bez(c: Cubic, t: number): Pt {
  const u = 1 - t;
  return add(add(mul(c[0], u * u * u), mul(c[1], 3 * u * u * t)), add(mul(c[2], 3 * u * t * t), mul(c[3], t * t * t)));
}

function bezD1(c: Cubic, t: number): Pt {
  const u = 1 - t;
  return add(add(mul(sub(c[1], c[0]), 3 * u * u), mul(sub(c[2], c[1]), 6 * u * t)), mul(sub(c[3], c[2]), 3 * t * t));
}

function bezD2(c: Cubic, t: number): Pt {
  return add(mul(add(sub(c[2], mul(c[1], 2)), c[0]), 6 * (1 - t)), mul(add(sub(c[3], mul(c[2], 2)), c[1]), 6 * t));
}

function chordParams(pts: readonly Pt[]): number[] {
  const u = [0];
  for (let i = 1; i < pts.length; i++) u.push(u[i - 1] + dist(pts[i], pts[i - 1]));
  const total = u[u.length - 1] || 1;
  return u.map((v) => v / total);
}

/** Křivka s danými tečnami na koncích nejlépe (nejmenší čtverce) procházející body. */
function generate(pts: readonly Pt[], u: readonly number[], t1: Pt, t2: Pt): Cubic {
  const first = pts[0];
  const last = pts[pts.length - 1];
  let c00 = 0;
  let c01 = 0;
  let c11 = 0;
  let x0 = 0;
  let x1 = 0;
  for (let i = 0; i < pts.length; i++) {
    const t = u[i];
    const s = 1 - t;
    const a1 = mul(t1, 3 * s * s * t);
    const a2 = mul(t2, 3 * s * t * t);
    c00 += dot(a1, a1);
    c01 += dot(a1, a2);
    c11 += dot(a2, a2);
    const tmp = sub(pts[i], add(mul(first, s * s * s + 3 * s * s * t), mul(last, 3 * s * t * t + t * t * t)));
    x0 += dot(a1, tmp);
    x1 += dot(a2, tmp);
  }
  const det = c00 * c11 - c01 * c01;
  let alpha1 = det ? (x0 * c11 - x1 * c01) / det : 0;
  let alpha2 = det ? (c00 * x1 - c01 * x0) / det : 0;
  const seg = dist(first, last);
  const eps = 1e-6 * seg;
  if (alpha1 < eps || alpha2 < eps) alpha1 = alpha2 = seg / 3;
  return [first, add(first, mul(t1, alpha1)), add(last, mul(t2, alpha2)), last];
}

function reparameterize(c: Cubic, pts: readonly Pt[], u: readonly number[]): number[] {
  return u.map((t, i) => {
    const d = sub(bez(c, t), pts[i]);
    const d1 = bezD1(c, t);
    const d2 = bezD2(c, t);
    const den = dot(d1, d1) + dot(d, d2);
    if (Math.abs(den) < 1e-12) return t;
    return Math.min(1, Math.max(0, t - dot(d, d1) / den));
  });
}

function maxError(c: Cubic, pts: readonly Pt[], u: readonly number[]): { err: number; index: number } {
  let err = 0;
  let index = Math.floor(pts.length / 2);
  for (let i = 1; i < pts.length - 1; i++) {
    const d = dist(bez(c, u[i]), pts[i]);
    if (d > err) {
      err = d;
      index = i;
    }
  }
  return { err, index };
}

function fitCubic(pts: readonly Pt[], t1: Pt, t2: Pt, error: number, out: Cubic[], depth = 0): void {
  if (pts.length === 2) {
    const d = dist(pts[0], pts[1]) / 3;
    out.push([pts[0], add(pts[0], mul(t1, d)), add(pts[1], mul(t2, d)), pts[1]]);
    return;
  }
  let u = chordParams(pts);
  let c = generate(pts, u, t1, t2);
  let { err, index } = maxError(c, pts, u);
  if (err <= error) {
    out.push(c);
    return;
  }
  if (err <= error * 4) {
    for (let k = 0; k < 6; k++) {
      u = reparameterize(c, pts, u);
      c = generate(pts, u, t1, t2);
      ({ err, index } = maxError(c, pts, u));
      if (err <= error) {
        out.push(c);
        return;
      }
    }
  }
  if (depth > 40) {
    out.push(c);
    return;
  }
  // Rozdělení v bodě největší chyby, společná tečna z jeho sousedů.
  const center = norm(sub(pts[index - 1], pts[index + 1]));
  fitCubic(pts.slice(0, index + 1), t1, center, error, out, depth + 1);
  fitCubic(pts.slice(index), mul(center, -1), t2, error, out, depth + 1);
}

/** Odstraní body bližší než `min` (zdvojené vzorky tahu myší). */
function dedupe(pts: readonly Pt[], min = 0.5): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) if (!out.length || dist(out[out.length - 1], p) >= min) out.push(p);
  return out;
}

/** Body s křivkami mezi nimi (úchyty z kubik) – na spojích hladké body. */
function cubicsToPoints(cubics: readonly Cubic[], closed: boolean): PathPoint[] {
  const points: PathPoint[] = [];
  cubics.forEach((c, i) => {
    if (i === 0) points.push({ ...cornerPoint(c[0].x, c[0].y), outX: c[1].x, outY: c[1].y });
    else {
      const p = points[points.length - 1];
      p.outX = c[1].x;
      p.outY = c[1].y;
      p.smooth = true;
    }
    points.push({ ...cornerPoint(c[3].x, c[3].y), inX: c[2].x, inY: c[2].y });
  });
  if (closed && points.length > 1) {
    // Poslední bod = první: jeho vstupní úchyt patří prvnímu bodu.
    const last = points.pop()!;
    points[0].inX = last.inX;
    points[0].inY = last.inY;
  }
  return points;
}

/**
 * Proloží body křivkami s chybou nejvýš `error` px (Volné pero – „Přizpůsobení křivky“). Uzavřená křivka začíná
 * a končí v prvním bodě se společnou tečnou (hladký spoj).
 */
export function fitCurve(input: readonly Pt[], error: number, closed = false): PathPoint[] {
  const pts = dedupe(input);
  if (pts.length < 2) return pts.map((p) => cornerPoint(p.x, p.y));
  if (closed) {
    const loop = [...pts, pts[0]];
    const t = norm(sub(pts[1], pts[pts.length - 1]));
    const cubics: Cubic[] = [];
    fitCubic(loop, t, mul(t, -1), error, cubics);
    const points = cubicsToPoints(cubics, true);
    points[0].smooth = true;
    return points;
  }
  const t1 = norm(sub(pts[1], pts[0]));
  const t2 = norm(sub(pts[pts.length - 2], pts[pts.length - 1]));
  const cubics: Cubic[] = [];
  fitCubic(pts, t1, t2, error, cubics);
  return cubicsToPoints(cubics, false);
}

/**
 * Obrysy masky (hodnota ≥ `threshold` = uvnitř) jako uzavřené lomené čáry po hranách pixelů. Vnější obrysy
 * jdou po směru hodinových ručiček, díry proti (při kreslení s pravidlem even-odd vyjdou díry).
 */
export function traceMask(data: Uint8Array | Uint8ClampedArray, width: number, height: number, threshold = 128): Pt[][] {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && data[y * width + x] >= threshold;
  const W = width + 1;
  // Orientované hrany: vybraný pixel vpravo od směru hrany (obrys kolem vybrané oblasti po směru hodin).
  const edges = new Map<number, number[]>();
  const addEdge = (x0: number, y0: number, x1: number, y1: number) => {
    const k = y0 * W + x0;
    const list = edges.get(k);
    const to = y1 * W + x1;
    if (list) list.push(to);
    else edges.set(k, [to]);
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!inside(x, y)) continue;
      if (!inside(x, y - 1)) addEdge(x, y, x + 1, y);
      if (!inside(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1);
      if (!inside(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1);
      if (!inside(x - 1, y)) addEdge(x, y + 1, x, y);
    }
  }
  const loops: Pt[][] = [];
  for (const [start, list] of edges) {
    while (list.length) {
      const loop: Pt[] = [];
      let cur = start;
      let prevDir = -1;
      for (let guard = 0; guard < 4 * W * (height + 1); guard++) {
        const outs = edges.get(cur);
        if (!outs || !outs.length) break;
        // Na křížení (dva pixely dotýkající se rohem) se zatáčí doprava – obrysy se nekříží.
        let pick = 0;
        if (outs.length > 1 && prevDir >= 0) {
          let best = Infinity;
          outs.forEach((to, i) => {
            const d = dirOf(cur, to, W);
            const turn = (d - prevDir + 4) % 4; // 1 = doprava
            const rank = turn === 1 ? 0 : turn === 0 ? 1 : 2;
            if (rank < best) {
              best = rank;
              pick = i;
            }
          });
        }
        const to = outs.splice(pick, 1)[0];
        loop.push({ x: cur % W, y: Math.floor(cur / W) });
        prevDir = dirOf(cur, to, W);
        cur = to;
        if (cur === start) break;
      }
      if (loop.length >= 4) loops.push(removeCollinear(loop));
    }
  }
  return loops;
}

/** Směr hrany 0 = vpravo, 1 = dolů, 2 = vlevo, 3 = nahoru. */
function dirOf(from: number, to: number, W: number): number {
  const d = to - from;
  return d === 1 ? 0 : d === W ? 1 : d === -1 ? 2 : 3;
}

function removeCollinear(loop: Pt[]): Pt[] {
  const n = loop.length;
  return loop.filter((p, i) => {
    const a = loop[(i - 1 + n) % n];
    const b = loop[(i + 1) % n];
    return (p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x) !== 0;
  });
}

/** Hustě navzorkovaný obrys (body po ~1 px, včetně vrcholů – rohy obdélníku zůstanou přesné). */
function densify(loop: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % n];
    const len = dist(a, b);
    const steps = Math.max(1, Math.round(len));
    for (let k = 0; k < steps; k++) out.push({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps });
  }
  return out;
}

/** Indexy ostrých rohů obrysu (úhel mezi směry k sousedům ve vzdálenosti `k` bodů). */
function cornerIndices(pts: readonly Pt[], k: number, angle: number): number[] {
  const n = pts.length;
  if (n < 2 * k + 2) return [];
  const turn = pts.map((p, i) => {
    const a = norm(sub(p, pts[(i - k + n) % n]));
    const b = norm(sub(pts[(i + k) % n], p));
    return Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  });
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (turn[i] < angle) continue;
    let max = true;
    for (let j = 1; j <= k && max; j++) if (turn[(i + j) % n] > turn[i] || turn[(i - j + n) % n] >= turn[i]) max = false;
    if (max) out.push(i);
  }
  return out;
}

/**
 * Výběr → pracovní cesta: obrysy masky proložené křivkami s tolerancí `tolerance` px (Photoshop 0,5–10).
 * Ostré rohy zůstanou rohové, ostatní body hladké. Všechny obrysy tvoří jednu komponentu (even-odd → díry).
 */
export function maskToSubpaths(data: Uint8Array | Uint8ClampedArray, width: number, height: number, tolerance: number): SubPath[] {
  const loops = traceMask(data, width, height);
  return loops.map((loop, i) => {
    const pts = densify(loop);
    const k = Math.max(2, Math.round(tolerance * 1.5));
    const corners = cornerIndices(pts, k, (55 * Math.PI) / 180);
    let points: PathPoint[];
    if (!corners.length) points = fitCurve(pts, tolerance, true);
    else {
      points = [];
      for (let c = 0; c < corners.length; c++) {
        const from = corners[c];
        const to = corners[(c + 1) % corners.length];
        const run: Pt[] = [];
        for (let j = from; ; j = (j + 1) % pts.length) {
          run.push(pts[j]);
          if (j === to && run.length > 1) break;
        }
        const fitted = fitCurve(run, tolerance, false);
        // Konec úseku = začátek dalšího (roh): vstupní úchyt rohu se přenese.
        const end = fitted.pop()!;
        if (points.length) {
          const corner = points[points.length - 1];
          corner.outX = fitted[0].outX;
          corner.outY = fitted[0].outY;
          points.push(...fitted.slice(1));
        } else points.push(...fitted);
        points.push({ ...end, outX: end.x, outY: end.y });
      }
      // Poslední bod = první roh.
      const last = points.pop()!;
      points[0] = { ...points[0], inX: last.inX, inY: last.inY, smooth: false };
    }
    return { points, closed: true, ...(i === 0 ? { op: 'combine' as const, fillRule: 'evenodd' as const } : {}) };
  });
}
