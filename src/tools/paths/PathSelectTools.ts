import { Contrast, Minus, MousePointer, MousePointer2, Plus } from 'lucide';
import type { Editor } from '../../core/Editor';
import {
  flattenSubpath,
  hasIn,
  hasOut,
  hitAnchor,
  insertPoint,
  mapSubpath,
  nearestOnPath,
  removePoint,
  retractHandles,
  setHandle,
  symmetricHandles,
  type PathOp,
  type Pt,
  type VectorPath,
} from '../../core/paths/path';
import { pointInPolygon } from '../../core/transform/perspective';
import { separator, textButton } from '../../ui/controls';
import { h } from '../../ui/dom';
import type { IconNode } from '../../ui/icons';
import type { Tool, ToolOptionsUI, ToolPointer } from '../Tool';
import { DirectSelectController, drawMarquee, drawPathEdit, handleKeysFor, hitHandle, hitTolerance, pointKey, validSelection, withPoint, withSubpath } from './pathShared';
import { opSelect, penSettings } from './penSettings';

/*
 * Výběr cesty (A) vybírá a posouvá celé podcesty, Přímý výběr (A) jednotlivé body, úchyty a úseky. Kotevní nástroje
 * (P) přidávají, odebírají a převádějí body; mimo bod / úsek se chovají jako Přímý výběr.
 */

/** Tlačítko Vytvořit výběr do lišty voleb. */
const makeSelectionButton = (editor: Editor) => textButton('Vytvořit výběr…', () => editor.actions.run('path.makeSelection'), 'Vytvořit výběr z aktivní cesty');

export class DirectSelectTool implements Tool {
  readonly id = 'direct-select';
  readonly name = 'Přímý výběr';
  readonly icon: IconNode = MousePointer;
  readonly shortcut = 'A';
  readonly cursor = 'default';
  private readonly direct: DirectSelectController;

  constructor(private readonly editor: Editor) {
    this.direct = new DirectSelectController(editor);
  }

  pointerDown(p: ToolPointer): void {
    if (p.button === 0) this.direct.pointerDown(p);
  }

  pointerMove(p: ToolPointer): void {
    this.direct.pointerMove(p);
  }

  pointerUp(): void {
    this.direct.pointerUp();
  }

  deactivate(): void {
    if (this.direct.dragging) this.direct.pointerUp();
  }

  keyDown(e: KeyboardEvent): boolean {
    return this.direct.keyDown(e);
  }

  cursorAt(p: ToolPointer): string | null {
    return this.direct.hit(p) ? 'pointer' : null;
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    const path = editor.doc.activePath;
    if (path) drawPathEdit(ctx, editor, path);
    this.direct.drawOverlay(ctx);
  }

  createOptions(): ToolOptionsUI {
    return { element: h('div', { class: 'tool-options' }, makeSelectionButton(this.editor)) };
  }
}

/** Indexy vybraných podcest (podcesta je vybraná, když jsou vybrané všechny její body). */
function selectedSubpaths(editor: Editor, path: VectorPath): Set<number> {
  const sel = validSelection(editor, path);
  const out = new Set<number>();
  path.subpaths.forEach((s, si) => {
    if (s.points.length && s.points.every((_, i) => sel.has(pointKey(si, i)))) out.add(si);
  });
  return out;
}

function selectSubpaths(editor: Editor, path: VectorPath, subs: Iterable<number>): void {
  const sel = editor.pathSelection;
  sel.clear();
  for (const si of subs) path.subpaths[si]?.points.forEach((_, i) => sel.add(pointKey(si, i)));
}

/** Podcesta pod kurzorem: na obrysu nebo uvnitř (shora – poslední podcesta první). */
function hitSubpath(path: VectorPath, p: Pt, tol: number): number | null {
  const near = nearestOnPath(path.subpaths, p, tol);
  if (near) return near.sub;
  for (let si = path.subpaths.length - 1; si >= 0; si--) {
    const poly = flattenSubpath(path.subpaths[si], 4);
    if (poly.length >= 3 && pointInPolygon(poly, p)) return si;
  }
  return null;
}

export class PathSelectTool implements Tool {
  readonly id = 'path-select';
  readonly name = 'Výběr cesty';
  readonly icon: IconNode = MousePointer2;
  readonly shortcut = 'A';
  readonly cursor = 'default';
  private drag: { kind: 'move'; from: Pt; start: VectorPath; before: readonly VectorPath[]; moved: boolean; dup: boolean } | { kind: 'marquee'; from: Pt; to: Pt; add: boolean } | null = null;
  private opField: HTMLSelectElement | null = null;

  constructor(private readonly editor: Editor) {}

  pointerDown(p: ToolPointer): void {
    if (p.button !== 0) return;
    const { editor } = this;
    const at = { x: p.x, y: p.y };
    const path = editor.doc.activePath;
    const hit = path ? hitSubpath(path, at, hitTolerance(editor)) : null;
    if (!path || hit === null) {
      if (path && !p.shiftKey) editor.pathSelection.clear();
      this.drag = { kind: 'marquee', from: at, to: at, add: p.shiftKey };
      editor.notifyView();
      return;
    }
    const sel = selectedSubpaths(editor, path);
    if (p.shiftKey) {
      if (sel.has(hit)) sel.delete(hit);
      else sel.add(hit);
    } else if (!sel.has(hit)) {
      sel.clear();
      sel.add(hit);
    }
    const before = editor.doc.paths;
    let start = path;
    // Alt + tažení: posunout kopii vybraných podcest.
    if (p.altKey && sel.size) {
      const copies = [...sel].sort((a, b) => a - b).map((si) => path.subpaths[si]);
      start = { ...path, subpaths: [...path.subpaths, ...copies.map((s, i) => (i === 0 && !s.op ? { ...s, op: 'combine' as PathOp } : s))] };
      editor.previewPath(start);
      const first = path.subpaths.length;
      sel.clear();
      copies.forEach((_, i) => sel.add(first + i));
    }
    selectSubpaths(editor, start, sel);
    this.updateOp();
    editor.notifyView();
    this.drag = sel.size ? { kind: 'move', from: at, start, before, moved: false, dup: start !== path } : null;
  }

  pointerMove(p: ToolPointer): void {
    const d = this.drag;
    if (!d) return;
    const { editor } = this;
    if (d.kind === 'marquee') {
      d.to = { x: p.x, y: p.y };
      return;
    }
    let dx = p.x - d.from.x;
    let dy = p.y - d.from.y;
    if (p.shiftKey) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    if (!d.moved && Math.hypot(dx, dy) < 2 / editor.viewport.zoom) return;
    d.moved = true;
    const subs = selectedSubpaths(editor, d.start);
    editor.previewPath({ ...d.start, subpaths: d.start.subpaths.map((s, si) => (subs.has(si) ? mapSubpath(s, (q) => ({ x: q.x + dx, y: q.y + dy })) : s)) });
  }

  pointerUp(): void {
    const d = this.drag;
    this.drag = null;
    const { editor } = this;
    if (!d) return;
    if (d.kind === 'marquee') {
      const path = editor.doc.activePath;
      if (path) {
        const x0 = Math.min(d.from.x, d.to.x);
        const x1 = Math.max(d.from.x, d.to.x);
        const y0 = Math.min(d.from.y, d.to.y);
        const y1 = Math.max(d.from.y, d.to.y);
        const subs = d.add ? selectedSubpaths(editor, path) : new Set<number>();
        path.subpaths.forEach((s, si) => {
          if (s.points.some((q) => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1)) subs.add(si);
        });
        selectSubpaths(editor, path, subs);
        this.updateOp();
      }
      editor.notifyView();
      return;
    }
    editor.commitPaths(d.before, editor.doc.activePathId, d.dup ? 'Duplikovat cestu' : 'Přesunout cestu');
  }

  deactivate(): void {
    if (this.drag) this.pointerUp();
  }

  keyDown(e: KeyboardEvent): boolean {
    const { editor } = this;
    const path = editor.doc.activePath;
    if (!path) return false;
    const subs = selectedSubpaths(editor, path);
    if (!subs.size) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      const rest = path.subpaths.filter((_, si) => !subs.has(si));
      if (rest.length && !rest[0].op) rest[0] = { ...rest[0], op: 'combine' };
      editor.updatePath({ ...path, subpaths: rest }, 'Smazat podcestu');
      editor.pathSelection.clear();
      return true;
    }
    const step = e.shiftKey ? 10 : 1;
    const off = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!off) return false;
    editor.updatePath({ ...path, subpaths: path.subpaths.map((s, si) => (subs.has(si) ? mapSubpath(s, (q) => ({ x: q.x + off[0], y: q.y + off[1] })) : s)) }, 'Přesunout cestu');
    return true;
  }

  cursorAt(p: ToolPointer): string | null {
    const path = this.editor.doc.activePath;
    return path && hitSubpath(path, p, hitTolerance(this.editor)) !== null ? 'move' : null;
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    const path = editor.doc.activePath;
    if (path) {
      // Body se ukazují jen u vybraných podcest (plné, bez úchytů – jako Photoshop).
      const subs = selectedSubpaths(editor, path);
      if (subs.size) drawPathEdit(ctx, editor, { ...path, subpaths: path.subpaths.map((s, si) => (subs.has(si) ? s : { ...s, points: [] })) }, { allHandles: false });
    }
    const d = this.drag;
    if (d?.kind === 'marquee') drawMarquee(ctx, editor, d.from, d.to);
  }

  /** Operace komponent vybraných podcest (u podcesty bez vlastní operace se mění začátek její komponenty). */
  private setOp(op: PathOp): void {
    const { editor } = this;
    const path = editor.doc.activePath;
    if (!path) return;
    const subs = selectedSubpaths(editor, path);
    if (!subs.size) {
      penSettings.op = op;
      return;
    }
    const starts = new Set<number>();
    for (const si of subs) {
      let s = si;
      while (s > 0 && !path.subpaths[s].op) s--;
      starts.add(s);
    }
    editor.updatePath({ ...path, subpaths: path.subpaths.map((s, si) => (starts.has(si) ? { ...s, op } : s)) }, 'Operace s tvary');
  }

  /** Pole operace ukazuje operaci první vybrané podcesty. */
  private updateOp(): void {
    const f = this.opField;
    const path = this.editor.doc.activePath;
    if (!f || !path) return;
    const first = Math.min(...selectedSubpaths(this.editor, path));
    let s = Number.isFinite(first) ? first : -1;
    while (s > 0 && !path.subpaths[s].op) s--;
    f.value = s >= 0 ? (path.subpaths[s].op ?? 'combine') : penSettings.op;
  }

  createOptions(): ToolOptionsUI {
    const op = opSelect(penSettings.op, (v) => this.setOp(v), 'Operace vybraných podcest s předchozími');
    this.opField = op instanceof HTMLSelectElement ? op : op.querySelector('select');
    this.updateOp();
    return {
      element: h('div', { class: 'tool-options' }, makeSelectionButton(this.editor), separator(), op),
      dispose: () => (this.opField = null),
    };
  }
}

/** Základ kotevních nástrojů: vlastní akce na bodu / úseku, jinak Přímý výběr. */
abstract class AnchorTool implements Tool {
  abstract readonly id: string;
  abstract readonly name: string;
  abstract readonly icon: IconNode;
  readonly shortcut = 'P';
  readonly cursor = 'default';
  protected readonly direct: DirectSelectController;
  private directDrag = false;
  protected drag: { sub: number; index: number; which: 'in' | 'out' | 'both'; start: VectorPath; before: readonly VectorPath[] } | null = null;

  constructor(protected readonly editor: Editor) {
    this.direct = new DirectSelectController(editor);
  }

  /** Vlastní akce nástroje; false = předat Přímému výběru. */
  protected abstract act(path: VectorPath, p: ToolPointer): boolean;

  pointerDown(p: ToolPointer): void {
    if (p.button !== 0) return;
    const path = this.editor.doc.activePath;
    if (!p.ctrlKey && path && this.act(path, p)) return;
    this.directDrag = true;
    this.direct.pointerDown(p);
  }

  pointerMove(p: ToolPointer): void {
    if (this.directDrag) return this.direct.pointerMove(p);
    const d = this.drag;
    if (!d) return;
    this.editor.previewPath(
      withPoint(d.start, d.sub, d.index, (q) => (d.which === 'both' ? symmetricHandles(q, p.x, p.y) : setHandle(q, d.which, p.x, p.y, true))),
    );
  }

  pointerUp(): void {
    if (this.directDrag) {
      this.directDrag = false;
      this.direct.pointerUp();
      return;
    }
    const d = this.drag;
    this.drag = null;
    if (d) this.editor.commitPaths(d.before, this.editor.doc.activePathId, 'Převést bod');
  }

  deactivate(): void {
    if (this.directDrag || this.drag) this.pointerUp();
  }

  keyDown(e: KeyboardEvent): boolean {
    return this.direct.keyDown(e);
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    const path = editor.doc.activePath;
    if (path) drawPathEdit(ctx, editor, path);
    this.direct.drawOverlay(ctx);
  }

  createOptions(): ToolOptionsUI {
    return { element: h('div', { class: 'tool-options' }, makeSelectionButton(this.editor)) };
  }

  protected addAt(path: VectorPath, p: Pt): boolean {
    const s = nearestOnPath(path.subpaths, p, hitTolerance(this.editor));
    if (!s) return false;
    this.editor.updatePath(withSubpath(path, s.sub, (x) => insertPoint(x, s.seg, s.t)), 'Přidat kotevní bod');
    this.editor.pathSelection.clear();
    this.editor.pathSelection.add(pointKey(s.sub, s.seg + 1));
    return true;
  }

  protected deleteAt(path: VectorPath, p: Pt): boolean {
    const a = hitAnchor(path.subpaths, p, hitTolerance(this.editor));
    if (!a) return false;
    const next = removePoint(path.subpaths[a.sub], a.index);
    this.editor.updatePath(
      next.points.length ? withSubpath(path, a.sub, () => next) : { ...path, subpaths: path.subpaths.filter((_, i) => i !== a.sub) },
      'Odstranit kotevní bod',
    );
    this.editor.pathSelection.clear();
    return true;
  }
}

/** Přidat kotevní bod: klik na úsek vloží bod (tvar se nezmění); Alt = odebrat. */
export class AnchorAddTool extends AnchorTool {
  readonly id = 'anchor-add';
  readonly name = 'Přidat kotevní bod';
  readonly icon: IconNode = Plus;

  protected act(path: VectorPath, p: ToolPointer): boolean {
    if (p.altKey) return this.deleteAt(path, p);
    // Na bodu se chová jako Přímý výběr (posun bodu).
    if (hitAnchor(path.subpaths, p, hitTolerance(this.editor))) return false;
    return this.addAt(path, p);
  }

  cursorAt(p: ToolPointer): string | null {
    const path = this.editor.doc.activePath;
    return path && nearestOnPath(path.subpaths, p, hitTolerance(this.editor)) ? 'copy' : null;
  }
}

/** Odstranit kotevní bod: klik na bod ho odebere (sousední úseky se spojí); Alt = přidat. */
export class AnchorDeleteTool extends AnchorTool {
  readonly id = 'anchor-delete';
  readonly name = 'Odstranit kotevní bod';
  readonly icon: IconNode = Minus;

  protected act(path: VectorPath, p: ToolPointer): boolean {
    if (p.altKey) return this.addAt(path, p);
    return this.deleteAt(path, p);
  }

  cursorAt(p: ToolPointer): string | null {
    const path = this.editor.doc.activePath;
    return path && hitAnchor(path.subpaths, p, hitTolerance(this.editor)) ? 'pointer' : null;
  }
}

/**
 * Převést bod: klik na hladký bod = rohový (bez úchytů), tažení z bodu = nové souměrné úchyty, tažení úchytu ho
 * odpojí od protějšího (bod se zlomí).
 */
export class AnchorConvertTool extends AnchorTool {
  readonly id = 'anchor-convert';
  readonly name = 'Převést bod';
  readonly icon: IconNode = Contrast;

  protected act(path: VectorPath, p: ToolPointer): boolean {
    const { editor } = this;
    const tol = hitTolerance(editor);
    const before = editor.doc.paths;
    const sel = validSelection(editor, path);
    const hh = hitHandle(path, handleKeysFor(editor, path), p, tol);
    if (hh) {
      this.drag = { ...hh, start: path, before };
      return true;
    }
    const a = hitAnchor(path.subpaths, p, tol);
    if (!a) return false;
    const pt = path.subpaths[a.sub].points[a.index];
    sel.clear();
    sel.add(pointKey(a.sub, a.index));
    if (hasIn(pt) || hasOut(pt)) {
      // Klik: rohový bod; tažení pak vytáhne nové úchyty.
      const corner = withPoint(path, a.sub, a.index, retractHandles);
      editor.previewPath(corner);
      this.drag = { ...a, which: 'both', start: corner, before };
    } else this.drag = { ...a, which: 'both', start: path, before };
    editor.notifyView();
    return true;
  }

  cursorAt(p: ToolPointer): string | null {
    const path = this.editor.doc.activePath;
    if (!path) return null;
    const tol = hitTolerance(this.editor);
    return hitAnchor(path.subpaths, p, tol) || hitHandle(path, handleKeysFor(this.editor, path), p, tol) ? 'pointer' : null;
  }
}
