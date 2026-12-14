import type { BezierPath } from 'ag-psd';
import type { PathPoint, SubPath } from '../core/paths/path';

/*
 * Cesty ↔ PSD (ag-psd BezierPath): body jsou v px, uzel = [vstupní úchyt, kotva, výstupní úchyt], `linked` = hladký
 * bod, `operation` začíná komponentu (chybí = podcesta patří k předchozí, jako u nás `op`).
 */

export function subpathsFromPsd(paths: readonly BezierPath[]): SubPath[] {
  const out: SubPath[] = [];
  for (const bp of paths) {
    const points: PathPoint[] = [];
    for (const k of bp.knots ?? []) {
      const v = k.points;
      if (!v || v.length < 6 || !v.every(Number.isFinite)) continue;
      points.push({ inX: v[0], inY: v[1], x: v[2], y: v[3], outX: v[4], outY: v[5], smooth: !!k.linked });
    }
    if (!points.length) continue;
    const sub: SubPath = { points, closed: !bp.open && points.length > 1, fillRule: bp.fillRule === 'even-odd' ? 'evenodd' : 'nonzero' };
    if (bp.operation) sub.op = bp.operation;
    out.push(sub);
  }
  if (out.length && !out[0].op) out[0] = { ...out[0], op: 'combine' };
  return out;
}

export function subpathsToPsd(subpaths: readonly SubPath[]): BezierPath[] {
  const out: BezierPath[] = [];
  for (const s of subpaths) {
    if (!s.points.length) continue;
    const bp: BezierPath = {
      open: !s.closed,
      knots: s.points.map((p) => ({ linked: p.smooth, points: [p.inX, p.inY, p.x, p.y, p.outX, p.outY] })),
      fillRule: s.fillRule === 'evenodd' ? 'even-odd' : 'non-zero',
    };
    // Komponenta, jejíž začátek vypadl (prázdná podcesta), začne u první zapsané podcesty.
    const op = s.op ?? (out.length ? undefined : 'combine');
    if (op) bp.operation = op;
    out.push(bp);
  }
  return out;
}

/** Název cesty pro PSD: ag-psd zapisuje jen ASCII – diakritika se odstraní (místo otazníků). */
export function psdPathName(name: string): string {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '');
}
