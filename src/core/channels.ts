import { createCanvas, get2d } from './canvas';
import { Layer } from './Layer';
import { rasterizeMask } from './selection/raster';
import { SelectionMask, type SelectionMode } from './selection/SelectionMask';

/*
 * Alfa kanály a rychlá maska. Kanál je odstín šedi přes celý dokument (bílá = vybráno, černá = nevybráno).
 * Ukládá se stejně jako maska vrstvy – hodnota v alfě plátna – a v editoru vystupuje jako „zástupná vrstva“ s maskou
 * (jako maska skupiny: záhlaví bez pixelů, maska v poloze x, y). Všechny nástroje, filtry a úpravy, které umí kreslit
 * do masky, tak kreslí i do kanálu (Editor.paintTarget, PaintCommand přes ImageDocument.getTarget).
 */

export interface ChannelOptions {
  /** Barva překryvu (černá v kanálu = barva). */
  overlayColor: string;
  /** Krytí překryvu 0..1. */
  overlayOpacity: number;
  /**
   * Barva označuje vybrané oblasti (jen rychlá maska): černá v kanálu = vybráno. Jinak (výchozí) označuje maskované
   * oblasti – černá = nevybráno.
   */
  selectedAreas: boolean;
}

export const DEFAULT_CHANNEL_OPTIONS: ChannelOptions = { overlayColor: '#ff0000', overlayOpacity: 0.5, selectedAreas: false };

export interface ChannelInit extends Partial<ChannelOptions> {
  id?: string;
  name: string;
  /** Rychlá maska (dočasný kanál; zrušením se z něj stane výběr). */
  quick?: boolean;
  visible?: boolean;
}

export class AlphaChannel extends Layer {
  readonly quick: boolean;
  overlayColor: string;
  overlayOpacity: number;
  selectedAreas: boolean;

  /** `data` = plátno kanálu (alfa = hodnota) v poloze (0, 0); jinak černý kanál velikosti dokumentu. */
  constructor(width: number, height: number, init: ChannelInit, data?: HTMLCanvasElement) {
    super(1, 1, { id: init.id, name: init.name, group: true, visible: init.visible ?? false });
    this.quick = !!init.quick;
    this.overlayColor = init.overlayColor ?? DEFAULT_CHANNEL_OPTIONS.overlayColor;
    this.overlayOpacity = init.overlayOpacity ?? DEFAULT_CHANNEL_OPTIONS.overlayOpacity;
    this.selectedAreas = !!init.selectedAreas;
    this.mask = data ?? createCanvas(width, height);
  }

  /** Plátno kanálu (= maska zástupné vrstvy). */
  get data(): HTMLCanvasElement {
    return this.mask!;
  }

  get options(): ChannelOptions {
    return { overlayColor: this.overlayColor, overlayOpacity: this.overlayOpacity, selectedAreas: this.selectedAreas };
  }

  /** Kopie (nové id, stejná data a volby). */
  copy(name: string, width: number, height: number): AlphaChannel {
    const c = new AlphaChannel(width, height, { name, ...this.options });
    get2d(c.data).drawImage(this.data, this.x, this.y);
    return c;
  }
}

/** Hodnoty kanálu přes celý dokument (0..255), mimo plátno kanálu 0. */
export function channelValues(ch: AlphaChannel, width: number, height: number): Uint8ClampedArray {
  return rasterizeMask(width, height, (ctx) => ctx.drawImage(ch.data, ch.x, ch.y)).data;
}

/** Plátno kanálu přes celý dokument v poloze (0, 0) (pro uložení). */
export function channelCanvas(ch: AlphaChannel, width: number, height: number): HTMLCanvasElement {
  if (!ch.x && !ch.y && ch.data.width === width && ch.data.height === height) return ch.data;
  const c = createCanvas(width, height);
  get2d(c).drawImage(ch.data, ch.x, ch.y);
  return c;
}

/** Plátno kanálu (alfa = hodnota) z hodnot 0..255. */
export function canvasFromValues(values: ArrayLike<number>, width: number, height: number): HTMLCanvasElement {
  const c = createCanvas(width, height);
  const ctx = get2d(c);
  const img = ctx.createImageData(width, height);
  const d = img.data;
  for (let p = 0, i = 0; p < width * height; p++, i += 4) {
    d[i] = d[i + 1] = d[i + 2] = 255;
    d[i + 3] = values[p];
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Výběr z kanálu (Ctrl+klik, Načíst výběr, konec rychlé masky); null = prázdný. */
export function selectionFromChannel(ch: AlphaChannel, width: number, height: number, invert = false): SelectionMask {
  const v = channelValues(ch, width, height);
  const flip = invert !== ch.selectedAreas;
  return new SelectionMask(width, height, flip ? v.map((a) => 255 - a) : v);
}

/** Hodnoty kanálu z výběru (null = nic nevybráno; u rychlé masky bez výběru = vše vybráno – `whenEmpty`). */
export function valuesFromSelection(sel: SelectionMask | null, width: number, height: number, selectedAreas: boolean, whenEmpty = 0): Uint8ClampedArray {
  const v = sel ? new Uint8ClampedArray(sel.data) : new Uint8ClampedArray(width * height).fill(whenEmpty);
  return selectedAreas ? v.map((a) => 255 - a) : v;
}

/** Operace s kanálem při Uložit výběr. */
export type ChannelOp = 'replace' | 'add' | 'subtract' | 'intersect';

/** Zkombinuje hodnoty (výběr nebo kanál) – stejně jako režimy výběru. */
export function combineValues(base: Uint8ClampedArray, add: Uint8ClampedArray, op: ChannelOp | SelectionMode): Uint8ClampedArray {
  const out = new Uint8ClampedArray(base.length);
  for (let i = 0; i < base.length; i++) {
    const a = base[i];
    const b = add[i];
    out[i] = op === 'replace' ? b : op === 'add' ? Math.max(a, b) : op === 'subtract' ? (a * (255 - b)) / 255 : Math.min(a, b);
  }
  return out;
}

/**
 * Šedá barevného kanálu z RGBA dat (0 = R, 1 = G, 2 = B, 3 = jas RGB), násobená alfou – pro výběr z kanálu
 * (Ctrl+klik na R / G / B / RGB) a Duplikovat kanál.
 */
export function colorChannelValues(rgba: Uint8ClampedArray, channel: number): Uint8ClampedArray {
  const n = rgba.length >> 2;
  const out = new Uint8ClampedArray(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const v = channel === 3 ? 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2] : rgba[i + channel];
    out[p] = (v * rgba[i + 3]) / 255;
  }
  return out;
}

/** Barevné kanály RGB (pro panel Kanály a zobrazení). */
export const COLOR_CHANNELS = [
  { name: 'Červený', short: 'R', css: '#ff0000' },
  { name: 'Zelený', short: 'G', css: '#00ff00' },
  { name: 'Modrý', short: 'B', css: '#0000ff' },
] as const;

/** Název nového kanálu „Alfa n“ (první volné číslo). */
export function nextChannelName(existing: readonly { name: string }[]): string {
  const names = new Set(existing.map((c) => c.name));
  let n = 1;
  while (names.has(`Alfa ${n}`)) n++;
  return `Alfa ${n}`;
}

/** Přípona popisu kroku historie při kreslení do masky / alfa kanálu / rychlé masky. */
export function maskLabelSuffix(layer: Layer): string {
  if (layer instanceof AlphaChannel) return layer.quick ? ' (rychlá maska)' : ' (kanál)';
  return ' (maska)';
}
