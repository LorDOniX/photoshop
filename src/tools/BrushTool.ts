import { maskLabelSuffix } from '../core/channels';
import { Brush, Eraser, Pencil, SprayCan } from 'lucide';
import { blendDraw } from '../render/blendDraw';
import { PaintCommand, type PaintTargetKind } from '../core/commands/layerCommands';
import { clipRect, cloneCanvas, createCanvas, get2d, unionRect, type Rect } from '../core/canvas';
import type { Editor } from '../core/Editor';
import type { BlendMode, Layer } from '../core/Layer';
import { luminance, paintMaskValue } from '../core/mask';
import { restoreAlpha } from '../core/paint/alpha';
import { smoothTowards, type StrokePoint } from '../core/paint/dabs';
import { isPlainTip } from '../core/paint/brushTip';
import { DabStroke } from '../core/paint/dabStroke';
import { maskToCanvas } from '../core/selection/raster';
import type { Tool, ToolOptionsUI, ToolPointer } from './Tool';
import { h } from '../ui/dom';
import { checkbox, selectField, SliderField, toggleButton } from '../ui/controls';
import { toHex } from '../core/color';
import type { IconNode } from '../ui/icons';
import { eyedropperOf } from './EyedropperTool';
import { blendModeSelect, pressureToggles } from './optionParts';
import { drawTipOutline, tipOptions } from './tipParts';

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
  /**
   * Tah z otisků (tok, airbrush, tlak, tvar a dynamika špičky) místo souvislé čáry – pak je `stroke` jeho plátno
   * a výsledná stopa (se stropem krytí) je `dabs.output`.
   */
  dabs: DabStroke | null;
  /**
   * Ostrá tužka (tvrdost 100 %, tvar z obrázku) se po každém úseku zbaví poloprůhledného okraje. Měkká tužka
   * okraj nemá (krytí k okraji klesá k nule), takže zůstane měkká.
   */
  harden: boolean;
  /** Guma v režimu Blok: strana čtverce v px dokumentu (0 = jiný režim). */
  block: number;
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
  /** Guma: maže jako štětec (měkce), tužka (ostré pixely) nebo blok (čtverec 16 px obrazovky, plné krytí). */
  eraserMode: 'brush' | 'pencil' | 'block' = 'brush';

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

  /** Tužka a guma v režimu tužky kreslí bez vyhlazení. */
  private get pencilLike(): boolean {
    return this.mode === 'pencil' || (this.mode === 'eraser' && this.eraserMode === 'pencil');
  }

  private get blockMode(): boolean {
    return this.mode === 'eraser' && this.eraserMode === 'block';
  }

  /** Strana čtverce gumy Blok v px dokumentu – 16 px obrazovky (jako ve Photoshopu). */
  private blockSize(): number {
    return Math.max(1, Math.round(16 / this.editor.viewport.zoom));
  }

  /** Tužka (a guma Tužka / Blok) kreslí bez vyhlazení – body se přichytí na středy pixelů. */
  private point(p: { x: number; y: number }, layer: Layer): { x: number; y: number } {
    const x = p.x - layer.x;
    const y = p.y - layer.y;
    return this.pencilLike || this.blockMode ? { x: Math.floor(x) + 0.5, y: Math.floor(y) + 0.5 } : { x, y };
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
    // V masce na barvě tahu nezáleží (hodnotu určuje jas), jen na jeho alfě.
    // Guma se zamčenou průhledností maluje barvou pozadí (jako ve Photoshopu).
    const local = this.point(p, layer);
    let paint = color;
    if (this.mode === 'pencil' && this.autoErase && !isMask) {
      const px = target.ctx.getImageData(Math.floor(local.x), Math.floor(local.y), 1, 1).data;
      if (px[3] > 0 && toHex({ r: px[0], g: px[1], b: px[2] }) === color.toLowerCase()) paint = secondaryColor;
    }
    const strokeColor = isMask ? '#fff' : lockAlpha && this.mode === 'eraser' ? secondaryColor : paint;
    const pencil = this.pencilLike;
    const block = this.blockMode ? this.blockSize() : 0;
    // Tužka nemá tok ani airbrush (jen tlak na velikost a krytí); guma Blok jen plné čtverce.
    const flow = pencil ? 1 : this.flow;
    const airbrush = !pencil && !block && this.airbrush;
    const tip = { ...this.editor.brushTip };
    const dabs =
      !block && (flow < 1 || airbrush || this.pressureSize || this.pressureOpacity || !isPlainTip(tip))
        ? new DabStroke(canvas.width, canvas.height, {
            tip,
            size: brushSize,
            color: strokeColor,
            flow,
            pressureSize: this.pressureSize,
            pressureOpacity: this.pressureOpacity,
            pencil,
            // Barevná dynamika jen při kreslení barvou do pixelů (ne guma, maska ani automatické mazání).
            colors: this.mode !== 'eraser' && !isMask && paint === color ? { fg: color, bg: secondaryColor } : undefined,
            origin: { x: layer.x, y: layer.y },
          })
        : null;
    const stroke = dabs?.canvas ?? createCanvas(canvas.width, canvas.height);
    const strokeCtx = dabs?.ctx ?? get2d(stroke);
    strokeCtx.strokeStyle = strokeCtx.fillStyle = strokeColor;
    strokeCtx.lineWidth = pencil ? Math.max(1, Math.round(brushSize)) : brushSize;
    strokeCtx.lineCap = 'round';
    strokeCtx.lineJoin = 'round';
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
      opacity: block ? 1 : brushOpacity,
      size: block || brushSize,
      selection: this.editor.doc.selection ? maskToCanvas(this.editor.doc.selection) : null,
      // Guma v masce kreslí barvou pozadí (jako ve Photoshopu).
      maskValue: luminance(this.mode === 'eraser' ? secondaryColor : color),
      lockAlpha,
      dabs,
      harden: pencil && (tip.shape !== null || tip.hardness >= 1),
      block,
      timer: 0,
    };
    this.segment(start, start);
    if (airbrush) {
      this.current.timer = window.setInterval(() => {
        const s = this.current;
        if (!s?.dabs) return;
        s.dabs.dab(s.last);
        this.compose(s, s.dabs.reachRect(s.last, s.last));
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
    const label = `${this.name}${s.target === 'mask' ? maskLabelSuffix(s.layer) : ''}`;
    this.editor.history.push(new PaintCommand(this.editor.doc, s.layer.id, x, y, before, after, label, s.target));
  }

  deactivate(): void {
    this.pointerUp();
  }

  private segment(a: StrokePoint, b: StrokePoint): void {
    const s = this.current;
    if (!s) return;
    if (s.dabs) {
      this.compose(s, s.dabs.segment(a, b));
      return;
    }
    if (s.block) {
      // Blok: čtverce zarovnané na pixely po celé dráze (po 1 px).
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
      const half = s.block / 2;
      for (let i = 0; i <= n; i++) {
        const x = a.x + ((b.x - a.x) * i) / n;
        const y = a.y + ((b.y - a.y) * i) / n;
        s.strokeCtx.fillRect(Math.round(x - half), Math.round(y - half), s.block, s.block);
      }
      this.compose(s, { x: Math.min(a.x, b.x) - half - 1, y: Math.min(a.y, b.y) - half - 1, width: Math.abs(a.x - b.x) + s.block + 2, height: Math.abs(a.y - b.y) + s.block + 2 });
      return;
    }
    // Výchozí špička: souvislá čára.
    const ctx = s.strokeCtx;
    ctx.beginPath();
    if (a.x === b.x && a.y === b.y) {
      ctx.arc(a.x, a.y, s.size / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    const r = s.size / 2 + 2;
    this.compose(s, { x: Math.min(a.x, b.x) - r, y: Math.min(a.y, b.y) - r, width: Math.abs(a.x - b.x) + r * 2, height: Math.abs(a.y - b.y) + r * 2 });
  }

  /** Přeskládá výřez cíle (oříznutý na plátno): původní stav + tah s krytím štětce (u masky hodnotou masky). */
  private compose(s: Stroke, rect: Rect | null): void {
    const dirty = rect && clipRect(rect, s.snapshot.width, s.snapshot.height);
    if (!dirty) return;
    s.bounds = unionRect(s.bounds, dirty);
    const ctx = s.strokeCtx;

    // Přeskládání jen dotčené oblasti: původní stav + tah s krytím štětce.
    const { x, y, width, height } = dirty;
    if (s.harden) hardenAlpha(ctx, x, y, width, height);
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
    s.dabs?.update(dirty);
    const output = s.dabs?.output ?? s.stroke;
    const lc = s.ctx;
    lc.save();
    lc.clearRect(x, y, width, height);
    lc.drawImage(s.snapshot, x, y, width, height, x, y, width, height);
    if (s.target === 'mask') {
      lc.beginPath();
      lc.rect(x, y, width, height);
      lc.clip();
      paintMaskValue(lc, output, 0, 0, s.maskValue, s.opacity);
    } else {
      lc.globalAlpha = s.opacity;
      if (this.mode === 'eraser') {
        lc.globalCompositeOperation = s.lockAlpha ? 'source-over' : 'destination-out';
        lc.drawImage(output, x, y, width, height, x, y, width, height);
      } else blendDraw(lc, output, x, y, this.blendMode, { src: { x, y, width, height } });
    }
    lc.restore();
    if (s.lockAlpha) restoreAlpha(lc, x, y, get2d(s.snapshot).getImageData(x, y, width, height));
    this.editor.doc.notifyPixels(s.layer.id, { x: x + s.layer.x, y: y + s.layer.y, width, height });
  }
  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    if (this.picking) return eyedropperOf(editor)?.drawOverlay(ctx, editor);
    if (!editor.pointer) return;
    const { x, y } = editor.viewport.toScreen(editor.pointer.x, editor.pointer.y);
    if (this.blockMode) {
      // Blok: čtverec 16 px obrazovky (zaokrouhlený na celé pixely dokumentu).
      const side = this.blockSize() * editor.viewport.zoom;
      ctx.save();
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeRect(Math.round(x - side / 2) + 0.5, Math.round(y - side / 2) + 0.5, Math.round(side), Math.round(side));
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.strokeRect(Math.round(x - side / 2) - 0.5, Math.round(y - side / 2) - 0.5, Math.round(side) + 2, Math.round(side) + 2);
      ctx.restore();
      return;
    }
    const r = Math.max(1, (editor.settings.brushSize / 2) * editor.viewport.zoom);
    drawTipOutline(ctx, editor, x, y, r);
  }

  createOptions(): ToolOptionsUI {
    const editor = this.editor;
    const pencil = this.mode === 'pencil';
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
    // Náhled špičky (otevře panel Štětec) a tvrdost přímo v liště (jako ve Photopea).
    const tipParts = tipOptions(editor);
    const sync = () => {
      size.setValue(editor.settings.brushSize);
      opacity.setValue(Math.round(editor.settings.brushOpacity * 100));
    };
    const unsubscribers = [editor.on('settings', sync), tipParts.dispose];

    const element = h(
      'div',
      { class: 'tool-options' },
      tipParts.elements[0],
      size.element,
      tipParts.elements[1],
      this.mode !== 'eraser'
        ? blendModeSelect(this.blendMode, (v) => (this.blendMode = v))
        : selectField(
            'Režim:',
            [
              { value: 'brush', label: 'Štětec' },
              { value: 'pencil', label: 'Tužka' },
              { value: 'block', label: 'Blok' },
            ],
            this.eraserMode,
            (v) => {
              this.eraserMode = v as BrushTool['eraserMode'];
              editor.notifyView();
            },
          ),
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
    return { element, dispose: () => unsubscribers.forEach((u) => u()) };
  }
}

/** Ostrá tužka: tah bez vyhlazení – poloprůhledné okraje se buď plně vybarví, nebo zmizí. */
function hardenAlpha(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number): void {
  const img = ctx.getImageData(x, y, width, height);
  const d = img.data;
  for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= 64 ? 255 : 0;
  ctx.putImageData(img, x, y);
}
