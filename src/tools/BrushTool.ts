import { Brush, Eraser, Pencil, SprayCan } from 'lucide';
import { PaintCommand, type PaintTargetKind } from '../core/commands/layerCommands';
import { clipRect, cloneCanvas, createCanvas, get2d, unionRect, type Rect } from '../core/canvas';
import type { Editor } from '../core/Editor';
import type { BlendMode, Layer } from '../core/Layer';
import { luminance, paintMaskValue } from '../core/mask';
import { restoreAlpha } from '../core/paint/alpha';
import { placeDabs, smoothTowards, type StrokePoint } from '../core/paint/dabs';
import { maskToCanvas } from '../core/selection/raster';
import type { Tool, ToolOptionsUI, ToolPointer } from './Tool';
import { h } from '../ui/dom';
import { checkbox, selectField, SliderField, toggleButton } from '../ui/controls';
import { toHex } from '../core/color';
import type { IconNode } from '../ui/icons';
import { eyedropperOf } from './EyedropperTool';
import { blendModeSelect, pressureToggles } from './optionParts';

/** Rozestup otisků v násobcích průměru štětce. */
const DAB_SPACING = 0.1;
/** Interval airbrushe (ms) – otisky přibývají, i když se kurzor nehýbe. */
const AIRBRUSH_MS = 50;

interface Stroke {
  layer: Layer;
  /** Cíl kreslení – pixely vrstvy, nebo její maska. */
  target: PaintTargetKind;
  ctx: CanvasRenderingContext2D;
  /** Stav cíle před tahem – pro undo a pro opakované skládání při krytí < 100 %. */
  snapshot: HTMLCanvasElement;
  /** Samotný tah při 100 % krytí; na vrstvu se skládá s krytím štětce (tah se tak nepřekrývá sám se sebou). */
  stroke: HTMLCanvasElement;
  strokeCtx: CanvasRenderingContext2D;
  /** Poslední vykreslený bod (po vyhlazení) a poslední skutečná poloha ukazatele. */
  last: StrokePoint;
  raw: StrokePoint;
  bounds: Rect | null;
  opacity: number;
  size: number;
  /** Maska výběru (canvas v souřadnicích dokumentu) – tah se kreslí jen uvnitř. */
  selection: HTMLCanvasElement | null;
  /** Při kreslení do masky: cílová hodnota 0..1 (jas barvy). */
  maskValue: number;
  /** Zamčená průhlednost – po každém úseku se vrací původní alfa. */
  lockAlpha: boolean;
  /** Tah z otisků (tok, airbrush, tlak) místo souvislé čáry; vzdálenost do dalšího otisku. */
  dabs: boolean;
  nextDab: number;
  /** Krytí jednoho otisku (otisky se v tahu sčítají až do krytí štětce). */
  flow: number;
  pressureSize: boolean;
  /** Strop krytí podle tlaku: šedá = nejvyšší tlak v bodě (prolnutí Zesvětlit); null = tlak krytí neřídí. */
  capCtx: CanvasRenderingContext2D | null;
  timer: number;
}

export class BrushTool implements Tool {
  readonly id: string;
  readonly name: string;
  readonly icon: IconNode;
  readonly shortcut: string;
  readonly cursor = 'none';
  private current: Stroke | null = null;
  /** Alt+klik nabírá barvu (kapátko) místo kreslení. */
  private picking = false;
  /** Režim prolnutí tahu (štětec, tužka; guma vždy maže). */
  blendMode: BlendMode = 'source-over';
  /** Tužka: začne-li tah na barvě popředí, kreslí barvou pozadí. */
  autoErase = false;
  /** Tok 0..1 – krytí jednoho otisku (štětec, guma). */
  flow = 1;
  /** Vyhlazení tahu 0..1. */
  smoothing = 0;
  /** Airbrush: barva přibývá, i když se kurzor nehýbe (s tokem pod 100 %). */
  airbrush = false;
  /** Tlak pera řídí krytí / velikost. */
  pressureOpacity = false;
  pressureSize = false;

  constructor(
    private readonly editor: Editor,
    private readonly mode: 'brush' | 'eraser' | 'pencil',
  ) {
    const info = {
      brush: ['brush', 'Štětec', Brush, 'B'],
      eraser: ['eraser', 'Guma', Eraser, 'E'],
      pencil: ['pencil', 'Tužka', Pencil, 'B'],
    } as const;
    [this.id, this.name, this.icon, this.shortcut] = info[mode];
  }

  /** Tužka kreslí bez vyhlazení – body se přichytí na středy pixelů. */
  private point(p: { x: number; y: number }, layer: Layer): { x: number; y: number } {
    const x = p.x - layer.x;
    const y = p.y - layer.y;
    return this.mode === 'pencil' ? { x: Math.floor(x) + 0.5, y: Math.floor(y) + 0.5 } : { x, y };
  }

  pointerDown(p: ToolPointer): void {
    if (p.button !== 0) return;
    const picker = p.altKey && this.mode !== 'eraser' ? eyedropperOf(this.editor) : null;
    if (picker) {
      this.picking = true;
      picker.begin(p, 'color');
      return;
    }
    const target = this.editor.paintTarget();
    if (!target || !target.layer.visible) return;
    const { layer, canvas } = target;
    const { color, secondaryColor, brushSize, brushOpacity } = this.editor.settings;
    const isMask = target.kind === 'mask';
    const lockAlpha = !isMask && this.editor.isLocked(layer, 'lockTransparency');
    const stroke = createCanvas(canvas.width, canvas.height);
    const strokeCtx = get2d(stroke);
    // V masce na barvě tahu nezáleží (hodnotu určuje jas), jen na jeho alfě.
    // Guma se zamčenou průhledností maluje barvou pozadí (jako ve Photoshopu).
    const local = this.point(p, layer);
    let paint = color;
    if (this.mode === 'pencil' && this.autoErase && !isMask) {
      const px = target.ctx.getImageData(Math.floor(local.x), Math.floor(local.y), 1, 1).data;
      if (px[3] > 0 && toHex({ r: px[0], g: px[1], b: px[2] }) === color.toLowerCase()) paint = secondaryColor;
    }
    strokeCtx.strokeStyle = strokeCtx.fillStyle = isMask ? '#fff' : lockAlpha && this.mode === 'eraser' ? secondaryColor : paint;
    strokeCtx.lineWidth = this.mode === 'pencil' ? Math.max(1, Math.round(brushSize)) : brushSize;
    strokeCtx.lineCap = 'round';
    strokeCtx.lineJoin = 'round';
    const pencil = this.mode === 'pencil';
    // Tužka nemá tok ani airbrush (jen tlak na velikost a krytí).
    const flow = pencil ? 1 : this.flow;
    const airbrush = !pencil && this.airbrush;
    let capCtx: CanvasRenderingContext2D | null = null;
    if (this.pressureOpacity) {
      capCtx = get2d(createCanvas(canvas.width, canvas.height));
      capCtx.globalCompositeOperation = 'lighten';
    }
    const start: StrokePoint = { ...local, pressure: p.pressure };
    this.current = {
      layer,
      target: target.kind,
      ctx: target.ctx,
      snapshot: cloneCanvas(canvas),
      stroke,
      strokeCtx,
      last: start,
      raw: start,
      bounds: null,
      opacity: brushOpacity,
      size: brushSize,
      selection: this.editor.doc.selection ? maskToCanvas(this.editor.doc.selection) : null,
      // Guma v masce kreslí barvou pozadí (jako ve Photoshopu).
      maskValue: luminance(this.mode === 'eraser' ? secondaryColor : color),
      lockAlpha,
      dabs: flow < 1 || airbrush || this.pressureSize || this.pressureOpacity,
      nextDab: 0,
      flow,
      pressureSize: this.pressureSize,
      capCtx,
      timer: 0,
    };
    this.segment(start, start);
    if (airbrush) {
      this.current.timer = window.setInterval(() => {
        const s = this.current;
        if (!s) return;
        this.drawDab(s, s.last);
        this.compose(s, this.dirtyRect(s, s.last, s.last));
      }, AIRBRUSH_MS);
    }
  }

  pointerMove(p: ToolPointer): void {
    if (this.picking) return eyedropperOf(this.editor)?.move(p);
    const s = this.current;
    if (!s) return;
    s.raw = { ...this.point(p, s.layer), pressure: p.pressure };
    const next = this.smoothing > 0 ? smoothTowards(s.last, s.raw, this.smoothing) : s.raw;
    if (next.x === s.last.x && next.y === s.last.y && next.pressure === s.last.pressure) return;
    this.segment(s.last, next);
    s.last = next;
  }

  pointerUp(): void {
    if (this.picking) {
      this.picking = false;
      eyedropperOf(this.editor)?.end();
      return;
    }
    const s = this.current;
    if (s) {
      window.clearInterval(s.timer);
      // Vyhlazený tah na konci dorovná až k poslednímu bodu ukazatele.
      if (s.raw.x !== s.last.x || s.raw.y !== s.last.y) this.segment(s.last, s.raw);
    }
    this.current = null;
    if (!s?.bounds) return;
    const { x, y, width, height } = s.bounds;
    const before = get2d(s.snapshot).getImageData(x, y, width, height);
    const after = s.ctx.getImageData(x, y, width, height);
    const label = `${this.name}${s.target === 'mask' ? ' (maska)' : ''}`;
    this.editor.history.push(new PaintCommand(this.editor.doc, s.layer.id, x, y, before, after, label, s.target));
  }

  deactivate(): void {
    this.pointerUp();
  }

  /** Jeden otisk: kruh s krytím toku (velikost podle tlaku); do stropu krytí šedá podle tlaku. */
  private drawDab(s: Stroke, d: StrokePoint): void {
    const r = Math.max(0.5, ((s.pressureSize ? Math.max(0.02, d.pressure) : 1) * s.size) / 2);
    const ctx = s.strokeCtx;
    ctx.globalAlpha = s.flow;
    ctx.beginPath();
    ctx.arc(d.x, d.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    const cap = s.capCtx;
    if (cap) {
      const v = Math.round(255 * Math.max(0, Math.min(1, d.pressure)));
      cap.fillStyle = `rgb(${v},${v},${v})`;
      cap.beginPath();
      cap.arc(d.x, d.y, r, 0, Math.PI * 2);
      cap.fill();
    }
  }

  /** Obdélník úseku a → b (s okrajem štětce) oříznutý na plátno cíle. */
  private dirtyRect(s: Stroke, a: { x: number; y: number }, b: { x: number; y: number }): Rect | null {
    const r = s.size / 2 + 2;
    return clipRect(
      { x: Math.min(a.x, b.x) - r, y: Math.min(a.y, b.y) - r, width: Math.abs(a.x - b.x) + r * 2, height: Math.abs(a.y - b.y) + r * 2 },
      s.snapshot.width,
      s.snapshot.height,
    );
  }

  private segment(a: StrokePoint, b: StrokePoint): void {
    const s = this.current;
    if (!s) return;
    if (s.dabs) {
      const { dabs, next } = placeDabs(a, b, Math.max(0.5, s.size * DAB_SPACING), s.nextDab);
      s.nextDab = next;
      for (const d of dabs) this.drawDab(s, d);
      if (!dabs.length) return;
    } else {
      const ctx = s.strokeCtx;
      if (a.x === b.x && a.y === b.y) {
        ctx.beginPath();
        ctx.arc(a.x, a.y, s.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
    this.compose(s, this.dirtyRect(s, a, b));
  }

  /** Tah se strop krytí: alfa tahu × nejvyšší tlak v bodě (výřez jako samostatné plátno). */
  private capped(s: Stroke, r: Rect): HTMLCanvasElement {
    const img = s.strokeCtx.getImageData(r.x, r.y, r.width, r.height);
    const cap = s.capCtx!.getImageData(r.x, r.y, r.width, r.height).data;
    const d = img.data;
    for (let i = 3; i < d.length; i += 4) d[i] = (d[i] * cap[i - 3]) / 255;
    const out = createCanvas(r.width, r.height);
    get2d(out).putImageData(img, 0, 0);
    return out;
  }

  /** Přeskládá výřez cíle: původní stav + tah s krytím štětce (u masky hodnotou masky). */
  private compose(s: Stroke, dirty: Rect | null): void {
    if (!dirty) return;
    s.bounds = unionRect(s.bounds, dirty);
    const ctx = s.strokeCtx;

    // Přeskládání jen dotčené oblasti: původní stav + tah s krytím štětce.
    const { x, y, width, height } = dirty;
    if (this.mode === 'pencil') hardenAlpha(ctx, x, y, width, height);
    if (s.selection) {
      // Ořez tahu výběrem – jen v dotčené oblasti (clip), zbytek tahu je už oříznutý.
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, width, height);
      ctx.clip();
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(s.selection, -s.layer.x, -s.layer.y);
      ctx.restore();
    }
    const capped = s.capCtx ? this.capped(s, dirty) : null;
    const lc = s.ctx;
    lc.save();
    lc.clearRect(x, y, width, height);
    lc.drawImage(s.snapshot, x, y, width, height, x, y, width, height);
    if (s.target === 'mask') {
      lc.beginPath();
      lc.rect(x, y, width, height);
      lc.clip();
      paintMaskValue(lc, capped ?? s.stroke, capped ? x : 0, capped ? y : 0, s.maskValue, s.opacity);
    } else {
      lc.globalAlpha = s.opacity;
      lc.globalCompositeOperation = this.mode === 'eraser' ? (s.lockAlpha ? 'source-over' : 'destination-out') : this.blendMode;
      if (capped) lc.drawImage(capped, x, y);
      else lc.drawImage(s.stroke, x, y, width, height, x, y, width, height);
    }
    lc.restore();
    if (s.lockAlpha) restoreAlpha(lc, x, y, get2d(s.snapshot).getImageData(x, y, width, height));
    this.editor.doc.notifyPixels(s.layer.id, { x: x + s.layer.x, y: y + s.layer.y, width, height });
  }
  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    if (this.picking) return eyedropperOf(editor)?.drawOverlay(ctx, editor);
    if (!editor.pointer) return;
    const { x, y } = editor.viewport.toScreen(editor.pointer.x, editor.pointer.y);
    const r = Math.max(1, (editor.settings.brushSize / 2) * editor.viewport.zoom);
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath();
    ctx.arc(x, y, r + 1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  createOptions(): ToolOptionsUI {
    const editor = this.editor;
    const size = new SliderField({
      label: 'Velikost:',
      value: editor.settings.brushSize,
      min: 1,
      max: 500,
      unit: ' px',
      onInput: (v) => editor.updateSettings({ brushSize: v }),
    });
    const opacity = new SliderField({
      label: 'Krytí:',
      value: Math.round(editor.settings.brushOpacity * 100),
      min: 1,
      max: 100,
      unit: '%',
      onInput: (v) => editor.updateSettings({ brushOpacity: v / 100 }),
    });
    const sync = () => {
      size.setValue(editor.settings.brushSize);
      opacity.setValue(Math.round(editor.settings.brushOpacity * 100));
    };
    const unsubscribe = editor.on('settings', sync);

    const pencil = this.mode === 'pencil';
    const element = h(
      'div',
      { class: 'tool-options' },
      size.element,
      this.mode !== 'eraser' ? blendModeSelect(this.blendMode, (v) => (this.blendMode = v)) : selectField('Režim:', ['Štětec', 'Tužka']),
      opacity.element,
      pencil ? checkbox('Automatické mazání', this.autoErase, (v) => (this.autoErase = v)) : null,
      // Tok = krytí jednoho otisku; tah se v překryvu sčítá až do krytí štětce. Tužka tok ani airbrush nemá.
      pencil ? null : new SliderField({ label: 'Tok:', value: Math.round(this.flow * 100), min: 1, max: 100, unit: '%', onInput: (v) => (this.flow = v / 100) }).element,
      pencil
        ? null
        : toggleButton(SprayCan, 'Airbrush – barva přibývá, i když se kurzor nehýbe (s tokem pod 100 %)', this.airbrush, (v) => (this.airbrush = v)),
      new SliderField({ label: 'Vyhlazení:', value: Math.round(this.smoothing * 100), min: 0, max: 100, unit: '%', onInput: (v) => (this.smoothing = v / 100) }).element,
      ...pressureToggles({ opacity: this.pressureOpacity, size: this.pressureSize }, (kind, v) => {
        if (kind === 'opacity') this.pressureOpacity = v;
        else this.pressureSize = v;
      }),
    );
    return { element, dispose: unsubscribe };
  }
}

/** Tužka: tah bez vyhlazení – poloprůhledné okraje se buď plně vybarví, nebo zmizí. */
function hardenAlpha(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number): void {
  const img = ctx.getImageData(x, y, width, height);
  const d = img.data;
  for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= 64 ? 255 : 0;
  ctx.putImageData(img, x, y);
}
