import { describe, expect, it } from 'vitest';
import { fitCurve, maskToSubpaths, traceMask } from '../src/core/paths/fit';
import {
  bezier,
  components,
  constrain45,
  cornerPoint,
  curvatureHandles,
  flattenSubpath,
  hitAnchor,
  insertPoint,
  nearestOnPath,
  nextPathName,
  pathBounds,
  removePoint,
  sanitizePaths,
  segment,
  segmentCount,
  setHandle,
  splitBezier,
  symmetricHandles,
  type PathPoint,
  type SubPath,
  type VectorPath,
} from '../src/core/paths/path';
import { deleteSelected, moveSelected, translatePath } from '../src/tools/paths/pathShared';
import { psdPathName, subpathsFromPsd, subpathsToPsd } from '../src/io/psdPaths';

const curved = (x: number, y: number, ox: number, oy: number): PathPoint => symmetricHandles(cornerPoint(x, y), x + ox, y + oy);

/** Otevřená křivka: dva body s úchyty. */
const arc: SubPath = { points: [curved(0, 0, 30, -40), curved(100, 0, 30, 40)], closed: false, op: 'combine' };
const square: SubPath = { points: [cornerPoint(10, 10), cornerPoint(50, 10), cornerPoint(50, 50), cornerPoint(10, 50)], closed: true, op: 'combine' };

describe('Bézierovy úseky', () => {
  it('rozdělení v t dá stejnou křivku', () => {
    const s = segment(arc, 0);
    const [l, r] = splitBezier(s, 0.3);
    for (const t of [0, 0.25, 0.6, 1]) {
      const a = bezier(l, t);
      const b = bezier(s, t * 0.3);
      expect(a.x).toBeCloseTo(b.x, 9);
      expect(a.y).toBeCloseTo(b.y, 9);
      const c = bezier(r, t);
      const d = bezier(s, 0.3 + t * 0.7);
      expect(c.x).toBeCloseTo(d.x, 9);
      expect(c.y).toBeCloseTo(d.y, 9);
    }
  });

  it('vložený bod nezmění tvar, odebraný bod spojí úseky', () => {
    const ins = insertPoint(arc, 0, 0.5);
    expect(ins.points).toHaveLength(3);
    expect(segmentCount(ins)).toBe(2);
    const mid = bezier(segment(arc, 0), 0.5);
    expect(ins.points[1].x).toBeCloseTo(mid.x, 9);
    expect(ins.points[1].y).toBeCloseTo(mid.y, 9);
    expect(ins.points[1].smooth).toBe(true);
    const q = bezier(segment(ins, 1), 0.5);
    const e = bezier(segment(arc, 0), 0.75);
    expect(q.x).toBeCloseTo(e.x, 9);
    expect(q.y).toBeCloseTo(e.y, 9);
    expect(removePoint(ins, 1).points).toHaveLength(2);
    // Uzavřená podcesta se dvěma body už uzavřená není.
    expect(removePoint({ ...square, points: square.points.slice(0, 3) }, 0).closed).toBe(false);
  });

  it('uzavřená podcesta má i zavírací úsek', () => {
    expect(segmentCount(square)).toBe(4);
    expect(flattenSubpath(square)).toHaveLength(4);
    expect(segment(square, 3)[3]).toEqual({ x: 10, y: 10 });
  });

  it('nejbližší bod na cestě a zásah kotvy', () => {
    const n = nearestOnPath([square], { x: 30, y: 12 }, 5)!;
    expect(n.seg).toBe(0);
    expect(n.t).toBeCloseTo(0.5, 3);
    expect(n.dist).toBeCloseTo(2, 3);
    expect(nearestOnPath([square], { x: 30, y: 30 }, 5)).toBeNull();
    expect(hitAnchor([square], { x: 49, y: 51 }, 2)).toEqual({ sub: 0, index: 2 });
    expect(hitAnchor([square], { x: 30, y: 30 }, 2)).toBeNull();
  });

  it('ohraničení zahrne vyboulení křivky', () => {
    const b = pathBounds([arc])!;
    expect(b.x).toBeCloseTo(0, 6);
    expect(b.width).toBeCloseTo(100, 6);
    expect(b.y).toBeLessThan(-20);
  });
});

describe('Úchyty', () => {
  it('hladký bod otočí protější úchyt, Alt bod zlomí', () => {
    const p = curved(0, 0, 10, 0);
    const a = setHandle(p, 'out', 0, 20);
    expect(a.inX).toBeCloseTo(0, 9);
    expect(a.inY).toBeCloseTo(-10, 9);
    const b = setHandle(p, 'out', 0, 20, true);
    expect(b.smooth).toBe(false);
    expect([b.inX, b.inY]).toEqual([-10, 0]);
  });

  it('Křivkové pero: úchyty podle sousedů, rohový bod bez úchytů', () => {
    const auto = (x: number, y: number, smooth = true): PathPoint => ({ ...cornerPoint(x, y), smooth, auto: true });
    const s = curvatureHandles({ points: [auto(0, 0), auto(50, 50), auto(100, 0)], closed: false });
    const m = s.points[1];
    expect(m.inY).toBeCloseTo(50, 9);
    expect(m.outY).toBeCloseTo(50, 9);
    expect(m.outX).toBeGreaterThan(50);
    expect(m.inX).toBeLessThan(50);
    const c = curvatureHandles({ points: [auto(0, 0), auto(50, 50, false), auto(100, 0)], closed: false });
    expect([c.points[1].inX, c.points[1].outX]).toEqual([50, 50]);
  });

  it('Shift omezí směr na 45°', () => {
    const q = constrain45({ x: 0, y: 0 }, { x: 10, y: 1 });
    expect(q.y).toBeCloseTo(0, 9);
    expect(q.x).toBeCloseTo(Math.hypot(10, 1), 9);
  });
});

describe('Komponenty a úpravy cesty', () => {
  it('podcesta bez operace patří k předchozí komponentě', () => {
    const c = components([square, { ...square, op: undefined }, { ...arc, op: 'subtract' }]);
    expect(c).toHaveLength(2);
    expect(c[0].subpaths).toHaveLength(2);
    expect(c[1].op).toBe('subtract');
  });

  it('posun a smazání vybraných bodů', () => {
    const path: VectorPath = { id: 'p', name: 'Cesta 1', kind: 'saved', subpaths: [square, { ...arc, op: 'subtract' }] };
    const moved = moveSelected(path, new Set(['0:1']), 5, 0);
    expect(moved.subpaths[0].points[1].x).toBe(55);
    expect(moved.subpaths[0].points[0].x).toBe(10);
    // Smazání celé první podcesty – další komponenta převezme začátek.
    const del = deleteSelected(path, new Set(['0:0', '0:1', '0:2', '0:3']));
    expect(del.subpaths).toHaveLength(1);
    expect(del.subpaths[0].op).toBe('subtract');
    // Odebrání jednoho bodu otevřené dvoubodové podcesty ji zruší.
    expect(deleteSelected(path, new Set(['1:0'])).subpaths).toHaveLength(1);
    expect(translatePath(path, 1, 2).subpaths[1].points[0].outY).toBe(-38);
  });

  it('další název cesty', () => {
    expect(nextPathName([])).toBe('Cesta 1');
    expect(nextPathName([{ id: 'a', name: 'Cesta 1', kind: 'saved', subpaths: [] }])).toBe('Cesta 2');
  });

  it('cesty z nedůvěryhodných dat', () => {
    let n = 0;
    const out = sanitizePaths(
      [
        { id: 'a', name: 'X', kind: 'work', subpaths: [{ points: [{ x: 1, y: 2 }, { x: 'z' }, { x: 3, y: 4, inX: 0 }], closed: true, op: 'bogus' }] },
        { id: 'a', kind: 'work', subpaths: [] },
        null,
        { name: 'bez podcest' },
      ],
      () => `n${n++}`,
    );
    expect(out).toHaveLength(2);
    expect(out[0].subpaths[0].points).toHaveLength(2);
    expect(out[0].subpaths[0].points[1]).toMatchObject({ inX: 0, inY: 4, outX: 3 });
    expect(out[0].subpaths[0].op).toBe('combine');
    // Druhá pracovní cesta se uloží, duplicitní id se nahradí.
    expect(out[1].kind).toBe('saved');
    expect(out[1].id).toBe('n0');
    expect(sanitizePaths('x', () => '')).toEqual([]);
  });
});

describe('Proložení křivkou a obrysy', () => {
  it('Volné pero: kružnice proložená v toleranci', () => {
    const pts = Array.from({ length: 200 }, (_, i) => {
      const a = (i / 200) * Math.PI * 2;
      return { x: 100 + 50 * Math.cos(a), y: 100 + 50 * Math.sin(a) };
    });
    const fitted = fitCurve(pts, 1, true);
    expect(fitted.length).toBeGreaterThanOrEqual(2);
    expect(fitted.length).toBeLessThan(12);
    const sub: SubPath = { points: fitted, closed: true };
    for (const q of flattenSubpath(sub, 1)) expect(Math.abs(Math.hypot(q.x - 100, q.y - 100) - 50)).toBeLessThan(1.5);
  });

  it('přímka se proloží jedním úsekem', () => {
    const pts = Array.from({ length: 50 }, (_, i) => ({ x: i * 2, y: i }));
    const fitted = fitCurve(pts, 1);
    expect(fitted).toHaveLength(2);
    expect(fitted[1]).toMatchObject({ x: 98, y: 49 });
  });

  it('obrys masky: čtverec s dírou', () => {
    const w = 20;
    const data = new Uint8Array(w * w);
    for (let y = 2; y < 18; y++) for (let x = 2; x < 18; x++) data[y * w + x] = 255;
    for (let y = 8; y < 12; y++) for (let x = 8; x < 12; x++) data[y * w + x] = 0;
    const loops = traceMask(data, w, w);
    expect(loops).toHaveLength(2);
    expect(loops.map((l) => l.length).sort()).toEqual([4, 4]);
  });

  it('výběr → cesta: obdélník má přesné rohy', () => {
    const w = 30;
    const data = new Uint8Array(w * w);
    for (let y = 5; y < 15; y++) for (let x = 5; x < 25; x++) data[y * w + x] = 255;
    const subs = maskToSubpaths(data, w, w, 2);
    expect(subs).toHaveLength(1);
    expect(subs[0].op).toBe('combine');
    const corners = subs[0].points.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`);
    for (const c of ['5,5', '25,5', '25,15', '5,15']) expect(corners).toContain(c);
    const b = pathBounds(subs)!;
    expect(b.x).toBeCloseTo(5, 1);
    expect(b.width).toBeCloseTo(20, 1);
    expect(b.height).toBeCloseTo(10, 1);
  });
});

describe('PSD', () => {
  it('cesty tam a zpět', () => {
    const subs: SubPath[] = [square, { ...arc, op: undefined, fillRule: 'evenodd' }, { ...arc, op: 'intersect' }];
    const psd = subpathsToPsd(subs);
    expect(psd[0]).toMatchObject({ open: false, operation: 'combine', fillRule: 'non-zero' });
    expect(psd[1].operation).toBeUndefined();
    expect(psd[1].knots[0].points).toEqual([-30, 40, 0, 0, 30, -40]);
    expect(psd[1].knots[0].linked).toBe(true);
    const back = subpathsFromPsd(psd);
    expect(back[1].points).toEqual(arc.points.map(({ auto: _, ...p }) => p));
    expect(back[1].fillRule).toBe('evenodd');
    expect(back[1].op).toBeUndefined();
    expect(back[2].op).toBe('intersect');
    expect(back[0].closed).toBe(true);
  });

  it('název jen ASCII', () => {
    expect(psdPathName('Pracovní cesta – žluťoučký')).toBe('Pracovni cesta – zlutoucky');
  });
});
