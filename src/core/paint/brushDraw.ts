import { createCanvas, get2d } from '../canvas';
import { parseHex } from '../color';
import { getTipShape, softness, type BrushTip, type Dab, type TipShape } from './brushTip';

/*
 * Kreslení otisků špičky do plátna (štětec, guma, tužka a náhledy v panelu Štětec).
 */

/** Připravená špička pro jeden tah: barva, tvrdost, tvar z obrázku. */
export interface TipPaint {
  /** Poloměr při měřítku 1 (polovina průměru štětce). */
  radius: number;
  /** Výchozí barva otisků (jiná barva otisku – barevná dynamika – se dobarví při kreslení). */
  color: string;
  hardness: number;
  /** Měkká kulatá špička: radiální přechod v jednotkovém kruhu; null = ostrý okraj. */
  gradient: CanvasGradient | null;
  /** Tvar z obrázku obarvený barvou tahu (delší strana = průměr). */
  image: HTMLCanvasElement | null;
  /** Strop krytí tvaru z obrázku: obrys tvaru vybarvený šedou podle úrovně (vzniká až při potřebě). */
  capImages: Map<number, HTMLCanvasElement>;
  /** Pomocné plátno pro přebarvení tvaru z obrázku (vzniká až při potřebě). */
  scratch: HTMLCanvasElement | null;
}

/** Krok přechodu měkké špičky (počet zastávek mezi tvrdostí a okrajem). */
const SOFT_STOPS = 12;

/**
 * Špička pro tah: `ctx` = plátno, do kterého se bude kreslit (přechod patří kontextu). Neznámý tvar (smazaný
 * z knihovny) kreslí jako kulatá špička.
 */
export function createTipPaint(ctx: CanvasRenderingContext2D, tip: BrushTip, size: number, color: string): TipPaint {
  const radius = Math.max(0.5, size / 2);
  const shape = tip.shape ? getTipShape(tip.shape) : undefined;
  const base = { radius, color, hardness: tip.hardness, capImages: new Map<number, HTMLCanvasElement>(), scratch: null };
  if (shape) return { ...base, gradient: null, image: tipImage(shape, size, color) };
  if (tip.hardness >= 1) return { ...base, gradient: null, image: null };
  return { ...base, gradient: softGradient(ctx, tip.hardness, color), image: null };
}

/** Měkká kulatá špička: radiální přechod v jednotkovém kruhu (plné krytí do tvrdosti, pak hladký pokles). */
function softGradient(ctx: CanvasRenderingContext2D, hardness: number, color: string): CanvasGradient {
  const { r, g, b } = parseHex(color);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, `rgba(${r},${g},${b},1)`);
  for (let i = 0; i <= SOFT_STOPS; i++) {
    const t = hardness + ((1 - hardness) * i) / SOFT_STOPS;
    gradient.addColorStop(t, `rgba(${r},${g},${b},${softness(t, hardness).toFixed(4)})`);
  }
  return gradient;
}

/** Tvar z obrázku v jiné barvě (pomocné plátno – platí jen do dalšího přebarvení). */
function tinted(paint: TipPaint, color: string): HTMLCanvasElement {
  const image = paint.image!;
  if (!paint.scratch) paint.scratch = createCanvas(image.width, image.height);
  const ctx = get2d(paint.scratch);
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(image, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, image.width, image.height);
  return paint.scratch;
}

/** Tvar obarvený barvou, delší strana zmenšená / zvětšená na průměr (nejméně 1 px). */
export function tipImage(shape: TipShape, size: number, color: string): HTMLCanvasElement {
  const src = createCanvas(shape.width, shape.height);
  const sctx = get2d(src);
  const img = sctx.createImageData(shape.width, shape.height);
  const { r, g, b } = parseHex(color);
  for (let p = 0, i = 0; p < shape.alpha.length; p++, i += 4) {
    img.data[i] = r;
    img.data[i + 1] = g;
    img.data[i + 2] = b;
    img.data[i + 3] = shape.alpha[p];
  }
  sctx.putImageData(img, 0, 0);
  const k = Math.max(1, size) / Math.max(shape.width, shape.height);
  const out = createCanvas(Math.max(1, Math.round(shape.width * k)), Math.max(1, Math.round(shape.height * k)));
  const octx = get2d(out);
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(src, 0, 0, out.width, out.height);
  return out;
}

/** Jeden otisk s krytím `alpha` (tok × kolísání toku), volitelně v jiné barvě než výchozí. */
export function drawTipDab(ctx: CanvasRenderingContext2D, dab: Dab, paint: TipPaint, alpha: number, color = paint.color): void {
  const recolor = color !== paint.color;
  const r = Math.max(0.5, paint.radius * dab.scale);
  ctx.save();
  ctx.globalAlpha = alpha * dab.flow;
  if (paint.image) {
    const k = r / paint.radius;
    ctx.translate(dab.x, dab.y);
    ctx.rotate(dab.rotation);
    ctx.scale(k, k * dab.roundness);
    ctx.drawImage(recolor ? tinted(paint, color) : paint.image, -paint.image.width / 2, -paint.image.height / 2);
  } else if (paint.gradient) {
    ctx.translate(dab.x, dab.y);
    ctx.rotate(dab.rotation);
    ctx.scale(r, r * dab.roundness);
    ctx.fillStyle = recolor ? softGradient(ctx, paint.hardness, color) : paint.gradient;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(dab.x, dab.y, r, r * dab.roundness, dab.rotation, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Úrovně stropu krytí u tvaru z obrázku (šedé obrysy se kešují po úrovních). */
const CAP_LEVELS = 64;

/** Obrys tvaru (kde tvar vůbec kreslí) vybarvený šedou úrovně `level` / CAP_LEVELS. */
function capImage(paint: TipPaint, level: number): HTMLCanvasElement {
  let out = paint.capImages.get(level);
  if (out) return out;
  const image = paint.image!;
  out = createCanvas(image.width, image.height);
  const ctx = get2d(out);
  const img = get2d(image).getImageData(0, 0, image.width, image.height);
  const v = Math.round((255 * level) / CAP_LEVELS);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = d[i + 3] > 0 ? 255 : 0;
  }
  ctx.putImageData(img, 0, 0);
  paint.capImages.set(level, out);
  return out;
}

/**
 * Strop krytí otisku (plátno s prolnutím Zesvětlit): šedá = `dab.opacity` v obrysu otisku (kulatá špička
 * elipsa, tvar z obrázku místa, kde tvar kreslí).
 */
export function drawDabCap(cap: CanvasRenderingContext2D, dab: Dab, paint: TipPaint): void {
  const r = Math.max(0.5, paint.radius * dab.scale);
  const opacity = Math.max(0, Math.min(1, dab.opacity));
  cap.save();
  cap.translate(dab.x, dab.y);
  cap.rotate(dab.rotation);
  if (paint.image) {
    const k = r / paint.radius;
    cap.scale(k, k * dab.roundness);
    const shape = capImage(paint, Math.round(opacity * CAP_LEVELS));
    cap.drawImage(shape, -shape.width / 2, -shape.height / 2);
  } else {
    const v = Math.round(255 * opacity);
    cap.fillStyle = `rgb(${v},${v},${v})`;
    cap.beginPath();
    cap.ellipse(0, 0, r, r * dab.roundness, 0, 0, Math.PI * 2);
    cap.fill();
  }
  cap.restore();
}

/** Náhled špičky (bez dynamiky) uprostřed plátna – černá na průhledném, průměr podle plátna. */
export function drawTipThumb(canvas: HTMLCanvasElement, tip: BrushTip, color = '#000'): void {
  const ctx = get2d(canvas);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const size = Math.min(canvas.width, canvas.height) * 0.86;
  const paint = createTipPaint(ctx, tip, size, color);
  drawTipDab(ctx, { x: canvas.width / 2, y: canvas.height / 2, scale: 1, rotation: (-tip.angle * Math.PI) / 180, roundness: tip.roundness, flow: 1, opacity: 1 }, paint, 1);
}
