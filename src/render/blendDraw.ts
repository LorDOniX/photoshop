import { blendPixels, canvasOp, needsPixelBlend, type BlendingOptions } from '../core/blend';
import { clipRect, get2d, type Rect } from '../core/canvas';
import type { BlendMode } from '../core/Layer';

export interface BlendDrawOptions {
  /** Výřez cílového plátna, mimo který se nesmí kreslit (oříznutí kontextu – getImageData ho nezná). */
  clip?: Rect | null;
  /** Možnosti prolnutí (Prolnout, pokud, kanály). */
  blending?: BlendingOptions | null;
  /** Kreslená část zdroje (jinak celý). */
  src?: Rect;
}

/**
 * `ctx.drawImage(src, dx, dy)` s režimem prolnutí `mode` a krytím `ctx.globalAlpha`. Režimy, které Canvas 2D má,
 * jdou přes `globalCompositeOperation`; ostatní (a Možnosti prolnutí) se spočítají po pixelech ve výřezu, kam zdroj
 * dopadne. Předpokládá kontext bez transformace; nastavení kontextu (režim, krytí) nemění.
 */
export function blendDraw(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, dx: number, dy: number, mode: BlendMode, o: BlendDrawOptions = {}): void {
  const s = o.src ?? { x: 0, y: 0, width: src.width, height: src.height };
  if (!needsPixelBlend(mode, o.blending)) {
    const prev = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = canvasOp(mode);
    if (o.src) ctx.drawImage(src, s.x, s.y, s.width, s.height, dx, dy, s.width, s.height);
    else ctx.drawImage(src, dx, dy);
    ctx.globalCompositeOperation = prev;
    return;
  }
  if (ctx.globalAlpha <= 0) return;
  dx = Math.round(dx);
  dy = Math.round(dy);
  // Výřez v cíli: zdroj ∩ plátno ∩ oříznutí.
  let r = clipRect({ x: dx, y: dy, width: s.width, height: s.height }, ctx.canvas.width, ctx.canvas.height);
  if (r && o.clip) r = intersect(r, o.clip);
  if (!r) return;
  const sx = s.x + r.x - dx;
  const sy = s.y + r.y - dy;
  const target = ctx.getImageData(r.x, r.y, r.width, r.height);
  const source = get2d(src).getImageData(sx, sy, r.width, r.height).data;
  blendPixels(target.data, source, mode, { alpha: ctx.globalAlpha, blending: o.blending, width: r.width, x0: sx, y0: sy });
  ctx.putImageData(target, r.x, r.y);
}

function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, Math.floor(b.x));
  const y = Math.max(a.y, Math.floor(b.y));
  const x1 = Math.min(a.x + a.width, Math.ceil(b.x + b.width));
  const y1 = Math.min(a.y + a.height, Math.ceil(b.y + b.height));
  return x1 > x && y1 > y ? { x, y, width: x1 - x, height: y1 - y } : null;
}
