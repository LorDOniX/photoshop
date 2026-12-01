import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  Download,
  Ellipsis,
  LayoutGrid,
  Move,
} from 'lucide';
import { distancesTo } from '../core/align';
import { unionRect, type Rect } from '../core/canvas';
import type { Editor } from '../core/Editor';
import type { Layer } from '../core/Layer';
import type { Transform } from '../core/transform/geometry';
import { FloatingSelection } from '../core/transform/floating';
import { checkbox, iconButton, selectField, separator } from '../ui/controls';
import { h } from '../ui/dom';
import { showContextMenu } from '../ui/Menu';
import { cursorForHit, drawBox, hitTestBox } from './boxHandles';
import type { Tool, ToolOptionsUI, ToolPointer } from './Tool';
import type { TransformTool } from './TransformTool';

/** Šipky: posun o 1 px, se Shift o 10 px. */
export function arrowOffset(e: KeyboardEvent): { dx: number; dy: number } | null {
  const step = e.shiftKey ? 10 : 1;
  const map: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  const v = map[e.key];
  return v && !e.ctrlKey && !e.metaKey ? { dx: v[0], dy: v[1] } : null;
}

/**
 * Přesun: bez výběru posouvá celou vrstvu, s výběrem jen vybrané pixely (Alt = duplikovat).
 * Šipky posouvají o 1 px (Shift = 10 px). *Automatický výběr* (nebo Ctrl+klik) vybere vrstvu / skupinu pod kurzorem,
 * *Transformační úchyty* ukážou rámeček vrstvy – tažení úchytu spustí volnou transformaci, *Vzdálenosti* ukazují
 * při tažení odstup od okolních vrstev a okrajů dokumentu.
 */
export class MoveTool implements Tool {
  readonly id = 'move';
  readonly name = 'Přesun';
  readonly icon = Move;
  readonly shortcut = 'V';
  readonly cursor = 'move';
  /** Tažené vrstvy (u skupiny všechny její vrstvy) s původní polohou. */
  private drag: {
    items: Array<{ id: string; x: number; y: number }>;
    startX: number;
    startY: number;
    bounds: Rect | null;
    /** Obsah ostatních vrstev (pro vzdálenosti) a aktuální posun. */
    others: Rect[];
    dx: number;
    dy: number;
  } | null = null;
  /** Automatický výběr vrstvy (nebo skupiny) pod kurzorem. */
  autoSelect = false;
  autoSelectTarget: 'layer' | 'group' = 'layer';
  /** Rámeček s úchyty volné transformace kolem aktivní vrstvy. */
  showHandles = false;
  /** Vzdálenosti k okolí při tažení. */
  showDistances = false;
  private floating: { session: FloatingSelection; startX: number; startY: number; bounds: Rect | null; exclude: string[] } | null = null;
  private frame = 0;
  private pending: { dx: number; dy: number } | null = null;

  constructor(private readonly editor: Editor) {}

  /** Rámeček transformace aktivní vrstvy (výběru) – stejný, jaký začne volná transformace. */
  private handleBox(): Transform | null {
    const { editor } = this;
    const l = editor.doc.activeLayer;
    if (!this.showHandles || !l || l.isGroup || l.adjustment || editor.multiSelection) return null;
    const r = editor.doc.selection?.bounds() ?? { x: l.x, y: l.y, width: l.width, height: l.height };
    return { cx: r.x + r.width / 2, cy: r.y + r.height / 2, w: r.width, h: r.height, angle: 0, flipX: false, flipY: false };
  }

  /** Nejvyšší viditelná vrstva s neprůhledným pixelem v bodě (u volby Skupina její nejvyšší skupina). */
  layerAt(x: number, y: number): Layer | null {
    const { doc } = this.editor;
    const byId = new Map(doc.layers.map((l) => [l.id, l]));
    const shown = (l: Layer) => {
      for (let c: Layer | undefined = l, guard = 0; c && guard < 100; guard++) {
        if (!c.visible) return false;
        c = c.parentId ? byId.get(c.parentId) : undefined;
      }
      return true;
    };
    for (let i = doc.layers.length - 1; i >= 0; i--) {
      const l = doc.layers[i];
      if (l.isGroup || l.adjustment || !shown(l)) continue;
      const lx = Math.floor(x - l.x);
      const ly = Math.floor(y - l.y);
      if (lx < 0 || ly < 0 || lx >= l.width || ly >= l.height) continue;
      if (l.ctx.getImageData(lx, ly, 1, 1).data[3] === 0) continue;
      if (l.hasActiveMask && l.mask!.getContext('2d')!.getImageData(lx, ly, 1, 1).data[3] === 0) continue;
      if (this.autoSelectTarget === 'group') {
        let top: Layer = l;
        for (let g = l.parentId ? byId.get(l.parentId) : undefined, guard = 0; g && guard < 100; guard++) {
          top = g;
          g = g.parentId ? byId.get(g.parentId) : undefined;
        }
        return top;
      }
      return l;
    }
    return null;
  }

  pointerDown(p: ToolPointer): void {
    if (p.button !== 0) return;
    const { editor } = this;
    // Úchyty rámečku spustí volnou transformaci a tažení pokračuje v ní.
    const box = this.handleBox();
    if (box && hitTestBox(editor, box, p, { rotate: false, edges: true }).kind === 'handle') {
      const tt = editor.tools.get('transform') as TransformTool | undefined;
      if (tt?.begin(false)) {
        tt.pointerDown(p);
        return;
      }
    }
    // Automatický výběr (Ctrl+klik ho obrátí).
    if (this.autoSelect !== p.ctrlKey && !editor.doc.selection) {
      const hit = this.layerAt(p.x, p.y);
      if (hit && !editor.doc.isSelected(hit.id)) editor.doc.setActive(hit.id);
    }
    const layer = editor.doc.activeLayer;
    if (!layer) return;
    const session = FloatingSelection.start(this.editor, p.altKey);
    if (session) {
      this.floating = { session, startX: p.x, startY: p.y, bounds: this.editor.doc.selection?.bounds() ?? null, exclude: [layer.id] };
      return;
    }
    const layers = this.editor.movableSelection();
    const items = layers.map((l) => ({ id: l.id, x: l.x, y: l.y }));
    // Obdélník obsahu posouvaných vrstev – jeho okraje a střed se přichytávají.
    let bounds: Rect | null = null;
    for (const l of layers) {
      const b = l.isGroup ? null : this.editor.contentBounds(l);
      if (b) bounds = unionRect(bounds, b);
    }
    if (!items.length) return;
    // Obsah ostatních vrstev pro vzdálenosti (jen viditelné vrstvy s pixely).
    const moving = new Set(items.map((i) => i.id));
    const others: Rect[] = [];
    if (this.showDistances) {
      for (const l of this.editor.doc.layers) {
        if (l.isGroup || moving.has(l.id) || !l.visible || l.adjustment) continue;
        const b = this.editor.contentBounds(l);
        if (b) others.push(b);
      }
    }
    this.drag = { items, startX: p.x, startY: p.y, bounds, others, dx: 0, dy: 0 };
  }

  cursorAt(p: ToolPointer): string | null {
    const box = this.handleBox();
    if (!box) return null;
    const hit = hitTestBox(this.editor, box, p, { rotate: false, edges: true });
    return hit.kind === 'handle' ? cursorForHit(hit, box) : null;
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    const box = this.drag ? null : this.handleBox();
    if (box) drawBox(ctx, editor, box, { edges: true });
    const d = this.drag;
    if (!d || !this.showDistances || !d.bounds) return;
    const r = { ...d.bounds, x: d.bounds.x + d.dx, y: d.bounds.y + d.dy };
    const vp = editor.viewport;
    ctx.save();
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const dist of distancesTo(r, d.others, editor.doc)) {
      if (dist.value <= 0) continue;
      const a = vp.toScreen(dist.x1, dist.y1);
      const b = vp.toScreen(dist.x2, dist.y2);
      ctx.strokeStyle = '#ff2fa5';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5);
      ctx.lineTo(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5);
      ctx.stroke();
      const label = `${Math.round(dist.value)} px`;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const w = ctx.measureText(label).width + 8;
      ctx.fillStyle = '#ff2fa5';
      ctx.fillRect(mx - w / 2, my - 8, w, 16);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, mx, my);
    }
    ctx.restore();
  }

  /** Posun od začátku tažení (Shift = jen vodorovně / svisle); obdélník `bounds` se přichytí k vodítkům apod. */
  private offset(p: ToolPointer, sx: number, sy: number, bounds: Rect | null = null, exclude: readonly string[] = []): { dx: number; dy: number } {
    let dx = Math.round(p.x - sx);
    let dy = Math.round(p.y - sy);
    if (p.shiftKey) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    if (bounds) {
      const c = this.editor.snapRect({ ...bounds, x: bounds.x + dx, y: bounds.y + dy }, exclude);
      if (!p.shiftKey || dx) dx = Math.round(dx + c.dx);
      if (!p.shiftKey || dy) dy = Math.round(dy + c.dy);
    }
    return { dx, dy };
  }

  pointerMove(p: ToolPointer): void {
    const f = this.floating;
    if (f) {
      // Přeskládání vrstvy je dražší – slučujeme do jednoho snímku.
      this.pending = this.offset(p, f.startX, f.startY, f.bounds, f.exclude);
      if (!this.frame) {
        this.frame = requestAnimationFrame(() => {
          this.frame = 0;
          if (this.pending && this.floating) this.floating.session.moveTo(this.pending.dx, this.pending.dy);
        });
      }
      return;
    }
    const d = this.drag;
    if (!d) return;
    const { dx, dy } = this.offset(p, d.startX, d.startY, d.bounds, d.items.map((i) => i.id));
    d.dx = dx;
    d.dy = dy;
    for (const it of d.items) this.editor.doc.updateLayer(it.id, { x: it.x + dx, y: it.y + dy });
  }

  pointerUp(p: ToolPointer): void {
    const f = this.floating;
    if (f) {
      this.floating = null;
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      const { dx, dy } = this.offset(p, f.startX, f.startY, f.bounds, f.exclude);
      f.session.moveTo(dx, dy);
      f.session.commit();
      return;
    }
    const d = this.drag;
    this.drag = null;
    if (d) this.editor.commitLayerMoves(d.items, 'Přesun vrstvy');
  }

  keyDown(e: KeyboardEvent): boolean {
    const off = arrowOffset(e);
    if (!off || this.drag || this.floating) return false;
    const session = FloatingSelection.start(this.editor, e.altKey);
    if (session) {
      session.moveTo(off.dx, off.dy);
      session.commit();
      return true;
    }
    const layer = this.editor.doc.activeLayer;
    if (layer) this.editor.offsetLayers(this.editor.movableSelection(), off.dx, off.dy, 'Přesun vrstvy');
    return true;
  }

  deactivate(): void {
    if (this.floating) {
      this.floating.session.commit();
      this.floating = null;
    }
  }

  /** Zarovnání a rozmístění vrstev; ostatní volby jsou zatím jen připravené. */
  createOptions(): ToolOptionsUI {
    const run = (id: string) => () => this.editor.actions.run(id);
    const more = iconButton(Ellipsis, 'Další možnosti zarovnání', () => {
      const r = more.getBoundingClientRect();
      showContextMenu(this.editor.actions, ['align.toAuto', 'align.toCanvas', 'align.toKey', '-', 'layer.distributeH', 'layer.distributeV', 'layer.arrangeGrid'], r.left, r.bottom + 2);
    });
    const element = h(
      'div',
      { class: 'tool-options' },
      checkbox('Automatický výběr', this.autoSelect, (v) => (this.autoSelect = v)),
      selectField(
        null,
        [
          { value: 'group', label: 'Skupina' },
          { value: 'layer', label: 'Vrstva' },
        ],
        this.autoSelectTarget,
        (v) => (this.autoSelectTarget = v as 'layer' | 'group'),
      ),
      checkbox('Transformační úchyty', this.showHandles, (v) => {
        this.showHandles = v;
        this.editor.notifyView();
      }),
      checkbox('Vzdálenosti', this.showDistances, (v) => (this.showDistances = v)),
      iconButton(Download, 'Uložit vybrané vrstvy (PNG, více vrstev v ZIP)', run('layer.exportSelected')),
      separator(),
      iconButton(AlignStartVertical, 'Zarovnat levé okraje', run('layer.alignLeft')),
      iconButton(AlignCenterVertical, 'Zarovnat na střed vodorovně', run('layer.alignHCenter')),
      iconButton(AlignEndVertical, 'Zarovnat pravé okraje', run('layer.alignRight')),
      iconButton(AlignHorizontalSpaceAround, 'Stejné vodorovné mezery (3 a více vrstev)', run('layer.distributeH')),
      separator(),
      iconButton(AlignStartHorizontal, 'Zarovnat horní okraje', run('layer.alignTop')),
      iconButton(AlignCenterHorizontal, 'Zarovnat na střed svisle', run('layer.alignVCenter')),
      iconButton(AlignEndHorizontal, 'Zarovnat dolní okraje', run('layer.alignBottom')),
      iconButton(AlignVerticalSpaceAround, 'Stejné svislé mezery (3 a více vrstev)', run('layer.distributeV')),
      more,
      iconButton(LayoutGrid, 'Uspořádat vybrané vrstvy do mřížky', run('layer.arrangeGrid')),
    );
    return { element };
  }
}
