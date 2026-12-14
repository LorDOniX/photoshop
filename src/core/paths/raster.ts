import { createCanvas, get2d } from '../canvas';
import { SelectionMask } from '../selection/SelectionMask';
import { components, segment, segmentCount, type SubPath, type VectorPath } from './path';

/*
 * Cesty a Canvas 2D: Path2D, rastrování na masku (operace komponent jako ve Photoshopu), náhledy v panelu.
 */

/** Podcesty jako Path2D (s volitelnou transformací bodů do obrazovky). */
export function toPath2D(subpaths: readonly SubPath[], map: (x: number, y: number) => { x: number; y: number } = (x, y) => ({ x, y }), closeOpen = false): Path2D {
  const path = new Path2D();
  for (const sub of subpaths) {
    if (!sub.points.length) continue;
    const s0 = map(sub.points[0].x, sub.points[0].y);
    path.moveTo(s0.x, s0.y);
    for (let i = 0; i < segmentCount(sub); i++) {
      const [, c1, c2, p1] = segment(sub, i);
      const a = map(c1.x, c1.y);
      const b = map(c2.x, c2.y);
      const c = map(p1.x, p1.y);
      path.bezierCurveTo(a.x, a.y, b.x, b.y, c.x, c.y);
    }
    if (sub.closed || closeOpen) path.closePath();
  }
  return path;
}

/** Operace komponenty jako skládání Canvas 2D (na alfě masky). */
const COMPOSITE: Record<string, GlobalCompositeOperation> = {
  combine: 'source-over',
  subtract: 'destination-out',
  intersect: 'destination-in',
  exclude: 'xor',
};

/**
 * Plocha cesty jako plátno (bílá, alfa = pokrytí) velikosti width × height: komponenty se vyplní (otevřené
 * podcesty jako uzavřené) a postupně složí svými operacemi.
 */
export function pathToCanvas(subpaths: readonly SubPath[], width: number, height: number, antiAlias = true): HTMLCanvasElement {
  const acc = createCanvas(width, height);
  const ctx = get2d(acc);
  const tmp = createCanvas(width, height);
  const t = get2d(tmp);
  components(subpaths).forEach((c, i) => {
    t.clearRect(0, 0, width, height);
    t.fillStyle = '#fff';
    t.fill(toPath2D(c.subpaths, undefined, true), c.fillRule);
    if (!antiAlias) {
      const img = t.getImageData(0, 0, width, height);
      for (let k = 3; k < img.data.length; k += 4) img.data[k] = img.data[k] >= 128 ? 255 : 0;
      t.putImageData(img, 0, 0);
    }
    // První komponenta se skládá s prázdnem: odečtení / průnik s ničím = nic, sjednocení / vyloučení = ona sama.
    if (i === 0 && (c.op === 'subtract' || c.op === 'intersect')) return;
    ctx.globalCompositeOperation = i === 0 ? 'source-over' : COMPOSITE[c.op];
    ctx.drawImage(tmp, 0, 0);
  });
  ctx.globalCompositeOperation = 'source-over';
  return acc;
}

/** Cesta jako maska výběru (velikost dokumentu). */
export function pathToSelection(subpaths: readonly SubPath[], width: number, height: number, antiAlias = true): SelectionMask {
  const canvas = pathToCanvas(subpaths, width, height, antiAlias);
  const src = get2d(canvas).getImageData(0, 0, width, height).data;
  const mask = new SelectionMask(width, height);
  for (let p = 0, i = 3; p < mask.data.length; p++, i += 4) mask.data[p] = src[i];
  return mask;
}

/** Náhled cesty pro panel: plocha (šedě) v poměru dokumentu. */
export function drawPathThumb(canvas: HTMLCanvasElement, path: VectorPath, docWidth: number, docHeight: number): void {
  const ctx = get2d(canvas);
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  const k = Math.min(width / docWidth, height / docHeight);
  const w = docWidth * k;
  const h = docHeight * k;
  const ox = (width - w) / 2;
  const oy = (height - h) / 2;
  ctx.fillStyle = '#fff';
  ctx.fillRect(ox, oy, w, h);
  const map = (x: number, y: number) => ({ x: ox + x * k, y: oy + y * k });
  // Plocha zvlášť (operace komponent nesmí vyříznout bílé pozadí).
  const shape = createCanvas(width, height);
  const sctx = get2d(shape);
  sctx.fillStyle = '#5a5a5a';
  for (const c of components(path.subpaths)) {
    sctx.globalCompositeOperation = COMPOSITE[c.op];
    sctx.fill(toPath2D(c.subpaths, map, true), c.fillRule);
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, w, h);
  ctx.clip();
  ctx.drawImage(shape, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  // Otevřené podcesty (bez plochy) aspoň čarou.
  ctx.strokeStyle = '#333';
  ctx.lineWidth = 1;
  ctx.stroke(toPath2D(path.subpaths.filter((s) => !s.closed), map));
  ctx.restore();
}
