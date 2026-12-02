import type { Adjustment } from './adjust';
import { normalizeBlending, type BlendingOptions } from './blend';
import { getFillData, setFillData, type FillContent } from './fillLayer';
import { cloneCanvas, createCanvas, get2d } from './canvas';
import type { LayerEffects } from './effects';
import { createId } from './id';
import { getTextData, setTextData, type TextData } from './text';

export type BlendMode =
  | 'source-over'
  /** Průchod – jen u skupin: potomci se skládají přímo do okolí (viz render/composite.ts). */
  | 'pass-through'
  | 'dissolve'
  | 'linear-burn'
  | 'darker-color'
  | 'linear-dodge'
  | 'lighter-color'
  | 'vivid-light'
  | 'linear-light'
  | 'pin-light'
  | 'hard-mix'
  | 'subtract'
  | 'divide'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity';

/**
 * Režimy prolnutí ve skupinách (oddělovače v nabídce jako ve Photoshopu). Režimy, které Canvas 2D nemá,
 * se počítají po pixelech (core/blend.ts). Průchod (jen skupiny) je zvlášť – `PASS_THROUGH`.
 */
export const BLEND_MODES: ReadonlyArray<{ value: BlendMode; label: string; group: number }> = [
  { value: 'source-over', label: 'Normální', group: 0 },
  { value: 'dissolve', label: 'Rozpustit', group: 0 },
  { value: 'darken', label: 'Ztmavit', group: 1 },
  { value: 'multiply', label: 'Násobit', group: 1 },
  { value: 'color-burn', label: 'Ztmavit barvy', group: 1 },
  { value: 'linear-burn', label: 'Lineární ztmavení', group: 1 },
  { value: 'darker-color', label: 'Tmavší barva', group: 1 },
  { value: 'lighten', label: 'Zesvětlit', group: 2 },
  { value: 'screen', label: 'Závoj', group: 2 },
  { value: 'color-dodge', label: 'Zesvětlit barvy', group: 2 },
  { value: 'linear-dodge', label: 'Lineární zesvětlení (přidat)', group: 2 },
  { value: 'lighter-color', label: 'Světlejší barva', group: 2 },
  { value: 'overlay', label: 'Překrýt', group: 3 },
  { value: 'soft-light', label: 'Měkké světlo', group: 3 },
  { value: 'hard-light', label: 'Tvrdé světlo', group: 3 },
  { value: 'vivid-light', label: 'Jasné světlo', group: 3 },
  { value: 'linear-light', label: 'Lineární světlo', group: 3 },
  { value: 'pin-light', label: 'Kolíkové světlo', group: 3 },
  { value: 'hard-mix', label: 'Tvrdé míchání', group: 3 },
  { value: 'difference', label: 'Rozdíl', group: 4 },
  { value: 'exclusion', label: 'Vyloučit', group: 4 },
  { value: 'subtract', label: 'Odečíst', group: 4 },
  { value: 'divide', label: 'Dělit', group: 4 },
  { value: 'hue', label: 'Odstín', group: 5 },
  { value: 'saturation', label: 'Sytost', group: 5 },
  { value: 'color', label: 'Barva', group: 5 },
  { value: 'luminosity', label: 'Světlost', group: 5 },
];

/** Průchod – režim skupiny (v nabídce jen u skupin, před Normální). */
export const PASS_THROUGH = { value: 'pass-through' as BlendMode, label: 'Průchod' };

/** Je hodnota platný režim prolnutí (pro vrstvu, nebo i Průchod pro skupinu)? */
export function isBlendMode(value: unknown, group = false): value is BlendMode {
  return (group && value === 'pass-through') || BLEND_MODES.some((m) => m.value === value);
}

export interface LayerProps {
  name: string;
  visible: boolean;
  /** 0..1 */
  opacity: number;
  /**
   * Krytí výplně 0..1 (Výplň v panelu): ovlivní obsah a vnitřní styly (překrytí, vnitřní stín a záře),
   * ne stín, vnější záři a tah – s výplní 0 zůstanou vidět jen styly.
   */
  fillOpacity: number;
  blendMode: BlendMode;
  /** Posun vrstvy v souřadnicích dokumentu. */
  x: number;
  y: number;
  /** Maska se uplatňuje (Shift+klik na náhled masky ji vypne). */
  maskEnabled: boolean;
  /** Zámky: průhledné pixely (kreslí se jen do neprůhledných), obrazové pixely, pozice. */
  lockTransparency: boolean;
  lockPixels: boolean;
  lockPosition: boolean;
  /** Ořezová maska: vrstva je vidět jen v pixelech základní vrstvy pod ní (viz core/groups.ts clippingBase). */
  clipped: boolean;
  /** Styly vrstvy (stín, záře, tah, překrytí barvou); null = žádné. Viz core/effects.ts. */
  effects: LayerEffects | null;
  /**
   * Vrstva úprav: úprava všeho pod vrstvou (krytí a maska = síla); vlastní pixely nemá. Viz core/adjust.ts
   * a render/composite.ts.
   */
  adjustment: Adjustment | null;
  /** Barevný štítek v panelu Vrstvy (jen organizace, na obraz nemá vliv). */
  color: LayerColor;
  /** Propojení: vrstvy se stejným id skupiny propojení se posouvají spolu (null = nepropojená). */
  linkGroup: string | null;
  /** Možnosti prolnutí (Prolnout, pokud, kanály, vykrojení); null = výchozí. Viz core/blend.ts. */
  blending: BlendingOptions | null;
}

/** Barevné štítky vrstev (jako ve Photoshopu). */
export const LAYER_COLORS = [
  { value: 'none', label: 'Žádná', css: '' },
  { value: 'red', label: 'Červená', css: '#b23b3b' },
  { value: 'orange', label: 'Oranžová', css: '#b8702a' },
  { value: 'yellow', label: 'Žlutá', css: '#a89a2c' },
  { value: 'green', label: 'Zelená', css: '#4c8a3f' },
  { value: 'blue', label: 'Modrá', css: '#3c6aa8' },
  { value: 'violet', label: 'Fialová', css: '#7650a6' },
  { value: 'gray', label: 'Šedá', css: '#6c6c6c' },
] as const;

export type LayerColor = (typeof LAYER_COLORS)[number]['value'];

export type LockKind = 'lockTransparency' | 'lockPixels' | 'lockPosition';
export const LOCK_KINDS: readonly LockKind[] = ['lockTransparency', 'lockPixels', 'lockPosition'];

export interface LayerInit extends Partial<LayerProps> {
  id?: string;
  /** Skupina vrstev (složka) – nemá vlastní pixely. */
  group?: boolean;
  parentId?: string | null;
}

/** Rastrová vrstva – pixely drží vlastní canvas, vlastnosti řídí kompozici. */
export class Layer implements LayerProps {
  readonly id: string;
  /** Skupina (složka) – v seznamu vrstev leží nad svými potomky, pixely nemá (plátno 1 × 1). */
  readonly isGroup: boolean;
  /** Skupina, do které vrstva patří (null = kořen dokumentu). Viz core/groups.ts. */
  parentId: string | null = null;
  /** Skupina je v panelu Vrstvy sbalená (jen stav zobrazení, nejde do historie). */
  collapsed = false;
  name = 'Vrstva';
  visible = true;
  opacity = 1;
  fillOpacity = 1;
  blendMode: BlendMode = 'source-over';
  x = 0;
  y = 0;
  maskEnabled = true;
  lockTransparency = false;
  lockPixels = false;
  lockPosition = false;
  clipped = false;
  effects: LayerEffects | null = null;
  adjustment: Adjustment | null = null;
  color: LayerColor = 'none';
  linkGroup: string | null = null;
  blending: BlendingOptions | null = null;
  /** Počítadlo změn pixelů (ImageDocument.notifyPixels) – cache efektů pozná, že je má přepočítat. */
  pixelVersion = 0;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /**
   * Rastrová maska vrstvy: canvas stejné velikosti a pozice jako vrstva, viditelnost = **alfa** masky
   * (0 = skryto, 255 = odkryto). Posouvá se spolu s vrstvou.
   */
  mask: HTMLCanvasElement | null = null;

  constructor(width: number, height: number, init: LayerInit = {}) {
    const { id, group, parentId, ...props } = init;
    this.id = id ?? createId();
    this.isGroup = !!group;
    this.parentId = parentId ?? null;
    this.canvas = createCanvas(group ? 1 : width, group ? 1 : height);
    this.ctx = get2d(this.canvas);
    // Nová skupina je průchozí (jako ve Photoshopu).
    if (group) this.blendMode = 'pass-through';
    this.setProps(props);
  }

  get width(): number {
    return this.canvas.width;
  }

  /** Nahradí plátno vrstvy (jiná velikost po transformaci apod.). */
  setCanvas(canvas: HTMLCanvasElement): void {
    if (canvas === this.canvas) return;
    this.canvas = canvas;
    this.ctx = get2d(canvas);
  }

  get height(): number {
    return this.canvas.height;
  }

  /** Textová data, pokud je vrstva textová (vázaná na aktuální plátno – viz core/text.ts). */
  get text(): TextData | null {
    return getTextData(this.canvas);
  }

  /** Data výplňové vrstvy (vázaná na aktuální plátno – viz core/fillLayer.ts). */
  get fill(): FillContent | null {
    return getFillData(this.canvas);
  }

  /** Maska existuje a je zapnutá. */
  get hasActiveMask(): boolean {
    return this.mask !== null && this.maskEnabled;
  }

  getProps(): LayerProps {
    const { name, visible, opacity, fillOpacity, blendMode, x, y, maskEnabled, lockTransparency, lockPixels, lockPosition, clipped, effects, adjustment, color, linkGroup, blending } = this;
    return { name, visible, opacity, fillOpacity, blendMode, x, y, maskEnabled, lockTransparency, lockPixels, lockPosition, clipped, effects, adjustment, color, linkGroup, blending };
  }

  setProps(props: Partial<LayerProps>): void {
    for (const [key, value] of Object.entries(props)) {
      if (value !== undefined) (this as Record<string, unknown>)[key] = value;
    }
    // Průchod má smysl jen u skupiny; výchozí možnosti prolnutí se drží jako null.
    if (!this.isGroup && this.blendMode === 'pass-through') this.blendMode = 'source-over';
    if (props.blending !== undefined) this.blending = normalizeBlending(this.blending);
  }

  /** Vykrojení vrstvy (jen vrstvy s pixely). */
  get knockout(): BlendingOptions['knockout'] {
    return (!this.isGroup && this.blending?.knockout) || 'none';
  }

  duplicate(): Layer {
    const copy = new Layer(this.width, this.height, { ...this.getProps(), name: `${this.name} kopie` });
    copy.ctx.drawImage(this.canvas, 0, 0);
    const text = this.text;
    if (text) setTextData(copy.canvas, text);
    const fill = this.fill;
    if (fill) setFillData(copy.canvas, fill);
    if (this.adjustment) copy.adjustment = structuredClone(this.adjustment);
    if (this.blending) copy.blending = structuredClone(this.blending);
    if (this.mask) copy.mask = cloneCanvas(this.mask);
    return copy;
  }
}
