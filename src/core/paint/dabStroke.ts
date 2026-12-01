import { createCanvas, get2d, type Rect } from '../canvas';
import { createTipPaint, drawDabCap, drawTipDab, type TipPaint } from './brushDraw';
import { getPattern } from '../patterns';
import { applyTexture, dabColor, dabSpacing, hasColorDynamics, seededRandom, textureLuminance, tipDabs, tipReach, type BrushTip, type DabControls } from './brushTip';
import { placeDabs, type StrokePoint } from './dabs';

/*
 * Stopa tahu z otisků špičky (štětec, guma, tužka, razítka a retušovací štětce). Otisky s krytím toku se sčítají
 * do plátna stopy; strop krytí (tlak pera, kolísání krytí) se drží zvlášť jako maximum a výstup = stopa × strop,
 * zeslabený texturou. Barevná dynamika obarví každý otisk (nebo celý tah) jinak.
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
  /** Barvy pro barevnou dynamiku (bez nich – maska, guma, razítko – se barva nemění). */
  colors?: { fg: string; bg: string };
  /** Poloha plátna stopy v dokumentu (textura navazuje na počátek dokumentu). */
  origin?: { x: number; y: number };
  random?: () => number;
}

interface Texture {
  lum: Float32Array;
  width: number;
  height: number;
}

export class DabStroke {
  /** Nasčítaná stopa (bez stropu krytí). */
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly paint: TipPaint;
  readonly tip: BrushTip;
  /** Strop krytí: šedá = nejvyšší hodnota v bodě (prolnutí Zesvětlit); null = bez stropu. */
  private readonly cap: CanvasRenderingContext2D | null;
  /** Stopa × strop × textura (jen se stropem nebo texturou). */
  private readonly shaped: HTMLCanvasElement | null;
  private readonly texture: Texture | null;
  /** Barevná dynamika pro každý otisk (jinak má celý tah jednu barvu). */
  private readonly colorPerDab: { fg: string; bg: string } | null;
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
    this.controls = { pressureSize: o.pressureSize, pressureOpacity: o.pressureOpacity };
    this.random = o.random ?? Math.random;
    let color = o.color;
    this.colorPerDab = null;
    if (o.colors && hasColorDynamics(o.tip)) {
      if (o.tip.colorPerTip) this.colorPerDab = o.colors;
      else color = dabColor(o.colors.fg, o.colors.bg, o.tip, this.random);
    }
    this.paint = createTipPaint(this.ctx, o.tip, o.size, color);
    if (o.pressureOpacity || o.tip.opacityJitter > 0) {
      this.cap = get2d(createCanvas(width, height));
      this.cap.globalCompositeOperation = 'lighten';
    } else {
      this.cap = null;
    }
    const pattern = o.tip.texture && o.tip.textureDepth > 0 ? getPattern(o.tip.texture) : undefined;
    this.texture = pattern ? { lum: textureLuminance(pattern, o.tip.textureInvert), width: pattern.width, height: pattern.height } : null;
    this.shaped = this.cap || this.texture ? createCanvas(width, height) : null;
  }

  /** Výsledná stopa (se stropem krytí a texturou) – plátno ve stejných souřadnicích jako `canvas`. */
  get output(): HTMLCanvasElement {
    return this.shaped ?? this.canvas;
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
      const color = this.colorPerDab ? dabColor(this.colorPerDab.fg, this.colorPerDab.bg, this.tip, this.random) : undefined;
      drawTipDab(this.ctx, dab, this.paint, this.o.flow, color);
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

  /** Obnoví výstup ve výřezu (po kreslení a úpravách stopy, např. ořezu výběrem): alfa stopy × strop, pak textura. */
  update(r: Rect): void {
    if (!this.shaped || r.width <= 0 || r.height <= 0) return;
    const img = this.ctx.getImageData(r.x, r.y, r.width, r.height);
    const d = img.data;
    if (this.cap) {
      const cap = this.cap.getImageData(r.x, r.y, r.width, r.height).data;
      for (let i = 3; i < d.length; i += 4) d[i] = (d[i] * cap[i - 3]) / 255;
    }
    const tex = this.texture;
    if (tex) {
      const { textureScale: scale, textureDepth: depth, textureMode: mode } = this.tip;
      const ox = (this.o.origin?.x ?? 0) + r.x;
      const oy = (this.o.origin?.y ?? 0) + r.y;
      for (let y = 0; y < r.height; y++) {
        const ty = (((Math.floor((oy + y) / scale) % tex.height) + tex.height) % tex.height) * tex.width;
        for (let x = 0; x < r.width; x++) {
          const i = (y * r.width + x) * 4 + 3;
          if (!d[i]) continue;
          const tx = ((Math.floor((ox + x) / scale) % tex.width) + tex.width) % tex.width;
          d[i] = applyTexture(d[i], tex.lum[ty + tx], depth, mode);
        }
      }
    }
    get2d(this.shaped).putImageData(img, r.x, r.y);
  }
}

/**
 * Náhled tahu v panelu Štětec: esovitá křivka přes celé plátno se stejnou stopou jako skutečný tah (textura,
 * barevná dynamika s `colors`, generátor se stálým semínkem – náhled se při překreslení nemění).
 */
export function drawStrokePreview(canvas: HTMLCanvasElement, tip: BrushTip, brushSize: number, color = '#000', colors?: { fg: string; bg: string }): void {
  const ctx = get2d(canvas);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const w = canvas.width;
  const h = canvas.height;
  const size = Math.max(2, Math.min(brushSize, h * 0.45));
  const stroke = new DabStroke(w, h, { tip, size, color, flow: 1, pressureSize: false, pressureOpacity: false, colors, random: seededRandom(12345) });
  const margin = size / 2 + 4;
  const amp = Math.max(0, h / 2 - margin);
  const points = 48;
  let prev = { x: margin, y: h / 2, pressure: 1 };
  for (let i = 1; i <= points; i++) {
    const t = i / points;
    const p = { x: margin + (w - margin * 2) * t, y: h / 2 - Math.sin(t * Math.PI * 2) * amp * 0.8, pressure: 1 };
    stroke.segment(prev, p);
    prev = p;
  }
  stroke.update({ x: 0, y: 0, width: w, height: h });
  ctx.drawImage(stroke.output, 0, 0);
}
