import { PenLine, PenTool as PenIcon, Spline } from 'lucide';
import type { Editor } from '../../core/Editor';
import { fitCurve } from '../../core/paths/fit';
import {
  constrain45,
  cornerPoint,
  curvatureHandles,
  hitAnchor,
  insertPoint,
  nearestOnPath,
  removePoint,
  setHandle,
  symmetricHandles,
  type PathPoint,
  type Pt,
  type SubPath,
  type VectorPath,
} from '../../core/paths/path';
import { checkbox, separator } from '../../ui/controls';
import { h } from '../../ui/dom';
import type { Tool, ToolOptionsUI, ToolPointer } from '../Tool';
import { DirectSelectController, drawPathEdit, hitTolerance, pointKey, withPoint, withSubpath } from './pathShared';
import { autoAddOption, penModeOptions, penSettings } from './penSettings';

/*
 * Pero (P), Volné pero a Křivkové pero kreslí do aktivní cesty (bez aktivní cesty založí novou pracovní cestu).
 * Každý klik je krok historie; Ctrl dočasně přepne na Přímý výběr.
 */

/** Úsek [a → b] na obrazovce (náhled gumové čáry). */
function strokeSegment(ctx: CanvasRenderingContext2D, editor: Editor, a: PathPoint, b: PathPoint): void {
  const vp = editor.viewport;
  const p0 = vp.toScreen(a.x, a.y);
  const c1 = vp.toScreen(a.outX, a.outY);
  const c2 = vp.toScreen(b.inX, b.inY);
  const p1 = vp.toScreen(b.x, b.y);
  ctx.save();
  ctx.strokeStyle = '#2a7de1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p1.x, p1.y);
  ctx.stroke();
  ctx.restore();
}

/** Základ nástrojů pera: rozpracovaná podcesta, krok historie po puštění, Ctrl = Přímý výběr. */
abstract class PenBase implements Tool {
  abstract readonly id: string;
  abstract readonly name: string;
  abstract readonly icon: Tool['icon'];
  readonly shortcut = 'P';
  readonly cursor = 'crosshair';
  protected readonly direct: DirectSelectController;
  /** Index rozpracované (otevřené, kreslí se na konec) podcesty aktivní cesty. */
  protected drawing: { pathId: string; sub: number } | null = null;
  protected before: { paths: readonly VectorPath[]; active: string | null } | null = null;
  protected hover: Pt | null = null;
  private directDrag = false;

  constructor(protected readonly editor: Editor) {
    this.direct = new DirectSelectController(editor);
    editor.on('docChange', (c) => {
      if (c.kind === 'paths') this.validate();
    });
    editor.on('document', () => this.endDrawing());
  }

  /** Rozpracovaná podcesta po změně cest (zpět, smazání) – když už neexistuje, kreslení skončí. */
  private validate(): void {
    const d = this.drawing;
    if (!d) return;
    const path = this.editor.doc.activePath;
    const sub = path?.id === d.pathId ? path.subpaths[d.sub] : undefined;
    if (!sub || sub.closed || !sub.points.length) this.drawing = null;
  }

  protected get current(): { path: VectorPath; sub: SubPath } | null {
    const d = this.drawing;
    const path = this.editor.doc.activePath;
    if (!d || !path || path.id !== d.pathId) return null;
    const sub = path.subpaths[d.sub];
    return sub ? { path, sub } : null;
  }

  protected beginStep(): void {
    const { doc } = this.editor;
    this.before = { paths: doc.paths, active: doc.activePathId };
  }

  protected commitStep(label: string): void {
    const b = this.before;
    this.before = null;
    if (b) this.editor.commitPaths(b.paths, b.active, label);
  }

  /** Nová podcesta v aktivní cestě (bez historie – krok zapíše commitStep). */
  protected startSubpath(points: PathPoint[], closed = false): VectorPath {
    const path = this.editor.pathForDrawing();
    const next: VectorPath = { ...path, subpaths: [...path.subpaths, { points, closed, op: penSettings.op }] };
    this.editor.previewPath(next);
    this.drawing = closed ? null : { pathId: next.id, sub: next.subpaths.length - 1 };
    this.selectLast();
    return next;
  }

  /** Vybraný (plný) je poslední bod rozpracované podcesty. */
  protected selectLast(): void {
    const sel = this.editor.pathSelection;
    sel.clear();
    const c = this.current;
    if (c && this.drawing) sel.add(pointKey(this.drawing.sub, c.sub.points.length - 1));
  }

  endDrawing(): void {
    if (this.before) this.commitStep(this.name);
    this.drawing = null;
    this.editor.pathSelection.clear();
    this.editor.notifyView();
  }

  pointerDown(p: ToolPointer): void {
    if (p.button !== 0) return;
    if (p.ctrlKey) {
      this.directDrag = true;
      this.direct.pointerDown(p);
      return;
    }
    this.down(p);
  }

  pointerMove(p: ToolPointer): void {
    this.hover = { x: p.x, y: p.y };
    if (this.directDrag) {
      this.direct.pointerMove(p);
      return;
    }
    this.move(p);
  }

  pointerUp(p: ToolPointer): void {
    if (this.directDrag) {
      this.directDrag = false;
      this.direct.pointerUp();
      return;
    }
    this.up(p);
  }

  protected abstract down(p: ToolPointer): void;
  protected abstract move(p: ToolPointer): void;
  protected abstract up(p: ToolPointer): void;

  deactivate(): void {
    if (this.directDrag) this.pointerUp({} as ToolPointer);
    this.endDrawing();
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
      if (!this.drawing) return false;
      this.endDrawing();
      return true;
    }
    if (e.key === 'Escape') {
      if (this.drawing) this.endDrawing();
      else if (this.editor.doc.activePathId) {
        this.editor.setActivePath(null);
        this.editor.notifyView();
      } else return false;
      return true;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && this.drawing) {
      this.removeLast();
      return true;
    }
    return this.direct.keyDown(e);
  }

  /** Odebere poslední bod rozpracované podcesty (Backspace). */
  private removeLast(): void {
    const c = this.current;
    const d = this.drawing;
    if (!c || !d) return;
    const pts = c.sub.points;
    const next: VectorPath =
      pts.length <= 1 ? { ...c.path, subpaths: c.path.subpaths.filter((_, i) => i !== d.sub) } : withSubpath(c.path, d.sub, (s) => this.reshape(removePoint(s, pts.length - 1)));
    this.editor.updatePath(next, 'Odstranit kotevní bod');
    if (pts.length <= 1) this.drawing = null;
    this.selectLast();
  }

  /** Úprava podcesty po změně bodů (Křivkové pero přepočítá úchyty). */
  protected reshape(sub: SubPath): SubPath {
    return sub;
  }

  cursorAt(p: ToolPointer): string | null {
    if (p.ctrlKey) return this.direct.hit(p) ? 'pointer' : 'default';
    return null;
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    const path = editor.doc.activePath;
    if (path) drawPathEdit(ctx, editor, path);
    this.direct.drawOverlay(ctx);
  }
}

export class PenTool extends PenBase {
  readonly id = 'pen';
  readonly name = 'Pero';
  readonly icon = PenIcon;
  /** Tažení úchytu nově přidaného bodu (nebo zavíracího / navazujícího bodu). */
  private drag: { sub: number; index: number; anchor: Pt; close: boolean } | null = null;
  /** Klik bez rozpracované podcesty, který jen přidal / odebral bod (krok už je v historii). */
  private handled = false;

  protected down(p: ToolPointer): void {
    const { editor } = this;
    const tol = hitTolerance(editor);
    const at = { x: p.x, y: p.y };
    const c = this.current;
    if (c && this.drawing) {
      const pts = c.sub.points;
      const last = pts[pts.length - 1];
      this.beginStep();
      // Alt na posledním bodu: zlomit ho a táhnout nový výstupní úchyt.
      if (p.altKey && Math.abs(last.x - at.x) <= tol && Math.abs(last.y - at.y) <= tol) {
        editor.previewPath(withPoint(c.path, this.drawing.sub, pts.length - 1, (q) => ({ ...q, outX: q.x, outY: q.y, smooth: false })));
        this.drag = { sub: this.drawing.sub, index: pts.length - 1, anchor: { x: last.x, y: last.y }, close: false };
        this.handled = false;
        return;
      }
      // Klik na první bod uzavře podcestu.
      const first = pts[0];
      if (pts.length >= 2 && Math.abs(first.x - at.x) <= tol && Math.abs(first.y - at.y) <= tol) {
        const sub = this.drawing.sub;
        editor.previewPath(withSubpath(c.path, sub, (s) => ({ ...s, closed: true })));
        this.drag = { sub, index: 0, anchor: { x: first.x, y: first.y }, close: true };
        this.drawing = null;
        return;
      }
      const q = p.shiftKey ? constrain45(last, at) : at;
      const sub = this.drawing.sub;
      editor.previewPath(withSubpath(c.path, sub, (s) => ({ ...s, points: [...s.points, cornerPoint(q.x, q.y)] })));
      this.drag = { sub, index: pts.length, anchor: q, close: false };
      this.selectLast();
      return;
    }
    const path = editor.doc.activePath;
    if (path) {
      // Navázání na koncový bod otevřené podcesty.
      const a = hitAnchor(path.subpaths, at, tol);
      if (a) {
        const s = path.subpaths[a.sub];
        const end = !s.closed && (a.index === s.points.length - 1 || a.index === 0);
        if (end && (s.points.length > 1 || !p.altKey)) {
          this.beginStep();
          if (a.index === 0 && s.points.length > 1) editor.previewPath(withSubpath(path, a.sub, (x) => ({ ...x, points: reversePoints(x.points) })));
          this.drawing = { pathId: path.id, sub: a.sub };
          const pt = editor.doc.activePath!.subpaths[a.sub].points.at(-1)!;
          this.drag = { sub: a.sub, index: s.points.length - 1, anchor: { x: pt.x, y: pt.y }, close: false };
          this.handled = false;
          this.selectLast();
          return;
        }
        if (penSettings.autoAddDelete) {
          const next = removePoint(s, a.index);
          editor.updatePath(
            next.points.length ? withSubpath(path, a.sub, () => next) : { ...path, subpaths: path.subpaths.filter((_, i) => i !== a.sub) },
            'Odstranit kotevní bod',
          );
          editor.pathSelection.clear();
          this.handled = true;
          return;
        }
      }
      const s = penSettings.autoAddDelete ? nearestOnPath(path.subpaths, at, tol) : null;
      if (s) {
        editor.updatePath(withSubpath(path, s.sub, (x) => insertPoint(x, s.seg, s.t)), 'Přidat kotevní bod');
        editor.pathSelection.clear();
        editor.pathSelection.add(pointKey(s.sub, s.seg + 1));
        this.handled = true;
        return;
      }
    }
    this.handled = false;
    this.beginStep();
    const next = this.startSubpath([cornerPoint(at.x, at.y)]);
    this.drag = { sub: next.subpaths.length - 1, index: 0, anchor: at, close: false };
  }

  protected move(p: ToolPointer): void {
    const d = this.drag;
    if (!d) return;
    const path = this.editor.doc.activePath;
    if (!path) return;
    const dist = Math.hypot(p.x - d.anchor.x, p.y - d.anchor.y);
    if (dist < 2 / this.editor.viewport.zoom) return;
    const h = p.shiftKey ? constrain45(d.anchor, p) : { x: p.x, y: p.y };
    this.editor.previewPath(
      withPoint(path, d.sub, d.index, (q) => {
        // Zavírací bod: tažení tvaruje zavírací úsek (vstupní úchyt), výstupní se otočí souměrně.
        if (d.close) return p.altKey ? setHandle(q, 'in', 2 * q.x - h.x, 2 * q.y - h.y, true) : symmetricHandles(q, h.x, h.y);
        // Alt během tažení: jen výstupní úchyt (bod se zlomí).
        return p.altKey ? setHandle(q, 'out', h.x, h.y, true) : symmetricHandles(q, h.x, h.y);
      }),
    );
  }

  protected up(): void {
    const d = this.drag;
    this.drag = null;
    if (this.handled) {
      this.handled = false;
      return;
    }
    if (!d) return;
    this.commitStep(d.close ? 'Uzavřít cestu' : 'Pero');
    if (d.close) this.editor.pathSelection.clear();
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    super.drawOverlay(ctx, editor);
    const c = this.current;
    if (!c || this.drag || !this.hover || !penSettings.rubberBand) return;
    const last = c.sub.points[c.sub.points.length - 1];
    strokeSegment(ctx, editor, last, cornerPoint(this.hover.x, this.hover.y));
  }

  cursorAt(p: ToolPointer): string | null {
    const base = super.cursorAt(p);
    if (base) return base;
    const path = this.editor.doc.activePath;
    if (!path || this.drawing || !penSettings.autoAddDelete) return null;
    const tol = hitTolerance(this.editor);
    if (hitAnchor(path.subpaths, p, tol)) return 'pointer';
    if (nearestOnPath(path.subpaths, p, tol)) return 'copy';
    return null;
  }

  createOptions(): ToolOptionsUI {
    return {
      element: h(
        'div',
        { class: 'tool-options' },
        ...penModeOptions(this.editor),
        autoAddOption(),
        checkbox('Gumová čára', penSettings.rubberBand, (v) => (penSettings.rubberBand = v)),
      ),
    };
  }
}

/** Body podcesty v opačném pořadí (prohodí i úchyty). */
function reversePoints(points: PathPoint[]): PathPoint[] {
  return points
    .slice()
    .reverse()
    .map((p) => ({ ...p, inX: p.outX, inY: p.outY, outX: p.inX, outY: p.inY }));
}

/** Volné pero: tah myší proloží Bézierovými křivkami (tolerance = přesnost); konec u začátku cestu uzavře. */
export class FreeformPenTool extends PenBase {
  readonly id = 'pen-free';
  readonly name = 'Volné pero';
  readonly icon = PenLine;
  private stroke: Pt[] | null = null;

  protected down(p: ToolPointer): void {
    this.stroke = [{ x: p.x, y: p.y }];
  }

  protected move(p: ToolPointer): void {
    if (!this.stroke) return;
    const last = this.stroke[this.stroke.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) >= 0.5 / this.editor.viewport.zoom) this.stroke.push({ x: p.x, y: p.y });
  }

  protected up(): void {
    const pts = this.stroke;
    this.stroke = null;
    if (!pts || pts.length < 2) return;
    const tol = hitTolerance(this.editor) * 2;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const closed = pts.length > 4 && Math.hypot(first.x - last.x, first.y - last.y) <= tol;
    // Tolerance v px obrazovky (jako Photoshop) – při zvětšení se kreslí jemněji.
    const fitted = fitCurve(closed ? pts.slice(0, -1) : pts, Math.max(0.25, penSettings.curveFit / this.editor.viewport.zoom), closed);
    if (fitted.length < 2) return;
    this.beginStep();
    this.startSubpath(fitted, closed);
    this.drawing = null;
    this.editor.pathSelection.clear();
    this.commitStep('Volné pero');
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    super.drawOverlay(ctx, editor);
    const pts = this.stroke;
    if (!pts) return;
    ctx.save();
    ctx.strokeStyle = '#2a7de1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    pts.forEach((q, i) => {
      const s = editor.viewport.toScreen(q.x, q.y);
      if (i) ctx.lineTo(s.x, s.y);
      else ctx.moveTo(s.x, s.y);
    });
    ctx.stroke();
    ctx.restore();
  }

  createOptions(): ToolOptionsUI {
    const input = h('input', { type: 'number', class: 'opt-input', min: '0.5', max: '10', step: '0.5', value: String(penSettings.curveFit), style: { width: '48px' } });
    input.addEventListener('change', () => {
      const v = Number(input.value);
      if (Number.isFinite(v)) penSettings.curveFit = Math.min(10, Math.max(0.5, v));
      input.value = String(penSettings.curveFit);
    });
    return {
      element: h('div', { class: 'tool-options' }, ...penModeOptions(this.editor), separator(), h('label', { class: 'opt-field', title: 'Přesnost proložení tahu křivkami (px obrazovky)' }, 'Tolerance:', input, ' px')),
    };
  }
}

/**
 * Křivkové pero: body s automatickými úchyty (hladké křivky přes body), dvojklik / Alt = rohový bod, tažení
 * existujícího bodu ho posune, dvojklik na bod přepne hladký ↔ rohový, klik na první bod uzavře cestu.
 */
export class CurvaturePenTool extends PenBase {
  readonly id = 'pen-curvature';
  readonly name = 'Křivkové pero';
  readonly icon = Spline;
  private drag: { sub: number; index: number; from: Pt; start: VectorPath; moved: boolean } | null = null;
  private lastClick: { x: number; y: number; time: number } | null = null;

  protected reshape(sub: SubPath): SubPath {
    return curvatureHandles(sub);
  }

  private autoPoint(x: number, y: number, smooth: boolean): PathPoint {
    return { ...cornerPoint(x, y), smooth, auto: true };
  }

  protected down(p: ToolPointer): void {
    const { editor } = this;
    const tol = hitTolerance(editor);
    const at = { x: p.x, y: p.y };
    const now = performance.now();
    const dbl = !!this.lastClick && now - this.lastClick.time < 400 && Math.hypot(this.lastClick.x - p.screenX, this.lastClick.y - p.screenY) < 5;
    this.lastClick = { x: p.screenX, y: p.screenY, time: now };
    const path = editor.doc.activePath;
    this.beginStep();
    if (path) {
      const a = hitAnchor(path.subpaths, at, tol);
      const c = this.current;
      if (a) {
        const s = path.subpaths[a.sub];
        // Uzavření rozpracované podcesty.
        if (c && this.drawing && a.sub === this.drawing.sub && a.index === 0 && s.points.length >= 2 && !dbl) {
          editor.previewPath(withSubpath(path, a.sub, (x) => curvatureHandles({ ...x, closed: true })));
          this.drawing = null;
          editor.pathSelection.clear();
          this.commitStep('Uzavřít cestu');
          return;
        }
        // Dvojklik na bod: hladký ↔ rohový (úchyty zase dopočítává pero).
        if (dbl) {
          editor.previewPath(withSubpath(path, a.sub, (x) => curvatureHandles({ ...x, points: x.points.map((q, i) => (i === a.index ? { ...q, smooth: !q.smooth, auto: true } : q)) })));
          this.commitStep('Převést bod');
          return;
        }
        // Klik na koncový bod otevřené podcesty na ni naváže.
        let start = path;
        let index = a.index;
        if (!this.drawing && !s.closed && (a.index === 0 || a.index === s.points.length - 1)) {
          if (a.index === 0 && s.points.length > 1) {
            start = withSubpath(path, a.sub, (x) => ({ ...x, points: reversePoints(x.points) }));
            editor.previewPath(start);
            index = s.points.length - 1;
          }
          this.drawing = { pathId: path.id, sub: a.sub };
        }
        editor.pathSelection.clear();
        editor.pathSelection.add(pointKey(a.sub, index));
        this.drag = { sub: a.sub, index, from: at, start, moved: false };
        return;
      }
      if (c && this.drawing) {
        const sub = this.drawing.sub;
        editor.previewPath(withSubpath(path, sub, (x) => curvatureHandles({ ...x, points: [...x.points, this.autoPoint(at.x, at.y, !p.altKey)] })));
        this.selectLast();
        const n = editor.doc.activePath!.subpaths[sub].points.length;
        this.drag = { sub, index: n - 1, from: at, start: editor.doc.activePath!, moved: false };
        return;
      }
      // Klik na úsek přidá bod (jako Křivkové pero ve Photoshopu).
      const s = nearestOnPath(path.subpaths, at, tol);
      if (s) {
        editor.previewPath(
          withSubpath(path, s.sub, (x) => {
            const ins = insertPoint(x, s.seg, s.t);
            return curvatureHandles({ ...ins, points: ins.points.map((q, i) => (i === s.seg + 1 ? { ...q, smooth: true, auto: true } : q)) });
          }),
        );
        editor.pathSelection.clear();
        editor.pathSelection.add(pointKey(s.sub, s.seg + 1));
        this.drag = { sub: s.sub, index: s.seg + 1, from: at, start: editor.doc.activePath!, moved: false };
        return;
      }
    }
    const next = this.startSubpath([this.autoPoint(at.x, at.y, !p.altKey)]);
    this.drag = { sub: next.subpaths.length - 1, index: 0, from: at, start: next, moved: false };
  }

  protected move(p: ToolPointer): void {
    const d = this.drag;
    if (!d) return;
    const dx = p.x - d.from.x;
    const dy = p.y - d.from.y;
    if (!d.moved && Math.hypot(dx, dy) < 2 / this.editor.viewport.zoom) return;
    d.moved = true;
    this.editor.previewPath(withSubpath(d.start, d.sub, (s) => curvatureHandles({ ...s, points: s.points.map((q, i) => (i === d.index ? { ...q, x: q.x + dx, y: q.y + dy, inX: q.inX + dx, inY: q.inY + dy, outX: q.outX + dx, outY: q.outY + dy } : q)) })));
  }

  protected up(): void {
    const d = this.drag;
    this.drag = null;
    if (this.before) this.commitStep(d?.moved ? 'Posunout kotevní bod' : 'Křivkové pero');
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    super.drawOverlay(ctx, editor);
    const c = this.current;
    if (!c || this.drag || !this.hover) return;
    // Náhled: jak by vypadaly poslední dva úseky s bodem pod kurzorem.
    const preview = curvatureHandles({ ...c.sub, points: [...c.sub.points, this.autoPoint(this.hover.x, this.hover.y, true)] });
    const pts = preview.points;
    strokeSegment(ctx, editor, pts[pts.length - 2], pts[pts.length - 1]);
  }

  createOptions(): ToolOptionsUI {
    return { element: h('div', { class: 'tool-options' }, ...penModeOptions(this.editor)) };
  }
}
