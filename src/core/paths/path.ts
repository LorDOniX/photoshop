/*
 * Vektorové cesty (panel Cesty, pero, výběr cesty). Data jsou neměnná – každá úprava vrací novou cestu a editor
 * celé pole cest dokumentu zapíše jako krok historie (PathsCommand). Souřadnice jsou v px dokumentu.
 * Čisté funkce bez DOM (vykreslení a rastrování viz paths/raster.ts).
 */

export interface Pt {
  x: number;
  y: number;
}

/** Operace komponenty s předchozími (jako ve Photoshopu / PSD). */
export type PathOp = 'combine' | 'subtract' | 'intersect' | 'exclude';

export interface PathPoint {
  x: number;
  y: number;
  /** Vstupní úchyt (k předchozímu bodu) – bez zakřivení = stejné jako kotevní bod. */
  inX: number;
  inY: number;
  /** Výstupní úchyt (k dalšímu bodu). */
  outX: number;
  outY: number;
  /** Hladký bod: úchyty leží na jedné přímce (posun jednoho otočí druhý). */
  smooth: boolean;
  /** Úchyty dopočítává Křivkové pero (podle sousedních bodů). */
  auto?: boolean;
}

export interface SubPath {
  points: PathPoint[];
  closed: boolean;
  /**
   * Začátek komponenty a její operace s předchozími komponentami; chybí = podcesta patří do komponenty předchozí
   * podcesty (díry, víc obrysů jednoho tvaru – vyplňují se společně podle `fillRule`).
   */
  op?: PathOp;
  fillRule?: 'nonzero' | 'evenodd';
}

export interface VectorPath {
  id: string;
  name: string;
  /** Pracovní cesta (dočasná, nejvýš jedna) nebo uložená. */
  kind: 'saved' | 'work';
  subpaths: SubPath[];
}

export const WORK_PATH_NAME = 'Pracovní cesta';

export const PATH_OPS: Array<{ value: PathOp; label: string }> = [
  { value: 'combine', label: 'Sjednotit tvary' },
  { value: 'subtract', label: 'Odečíst přední tvar' },
  { value: 'intersect', label: 'Průnik oblastí tvarů' },
  { value: 'exclude', label: 'Vyloučit překrývající se tvary' },
];

/** Bod bez zakřivení (rohový). */
export function cornerPoint(x: number, y: number): PathPoint {
  return { x, y, inX: x, inY: y, outX: x, outY: y, smooth: false };
}

export function hasIn(p: PathPoint): boolean {
  return p.inX !== p.x || p.inY !== p.y;
}

export function hasOut(p: PathPoint): boolean {
  return p.outX !== p.x || p.outY !== p.y;
}

/** Počet úseků podcesty. */
export function segmentCount(sub: SubPath): number {
  const n = sub.points.length;
  if (n < 2) return 0;
  return sub.closed ? n : n - 1;
}

/** Úsek i jako kubická Bézierova křivka [p0, c1, c2, p1]. */
export function segment(sub: SubPath, i: number): [Pt, Pt, Pt, Pt] {
  const a = sub.points[i];
  const b = sub.points[(i + 1) % sub.points.length];
  return [
    { x: a.x, y: a.y },
    { x: a.outX, y: a.outY },
    { x: b.inX, y: b.inY },
    { x: b.x, y: b.y },
  ];
}

export function bezier(s: readonly Pt[], t: number): Pt {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return { x: a * s[0].x + b * s[1].x + c * s[2].x + d * s[3].x, y: a * s[0].y + b * s[1].y + c * s[2].y + d * s[3].y };
}

const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** De Casteljau: rozdělení křivky v t na dvě. */
export function splitBezier(s: readonly Pt[], t: number): [[Pt, Pt, Pt, Pt], [Pt, Pt, Pt, Pt]] {
  const ab = lerp(s[0], s[1], t);
  const bc = lerp(s[1], s[2], t);
  const cd = lerp(s[2], s[3], t);
  const abc = lerp(ab, bc, t);
  const bcd = lerp(bc, cd, t);
  const m = lerp(abc, bcd, t);
  return [
    [s[0], ab, abc, m],
    [m, bcd, cd, s[3]],
  ];
}

/** Vloží kotevní bod do úseku `seg` v parametru t – tvar křivky se nezmění. */
export function insertPoint(sub: SubPath, seg: number, t: number): SubPath {
  const n = sub.points.length;
  const [l, r] = splitBezier(segment(sub, seg), t);
  const points = sub.points.slice();
  const ia = seg;
  const ib = (seg + 1) % n;
  points[ia] = { ...points[ia], outX: l[1].x, outY: l[1].y };
  points[ib] = { ...points[ib], inX: r[2].x, inY: r[2].y };
  const curved = l[2].x !== l[3].x || l[2].y !== l[3].y || r[1].x !== r[0].x || r[1].y !== r[0].y;
  const p: PathPoint = { x: l[3].x, y: l[3].y, inX: l[2].x, inY: l[2].y, outX: r[1].x, outY: r[1].y, smooth: curved };
  points.splice(seg + 1, 0, p);
  return { ...sub, points };
}

/** Odebere kotevní bod (sousední úseky se spojí do jednoho). */
export function removePoint(sub: SubPath, index: number): SubPath {
  const points = sub.points.filter((_, i) => i !== index);
  return { ...sub, points, closed: sub.closed && points.length > 2 };
}

/** Body úseku (lomená čára) – počet dílků podle délky řídicího mnohoúhelníku. */
export function flattenSegment(s: readonly Pt[], maxStep = 2): Pt[] {
  const len = Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y) + Math.hypot(s[2].x - s[1].x, s[2].y - s[1].y) + Math.hypot(s[3].x - s[2].x, s[3].y - s[2].y);
  const straight = s[1].x === s[0].x && s[1].y === s[0].y && s[2].x === s[3].x && s[2].y === s[3].y;
  const n = straight ? 1 : Math.max(2, Math.min(200, Math.ceil(len / maxStep)));
  const out: Pt[] = [];
  for (let i = 1; i <= n; i++) out.push(bezier(s, i / n));
  return out;
}

/** Celá podcesta jako lomená čára (u uzavřené se první bod na konci neopakuje). */
export function flattenSubpath(sub: SubPath, maxStep = 2): Pt[] {
  if (!sub.points.length) return [];
  const out: Pt[] = [{ x: sub.points[0].x, y: sub.points[0].y }];
  for (let i = 0; i < segmentCount(sub); i++) out.push(...flattenSegment(segment(sub, i), maxStep));
  if (sub.closed && out.length > 1) out.pop();
  return out;
}

/** Nejbližší bod na úsecích cesty (do vzdálenosti `tol`). */
export function nearestOnPath(subpaths: readonly SubPath[], p: Pt, tol: number): { sub: number; seg: number; t: number; dist: number } | null {
  let best: { sub: number; seg: number; t: number; dist: number } | null = null;
  subpaths.forEach((sub, si) => {
    for (let i = 0; i < segmentCount(sub); i++) {
      const s = segment(sub, i);
      const n = 48;
      let bt = 0;
      let bd = Infinity;
      for (let k = 0; k <= n; k++) {
        const q = bezier(s, k / n);
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < bd) {
          bd = d;
          bt = k / n;
        }
      }
      // Zpřesnění půlením intervalu.
      let step = 1 / n;
      for (let k = 0; k < 12; k++) {
        step /= 2;
        for (const t of [bt - step, bt + step]) {
          if (t < 0 || t > 1) continue;
          const q = bezier(s, t);
          const d = Math.hypot(q.x - p.x, q.y - p.y);
          if (d < bd) {
            bd = d;
            bt = t;
          }
        }
      }
      if (bd <= tol && (!best || bd < best.dist)) best = { sub: si, seg: i, t: bt, dist: bd };
    }
  });
  return best;
}

/** Kotevní bod pod kurzorem. */
export function hitAnchor(subpaths: readonly SubPath[], p: Pt, tol: number): { sub: number; index: number } | null {
  for (let si = subpaths.length - 1; si >= 0; si--) {
    const pts = subpaths[si].points;
    for (let i = pts.length - 1; i >= 0; i--) {
      if (Math.abs(pts[i].x - p.x) <= tol && Math.abs(pts[i].y - p.y) <= tol) return { sub: si, index: i };
    }
  }
  return null;
}

/** Ohraničení cesty (s úchyty – obal křivek). */
export function pathBounds(subpaths: readonly SubPath[]): { x: number; y: number; width: number; height: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const sub of subpaths) {
    for (const q of flattenSubpath(sub, 4)) {
      x0 = Math.min(x0, q.x);
      y0 = Math.min(y0, q.y);
      x1 = Math.max(x1, q.x);
      y1 = Math.max(y1, q.y);
    }
  }
  if (!Number.isFinite(x0)) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Bod převedený funkcí (posun, měřítko, transformace). */
export function mapPoint(p: PathPoint, f: (q: Pt) => Pt): PathPoint {
  const a = f({ x: p.x, y: p.y });
  const i = f({ x: p.inX, y: p.inY });
  const o = f({ x: p.outX, y: p.outY });
  return { ...p, x: a.x, y: a.y, inX: i.x, inY: i.y, outX: o.x, outY: o.y };
}

export function mapSubpath(sub: SubPath, f: (q: Pt) => Pt): SubPath {
  return { ...sub, points: sub.points.map((p) => mapPoint(p, f)) };
}

/** Posun kotevního bodu i s jeho úchyty. */
export function moveAnchor(p: PathPoint, dx: number, dy: number): PathPoint {
  return mapPoint(p, (q) => ({ x: q.x + dx, y: q.y + dy }));
}

/**
 * Posun úchytu (`which`) na (x, y). U hladkého bodu se druhý úchyt otočí na stejnou přímku (délka zůstane);
 * `independent` (Alt) bod zlomí – úchyty se pak hýbou samostatně.
 */
export function setHandle(p: PathPoint, which: 'in' | 'out', x: number, y: number, independent = false): PathPoint {
  const next: PathPoint = which === 'in' ? { ...p, inX: x, inY: y, auto: false } : { ...p, outX: x, outY: y, auto: false };
  if (independent) return { ...next, smooth: false };
  if (!p.smooth) return next;
  const ox = which === 'in' ? p.outX : p.inX;
  const oy = which === 'in' ? p.outY : p.inY;
  const len = Math.hypot(ox - p.x, oy - p.y);
  const dx = x - p.x;
  const dy = y - p.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-9 || len < 1e-9) return next;
  const mx = p.x - (dx / d) * len;
  const my = p.y - (dy / d) * len;
  return which === 'in' ? { ...next, outX: mx, outY: my } : { ...next, inX: mx, inY: my };
}

/** Hladký bod s úchyty souměrnými kolem kotvy (výstupní na (x, y)) – tažení perem / Převést bod. */
export function symmetricHandles(p: PathPoint, x: number, y: number): PathPoint {
  return { ...p, outX: x, outY: y, inX: 2 * p.x - x, inY: 2 * p.y - y, smooth: true, auto: false };
}

/** Rohový bod bez úchytů. */
export function retractHandles(p: PathPoint): PathPoint {
  return { ...p, inX: p.x, inY: p.y, outX: p.x, outY: p.y, smooth: false, auto: false };
}

/**
 * Úchyty bodů Křivkového pera: hladký bod dostane úchyty podle sousedů (Catmull-Rom → Bézier), rohový žádné.
 * Body bez `auto` (upravené ručně) se nemění.
 */
export function curvatureHandles(sub: SubPath): SubPath {
  const pts = sub.points;
  const n = pts.length;
  if (n < 2) return sub;
  const points = pts.map((p, i) => {
    if (!p.auto) return p;
    if (!p.smooth) return { ...p, inX: p.x, inY: p.y, outX: p.x, outY: p.y };
    const prev = i > 0 ? pts[i - 1] : sub.closed ? pts[n - 1] : null;
    const next = i < n - 1 ? pts[i + 1] : sub.closed ? pts[0] : null;
    if (!prev && !next) return p;
    // Tečna = směr od předchozího k dalšímu; délky úchytů = třetina vzdálenosti k sousedům.
    const a = prev ?? p;
    const b = next ?? p;
    let tx = b.x - a.x;
    let ty = b.y - a.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    const dIn = prev ? Math.hypot(p.x - prev.x, p.y - prev.y) / 3 : 0;
    const dOut = next ? Math.hypot(next.x - p.x, next.y - p.y) / 3 : 0;
    return { ...p, inX: p.x - tx * dIn, inY: p.y - ty * dIn, outX: p.x + tx * dOut, outY: p.y + ty * dOut };
  });
  return { ...sub, points };
}

/** Komponenty cesty: podcesty se stejnou operací a pravidlem výplně (začátek = podcesta s `op`). */
export function components(subpaths: readonly SubPath[]): Array<{ op: PathOp; fillRule: 'nonzero' | 'evenodd'; subpaths: SubPath[] }> {
  const out: Array<{ op: PathOp; fillRule: 'nonzero' | 'evenodd'; subpaths: SubPath[] }> = [];
  for (const sub of subpaths) {
    if (sub.points.length < 2) continue;
    const last = out[out.length - 1];
    if (!sub.op && last) last.subpaths.push(sub);
    else out.push({ op: sub.op ?? 'combine', fillRule: sub.fillRule ?? 'nonzero', subpaths: [sub] });
  }
  return out;
}

/** Další volný název „Cesta N“. */
export function nextPathName(paths: readonly VectorPath[]): string {
  const used = new Set(paths.map((p) => p.name));
  for (let i = 1; ; i++) if (!used.has(`Cesta ${i}`)) return `Cesta ${i}`;
}

/** Úhel omezený na násobky 45° (Shift). */
export function constrain45(from: Pt, to: Pt): Pt {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len };
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const OPS: readonly string[] = ['combine', 'subtract', 'intersect', 'exclude'];

/** Cesty z nedůvěryhodných dat (projekt) – vadné body a podcesty vypadnou, pracovní cesta nejvýš jedna. */
export function sanitizePaths(raw: unknown, newId: () => string): VectorPath[] {
  if (!Array.isArray(raw)) return [];
  const out: VectorPath[] = [];
  let work = false;
  for (const r of raw as Array<Partial<VectorPath>>) {
    if (!r || typeof r !== 'object' || !Array.isArray(r.subpaths)) continue;
    const subpaths: SubPath[] = [];
    for (const s of r.subpaths as Array<Partial<SubPath>>) {
      if (!s || !Array.isArray(s.points)) continue;
      const points = (s.points as Array<Partial<PathPoint>>)
        .filter((p) => p && isNum(p.x) && isNum(p.y))
        .map((p) => ({
          x: p.x!,
          y: p.y!,
          inX: isNum(p.inX) ? p.inX : p.x!,
          inY: isNum(p.inY) ? p.inY : p.y!,
          outX: isNum(p.outX) ? p.outX : p.x!,
          outY: isNum(p.outY) ? p.outY : p.y!,
          smooth: !!p.smooth,
          ...(p.auto ? { auto: true } : {}),
        }));
      if (!points.length) continue;
      const sub: SubPath = { points, closed: !!s.closed && points.length > 1 };
      if (typeof s.op === 'string' && OPS.includes(s.op)) sub.op = s.op;
      if (s.fillRule === 'evenodd' || s.fillRule === 'nonzero') sub.fillRule = s.fillRule;
      subpaths.push(sub);
    }
    if (subpaths.length && !subpaths[0].op) subpaths[0] = { ...subpaths[0], op: 'combine' };
    const kind = r.kind === 'work' && !work ? 'work' : 'saved';
    if (kind === 'work') work = true;
    const name = typeof r.name === 'string' && r.name.trim() ? r.name : kind === 'work' ? WORK_PATH_NAME : nextPathName(out);
    out.push({ id: typeof r.id === 'string' && r.id && !out.some((p) => p.id === r.id) ? r.id : newId(), name, kind, subpaths });
  }
  return out;
}
