import { ArrowLeftRight, Pointer, Scissors } from 'lucide';
import type { Rect } from '../core/canvas';
import { SlicesCommand } from '../core/commands/stateCommands';
import type { Editor } from '../core/Editor';
import type { ImageDocument } from '../core/ImageDocument';
import { divideSlice, hitSlice, newSlice, numberedSlices, sliceLabel, slicesFromGuides, clipSlices, type NumberedSlice, type Slice } from '../core/slices';
import { dragHandle, identityTransform, type Handle, type Point } from '../core/transform/geometry';
import { iconButton, selectField, separator, textButton } from '../ui/controls';
import { showForm } from '../ui/dialogs';
import { h } from '../ui/dom';
import { cursorForHit, drawBox, hitTestBox } from './boxHandles';
import type { Tool, ToolOptionsUI, ToolPointer } from './Tool';

/*
 * Řez (C) kreslí uživatelské řezy, Výběr řezu (C) je vybírá, posouvá, mění jejich velikost a maže. Automatické řezy
 * vyplňují zbytek dokumentu (core/slices.ts) – vybraný automatický řez jde *povýšit* na uživatelský. Každá změna
 * řezů je krok historie; během tažení se řezy mění bez historie a krok se zapíše po puštění.
 */

/** Vybraný řez: uživatelský podle id, nebo automatický podle obdélníku. */
type SliceSelection = { id: string } | { auto: Rect };

const rectOf = (t: { cx: number; cy: number; w: number; h: number }): Rect => {
  const x = Math.round(t.cx - t.w / 2);
  const y = Math.round(t.cy - t.h / 2);
  return { x, y, width: Math.max(1, Math.round(t.cx + t.w / 2) - x), height: Math.max(1, Math.round(t.cy + t.h / 2) - y) };
};

const toScreenRect = (editor: Editor, r: Rect) => {
  const a = editor.viewport.toScreen(r.x, r.y);
  const b = editor.viewport.toScreen(r.x + r.width, r.y + r.height);
  return { x: Math.round(a.x) + 0.5, y: Math.round(a.y) + 0.5, w: Math.round(b.x) - Math.round(a.x) - 1, h: Math.round(b.y) - Math.round(a.y) - 1 };
};

export class SliceSelectTool implements Tool {
  readonly id = 'slice-select';
  readonly name = 'Výběr řezu';
  readonly icon = Pointer;
  readonly shortcut = 'C';
  readonly cursor = 'default';
  private readonly selections = new WeakMap<ImageDocument, SliceSelection>();
  private drag: { handle: Handle | null; start: Slice; from: Point; before: readonly Slice[] } | null = null;
  private info: HTMLElement | null = null;

  constructor(private readonly editor: Editor) {
    editor.on('docChange', (c) => {
      if (c.kind === 'slices' || c.kind === 'size') this.updateInfo();
    });
    editor.on('document', () => this.updateInfo());
  }

  get selection(): SliceSelection | null {
    return this.selections.get(this.editor.doc) ?? null;
  }

  /** Vybraný uživatelský řez (null = žádný nebo automatický). */
  get selectedSlice(): Slice | null {
    const s = this.selection;
    return s && 'id' in s ? (this.editor.doc.slices.find((x) => x.id === s.id) ?? null) : null;
  }

  /** Obdélník vybraného řezu (uživatelského i automatického). */
  private get selectedRect(): Rect | null {
    const s = this.selection;
    if (!s) return null;
    if ('auto' in s) return s.auto;
    return this.selectedSlice;
  }

  select(sel: SliceSelection | null): void {
    if (sel) this.selections.set(this.editor.doc, sel);
    else this.selections.delete(this.editor.doc);
    this.updateInfo();
    this.editor.notifyView();
  }

  private list(): NumberedSlice[] {
    const { doc } = this.editor;
    return numberedSlices(doc.slices, doc.width, doc.height);
  }

  /** Nahradí řez se stejným id (bez historie – náhled během tažení). */
  private preview(slice: Slice): void {
    const { doc } = this.editor;
    doc.setSlices(doc.slices.map((s) => (s.id === slice.id ? slice : s)));
  }

  pointerDown(p: ToolPointer): void {
    if (p.button !== 0) return;
    const { doc } = this.editor;
    const sel = this.selectedSlice;
    if (sel) {
      const hit = hitTestBox(this.editor, identityTransform(sel.x, sel.y, sel.width, sel.height), p, { rotate: false, edges: true });
      if (hit.kind === 'handle' || hit.kind === 'move') {
        this.drag = { handle: hit.kind === 'handle' ? hit.handle : null, start: sel, from: { x: p.x, y: p.y }, before: doc.slices };
        return;
      }
    }
    const hit = hitSlice(this.list(), p.x, p.y);
    if (!hit) return this.select(null);
    if (hit.auto) return this.select({ auto: { x: hit.x, y: hit.y, width: hit.width, height: hit.height } });
    const slice = doc.slices[hit.index];
    this.select({ id: slice.id });
    this.drag = { handle: null, start: slice, from: { x: p.x, y: p.y }, before: doc.slices };
  }

  pointerMove(p: ToolPointer): void {
    const d = this.drag;
    if (!d) return;
    const s = d.start;
    if (d.handle) {
      const at = this.editor.snap(p, [s.id]);
      const t = dragHandle(identityTransform(s.x, s.y, s.width, s.height), d.handle, at, p.shiftKey, p.altKey);
      this.preview({ ...s, ...rectOf(t) });
      return;
    }
    const moved = { ...s, x: Math.round(s.x + p.x - d.from.x), y: Math.round(s.y + p.y - d.from.y) };
    const fix = this.editor.snapRect(moved, [s.id]);
    this.preview({ ...moved, x: Math.round(moved.x + fix.dx), y: Math.round(moved.y + fix.dy) });
  }

  pointerUp(): void {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    const { doc } = this.editor;
    if (doc.slices === d.before) return;
    // Řez musí zůstat v dokumentu (tažením ven by jinak zmizel nebo přesahoval).
    const clipped = clipSlices(doc.slices, doc.width, doc.height);
    doc.setSlices(clipped);
    this.editor.history.push(new SlicesCommand(doc, d.before, clipped, d.handle ? 'Změnit velikost řezu' : 'Přesunout řez'));
    if (!clipped.some((s) => s.id === d.start.id)) this.select(null);
  }

  deactivate(): void {
    if (this.drag) this.pointerUp();
  }

  cursorAt(p: ToolPointer): string | null {
    const sel = this.selectedSlice;
    if (sel) {
      const t = identityTransform(sel.x, sel.y, sel.width, sel.height);
      const hit = hitTestBox(this.editor, t, p, { rotate: false, edges: true });
      if (hit.kind !== 'outside') return cursorForHit(hit, t);
    }
    const hit = hitSlice(this.list(), p.x, p.y);
    return hit && !hit.auto ? 'move' : null;
  }

  keyDown(e: KeyboardEvent): boolean {
    const sel = this.selectedSlice;
    if (e.key === 'Escape' && this.selection) {
      this.select(null);
      return true;
    }
    if (!sel || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      this.deleteSelected();
      return true;
    }
    const step = e.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = moves[e.key];
    if (!m) return false;
    const { doc } = this.editor;
    const moved = clipSlices([{ ...sel, x: sel.x + m[0], y: sel.y + m[1] }], doc.width, doc.height)[0];
    if (moved) this.replace(sel.id, [moved], 'Přesunout řez');
    return true;
  }

  /** Nahradí uživatelský řez jinými (posun, rozdělení) jako jeden krok historie. */
  private replace(id: string, next: Slice[], label: string): void {
    const { doc } = this.editor;
    const i = doc.slices.findIndex((s) => s.id === id);
    if (i < 0) return;
    this.editor.setSlices([...doc.slices.slice(0, i), ...next, ...doc.slices.slice(i + 1)], label);
  }

  deleteSelected(): void {
    const sel = this.selectedSlice;
    if (!sel) return;
    this.editor.setSlices(
      this.editor.doc.slices.filter((s) => s.id !== sel.id),
      'Smazat řez',
    );
    this.select(null);
  }

  /** Automatický řez → uživatelský. */
  promote(): void {
    const s = this.selection;
    if (!s || !('auto' in s)) return;
    const slice = newSlice(s.auto);
    this.editor.setSlices([...this.editor.doc.slices, slice], 'Povýšit řez');
    this.select({ id: slice.id });
  }

  /** Rozdělit vybraný řez na stejné díly (automatický se rozdělením stane uživatelskými řezy). */
  async divide(): Promise<void> {
    const r = this.selectedRect;
    if (!r) {
      this.editor.notice('Nejdřív vyberte řez.');
      return;
    }
    const v = await showForm('Rozdělit řez', [
      { kind: 'number', key: 'cols', label: 'Svisle na (sloupce)', value: 2, min: 1, max: 100, step: 1 },
      { kind: 'number', key: 'rows', label: 'Vodorovně na (řádky)', value: 1, min: 1, max: 100, step: 1 },
    ]);
    if (!v) return;
    const parts = divideSlice(r, Number(v.cols), Number(v.rows));
    const sel = this.selectedSlice;
    if (sel) this.replace(sel.id, parts, 'Rozdělit řez');
    else this.editor.setSlices([...this.editor.doc.slices, ...parts], 'Rozdělit řez');
    this.select({ id: parts[0].id });
  }

  /** Možnosti řezu: název pro export a přesná poloha a velikost. */
  async editOptions(): Promise<void> {
    const sel = this.selectedSlice;
    if (!sel) {
      this.editor.notice('Možnosti má jen uživatelský řez – automatický nejdřív povyšte.');
      return;
    }
    const { doc } = this.editor;
    const v = await showForm('Možnosti řezu', [
      { kind: 'text', key: 'name', label: 'Název', value: sel.name ?? '' },
      { kind: 'number', key: 'x', label: 'X', value: sel.x, min: 0, max: doc.width - 1, step: 1, unit: 'px' },
      { kind: 'number', key: 'y', label: 'Y', value: sel.y, min: 0, max: doc.height - 1, step: 1, unit: 'px' },
      { kind: 'number', key: 'w', label: 'Šířka', value: sel.width, min: 1, max: doc.width, step: 1, unit: 'px' },
      { kind: 'number', key: 'h', label: 'Výška', value: sel.height, min: 1, max: doc.height, step: 1, unit: 'px' },
    ]);
    if (!v) return;
    const name = String(v.name).trim();
    const next = clipSlices([{ id: sel.id, x: Number(v.x), y: Number(v.y), width: Number(v.w), height: Number(v.h), ...(name ? { name } : {}) }], doc.width, doc.height)[0];
    if (next) this.replace(sel.id, [next], 'Možnosti řezu');
  }

  private updateInfo(): void {
    if (!this.info) return;
    const r = this.selectedRect;
    if (!r) {
      this.info.textContent = 'Žádný řez';
      return;
    }
    const n = this.list().find((s) => s.x === r.x && s.y === r.y && s.width === r.width && s.height === r.height);
    const sel = this.selectedSlice;
    const kind = sel ? (sel.name ? `„${sel.name}“` : 'uživatelský') : 'automatický';
    this.info.textContent = `Řez ${n ? sliceLabel(n.number) : '–'} (${kind}): ${r.width} × ${r.height} px, X ${r.x} Y ${r.y}`;
  }

  /** Zvýraznění vybraného řezu (uživatelský s úchyty). */
  drawSelected(ctx: CanvasRenderingContext2D, editor: Editor): void {
    const sel = this.selectedSlice;
    if (sel) {
      drawBox(ctx, editor, identityTransform(sel.x, sel.y, sel.width, sel.height), { edges: true });
      return;
    }
    const s = this.selection;
    if (!s || !('auto' in s)) return;
    const r = toScreenRect(editor, s.auto);
    ctx.save();
    ctx.strokeStyle = '#ffd24a';
    ctx.lineWidth = 2;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.restore();
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    this.drawSelected(ctx, editor);
  }

  createOptions(): ToolOptionsUI {
    this.info = h('span', { class: 'muted' });
    this.updateInfo();
    const element = h(
      'div',
      { class: 'tool-options' },
      textButton('Povýšit', () => this.promote(), 'Automatický řez převést na uživatelský'),
      textButton('Rozdělit…', () => void this.divide()),
      textButton('Možnosti…', () => void this.editOptions(), 'Název, poloha a velikost řezu'),
      textButton('Smazat', () => this.deleteSelected()),
      textButton('Smazat vše', () => this.editor.clearSlices()),
      separator(),
      this.info,
    );
    return { element, dispose: () => (this.info = null) };
  }
}

type SliceStyle = 'normal' | 'ratio' | 'size';

export class SliceTool implements Tool {
  readonly id = 'slice';
  readonly name = 'Řez';
  readonly icon = Scissors;
  readonly shortcut = 'C';
  readonly cursor = 'crosshair';
  private style: SliceStyle = 'normal';
  private fixed = { w: 64, h: 64 };
  private drag: { from: Point; to: Point; shift: boolean } | null = null;

  constructor(
    private readonly editor: Editor,
    private readonly selectTool: SliceSelectTool,
  ) {}

  pointerDown(p: ToolPointer): void {
    if (p.button !== 0) return;
    const at = this.editor.snap(p);
    const from = { x: Math.round(at.x), y: Math.round(at.y) };
    if (this.style === 'size') {
      this.add({ ...from, width: this.fixed.w, height: this.fixed.h });
      return;
    }
    this.drag = { from, to: from, shift: false };
  }

  pointerMove(p: ToolPointer): void {
    const d = this.drag;
    if (!d) return;
    const at = this.editor.snap(p);
    d.to = { x: Math.round(at.x), y: Math.round(at.y) };
    d.shift = p.shiftKey;
  }

  pointerUp(): void {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    const r = this.rect(d);
    if (r.width >= 1 && r.height >= 1) this.add(r);
    this.editor.notifyView();
  }

  deactivate(): void {
    this.drag = null;
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && this.drag) {
      this.drag = null;
      this.editor.notifyView();
      return true;
    }
    return false;
  }

  /** Obdélník tažení (pevný poměr / Shift = čtverec). */
  private rect(d: { from: Point; to: Point; shift: boolean }): Rect {
    let w = d.to.x - d.from.x;
    let hh = d.to.y - d.from.y;
    const ratio = this.style === 'ratio' ? this.fixed.w / this.fixed.h : d.shift ? 1 : 0;
    if (ratio) {
      const size = Math.max(Math.abs(w), Math.abs(hh) * ratio);
      w = Math.sign(w || 1) * size;
      hh = Math.sign(hh || 1) * (size / ratio);
    }
    return {
      x: Math.round(Math.min(d.from.x, d.from.x + w)),
      y: Math.round(Math.min(d.from.y, d.from.y + hh)),
      width: Math.round(Math.abs(w)),
      height: Math.round(Math.abs(hh)),
    };
  }

  private add(r: Rect): void {
    const { doc } = this.editor;
    const slice = clipSlices([newSlice(r)], doc.width, doc.height)[0];
    if (!slice) return;
    this.editor.setSlices([...doc.slices, slice], 'Nový řez');
    this.selectTool.select({ id: slice.id });
  }

  /** Řezy z vodítek – nahradí stávající uživatelské řezy mřížkou z vodítek. */
  fromGuides(): void {
    const { doc } = this.editor;
    if (!doc.guides.length) {
      this.editor.notice('Dokument nemá vodítka – nejdřív je vytáhněte z pravítek.');
      return;
    }
    this.editor.setSlices(slicesFromGuides(doc.guides, doc.width, doc.height), 'Řezy z vodítek');
    this.selectTool.select(null);
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    this.selectTool.drawSelected(ctx, editor);
    const d = this.drag;
    if (!d) return;
    const r = toScreenRect(editor, this.rect(d));
    ctx.save();
    ctx.strokeStyle = '#3fa0ff';
    ctx.lineWidth = 1;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.restore();
  }

  createOptions(): ToolOptionsUI {
    const sizeInput = (key: 'w' | 'h') => {
      const input = h('input', { type: 'text', class: 'opt-input', value: String(this.fixed[key]), style: { width: '48px' } });
      input.addEventListener('keydown', (e) => e.stopPropagation());
      input.addEventListener('change', () => {
        const v = Math.round(Number.parseFloat(input.value));
        if (v > 0) this.fixed[key] = v;
        else input.value = String(this.fixed[key]);
      });
      return input;
    };
    const w = sizeInput('w');
    const hh = sizeInput('h');
    const element = h(
      'div',
      { class: 'tool-options' },
      selectField(
        'Styl:',
        [
          { value: 'normal', label: 'Normální' },
          { value: 'ratio', label: 'Pevný poměr' },
          { value: 'size', label: 'Pevná velikost' },
        ],
        this.style,
        (v) => (this.style = v as SliceStyle),
      ),
      h('label', { class: 'opt-field' }, 'Š:', w),
      iconButton(ArrowLeftRight, 'Prohodit šířku a výšku', () => {
        this.fixed = { w: this.fixed.h, h: this.fixed.w };
        w.value = String(this.fixed.w);
        hh.value = String(this.fixed.h);
      }),
      h('label', { class: 'opt-field' }, 'V:', hh),
      separator(),
      textButton('Řezy z vodítek', () => this.fromGuides(), 'Nahradí uživatelské řezy mřížkou z vodítek'),
    );
    return { element };
  }
}
