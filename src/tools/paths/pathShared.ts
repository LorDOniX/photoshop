import type { Editor } from '../../core/Editor';
import {
  hitAnchor,
  mapPoint,
  moveAnchor,
  nearestOnPath,
  removePoint,
  segment,
  setHandle,
  type PathPoint,
  type Pt,
  type SubPath,
  type VectorPath,
} from '../../core/paths/path';
import type { ToolPointer } from '../Tool';

/*
 * Společné části nástrojů cest: zásah do bodů a úchytů, vykreslení upravované cesty a „přímý výběr“ (tažení bodů,
 * úchytů a křivek, výběr obdélníkem) – používá ho nástroj Přímý výběr i pero / kotevní nástroje s Ctrl.
 */

/** Tolerance zásahu v px dokumentu (5 px obrazovky). */
export function hitTolerance(editor: Editor): number {
  return 5 / editor.viewport.zoom;
}

export const pointKey = (sub: number, index: number): string => `${sub}:${index}`;

export function parseKey(key: string): { sub: number; index: number } {
  const [s, i] = key.split(':').map(Number);
  return { sub: s, index: i };
}

/** Výběr bodů platný pro cestu (body, které už neexistují, vypadnou). */
export function validSelection(editor: Editor, path: VectorPath | null): Set<string> {
  const sel = editor.pathSelection;
  if (!path) {
    sel.clear();
    return sel;
  }
  for (const k of [...sel]) {
    const { sub, index } = parseKey(k);
    if (!path.subpaths[sub]?.points[index]) sel.delete(k);
  }
  return sel;
}

/** Úchyt bodu pod kurzorem (jen u bodů v `which`). */
export function hitHandle(path: VectorPath, keys: Iterable<string>, p: Pt, tol: number): { sub: number; index: number; which: 'in' | 'out' } | null {
  for (const k of keys) {
    const { sub, index } = parseKey(k);
    const pt = path.subpaths[sub]?.points[index];
    if (!pt) continue;
    for (const which of ['out', 'in'] as const) {
      const hx = which === 'in' ? pt.inX : pt.outX;
      const hy = which === 'in' ? pt.inY : pt.outY;
      if (hx === pt.x && hy === pt.y) continue;
      if (Math.abs(hx - p.x) <= tol && Math.abs(hy - p.y) <= tol) return { sub, index, which };
    }
  }
  return null;
}

/** Cesta s jedním změněným bodem. */
export function withPoint(path: VectorPath, sub: number, index: number, f: (p: PathPoint) => PathPoint): VectorPath {
  return {
    ...path,
    subpaths: path.subpaths.map((s, si) => (si === sub ? { ...s, points: s.points.map((p, i) => (i === index ? f(p) : p)) } : s)),
  };
}

export function withSubpath(path: VectorPath, sub: number, f: (s: SubPath) => SubPath): VectorPath {
  return { ...path, subpaths: path.subpaths.map((s, si) => (si === sub ? f(s) : s)) };
}

/** Klíče všech bodů, jejichž úchyty se ukazují: vybrané body a jejich sousedé (jako Photoshop). */
function handleKeys(path: VectorPath, selected: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const k of selected) {
    const { sub, index } = parseKey(k);
    const s = path.subpaths[sub];
    if (!s) continue;
    out.add(k);
    const n = s.points.length;
    if (index > 0 || s.closed) out.add(pointKey(sub, (index - 1 + n) % n));
    if (index < n - 1 || s.closed) out.add(pointKey(sub, (index + 1) % n));
  }
  return out;
}

/**
 * Body a úchyty upravované cesty: nevybrané body prázdné čtverečky, vybrané plné; úchyty u vybraných bodů
 * a jejich sousedů (`allHandles` = u všech).
 */
export function drawPathEdit(ctx: CanvasRenderingContext2D, editor: Editor, path: VectorPath, opts: { allHandles?: boolean; extra?: Iterable<string> } = {}): void {
  const vp = editor.viewport;
  const sel = validSelection(editor, path);
  const keys = new Set<string>(opts.allHandles ? path.subpaths.flatMap((s, si) => s.points.map((_, i) => pointKey(si, i))) : handleKeys(path, sel));
  for (const k of opts.extra ?? []) keys.add(k);
  ctx.save();
  ctx.lineWidth = 1;
  // Úchyty.
  ctx.strokeStyle = '#2a7de1';
  ctx.beginPath();
  const dots: Pt[] = [];
  for (const k of keys) {
    const { sub, index } = parseKey(k);
    const p = path.subpaths[sub]?.points[index];
    if (!p) continue;
    const a = vp.toScreen(p.x, p.y);
    for (const [hx, hy] of [
      [p.inX, p.inY],
      [p.outX, p.outY],
    ]) {
      if (hx === p.x && hy === p.y) continue;
      const h = vp.toScreen(hx, hy);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(h.x, h.y);
      dots.push(h);
    }
  }
  ctx.stroke();
  ctx.fillStyle = '#2a7de1';
  for (const d of dots) {
    ctx.beginPath();
    ctx.arc(d.x, d.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // Kotevní body.
  path.subpaths.forEach((s, si) =>
    s.points.forEach((p, i) => {
      const a = vp.toScreen(p.x, p.y);
      const x = Math.round(a.x) - 3.5;
      const y = Math.round(a.y) - 3.5;
      const on = sel.has(pointKey(si, i));
      ctx.fillStyle = on ? '#2a7de1' : '#fff';
      ctx.strokeStyle = '#2a7de1';
      ctx.fillRect(x, y, 7, 7);
      ctx.strokeRect(x, y, 7, 7);
    }),
  );
  ctx.restore();
}

/** Obdélník tažený myší (výběr bodů / podcest). */
export function drawMarquee(ctx: CanvasRenderingContext2D, editor: Editor, a: Pt, b: Pt): void {
  const vp = editor.viewport;
  const s = vp.toScreen(a.x, a.y);
  const e = vp.toScreen(b.x, b.y);
  ctx.save();
  ctx.strokeStyle = '#fff';
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(Math.min(s.x, e.x) + 0.5, Math.min(s.y, e.y) + 0.5, Math.abs(e.x - s.x), Math.abs(e.y - s.y));
  ctx.strokeStyle = '#000';
  ctx.lineDashOffset = 3.5;
  ctx.strokeRect(Math.min(s.x, e.x) + 0.5, Math.min(s.y, e.y) + 0.5, Math.abs(e.x - s.x), Math.abs(e.y - s.y));
  ctx.restore();
}

type Drag =
  | { kind: 'anchors'; from: Pt; start: VectorPath }
  | { kind: 'handle'; sub: number; index: number; which: 'in' | 'out'; start: VectorPath }
  | { kind: 'segment'; sub: number; seg: number; t: number; from: Pt; start: VectorPath }
  | { kind: 'marquee'; from: Pt; to: Pt; add: boolean };

/**
 * Přímý výběr: klik na bod = výběr (Shift přidá / ubere), tažení bodů, úchytů (Alt = zlomit bod), křivky (změní
 * úchyty tak, aby bod pod kurzorem šel s ním; rovný úsek posune oba body), obdélník = výběr bodů, Delete = smazat
 * vybrané body, šipky = posun.
 */
export class DirectSelectController {
  private drag: Drag | null = null;
  private before: { paths: readonly VectorPath[]; active: string | null } | null = null;

  constructor(private readonly editor: Editor) {}

  get dragging(): boolean {
    return !!this.drag;
  }

  /** Zásah upravitelné části cesty (pro kurzor). */
  hit(p: Pt): 'handle' | 'anchor' | 'segment' | null {
    const path = this.editor.doc.activePath;
    if (!path) return null;
    const tol = hitTolerance(this.editor);
    if (hitHandle(path, handleKeysFor(this.editor, path), p, tol)) return 'handle';
    if (hitAnchor(path.subpaths, p, tol)) return 'anchor';
    if (nearestOnPath(path.subpaths, p, tol)) return 'segment';
    return null;
  }

  pointerDown(p: ToolPointer): void {
    const { editor } = this;
    const { doc } = editor;
    const path = doc.activePath;
    const at = { x: p.x, y: p.y };
    if (!path) {
      this.drag = { kind: 'marquee', from: at, to: at, add: false };
      return;
    }
    const sel = validSelection(editor, path);
    const tol = hitTolerance(editor);
    this.before = { paths: doc.paths, active: doc.activePathId };
    const h = hitHandle(path, handleKeysFor(editor, path), at, tol);
    if (h) {
      this.drag = { kind: 'handle', ...h, start: path };
      return;
    }
    const a = hitAnchor(path.subpaths, at, tol);
    if (a) {
      const k = pointKey(a.sub, a.index);
      if (p.shiftKey) {
        if (sel.has(k)) sel.delete(k);
        else sel.add(k);
      } else if (!sel.has(k)) {
        sel.clear();
        sel.add(k);
      }
      editor.notifyView();
      this.drag = sel.size ? { kind: 'anchors', from: at, start: path } : null;
      return;
    }
    const s = nearestOnPath(path.subpaths, at, tol);
    if (s) {
      const sub = path.subpaths[s.sub];
      if (!p.shiftKey) sel.clear();
      sel.add(pointKey(s.sub, s.seg));
      sel.add(pointKey(s.sub, (s.seg + 1) % sub.points.length));
      editor.notifyView();
      this.drag = { kind: 'segment', ...s, from: at, start: path };
      return;
    }
    if (!p.shiftKey) sel.clear();
    editor.notifyView();
    this.drag = { kind: 'marquee', from: at, to: at, add: p.shiftKey };
  }

  pointerMove(p: ToolPointer): void {
    const d = this.drag;
    if (!d) return;
    const { editor } = this;
    if (d.kind === 'marquee') {
      d.to = { x: p.x, y: p.y };
      editor.notifyView();
      return;
    }
    const sel = editor.pathSelection;
    if (d.kind === 'handle') {
      editor.previewPath(withPoint(d.start, d.sub, d.index, (pt) => setHandle(pt, d.which, p.x, p.y, p.altKey)));
      return;
    }
    const dx = p.x - d.from.x;
    const dy = p.y - d.from.y;
    if (d.kind === 'anchors') {
      editor.previewPath(moveSelected(d.start, sel, dx, dy));
      return;
    }
    // Křivka: rovný úsek se posune celý, zakřivený se ohne (úchyty podle vlivu v bodě t).
    const sub = d.start.subpaths[d.sub];
    const [p0, c1, c2, p1] = segment(sub, d.seg);
    const straight = c1.x === p0.x && c1.y === p0.y && c2.x === p1.x && c2.y === p1.y;
    if (straight) {
      editor.previewPath(moveSelected(d.start, new Set([pointKey(d.sub, d.seg), pointKey(d.sub, (d.seg + 1) % sub.points.length)]), dx, dy));
      return;
    }
    const t = Math.min(0.95, Math.max(0.05, d.t));
    const b1 = 3 * (1 - t) * (1 - t) * t;
    const b2 = 3 * (1 - t) * t * t;
    const k = 1 / (b1 * b1 + b2 * b2);
    const ia = d.seg;
    const ib = (d.seg + 1) % sub.points.length;
    let next = withPoint(d.start, d.sub, ia, (pt) => setHandle(pt, 'out', c1.x + dx * b1 * k, c1.y + dy * b1 * k));
    next = withPoint(next, d.sub, ib, (pt) => setHandle(pt, 'in', c2.x + dx * b2 * k, c2.y + dy * b2 * k));
    editor.previewPath(next);
  }

  pointerUp(): void {
    const d = this.drag;
    this.drag = null;
    const { editor } = this;
    if (d?.kind === 'marquee') {
      const path = editor.doc.activePath;
      if (path) {
        const x0 = Math.min(d.from.x, d.to.x);
        const x1 = Math.max(d.from.x, d.to.x);
        const y0 = Math.min(d.from.y, d.to.y);
        const y1 = Math.max(d.from.y, d.to.y);
        path.subpaths.forEach((s, si) =>
          s.points.forEach((pt, i) => {
            if (pt.x >= x0 && pt.x <= x1 && pt.y >= y0 && pt.y <= y1) editor.pathSelection.add(pointKey(si, i));
          }),
        );
      }
      editor.notifyView();
      return;
    }
    const b = this.before;
    this.before = null;
    if (b && d) editor.commitPaths(b.paths, b.active, d.kind === 'handle' ? 'Upravit úchyt' : 'Upravit cestu');
  }

  drawOverlay(ctx: CanvasRenderingContext2D): void {
    const d = this.drag;
    if (d?.kind === 'marquee') drawMarquee(ctx, this.editor, d.from, d.to);
  }

  /** Delete / Backspace = smazat vybrané body, šipky = posun; true = zpracováno. */
  keyDown(e: KeyboardEvent): boolean {
    const { editor } = this;
    const path = editor.doc.activePath;
    const sel = validSelection(editor, path);
    if (!path || !sel.size) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      editor.updatePath(deleteSelected(path, sel), 'Odstranit kotevní bod');
      sel.clear();
      return true;
    }
    const step = e.shiftKey ? 10 : 1;
    const off = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!off) return false;
    editor.updatePath(moveSelected(path, sel, off[0], off[1]), 'Posunout body');
    return true;
  }
}

/** Úchyty, které jdou chytit (stejné jako vykreslené). */
export function handleKeysFor(editor: Editor, path: VectorPath): Set<string> {
  return handleKeys(path, validSelection(editor, path));
}

/** Posun vybraných bodů (i s jejich úchyty). */
export function moveSelected(path: VectorPath, sel: Set<string>, dx: number, dy: number): VectorPath {
  return {
    ...path,
    subpaths: path.subpaths.map((s, si) => ({ ...s, points: s.points.map((p, i) => (sel.has(pointKey(si, i)) ? moveAnchor(p, dx, dy) : p)) })),
  };
}

/** Smaže vybrané body (podcesta s méně než dvěma body zmizí). */
export function deleteSelected(path: VectorPath, sel: Set<string>): VectorPath {
  const subpaths: SubPath[] = [];
  path.subpaths.forEach((s, si) => {
    let sub = s;
    for (let i = s.points.length - 1; i >= 0; i--) if (sel.has(pointKey(si, i))) sub = removePoint(sub, i);
    if (sub.points.length >= 2) subpaths.push(sub);
    else if (sub === s) subpaths.push(sub);
  });
  // Komponenta, které zmizel začátek, převezme operaci.
  if (subpaths.length && !subpaths[0].op) subpaths[0] = { ...subpaths[0], op: 'combine' };
  return { ...path, subpaths };
}

/** Posun celé cesty (bodů i úchytů). */
export function translatePath(path: VectorPath, dx: number, dy: number): VectorPath {
  return { ...path, subpaths: path.subpaths.map((s) => ({ ...s, points: s.points.map((p) => mapPoint(p, (q) => ({ x: q.x + dx, y: q.y + dy }))) })) };
}
