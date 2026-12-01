import { createCanvas, get2d, type Rect } from '../canvas';
import { createTipPaint, drawDabCap, drawTipDab, type TipPaint } from './brushDraw';
import { dabSpacing, tipDabs, tipReach, type BrushTip, type DabControls } from './brushTip';
import { placeDabs, type StrokePoint } from './dabs';

/*
 * Stopa tahu z otisků špičky (štětec, guma, tužka, razítka a retušovací štětce). Otisky s krytím toku se sčítají
 * do plátna stopy; strop krytí (tlak pera, kolísání krytí) se drží zvlášť jako maximum a výstup = stopa × strop.
 */

export interface DabStrokeOptions {
  tip: BrushTip;
  /** Průměr štětce v px. */
  size: number;
  /** Barva otisků (u masek a razítek bílá – záleží jen na alfě). */
  color: string;
  /** Krytí jednoho otisku 0..1. */
  flow: number;
  pressureSize: boolean;
  pressureOpacity: boolean;
  /** Tužka: otisky na středy pixelů. */
  pencil?: boolean;
  random?: () => number;
}

export class DabStroke {
  /** Nasčítaná stopa (bez stropu krytí). */
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly paint: TipPaint;
  readonly tip: BrushTip;
  /** Strop krytí: šedá = nejvyšší hodnota v bodě (prolnutí Zesvětlit); null = bez stropu. */
  private readonly cap: CanvasRenderingContext2D | null;
  /** Stopa × strop (jen se stropem). */
  private readonly capped: HTMLCanvasElement | null;
  private readonly controls: DabControls;
  private readonly random: () => number;
  /** Směr tahu (radiány) – drží se i při stání na místě. */
  private dir = 0;
  /** Vzdálenost do dalšího otisku. */
  private next = 0;

  constructor(
    width: number,
    height: number,
    private readonly o: DabStrokeOptions,
  ) {
    this.tip = o.tip;
    this.canvas = createCanvas(width, height);
    this.ctx = get2d(this.canvas);
    this.paint = createTipPaint(this.ctx, o.tip, o.size, o.color);
    this.controls = { pressureSize: o.pressureSize, pressureOpacity: o.pressureOpacity };
    this.random = o.random ?? Math.random;
    if (o.pressureOpacity || o.tip.opacityJitter > 0) {
      this.cap = get2d(createCanvas(width, height));
      this.cap.globalCompositeOperation = 'lighten';
      this.capped = createCanvas(width, height);
    } else {
      this.cap = null;
      this.capped = null;
    }
  }

  /** Výsledná stopa (se stropem krytí) – plátno ve stejných souřadnicích jako `canvas`. */
  get output(): HTMLCanvasElement {
    return this.capped ?? this.canvas;
  }

  /** Otisky úseku a → b se stálým rozestupem; vrací dotčený obdélník (neoříznutý), null = žádný otisk. */
  segment(a: StrokePoint, b: StrokePoint): Rect | null {
    if (a.x !== b.x || a.y !== b.y) this.dir = Math.atan2(b.y - a.y, b.x - a.x);
    const { dabs, next } = placeDabs(a, b, dabSpacing(this.o.size, this.tip), this.next);
    this.next = next;
    for (const d of dabs) this.dab(d);
    return dabs.length ? this.reachRect(a, b) : null;
  }

  /** Otisky jednoho bodu (dynamika špičky) – i airbrush, který přidává barvu na místě. */
  dab(d: StrokePoint): void {
    for (const dab of tipDabs(d, this.dir, this.o.size, this.tip, this.controls, this.random)) {
      if (this.o.pencil) {
        dab.x = Math.floor(dab.x) + 0.5;
        dab.y = Math.floor(dab.y) + 0.5;
      }
      drawTipDab(this.ctx, dab, this.paint, this.o.flow);
      if (this.cap) drawDabCap(this.cap, dab, this.paint);
    }
  }

  /** Obdélník, kam můžou sahat otisky úseku a → b (s okrajem 2 px). */
  reachRect(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
    const r = tipReach(this.o.size, this.tip) + 2;
    const x = Math.floor(Math.min(a.x, b.x) - r);
    const y = Math.floor(Math.min(a.y, b.y) - r);
    return { x, y, width: Math.ceil(Math.max(a.x, b.x) + r) - x, height: Math.ceil(Math.max(a.y, b.y) + r) - y };
  }

  /** Obnoví výstup ve výřezu (po kreslení a úpravách stopy, např. ořezu výběrem): alfa stopy × strop. */
  update(r: Rect): void {
    if (!this.capped || !this.cap || r.width <= 0 || r.height <= 0) return;
    const img = this.ctx.getImageData(r.x, r.y, r.width, r.height);
    const cap = this.cap.getImageData(r.x, r.y, r.width, r.height).data;
    const d = img.data;
    for (let i = 3; i < d.length; i += 4) d[i] = (d[i] * cap[i - 3]) / 255;
    get2d(this.capped).putImageData(img, r.x, r.y);
  }
}
