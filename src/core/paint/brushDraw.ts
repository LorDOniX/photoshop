import { createCanvas, get2d } from '../canvas';
import { parseHex } from '../color';
import { dabSpacing, getTipShape, seededRandom, softness, tipDabs, type BrushTip, type Dab, type TipShape } from './brushTip';
import { placeDabs } from './dabs';

/*
 * Kreslení otisků špičky do plátna (štětec, guma, tužka a náhledy v panelu Štětec).
 */

/** Připravená špička pro jeden tah: barva, tvrdost, tvar z obrázku. */
export interface TipPaint {
  /** Poloměr při měřítku 1 (polovina průměru štětce). */
  radius: number;
  color: string;
  /** Měkká kulatá špička: radiální přechod v jednotkovém kruhu; null = ostrý okraj. */
  gradient: CanvasGradient | null;
  /** Tvar z obrázku obarvený barvou tahu (delší strana = průměr). */
  image: HTMLCanvasElement | null;
  /** Strop krytí tvaru z obrázku: obrys tvaru vybarvený šedou podle úrovně (vzniká až při potřebě). */
  capImages: Map<number, HTMLCanvasElement>;
}

/** Krok přechodu měkké špičky (počet zastávek mezi tvrdostí a okrajem). */
const SOFT_STOPS = 12;

/**
 * Špička pro tah: `ctx` = plátno, do kterého se bude kreslit (přechod patří kontextu), `hard` vynutí ostrý
 * okraj (tužka). Neznámý tvar (smazaný z knihovny) kreslí jako kulatá špička.
 */
export function createTipPaint(ctx: CanvasRenderingContext2D, tip: BrushTip, size: number, color: string, hard = false): TipPaint {
  const radius = Math.max(0.5, size / 2);
  const shape = tip.shape ? getTipShape(tip.shape) : undefined;
  if (shape) return { radius, color, gradient: null, image: tipImage(shape, size, color), capImages: new Map() };
  if (hard || tip.hardness >= 1) return { radius, color, gradient: null, image: null, capImages: new Map() };
  const { r, g, b } = parseHex(color);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, `rgba(${r},${g},${b},1)`);
  for (let i = 0; i <= SOFT_STOPS; i++) {
    const t = tip.hardness + ((1 - tip.hardness) * i) / SOFT_STOPS;
    gradient.addColorStop(t, `rgba(${r},${g},${b},${softness(t, tip.hardness).toFixed(4)})`);
  }
  return { radius, color, gradient, image: null, capImages: new Map() };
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

/** Jeden otisk s krytím `alpha` (tok × kolísání toku). */
export function drawTipDab(ctx: CanvasRenderingContext2D, dab: Dab, paint: TipPaint, alpha: number): void {
  const r = Math.max(0.5, paint.radius * dab.scale);
  ctx.save();
  ctx.globalAlpha = alpha * dab.flow;
  if (paint.image) {
    const k = r / paint.radius;
    ctx.translate(dab.x, dab.y);
    ctx.rotate(dab.rotation);
    ctx.scale(k, k * dab.roundness);
    ctx.drawImage(paint.image, -paint.image.width / 2, -paint.image.height / 2);
  } else if (paint.gradient) {
    ctx.translate(dab.x, dab.y);
    ctx.rotate(dab.rotation);
    ctx.scale(r, r * dab.roundness);
    ctx.fillStyle = paint.gradient;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = paint.color;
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

/**
 * Náhled tahu v panelu Štětec: esovitá křivka přes celé plátno se stejnými otisky jako skutečný tah
 * (generátor se stálým semínkem, takže se náhled při překreslení nemění). Strop krytí se tu jen násobí.
 */
export function drawStrokePreview(canvas: HTMLCanvasElement, tip: BrushTip, brushSize: number, color = '#000'): void {
  const ctx = get2d(canvas);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const w = canvas.width;
  const h = canvas.height;
  const size = Math.max(2, Math.min(brushSize, h * 0.45));
  const paint = createTipPaint(ctx, tip, size, color);
  const random = seededRandom(12345);
  const margin = size / 2 + 4;
  const amp = Math.max(0, h / 2 - margin);
  const points = 48;
  let prev = { x: margin, y: h / 2, pressure: 1 };
  let next = 0;
  const spacing = dabSpacing(size, tip);
  for (let i = 1; i <= points; i++) {
    const t = i / points;
    const p = { x: margin + (w - margin * 2) * t, y: h / 2 - Math.sin(t * Math.PI * 2) * amp * 0.8, pressure: 1 };
    const dir = Math.atan2(p.y - prev.y, p.x - prev.x);
    const placed = placeDabs(prev, p, spacing, next);
    next = placed.next;
    for (const d of placed.dabs) {
      for (const dab of tipDabs(d, dir, size, tip, { pressureSize: false, pressureOpacity: false }, random)) drawTipDab(ctx, dab, paint, dab.opacity);
    }
    prev = p;
  }
}
