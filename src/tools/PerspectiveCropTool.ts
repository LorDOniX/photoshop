import { ArrowLeftRight, Check, Triangle, X } from 'lucide';
import type { Editor } from '../core/Editor';
import { autoCropSize, isConvexQuad, orderQuad, pointInPolygon, project, rectToQuad, type Pt, type Quad } from '../core/transform/perspective';
import { checkbox, iconButton, separator } from '../ui/controls';
import { h } from '../ui/dom';
import type { Tool, ToolOptionsUI, ToolPointer } from './Tool';

const HANDLE_RADIUS = 6; // px obrazovky

type Drag =
  | { kind: 'new'; from: Pt }
  | { kind: 'corners'; idx: number[]; start: Quad; from: Pt }
  | { kind: 'move'; start: Quad; from: Pt };

/**
 * Perspektivní oříznutí (C): tažením se natáhne obdélník (nebo se čtyřmi kliknutími zadají rohy), rohy pak jdou
 * posouvat nezávisle – čtyřúhelník se má přiložit na plochu, která má být po oříznutí obdélníková (fasáda, papír,
 * obraz na zdi). Strany posouvají oba rohy, tažení uvnitř celý čtyřúhelník. Enter / ✓ narovná obraz, Esc / ✗ zruší.
 * Š / V v liště = velikost výsledku v px (prázdné = podle delších stran čtyřúhelníku).
 */
export class PerspectiveCropTool implements Tool {
  readonly id = 'crop-perspective';
  readonly name = 'Perspektivní oříznutí';
  readonly icon = Triangle;
  readonly shortcut = 'C';
  readonly cursor = 'crosshair';
  private quad: Quad | null = null;
  /** Rohy zadávané klikáním (než jsou čtyři). */
  private points: Pt[] = [];
  private drag: Drag | null = null;
  private showGrid = true;
  private width: number | null = null;
  private height: number | null = null;
  private fields: { w: HTMLInputElement; h: HTMLInputElement; size: HTMLElement } | null = null;

  constructor(private readonly editor: Editor) {
    editor.on('document', () => this.clear());
    editor.on('docChange', (c) => {
      if (c.kind === 'size') this.clear();
    });
  }

  deactivate(): void {
    this.drag = null;
    this.points = [];
  }

  private clear(): void {
    this.quad = null;
    this.points = [];
    this.drag = null;
    this.changed();
  }

  /** Úchyty: 4 rohy (index rohu) a 4 strany (dva rohy) – v pořadí, ve kterém se testují. */
  private handles(q: Quad): Array<{ idx: number[]; at: Pt }> {
    const mid = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    return [
      ...q.map((p, i) => ({ idx: [i], at: p })),
      ...q.map((p, i) => ({ idx: [i, (i + 1) % 4], at: mid(p, q[(i + 1) % 4]) })),
    ];
  }

  private handleAt(p: ToolPointer): number[] | null {
    if (!this.quad) return null;
    const vp = this.editor.viewport;
    for (const hd of this.handles(this.quad)) {
      const s = vp.toScreen(hd.at.x, hd.at.y);
      if (Math.abs(s.x - p.screenX) <= HANDLE_RADIUS && Math.abs(s.y - p.screenY) <= HANDLE_RADIUS) return hd.idx;
    }
    return null;
  }

  pointerDown(p: ToolPointer): void {
    if (p.button !== 0) return;
    const at = { x: p.x, y: p.y };
    const idx = this.handleAt(p);
    if (this.quad && idx) this.drag = { kind: 'corners', idx, start: this.quad, from: at };
    else if (this.quad && pointInPolygon(this.quad, at)) this.drag = { kind: 'move', start: this.quad, from: at };
    else if (!this.quad) this.drag = { kind: 'new', from: this.editor.snap(at) };
  }

  pointerMove(pointer: ToolPointer): void {
    const d = this.drag;
    if (!d) {
      if (this.points.length) this.editor.notifyView();
      return;
    }
    if (d.kind === 'new') {
      const p = this.editor.snap(pointer);
      if (Math.abs(p.x - d.from.x) < 1 || Math.abs(p.y - d.from.y) < 1) return;
      this.points = [];
      const x0 = Math.min(d.from.x, p.x);
      const y0 = Math.min(d.from.y, p.y);
      const x1 = Math.max(d.from.x, p.x);
      const y1 = Math.max(d.from.y, p.y);
      this.quad = [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ];
    } else {
      // Rohy se přichytávají (vodítka, okraje), posun celku ne.
      const p = d.kind === 'corners' && d.idx.length === 1 ? this.editor.snap(pointer) : pointer;
      const dx = p.x - d.from.x;
      const dy = p.y - d.from.y;
      const idx = d.kind === 'move' ? [0, 1, 2, 3] : d.idx;
      const q = d.start.map((c, i) => (idx.includes(i) ? { x: c.x + dx, y: c.y + dy } : c)) as Quad;
      if (!isConvexQuad(q)) return;
      this.quad = q;
    }
    this.changed();
  }

  pointerUp(): void {
    const d = this.drag;
    this.drag = null;
    // Klik bez tažení (bez čtyřúhelníku) přidá roh; čtvrtý roh čtyřúhelník uzavře.
    if (d?.kind !== 'new' || this.quad) return;
    this.points.push(d.from);
    if (this.points.length === 4) {
      const q = orderQuad(this.points);
      this.points = [];
      if (isConvexQuad(q)) this.quad = q;
    }
    this.changed();
  }

  cursorAt(p: ToolPointer): string | null {
    if (this.drag) return null;
    if (this.handleAt(p)) return 'pointer';
    if (this.quad && pointInPolygon(this.quad, p)) return 'move';
    return this.quad ? 'default' : 'crosshair';
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Enter') this.commit();
    else if (e.key === 'Escape') this.clear();
    else return false;
    return true;
  }

  /** Velikost výsledku: z polí v liště, jinak podle čtyřúhelníku. */
  private outputSize(q: Quad): { width: number; height: number } {
    const auto = autoCropSize(q);
    return { width: this.width ?? auto.width, height: this.height ?? auto.height };
  }

  private commit(): void {
    const q = this.quad;
    if (!q) return;
    const { width, height } = this.outputSize(q);
    this.clear();
    this.editor.perspectiveCrop(q, width, height);
  }

  private changed(): void {
    const f = this.fields;
    if (f) {
      const size = this.quad && this.outputSize(this.quad);
      f.size.textContent = size ? `${size.width} × ${size.height} px` : '';
    }
    this.editor.notifyView();
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    const vp = editor.viewport;
    const toScreen = (p: Pt) => vp.toScreen(p.x, p.y);
    ctx.save();
    if (this.points.length) {
      const pts = this.points.map(toScreen);
      ctx.strokeStyle = '#fff';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      pts.forEach((s, i) => (i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y)));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#000';
      for (const s of pts) {
        ctx.fillRect(Math.round(s.x) - 3.5, Math.round(s.y) - 3.5, 7, 7);
        ctx.strokeRect(Math.round(s.x) - 3.5, Math.round(s.y) - 3.5, 7, 7);
      }
    }
    const q = this.quad;
    if (!q) {
      ctx.restore();
      return;
    }
    const pts = q.map(toScreen);
    // Ztmavení všeho mimo čtyřúhelník.
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath();
    ctx.rect(0, 0, vp.width, vp.height);
    pts.forEach((s, i) => (i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y)));
    ctx.closePath();
    ctx.fill('evenodd');
    // Mřížka v perspektivě (čáry obdélníku výsledku zobrazené zpět do čtyřúhelníku).
    if (this.showGrid) {
      const m = rectToQuad(1, 1, q);
      const n = 6;
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < n; i++) {
        const k = i / n;
        for (const [a, b] of [
          [project(m, k, 0), project(m, k, 1)],
          [project(m, 0, k), project(m, 1, k)],
        ]) {
          const sa = toScreen(a);
          const sb = toScreen(b);
          ctx.moveTo(sa.x, sa.y);
          ctx.lineTo(sb.x, sb.y);
        }
      }
      ctx.stroke();
    }
    ctx.beginPath();
    pts.forEach((s, i) => (i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y)));
    ctx.closePath();
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1;
    ctx.stroke();
    for (const hd of this.handles(q)) {
      const s = toScreen(hd.at);
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#000';
      ctx.fillRect(Math.round(s.x) - 3.5, Math.round(s.y) - 3.5, 7, 7);
      ctx.strokeRect(Math.round(s.x) - 3.5, Math.round(s.y) - 3.5, 7, 7);
    }
    ctx.restore();
  }

  createOptions(): ToolOptionsUI {
    const sizeInput = (value: number | null, set: (v: number | null) => void) => {
      const input = h('input', { type: 'text', class: 'opt-input', placeholder: 'auto', style: { width: '52px' } });
      input.value = value ? String(value) : '';
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') input.blur();
      });
      input.addEventListener('change', () => {
        const v = Math.round(Number.parseFloat(input.value.replace(',', '.')));
        set(Number.isFinite(v) && v >= 1 ? Math.min(30000, v) : null);
        input.value = (input === w ? this.width : this.height)?.toString() ?? '';
        this.changed();
      });
      return input;
    };
    const w = sizeInput(this.width, (v) => (this.width = v));
    const hh = sizeInput(this.height, (v) => (this.height = v));
    const size = h('span', { class: 'muted' });
    this.fields = { w, h: hh, size };
    this.changed();
    const swap = iconButton(ArrowLeftRight, 'Prohodit šířku a výšku', () => {
      [this.width, this.height] = [this.height, this.width];
      w.value = this.width?.toString() ?? '';
      hh.value = this.height?.toString() ?? '';
      this.changed();
    });
    const element = h(
      'div',
      { class: 'tool-options' },
      h('label', { class: 'opt-field', title: 'Šířka výsledku (prázdné = podle čtyřúhelníku)' }, 'Š:', w, h('span', { class: 'muted' }, 'px')),
      swap,
      h('label', { class: 'opt-field', title: 'Výška výsledku (prázdné = podle čtyřúhelníku)' }, 'V:', hh, h('span', { class: 'muted' }, 'px')),
      size,
      separator(),
      checkbox('Zobrazit mřížku', this.showGrid, (v) => {
        this.showGrid = v;
        this.editor.notifyView();
      }),
      separator(),
      iconButton(X, 'Zrušit (Esc)', () => this.clear()),
      iconButton(Check, 'Oříznout (Enter)', () => this.commit()),
    );
    return { element, dispose: () => (this.fields = null) };
  }
}
