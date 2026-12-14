import { cloneCanvas, createCanvas, get2d } from '../canvas';
import type { LayerState } from '../ImageDocument';
import { maskToCanvas } from '../selection/raster';
import type { SelectionMask } from '../selection/SelectionMask';
import { boundingBox, sourceQuad, type Transform } from './geometry';
import { invert, isParallelogram, multiply, polygonArea, rectToQuad, warpImage, type Mat3, type Quad } from './perspective';
import { warpFunction, warpRender } from './warp';

export interface Piece {
  canvas: HTMLCanvasElement;
  /** Pozice levého horního rohu v souřadnicích dokumentu. */
  x: number;
  y: number;
}

/**
 * Vykreslí zdroj s transformací; výsledek má velikost ohraničujícího obdélníku. Obecný čtyřúhelník (perspektiva,
 * zkreslení) a deformace se převzorkují v JS – `smooth = false` tam znamená rychlý náhled (nejbližší soused).
 */
export function renderTransformed(src: HTMLCanvasElement, t: Transform, smooth = true): Piece {
  if (t.warp) return renderWarp(src, t, smooth);
  if (t.quad) return renderQuad(src, sourceQuad(t), smooth);
  const b = boundingBox(t);
  const canvas = createCanvas(b.width, b.height);
  const ctx = get2d(canvas);
  ctx.imageSmoothingEnabled = smooth;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(t.cx - b.x, t.cy - b.y);
  ctx.rotate(t.angle);
  ctx.scale((t.flipX ? -1 : 1) * (t.w / src.width), (t.flipY ? -1 : 1) * (t.h / src.height));
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return { canvas, x: b.x, y: b.y };
}

/** Ohraničující obdélník čtyřúhelníku v celých pixelech. */
function quadBounds(q: Quad): { x: number; y: number; width: number; height: number } {
  const xs = q.map((p) => p.x);
  const ys = q.map((p) => p.y);
  const x = Math.floor(Math.min(...xs) + 1e-6);
  const y = Math.floor(Math.min(...ys) + 1e-6);
  return {
    x,
    y,
    width: Math.max(1, Math.ceil(Math.max(...xs) - 1e-6) - x),
    height: Math.max(1, Math.ceil(Math.max(...ys) - 1e-6) - y),
  };
}

/** Pixely zdroje (případně zmenšeného) – během jedné transformace se zdroj nemění, tak se drží v paměti. */
const sourceCache = new WeakMap<HTMLCanvasElement, { width: number; height: number; img: ImageData }>();

function sourcePixels(src: HTMLCanvasElement, width: number, height: number): ImageData {
  const hit = sourceCache.get(src);
  if (hit && hit.width === width && hit.height === height) return hit.img;
  let canvas = src;
  if (width !== src.width || height !== src.height) {
    canvas = createCanvas(width, height);
    const ctx = get2d(canvas);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, width, height);
  }
  const img = get2d(canvas).getImageData(0, 0, width, height);
  sourceCache.set(src, { width, height, img });
  return img;
}

/**
 * Zobrazí celý zdroj do čtyřúhelníku `q` (rohy zdroje v dokumentu). Rovnoběžník = afinní transformace přes
 * Canvas 2D, jinak projektivní převzorkování. Silně zmenšovaný zdroj se nejdřív zmenší (méně „zubů“).
 */
export function renderQuad(src: HTMLCanvasElement, q: Quad, smooth = true): Piece {
  const b = quadBounds(q);
  const canvas = createCanvas(b.width, b.height);
  const ctx = get2d(canvas);
  if (isParallelogram(q)) {
    ctx.imageSmoothingEnabled = smooth;
    ctx.imageSmoothingQuality = 'high';
    const W = src.width;
    const H = src.height;
    ctx.setTransform((q[1].x - q[0].x) / W, (q[1].y - q[0].y) / W, (q[3].x - q[0].x) / H, (q[3].y - q[0].y) / H, q[0].x - b.x, q[0].y - b.y);
    ctx.drawImage(src, 0, 0);
    return { canvas, x: b.x, y: b.y };
  }
  const scale = Math.sqrt(polygonArea(q) / (src.width * src.height));
  const f = smooth && scale < 0.5 ? Math.min(1, scale * 2) : 1;
  const sw = Math.max(1, Math.round(src.width * f));
  const sh = Math.max(1, Math.round(src.height * f));
  const pixels = sourcePixels(src, sw, sh);
  const out = warpImage(pixels, invert(rectToQuad(sw, sh, q)), b.x, b.y, b.width, b.height, smooth);
  ctx.putImageData(new ImageData(out.data as Uint8ClampedArray<ArrayBuffer>, out.width, out.height), 0, 0);
  return { canvas, x: b.x, y: b.y };
}

/** Náhled deformace větší než tolik pixelů se počítá ve zmenšeném rozlišení. */
const PREVIEW_PIXELS = 1_000_000;

/**
 * Deformace (warp): zdroj zobrazený na plochu – viz core/transform/warp.ts. Náhled (`smooth = false`) velké plochy se
 * spočítá zmenšený a roztáhne (tažení zůstane plynulé); výsledek po puštění je vždy v plném rozlišení.
 */
function renderWarp(src: HTMLCanvasElement, t: Transform, smooth: boolean): Piece {
  const f = warpFunction(t);
  const area = polygonArea([f(0, 0), f(1, 0), f(1, 1), f(0, 1)]);
  const k = !smooth && area > PREVIEW_PIXELS ? Math.sqrt(PREVIEW_PIXELS / area) : 1;
  const scaled = k === 1 ? f : (u: number, v: number) => {
    const p = f(u, v);
    return { x: p.x * k, y: p.y * k };
  };
  const { img, x, y } = warpRender(sourcePixels(src, src.width, src.height), scaled, smooth);
  const small = createCanvas(img.width, img.height);
  get2d(small).putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
  if (k === 1) return { canvas: small, x, y };
  // Zpět na velikost dokumentu (poloha a velikost v celých px).
  const x0 = Math.floor(x / k);
  const y0 = Math.floor(y / k);
  const canvas = createCanvas(Math.max(1, Math.ceil((x + img.width) / k) - x0), Math.max(1, Math.ceil((y + img.height) / k) - y0));
  const ctx = get2d(canvas);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, x / k - x0, y / k - y0, img.width / k, img.height / k);
  return { canvas, x: x0, y: y0 };
}

/**
 * Projektivní převzorkování plátna do obdélníku `rect` (souřadnice cíle). `toSource` převádí souřadnice cíle na
 * pixely zdroje; `downscale` < 1 = zdroj se nejdřív zmenší (cíl je mnohem menší než zdroj).
 */
export function warpCanvas(src: HTMLCanvasElement, toSource: Mat3, rect: { x: number; y: number; width: number; height: number }, downscale = 1): HTMLCanvasElement {
  const f = Math.min(1, downscale);
  const sw = Math.max(1, Math.round(src.width * f));
  const sh = Math.max(1, Math.round(src.height * f));
  const inv = multiply([sw / src.width, 0, 0, 0, sh / src.height, 0, 0, 0, 1], toSource);
  const out = warpImage(sourcePixels(src, sw, sh), inv, rect.x, rect.y, rect.width, rect.height, true);
  const canvas = createCanvas(rect.width, rect.height);
  get2d(canvas).putImageData(new ImageData(out.data as Uint8ClampedArray<ArrayBuffer>, out.width, out.height), 0, 0);
  return canvas;
}

/** Transformuje celou vrstvu (plátno i masku stejně). */
export function transformLayerState(state: LayerState, t: Transform, smooth = true): LayerState {
  const pixels = renderTransformed(state.canvas, t, smooth);
  let mask: HTMLCanvasElement | null = null;
  if (state.mask) {
    // Maska mimo původní plochu je skrytá (nic tam není); uvnitř se transformuje spolu s vrstvou.
    mask = renderTransformed(state.mask, t, smooth).canvas;
  }
  return { canvas: pixels.canvas, mask, x: pixels.x, y: pixels.y };
}

/** Kopie stavu vrstvy, ve které jsou vybrané pixely vymazané. */
export function clearSelected(state: LayerState, selection: SelectionMask): LayerState {
  const canvas = cloneCanvas(state.canvas);
  const ctx = get2d(canvas);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.drawImage(maskToCanvas(selection), -state.x, -state.y);
  return { ...state, canvas };
}

/**
 * Vloží kus (v souřadnicích dokumentu) do vrstvy. Pokud kus přesahuje plátno vrstvy, plátno se zvětší;
 * maska se v nové ploše vyplní jako odkrytá.
 */
export function composeOnto(base: LayerState, piece: Piece): LayerState {
  const x0 = Math.min(base.x, piece.x);
  const y0 = Math.min(base.y, piece.y);
  const x1 = Math.max(base.x + base.canvas.width, piece.x + piece.canvas.width);
  const y1 = Math.max(base.y + base.canvas.height, piece.y + piece.canvas.height);
  const canvas = createCanvas(x1 - x0, y1 - y0);
  const ctx = get2d(canvas);
  ctx.drawImage(base.canvas, base.x - x0, base.y - y0);
  ctx.drawImage(piece.canvas, piece.x - x0, piece.y - y0);
  let mask = base.mask;
  if (mask && (canvas.width !== mask.width || canvas.height !== mask.height)) {
    const grown = createCanvas(canvas.width, canvas.height);
    const m = get2d(grown);
    m.fillStyle = '#fff';
    m.fillRect(0, 0, grown.width, grown.height);
    m.clearRect(base.x - x0, base.y - y0, mask.width, mask.height);
    m.drawImage(mask, base.x - x0, base.y - y0);
    mask = grown;
  }
  return { canvas, mask, x: x0, y: y0 };
}
