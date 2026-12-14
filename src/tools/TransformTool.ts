import { Check, Scaling, X } from 'lucide';
import type { Editor } from '../core/Editor';
import {
  dragDistort,
  dragHandle,
  dragRotate,
  moveTransform,
  rotateTransformTo,
  scaleTransform,
  type DistortMode,
  type Handle,
  type Point,
  type Transform,
} from '../core/transform/geometry';
import { TransformSession } from '../core/transform/session';
import { iconButton, selectField, separator } from '../ui/controls';
import { h } from '../ui/dom';
import { cursorForHit, drawBox, hitTestBox, type BoxHit } from './boxHandles';
import { arrowOffset } from './MoveTool';
import type { Tool, ToolOptionsUI, ToolPointer } from './Tool';

/** Režim úchytů: volná transformace (změna velikosti) nebo zkosit / zkreslit / perspektiva. */
export type TransformMode = 'free' | DistortMode;

const MODES: Array<{ value: TransformMode; label: string }> = [
  { value: 'free', label: 'Volná transformace' },
  { value: 'skew', label: 'Zkosit' },
  { value: 'distort', label: 'Zkreslit' },
  { value: 'perspective', label: 'Perspektiva' },
];

/**
 * Volná transformace (Ctrl+Alt+T), Zkosit / Zkreslit / Perspektiva a Transformovat výběr. Nástroj není v liště –
 * spouští se akcí, po potvrzení (Enter / ✓) nebo zrušení (Esc / ✗) se vrátí předchozí nástroj.
 * Táhnutí: uvnitř = posun, úchyty = změna velikosti (Shift = poměr, Alt = od středu), mimo = otočení (Shift = po 15°).
 * Ve volné transformaci jako ve Photoshopu: Ctrl + úchyt = zkreslit, Ctrl+Shift + strana = zkosit, Ctrl+Alt + strana
 * = zkosit souměrně, Ctrl+Alt + roh = zkreslit souměrně, Ctrl+Shift+Alt + roh = perspektiva.
 */
export class TransformTool implements Tool {
  readonly id = 'transform';
  readonly name = 'Volná transformace';
  readonly icon = Scaling;
  readonly cursor = 'default';
  private session: TransformSession | null = null;
  private label = '';
  private mode: TransformMode = 'free';
  private modeSelect: HTMLSelectElement | null = null;
  private previousTool = 'move';
  private drag: { hit: BoxHit; start: Transform; from: Point } | null = null;
  private frame = 0;
  private pending: Transform | null = null;
  private fields: Record<'x' | 'y' | 'w' | 'h' | 'angle', HTMLInputElement> | null = null;

  constructor(private readonly editor: Editor) {}

  /** Spustí transformaci (v rozpracované jen přepne režim); false = není co transformovat. */
  begin(selectionOnly: boolean, mode: TransformMode = 'free'): boolean {
    if (this.session) {
      this.setMode(mode);
      return true;
    }
    const session = TransformSession.start(this.editor, selectionOnly);
    if (!session) return false;
    this.session = session;
    this.mode = mode;
    this.label = selectionOnly ? 'Transformovat výběr' : (MODES.find((m) => m.value === mode)?.label ?? 'Volná transformace');
    const current = this.editor.activeTool?.id;
    if (current && current !== this.id) this.previousTool = current;
    this.editor.setTool(this.id);
    return true;
  }

  private setMode(mode: TransformMode): void {
    this.mode = mode;
    if (this.modeSelect) this.modeSelect.value = mode;
  }

  /** Probíhá transformace (Úpravy → Transformovat → Zkosit… ji jen přepne). */
  get active(): boolean {
    return !!this.session;
  }

  finish(commit: boolean): void {
    const s = this.session;
    if (!s) return;
    this.session = null;
    this.drag = null;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.pending) s.apply(this.pending);
    this.pending = null;
    if (!commit) s.cancel();
    else if (s.commit(this.label)) this.editor.rememberTransform(s);
    this.editor.setTool(this.previousTool);
    this.editor.notifyView();
  }

  deactivate(): void {
    // Přepnutí na jiný nástroj transformaci potvrdí (jako Photopea).
    if (this.session) this.finish(true);
  }

  /** Naplánuje náhled (nejvýš jednou za snímek); během tažení v rychlé kvalitě. */
  private update(t: Transform): void {
    this.pending = t;
    this.syncFields(t);
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.pending && this.session) this.session.apply(this.pending, !!this.drag);
      this.pending = null;
    });
  }

  /** Druh tažení úchytu podle režimu a modifikátorů (null = změna velikosti). */
  private distortFor(h: Handle, p: ToolPointer): { mode: DistortMode; symmetric: boolean } | null {
    const corner = !!(h.hx && h.hy);
    if (this.mode !== 'free') return { mode: this.mode, symmetric: p.altKey && this.mode !== 'perspective' };
    if (!p.ctrlKey) return null;
    if (corner) return p.shiftKey && p.altKey ? { mode: 'perspective', symmetric: false } : { mode: 'distort', symmetric: p.altKey };
    return p.shiftKey || p.altKey ? { mode: 'skew', symmetric: p.altKey } : { mode: 'distort', symmetric: false };
  }

  private get transform(): Transform | null {
    return this.pending ?? this.session?.transform ?? null;
  }

  pointerDown(p: ToolPointer): void {
    const t = this.transform;
    if (p.button !== 0 || !t) return;
    this.drag = { hit: hitTestBox(this.editor, t, p, { rotate: true, edges: true }), start: t, from: { x: p.x, y: p.y } };
  }

  pointerMove(p: ToolPointer): void {
    const d = this.drag;
    if (!d) return;
    let t: Transform;
    if (d.hit.kind === 'handle') {
      const distort = this.distortFor(d.hit.handle, p);
      t = distort
        ? dragDistort(d.start, d.hit.handle, { x: p.x - d.from.x, y: p.y - d.from.y }, distort.mode, distort.symmetric)
        : dragHandle(d.start, d.hit.handle, p, p.shiftKey, p.altKey);
    } else if (d.hit.kind === 'rotate') t = dragRotate(d.start, d.from, p, p.shiftKey);
    else t = moveTransform(d.start, p.x - d.from.x, p.y - d.from.y);
    this.update(t);
  }

  pointerUp(): void {
    if (!this.drag) return;
    this.drag = null;
    // Náhled během tažení mohl být v rychlé kvalitě – po puštění se překreslí v plné.
    const t = this.transform;
    if (t?.quad) this.update(t);
  }

  cursorAt(p: ToolPointer): string | null {
    const t = this.transform;
    if (!t) return null;
    const hit = hitTestBox(this.editor, t, p, { rotate: true, edges: true });
    if (hit.kind === 'handle' && this.distortFor(hit.handle, p)) return 'default';
    return cursorForHit(hit, t);
  }

  keyDown(e: KeyboardEvent): boolean {
    if (!this.session) return false;
    if (e.key === 'Enter') this.finish(true);
    else if (e.key === 'Escape') this.finish(false);
    else {
      const off = arrowOffset(e);
      const t = this.transform;
      if (!off || !t) return false;
      this.update(moveTransform(t, off.dx, off.dy));
    }
    return true;
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    const t = this.transform;
    if (!t) return;
    drawBox(ctx, editor, t, { edges: true });
    const c = editor.viewport.toScreen(t.cx, t.cy);
    ctx.save();
    ctx.strokeStyle = '#fff';
    ctx.beginPath();
    ctx.arc(c.x, c.y, 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private syncFields(t: Transform): void {
    const f = this.fields;
    const s = this.session?.sourceSize;
    if (!f || !s) return;
    const set = (input: HTMLInputElement, v: number) => {
      if (document.activeElement !== input) input.value = String(Math.round(v * 10) / 10);
    };
    set(f.x, t.cx);
    set(f.y, t.cy);
    set(f.w, (t.w / s.width) * 100);
    set(f.h, (t.h / s.height) * 100);
    set(f.angle, (t.angle * 180) / Math.PI);
  }

  createOptions(): ToolOptionsUI {
    const field = (label: string, unit: string, apply: (v: number, t: Transform) => Transform) => {
      const input = h('input', { type: 'text', class: 'opt-input', style: { width: '56px' } });
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') input.blur();
      });
      input.addEventListener('change', () => {
        const v = Number.parseFloat(input.value.replace(',', '.'));
        const t = this.transform;
        if (Number.isFinite(v) && t) this.update(apply(v, t));
      });
      return { input, element: h('label', { class: 'opt-field' }, label, input, h('span', { class: 'muted' }, unit)) };
    };
    const size = () => this.session?.sourceSize ?? { width: 1, height: 1 };
    const center = (t: Transform) => ({ x: t.cx, y: t.cy });
    const x = field('X:', 'px', (v, t) => moveTransform(t, v - t.cx, 0));
    const y = field('Y:', 'px', (v, t) => moveTransform(t, 0, v - t.cy));
    const w = field('Š:', '%', (v, t) => scaleTransform(t, center(t), Math.max(1, (size().width * v) / 100) / t.w, 1));
    const hh = field('V:', '%', (v, t) => scaleTransform(t, center(t), 1, Math.max(1, (size().height * v) / 100) / t.h));
    const angle = field('Úhel:', '°', (v, t) => rotateTransformTo(t, (v * Math.PI) / 180));
    this.fields = { x: x.input, y: y.input, w: w.input, h: hh.input, angle: angle.input };
    const t = this.transform;
    if (t) this.syncFields(t);
    const modeField = selectField(null, MODES, this.mode, (v) => (this.mode = v as TransformMode));
    this.modeSelect = modeField as HTMLSelectElement;
    this.modeSelect.title = 'Chování úchytů (Ctrl / Ctrl+Shift / Ctrl+Shift+Alt při tažení = zkreslit / zkosit / perspektiva)';
    const element = h(
      'div',
      { class: 'tool-options' },
      h('span', {}, this.label),
      separator(),
      modeField,
      separator(),
      x.element,
      y.element,
      w.element,
      hh.element,
      angle.element,
      separator(),
      iconButton(X, 'Zrušit (Esc)', () => this.finish(false)),
      iconButton(Check, 'Potvrdit (Enter)', () => this.finish(true)),
    );
    return {
      element,
      dispose: () => {
        this.fields = null;
        this.modeSelect = null;
      },
    };
  }
}
