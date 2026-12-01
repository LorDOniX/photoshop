import { hsbToRgb, parseHex, rgbToHsb, toHex } from '../color';
import type { StrokePoint } from './dabs';

/*
 * Tvar a dynamika štětce (panel Štětec) – sdílí je Štětec, Guma a Tužka.
 * Špička je kulatá (s tvrdostí) nebo tvar z obrázku (alfa maska, vestavěný nebo Úpravy → Definovat štětec).
 * Dynamika rozkládá každý bod tahu na otisky s náhodnou velikostí, úhlem, kulatostí, posunem a krytím.
 */

export interface BrushTip {
  /** Tvar z obrázku (id v registru tvarů); null = kulatá špička. */
  shape: string | null;
  /** Tvrdost kulaté špičky 0..1 (1 = ostrý okraj). */
  hardness: number;
  /** Úhel špičky ve stupních (proti směru hodinových ručiček, jako ve Photoshopu). */
  angle: number;
  /** Kulatost 0.01..1 – poměr kratší a delší osy. */
  roundness: number;
  /** Rozestup otisků v násobcích šířky otisku – průměru × kulatosti, tedy kratší osy (0.01..10). */
  spacing: number;
  /** Dynamika tvaru: kolísání velikosti 0..1 a nejmenší průměr 0..1 (při kolísání nebo tlaku). */
  sizeJitter: number;
  minDiameter: number;
  /** Kolísání úhlu 0..1 (1 = ±180°). */
  angleJitter: number;
  /** Úhel se natáčí podle směru tahu (k úhlu špičky se přičte). */
  angleFollow: boolean;
  /** Kolísání kulatosti 0..1. */
  roundnessJitter: number;
  /** Rozptyl: posun otisku kolmo na tah (s `scatterBothAxes` i podél) v násobcích průměru 0..10. */
  scatter: number;
  scatterBothAxes: boolean;
  /** Počet otisků v každém bodě tahu 1..16 a jeho kolísání 0..1. */
  count: number;
  countJitter: number;
  /** Přenos: kolísání krytí (strop krytí v místě otisku) a toku (krytí jednoho otisku) 0..1. */
  opacityJitter: number;
  flowJitter: number;
  /**
   * Barevná dynamika (jen štětec a tužka na pixelech): kolísání mezi popředím a pozadím, odstínu (1 = ±180°),
   * sytosti a jasu 0..1, čistota −1..1 (méně / více syté), `colorPerTip` = nová barva pro každý otisk (jinak jednou za tah).
   */
  fgBgJitter: number;
  hueJitter: number;
  saturationJitter: number;
  brightnessJitter: number;
  purity: number;
  colorPerTip: boolean;
  /**
   * Textura: vzorek (id) prosvítá tahem – tmavá místa vzorku ubírají barvu. Měřítko 0.1..10, hloubka 0..1,
   * invertovat, režim násobit (plynule) / odečíst (zrnitě). Dlaždice začínají v počátku dokumentu.
   */
  texture: string | null;
  textureScale: number;
  textureDepth: number;
  textureInvert: boolean;
  textureMode: TextureMode;
}

export type TextureMode = 'multiply' | 'subtract';

export const DEFAULT_TIP: BrushTip = {
  shape: null,
  hardness: 1,
  angle: 0,
  roundness: 1,
  spacing: 0.1,
  sizeJitter: 0,
  minDiameter: 0,
  angleJitter: 0,
  angleFollow: false,
  roundnessJitter: 0,
  scatter: 0,
  scatterBothAxes: false,
  count: 1,
  countJitter: 0,
  opacityJitter: 0,
  flowJitter: 0,
  fgBgJitter: 0,
  hueJitter: 0,
  saturationJitter: 0,
  brightnessJitter: 0,
  purity: 0,
  colorPerTip: true,
  texture: null,
  textureScale: 1,
  textureDepth: 1,
  textureInvert: false,
  textureMode: 'multiply',
};

/** Načte uloženou špičku – chybějící nebo neplatné hodnoty nahradí výchozími a meze ořízne. */
export function normalizeTip(raw: Partial<BrushTip> | null | undefined): BrushTip {
  const t = { ...DEFAULT_TIP };
  if (!raw || typeof raw !== 'object') return t;
  const num = (v: unknown, def: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : def;
  t.shape = typeof raw.shape === 'string' ? raw.shape : null;
  t.hardness = num(raw.hardness, t.hardness, 0, 1);
  t.angle = num(raw.angle, t.angle, -180, 180);
  t.roundness = num(raw.roundness, t.roundness, 0.01, 1);
  t.spacing = num(raw.spacing, t.spacing, 0.01, 10);
  t.sizeJitter = num(raw.sizeJitter, 0, 0, 1);
  t.minDiameter = num(raw.minDiameter, 0, 0, 1);
  t.angleJitter = num(raw.angleJitter, 0, 0, 1);
  t.angleFollow = raw.angleFollow === true;
  t.roundnessJitter = num(raw.roundnessJitter, 0, 0, 1);
  t.scatter = num(raw.scatter, 0, 0, 10);
  t.scatterBothAxes = raw.scatterBothAxes === true;
  t.count = Math.round(num(raw.count, 1, 1, 16));
  t.countJitter = num(raw.countJitter, 0, 0, 1);
  t.opacityJitter = num(raw.opacityJitter, 0, 0, 1);
  t.flowJitter = num(raw.flowJitter, 0, 0, 1);
  t.fgBgJitter = num(raw.fgBgJitter, 0, 0, 1);
  t.hueJitter = num(raw.hueJitter, 0, 0, 1);
  t.saturationJitter = num(raw.saturationJitter, 0, 0, 1);
  t.brightnessJitter = num(raw.brightnessJitter, 0, 0, 1);
  t.purity = num(raw.purity, 0, -1, 1);
  t.colorPerTip = raw.colorPerTip !== false;
  t.texture = typeof raw.texture === 'string' ? raw.texture : null;
  t.textureScale = num(raw.textureScale, 1, 0.1, 10);
  t.textureDepth = num(raw.textureDepth, 1, 0, 1);
  t.textureInvert = raw.textureInvert === true;
  t.textureMode = raw.textureMode === 'subtract' ? 'subtract' : 'multiply';
  return t;
}

/** Špička bez tvaru a dynamiky – štětec může kreslit souvislou čarou jako dřív (bez otisků). */
export function isPlainTip(t: BrushTip): boolean {
  return (
    t.shape === null &&
    t.hardness >= 1 &&
    t.roundness >= 1 &&
    t.sizeJitter === 0 &&
    t.angleJitter === 0 &&
    t.roundnessJitter === 0 &&
    t.scatter === 0 &&
    t.count === 1 &&
    t.opacityJitter === 0 &&
    t.flowJitter === 0 &&
    !hasColorDynamics(t) &&
    t.texture === null
  );
}

/** Mění se barva tahu? (čistota mění barvu i bez náhody) */
export function hasColorDynamics(t: BrushTip): boolean {
  return t.fgBgJitter > 0 || t.hueJitter > 0 || t.saturationJitter > 0 || t.brightnessJitter > 0 || t.purity !== 0;
}

/**
 * Barva otisku podle barevné dynamiky: náhodně mezi popředím a pozadím (až do `fgBgJitter`), pak posun odstínu,
 * sytosti a jasu o náhodnou část kolísání (oběma směry) a čistota (záporná ubírá sytost, kladná přidává).
 */
export function dabColor(fg: string, bg: string, t: BrushTip, random: () => number): string {
  const a = parseHex(fg);
  let r = a.r;
  let g = a.g;
  let b = a.b;
  if (t.fgBgJitter > 0) {
    const k = random() * t.fgBgJitter;
    const c = parseHex(bg);
    r += (c.r - r) * k;
    g += (c.g - g) * k;
    b += (c.b - b) * k;
  }
  let [h, s, v] = rgbToHsb(r, g, b);
  if (t.hueJitter > 0) h += ((random() * 2 - 1) * t.hueJitter) / 2;
  if (t.saturationJitter > 0) s += (random() * 2 - 1) * t.saturationJitter;
  if (t.brightnessJitter > 0) v += (random() * 2 - 1) * t.brightnessJitter;
  s = Math.max(0, Math.min(1, s));
  if (t.purity < 0) s *= 1 + t.purity;
  else if (t.purity > 0) s += (1 - s) * t.purity;
  return toHex(hsbToRgb(h, s, v));
}

/**
 * Jas textury 0..1 pro každý pixel vzorku (průhledné = bílá, tedy bez vlivu); s invertováním obráceně.
 */
export function textureLuminance(pattern: { width: number; height: number; data: Uint8ClampedArray }, invert: boolean): Float32Array {
  const out = new Float32Array(pattern.width * pattern.height);
  const d = pattern.data;
  for (let p = 0, i = 0; p < out.length; p++, i += 4) {
    const a = d[i + 3] / 255;
    const lum = ((0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255) * a + (1 - a);
    out[p] = invert ? 1 - lum : lum;
  }
  return out;
}

/**
 * Krytí stopy po textuře (0..255): násobit = krytí × (1 − hloubka × (1 − jas)), odečíst = krytí − hloubka × (1 − jas) × 255
 * – tmavá místa vzorku barvu ubírají, odečtení dělá ostřejší zrno (slabá místa tahu zmizí úplně).
 */
export function applyTexture(alpha: number, lum: number, depth: number, mode: TextureMode): number {
  const dark = depth * (1 - lum);
  return mode === 'subtract' ? Math.max(0, alpha - dark * 255) : alpha * (1 - dark);
}

/** Jeden otisk špičky. */
export interface Dab {
  x: number;
  y: number;
  /** Měřítko průměru (tlak, kolísání). */
  scale: number;
  /** Natočení v radiánech v souřadnicích plátna (kladné = po směru hodinových ručiček). */
  rotation: number;
  roundness: number;
  /** Násobek toku otisku 0..1. */
  flow: number;
  /** Strop krytí v místě otisku 0..1 (tlak × kolísání krytí). */
  opacity: number;
}

export interface DabControls {
  /** Tlak pera řídí velikost / krytí. */
  pressureSize: boolean;
  pressureOpacity: boolean;
}

/** Nejmenší měřítko otisku (tlak skoro nulový) – otisk úplně nezmizí. */
const MIN_SCALE = 0.02;

/**
 * Otisky jednoho bodu tahu: `dir` = směr tahu v radiánech (pro natočení podle tahu a rozptyl kolmo na tah),
 * `size` = průměr štětce v px, `random` vrací čísla 0..1 (v testech deterministický generátor).
 */
export function tipDabs(p: StrokePoint, dir: number, size: number, tip: BrushTip, controls: DabControls, random: () => number): Dab[] {
  const count = tip.count <= 1 ? 1 : Math.max(1, Math.round(tip.count * (1 - tip.countJitter * random())));
  const pressure = Math.max(0, Math.min(1, p.pressure));
  const out: Dab[] = [];
  for (let i = 0; i < count; i++) {
    let scale = controls.pressureSize ? pressure : 1;
    if (tip.sizeJitter > 0) scale *= 1 - tip.sizeJitter * random();
    if (controls.pressureSize || tip.sizeJitter > 0) scale = Math.max(tip.minDiameter, scale);
    scale = Math.max(MIN_SCALE, scale);
    let rotation = (-tip.angle * Math.PI) / 180;
    if (tip.angleFollow) rotation += dir;
    if (tip.angleJitter > 0) rotation += (random() * 2 - 1) * tip.angleJitter * Math.PI;
    let roundness = tip.roundness;
    if (tip.roundnessJitter > 0) roundness = Math.max(0.01, roundness * (1 - tip.roundnessJitter * random()));
    let x = p.x;
    let y = p.y;
    if (tip.scatter > 0) {
      const across = (random() * 2 - 1) * tip.scatter * size;
      const along = tip.scatterBothAxes ? (random() * 2 - 1) * tip.scatter * size : 0;
      const c = Math.cos(dir);
      const s = Math.sin(dir);
      x += c * along - s * across;
      y += s * along + c * across;
    }
    const flow = tip.flowJitter > 0 ? 1 - tip.flowJitter * random() : 1;
    let opacity = controls.pressureOpacity ? pressure : 1;
    if (tip.opacityJitter > 0) opacity *= 1 - tip.opacityJitter * random();
    out.push({ x, y, scale, rotation, roundness, flow, opacity });
  }
  return out;
}

/**
 * Krok mezi otisky v px. Měří se od kratší osy otisku, aby úzká (kaligrafická) špička nedělala zubatý okraj,
 * když se tah pohne napříč; nejméně půl pixelu.
 */
export function dabSpacing(size: number, tip: BrushTip): number {
  return Math.max(0.5, size * tip.spacing * tip.roundness);
}

/** Jak daleko od bodu tahu může otisk sahat (px) – pro obdélník překreslení. */
export function tipReach(size: number, tip: BrushTip): number {
  // Tvar z obrázku se vejde do čtverce o straně průměru, natočený tedy do kruhu o poloměru průměr/√2.
  const shape = tip.shape ? (size / 2) * Math.SQRT2 : size / 2;
  const scatter = tip.scatter * size * (tip.scatterBothAxes ? Math.SQRT2 : 1);
  return shape + scatter;
}

/** Tvrdost → průběh krytí od středu (0) k okraji (1): plné krytí do `hardness`, pak hladký pokles k nule. */
export function softness(t: number, hardness: number): number {
  if (t <= hardness) return 1;
  if (t >= 1) return 0;
  const u = (t - hardness) / (1 - hardness);
  return 1 - u * u * (3 - 2 * u);
}

/** Deterministický generátor náhodných čísel (mulberry32) – náhled tahu v panelu se při překreslení nemění. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- tvary špičky z obrázku ----

export interface TipShape {
  id: string;
  name: string;
  width: number;
  height: number;
  /** Krytí 0..255, width × height. */
  alpha: Uint8ClampedArray;
  /** Vestavěný tvar (nejde smazat). */
  builtin?: boolean;
}

/** Největší rozměr tvaru (víc než nejvyšší velikost štětce nemá smysl ukládat). */
export const MAX_TIP_SIZE = 500;

const shapes = new Map<string, TipShape>();
const listeners = new Set<() => void>();
let builtinsReady = false;

export function registerTipShape(s: TipShape): void {
  ensureBuiltinTips();
  shapes.set(s.id, s);
  listeners.forEach((l) => l());
}

export function unregisterTipShape(id: string): void {
  if (shapes.delete(id)) listeners.forEach((l) => l());
}

export function getTipShape(id: string): TipShape | undefined {
  ensureBuiltinTips();
  return shapes.get(id);
}

/** Všechny tvary: vestavěné, pak uživatelské v pořadí přidání. */
export function allTipShapes(): TipShape[] {
  ensureBuiltinTips();
  return [...shapes.values()];
}

export function onTipShapesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Tvar ze sloučeného obrazu (Definovat štětec): tmavé pixely kreslí, světlé ne (krytí = (255 − jas) × alfa);
 * ořízne se na neprázdnou část a delší strana se zmenší nejvýš na MAX_TIP_SIZE. Prázdný obraz → null.
 */
export function tipShapeFromImage(id: string, name: string, image: { width: number; height: number; data: Uint8ClampedArray }): TipShape | null {
  const { width: w, height: h, data } = image;
  const full = new Uint8ClampedArray(w * h);
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const a = Math.round(((255 - lum) * data[i + 3]) / 255);
      full[y * w + x] = a;
      if (a > 0) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const k = Math.min(1, MAX_TIP_SIZE / Math.max(cw, ch));
  const ow = Math.max(1, Math.round(cw * k));
  const oh = Math.max(1, Math.round(ch * k));
  const alpha = new Uint8ClampedArray(ow * oh);
  // Zmenšení průměrem zdrojových pixelů, které do cílového pixelu padnou (bez zmenšení jen výřez).
  for (let y = 0; y < oh; y++) {
    const sy0 = y0 + Math.floor(y / k);
    const sy1 = Math.max(sy0 + 1, Math.min(y1 + 1, y0 + Math.floor((y + 1) / k)));
    for (let x = 0; x < ow; x++) {
      const sx0 = x0 + Math.floor(x / k);
      const sx1 = Math.max(sx0 + 1, Math.min(x1 + 1, x0 + Math.floor((x + 1) / k)));
      let sum = 0;
      for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) sum += full[sy * w + sx];
      alpha[y * ow + x] = Math.round(sum / ((sy1 - sy0) * (sx1 - sx0)));
    }
  }
  return { id, name, width: ow, height: oh, alpha };
}

/** Krytí vestavěného tvaru v bodě (u, v) ∈ [−1, 1]² (vyhlazení převzorkováním 4 × 4). */
function rasterize(size: number, inside: (u: number, v: number) => number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size);
  const n = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const u = ((x + (sx + 0.5) / n) / size) * 2 - 1;
          const v = ((y + (sy + 0.5) / n) / size) * 2 - 1;
          sum += inside(u, v);
        }
      }
      out[y * size + x] = Math.round((sum / (n * n)) * 255);
    }
  }
  return out;
}

/** Bod uvnitř mnohoúhelníku (sudo-lichý test). */
function inPolygon(u: number, v: number, pts: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function ensureBuiltinTips(): void {
  if (builtinsReady) return;
  builtinsReady = true;
  const S = 64;
  const star: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? 0.4 : 0.98;
    star.push([Math.cos(a) * r, Math.sin(a) * r + 0.08]);
  }
  const chalkNoise = seededRandom(7);
  const grain = new Float32Array(S * S);
  for (let i = 0; i < grain.length; i++) grain[i] = chalkNoise();
  const chalk = rasterize(S, (u, v) => (u * u + v * v <= 0.95 ? 1 : 0));
  for (let i = 0; i < chalk.length; i++) chalk[i] = Math.round(chalk[i] * (grain[i] < 0.45 ? 0 : 0.4 + grain[i] * 0.6));
  const builtins: TipShape[] = [
    { id: 'builtin:square', name: 'Čtverec', width: S, height: S, alpha: rasterize(S, (u, v) => (Math.abs(u) <= 0.9 && Math.abs(v) <= 0.9 ? 1 : 0)) },
    { id: 'builtin:star', name: 'Hvězda', width: S, height: S, alpha: rasterize(S, (u, v) => (inPolygon(u, v, star) ? 1 : 0)) },
    { id: 'builtin:chalk', name: 'Křída', width: S, height: S, alpha: chalk },
  ];
  for (const b of builtins) shapes.set(b.id, { ...b, builtin: true });
}
