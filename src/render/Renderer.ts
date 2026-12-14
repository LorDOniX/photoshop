import { createCanvas, get2d, unionRect, type Rect } from '../core/canvas';
import type { Editor } from '../core/Editor';
import { gridLines, gridStep } from '../core/guides';
import { toPath2D } from '../core/paths/raster';
import { numberedSlices, sliceLabel, type NumberedSlice, type Slice } from '../core/slices';
import { outlinePath } from '../core/selection/raster';
import { ChannelView } from './channelView';
import { CompositeCache } from './CompositeCache';

/** Okraj pro stín plátna (px). */
const SHADOW = 24;

/**
 * Vykresluje dokument do viewportu. Složení vrstev drží CompositeCache (přeskládá jen změněnou část);
 * při oddálení se navíc cachuje zmenšený obraz, takže posun pohledu nic nepřepočítává.
 * Vše se slučuje do jednoho snímku (rAF).
 */
export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  readonly cache: CompositeCache;
  /** Zmenšený obraz pro zobrazení při zoomu < 1 (v pixelech obrazovky). */
  private scaled: { canvas: HTMLCanvasElement; scale: number } | null = null;
  /** Výřez složení změněný od posledního snímku, který ještě není ve zmenšeném obrazu. */
  private pending: Rect | 'all' | null = 'all';
  private frame = 0;
  private antsTimer = 0;
  private antsOffset = 0;
  private readonly checker: CanvasPattern | null;
  /** Zobrazení kanálů (panel Kanály, rychlá maska) a obraz naposledy předaný zmenšenině. */
  private readonly channels = new ChannelView();
  private shown: HTMLCanvasElement | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly editor: Editor,
  ) {
    this.ctx = get2d(canvas);
    this.cache = new CompositeCache(editor.doc);
    this.checker = this.createChecker();

    editor.on('docChange', (c) => {
      if (c.kind === 'selection') this.updateAnts();
      else if (c.kind === 'channels') this.channels.invalidate('all');
      else if (c.kind === 'channelPixels') this.channels.invalidate(c.rect ?? 'all');
      else this.cache.onChange(c);
      this.requestRender();
    });
    editor.on('document', (doc) => {
      this.updateAnts();
      this.cache.setDocument(doc);
      this.channels.invalidate('all');
      this.requestRender();
    });
    editor.on('channelView', () => {
      this.channels.invalidate('all');
      this.requestRender();
    });
    editor.on('view', () => this.requestRender());
    editor.on('tool', () => this.requestRender());
  }

  /** Animace obrysu výběru běží jen, když nějaký výběr existuje. */
  private updateAnts(): void {
    const has = !!this.editor.doc.selection;
    if (has && !this.antsTimer) {
      this.antsTimer = window.setInterval(() => {
        this.antsOffset = (this.antsOffset + 1) % 8;
        this.requestRender();
      }, 120);
    } else if (!has && this.antsTimer) {
      clearInterval(this.antsTimer);
      this.antsTimer = 0;
    }
  }

  private drawSelection(ctx: CanvasRenderingContext2D, dpr: number): void {
    const sel = this.editor.doc.selection;
    if (!sel) return;
    const { zoom, panX, panY } = this.editor.viewport;
    const path = outlinePath(sel);
    ctx.save();
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * panX, dpr * panY);
    ctx.lineWidth = 1 / zoom;
    ctx.setLineDash([4 / zoom, 4 / zoom]);
    ctx.strokeStyle = '#000';
    ctx.lineDashOffset = -this.antsOffset / zoom;
    ctx.stroke(path);
    ctx.strokeStyle = '#fff';
    ctx.lineDashOffset = (4 - this.antsOffset) / zoom;
    ctx.stroke(path);
    ctx.restore();
  }

  /**
   * Zmenšené složení pro daný zoom. Přepočítá se celé jen při změně zoomu nebo celého složení,
   * jinak jen změněný výřez.
   */
  private scaledComposite(composite: HTMLCanvasElement, scale: number): HTMLCanvasElement {
    const sw = Math.max(1, Math.round(composite.width * scale));
    const sh = Math.max(1, Math.round(composite.height * scale));
    let s = this.scaled;
    let region = this.pending;
    if (!s || s.scale !== scale || s.canvas.width !== sw || s.canvas.height !== sh) {
      s = this.scaled = { canvas: createCanvas(sw, sh), scale };
      region = 'all';
    }
    if (region) {
      const sctx = get2d(s.canvas);
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = 'high';
      if (region === 'all') {
        sctx.clearRect(0, 0, sw, sh);
        sctx.drawImage(composite, 0, 0, sw, sh);
      } else {
        // Celé pixely zmenšeniny (s okrajem kvůli vyhlazení) a jim přesně odpovídající zdroj.
        const kx = composite.width / sw;
        const ky = composite.height / sh;
        const dx = Math.max(0, Math.floor(region.x / kx) - 1);
        const dy = Math.max(0, Math.floor(region.y / ky) - 1);
        const dx2 = Math.min(sw, Math.ceil((region.x + region.width) / kx) + 1);
        const dy2 = Math.min(sh, Math.ceil((region.y + region.height) / ky) + 1);
        if (dx2 > dx && dy2 > dy) {
          sctx.clearRect(dx, dy, dx2 - dx, dy2 - dy);
          sctx.drawImage(composite, dx * kx, dy * ky, (dx2 - dx) * kx, (dy2 - dy) * ky, dx, dy, dx2 - dx, dy2 - dy);
        }
      }
    }
    this.pending = null;
    return s.canvas;
  }

  private shadow: { canvas: HTMLCanvasElement; w: number; h: number } | null = null;

  /** Stín plátna jako obrázek (jen do rozumné velikosti; u obřího zvětšení je stín stejně mimo okno). */
  private shadowFor(w: number, h: number): HTMLCanvasElement | null {
    const rw = Math.round(w);
    const rh = Math.round(h);
    if (rw * rh > 16_000_000) return null;
    if (this.shadow && this.shadow.w === rw && this.shadow.h === rh) return this.shadow.canvas;
    const canvas = createCanvas(rw + SHADOW * 2, rh + SHADOW * 2);
    const sctx = get2d(canvas);
    sctx.shadowColor = 'rgba(0,0,0,0.6)';
    sctx.shadowBlur = 12;
    sctx.fillStyle = '#000';
    sctx.fillRect(SHADOW, SHADOW, rw, rh);
    this.shadow = { canvas, w: rw, h: rh };
    return canvas;
  }

  private createChecker(): CanvasPattern | null {
    const size = 8;
    const tile = createCanvas(size * 2, size * 2);
    const t = get2d(tile);
    t.fillStyle = '#ffffff';
    t.fillRect(0, 0, size * 2, size * 2);
    t.fillStyle = '#cccccc';
    t.fillRect(0, 0, size, size);
    t.fillRect(size, size, size, size);
    return this.ctx.createPattern(tile, 'repeat');
  }

  invalidate(): void {
    this.cache.invalidate();
    this.requestRender();
  }

  requestRender(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  /** Přizpůsobí rozlišení plátna velikosti prvku (včetně devicePixelRatio). */
  resize(cssWidth: number, cssHeight: number): void {
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(cssWidth * dpr));
    this.canvas.height = Math.max(1, Math.round(cssHeight * dpr));
    this.canvas.style.width = `${cssWidth}px`;
    this.canvas.style.height = `${cssHeight}px`;
    this.editor.viewport.width = cssWidth;
    this.editor.viewport.height = cssHeight;
    this.requestRender();
  }

  private render(): void {
    const { doc, viewport: vp } = this.editor;
    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;

    // Složení vrstev, případně přepočtené podle zobrazení kanálů (jeden kanál, překryv rychlé masky…).
    const shown = this.channels.update(this.cache.composite, doc, this.editor.channelView, this.cache.update());
    const composite = shown.canvas;
    const changed = composite !== this.shown ? 'all' : shown.changed;
    this.shown = composite;
    if (changed === 'all' || !this.pending) this.pending = changed;
    else if (changed && this.pending !== 'all') this.pending = unionRect(this.pending, changed);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#252525';
    ctx.fillRect(0, 0, vp.width, vp.height);

    const w = doc.width * vp.zoom;
    const h = doc.height * vp.zoom;

    // Stín kolem plátna je drahý (rozostření) – vykreslí se jednou a pak se jen kopíruje.
    const shadow = this.shadowFor(w, h);
    if (shadow) ctx.drawImage(shadow, vp.panX - SHADOW, vp.panY - SHADOW, w + SHADOW * 2, h + SHADOW * 2);
    ctx.save();
    ctx.fillStyle = this.checker ?? '#ffffff';
    ctx.translate(vp.panX, vp.panY);
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    const scale = vp.zoom * dpr;
    if (scale < 1) {
      const scaled = this.scaledComposite(composite, scale);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(scaled, Math.round(vp.panX * dpr), Math.round(vp.panY * dpr));
      ctx.restore();
    } else {
      this.scaled = null;
      this.pending = null;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(composite, vp.panX, vp.panY, w, h);
    }

    const o = this.editor.viewOptions;
    this.drawGrid(ctx);
    this.drawSlices(ctx);
    if (o.extras && o.selectionEdges) this.drawSelection(ctx, dpr);
    this.drawGuides(ctx);
    if (o.extras) this.drawActivePath(ctx);
    this.editor.activeTool?.drawOverlay?.(ctx, this.editor);
  }

  /** Obrys aktivní cesty (1 px na obrazovce, otevřené podcesty se nezavírají). */
  private drawActivePath(ctx: CanvasRenderingContext2D): void {
    const path = this.editor.doc.activePath;
    if (!path?.subpaths.length) return;
    const vp = this.editor.viewport;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#2a7de1';
    ctx.stroke(toPath2D(path.subpaths, (x, y) => vp.toScreen(x, y)));
    ctx.restore();
  }

  private numbered: { slices: readonly Slice[]; w: number; h: number; list: NumberedSlice[] } | null = null;

  /** Číslované řezy dokumentu (uživatelské i automatické) – přepočet jen po změně řezů nebo velikosti. */
  numberedSlices(): NumberedSlice[] {
    const { doc } = this.editor;
    const c = this.numbered;
    if (c && c.slices === doc.slices && c.w === doc.width && c.h === doc.height) return c.list;
    const list = numberedSlices(doc.slices, doc.width, doc.height);
    this.numbered = { slices: doc.slices, w: doc.width, h: doc.height, list };
    return list;
  }

  /** Řezy: uživatelské plnou modrou čarou, automatické čárkovaně šedě; v levém horním rohu číslo. */
  private drawSlices(ctx: CanvasRenderingContext2D): void {
    if (!this.editor.slicesVisible) return;
    const vp = this.editor.viewport;
    const list = this.numberedSlices();
    ctx.save();
    ctx.lineWidth = 1;
    ctx.font = '10px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    // Automatické nejdřív, uživatelské přes ně.
    for (const auto of [true, false]) {
      ctx.strokeStyle = auto ? 'rgba(160,160,160,0.95)' : '#3fa0ff';
      ctx.setLineDash(auto ? [3, 3] : []);
      for (const s of list) {
        if (s.auto !== auto) continue;
        const a = vp.toScreen(s.x, s.y);
        const b = vp.toScreen(s.x + s.width, s.y + s.height);
        const x0 = Math.round(a.x) + 0.5;
        const y0 = Math.round(a.y) + 0.5;
        const x1 = Math.round(b.x) + 0.5;
        const y1 = Math.round(b.y) + 0.5;
        // Pravý / dolní okraj na stejné čáře jako levý / horní okraj souseda – uživatelský řez ji přepíše.
        if (auto) {
          // Každá hrana zvlášť s fází čárkování podle polohy, aby se společné hrany sousedů kryly.
          for (const [ax, ay, bx, by, phase] of [
            [x0, y0, x1, y0, x0],
            [x0, y1, x1, y1, x0],
            [x0, y0, x0, y1, y0],
            [x1, y0, x1, y1, y0],
          ]) {
            ctx.lineDashOffset = phase;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
          }
        } else ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        if (b.x - a.x < 22 || b.y - a.y < 16) continue;
        const label = sliceLabel(s.number);
        const w = ctx.measureText(label).width + 6;
        ctx.fillStyle = auto ? 'rgba(120,120,120,0.9)' : '#2f7fd8';
        ctx.fillRect(x0 + 1, y0 + 1, w, 13);
        ctx.fillStyle = '#fff';
        ctx.fillText(label, x0 + 4, y0 + 2.5);
      }
    }
    ctx.restore();
  }

  /**
   * Mřížka přes viditelnou část dokumentu. Dílky jsou slabší; čáry hustší než 5 px obrazovky se vynechají
   * (při oddálení zbydou jen hlavní čáry, případně nic).
   */
  private drawGrid(ctx: CanvasRenderingContext2D): void {
    if (!this.editor.gridVisible) return;
    const { doc, viewport: vp, grid } = this.editor;
    const sub = Math.max(1, Math.round(grid.subdivisions));
    const step = gridStep(grid);
    const MIN = 5;
    const [drawStep, every] = step * vp.zoom >= MIN ? [step, sub] : grid.spacing * vp.zoom >= MIN ? [grid.spacing, 1] : [0, 1];
    if (!drawStep) return;
    const tl = vp.toDoc(0, 0);
    const br = vp.toDoc(vp.width, vp.height);
    const x0 = Math.max(0, tl.x);
    const y0 = Math.max(0, tl.y);
    const x1 = Math.min(doc.width, br.x);
    const y1 = Math.min(doc.height, br.y);
    if (x1 < x0 || y1 < y0) return;
    const left = vp.panX + x0 * vp.zoom;
    const right = vp.panX + x1 * vp.zoom;
    const top = vp.panY + y0 * vp.zoom;
    const bottom = vp.panY + y1 * vp.zoom;
    const major = new Path2D();
    const minor = new Path2D();
    for (const l of gridLines(x0, x1, drawStep, every)) {
      const x = Math.round(vp.panX + l.pos * vp.zoom) + 0.5;
      const p = l.major ? major : minor;
      p.moveTo(x, top);
      p.lineTo(x, bottom);
    }
    for (const l of gridLines(y0, y1, drawStep, every)) {
      const y = Math.round(vp.panY + l.pos * vp.zoom) + 0.5;
      const p = l.major ? major : minor;
      p.moveTo(left, y);
      p.lineTo(right, y);
    }
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = grid.color;
    ctx.setLineDash(grid.style === 'dashed' ? [6, 4] : grid.style === 'dots' ? [1, 3] : []);
    ctx.stroke(major);
    ctx.globalAlpha = 0.45;
    ctx.setLineDash(grid.style === 'lines' ? [] : [1, 3]);
    ctx.stroke(minor);
    ctx.restore();
  }

  /** Vodítka přes celý pohled (azurová čára 1 px); tažené vodítko i při skrytých vodítkách. */
  private drawGuides(ctx: CanvasRenderingContext2D): void {
    const { doc, viewport: vp, guideDrag } = this.editor;
    const list = this.editor.guidesVisible ? doc.guides.filter((_, i) => i !== guideDrag?.index) : [];
    if (guideDrag) list.push(guideDrag.guide);
    if (!list.length) return;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = this.editor.viewOptions.lockGuides ? 'rgba(0, 200, 220, 0.6)' : '#00d8ff';
    ctx.beginPath();
    for (const g of list) {
      if (g.dir === 'v') {
        const x = Math.round(vp.panX + g.pos * vp.zoom) + 0.5;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, vp.height);
      } else {
        const y = Math.round(vp.panY + g.pos * vp.zoom) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(vp.width, y);
      }
    }
    ctx.stroke();
    ctx.restore();
  }
}
