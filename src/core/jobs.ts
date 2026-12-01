import { applyAdjustment, type Adjustment } from './adjust';
import type { Rect } from './canvas';
import { applyFilter, filterReach, type Filter, type FilterKind, type Img } from './filters';

/*
 * Výpočet úpravy / filtru nad obrázkem – stejná funkce běží ve Web Workeru (core/computeWorker.ts)
 * i na hlavním vlákně, když worker není k dispozici.
 */

export type Job = { type: 'filter'; filter: Filter; area: Rect; weights?: Uint8Array } | { type: 'adjust'; adjustment: Adjustment };

/** Výsledek úkolu (stejný rozměr jako vstup). Vstupní data se smí změnit. */
export function runJob(img: Img, job: Job): Uint8ClampedArray {
  if (job.type === 'adjust') {
    applyAdjustment(img.data, job.adjustment);
    return img.data;
  }
  return applyFilter(img, job.filter, job.area, job.weights).data;
}

// ---- rozdělení do vodorovných pruhů (výpočet ve více workerech) ----

/**
 * Filtry, jejichž výsledek v pixelu závisí jen na okolí do `filterReach` – jdou počítat po pruzích s přesahem.
 * Ne: filtry podle celé oblasti (zkroucení, polární souřadnice, mozaika, posun, průměr, radiální rozostření),
 * mraky (souřadnice vůči oblasti) a šum (posloupnost náhodných čísel přes celý obraz).
 */
const STRIP_SAFE = new Set<FilterKind>([
  'gaussianBlur',
  'boxBlur',
  'motionBlur',
  'median',
  'despeckle',
  'sharpen',
  'sharpenMore',
  'unsharpMask',
  'highPass',
  'findEdges',
  'emboss',
  'solarize',
  'colorToAlpha',
]);

/** Nejmenší výška pruhu (řádky výstupu) – menší by jen zvyšovaly režii přesahu. */
export const MIN_STRIP_ROWS = 64;

/** Část úkolu: pruh vstupu s přesahem a řádky výstupu `[y0, y1)` (souřadnice celého obrázku), které určuje. */
export interface Strip {
  img: Img;
  job: Job;
  /** První řádek pruhu ve vstupu. */
  top: number;
  y0: number;
  y1: number;
}

/**
 * Rozdělí úkol na nejvýš `count` vodorovných pruhů (každý s přesahem `filterReach` nahoru a dolů), nebo null,
 * když to nejde (úprava, filtr závislý na celé oblasti, malá oblast).
 */
export function splitJob(img: Img, job: Job, count: number): Strip[] | null {
  if (job.type !== 'filter' || !STRIP_SAFE.has(job.filter.kind)) return null;
  const { area } = job;
  const n = Math.min(Math.floor(count), Math.floor(area.height / MIN_STRIP_ROWS));
  if (n < 2) return null;
  const reach = filterReach(job.filter);
  const row = img.width * 4;
  const strips: Strip[] = [];
  for (let i = 0; i < n; i++) {
    const y0 = area.y + Math.floor((area.height * i) / n);
    const y1 = area.y + Math.floor((area.height * (i + 1)) / n);
    const top = Math.max(0, y0 - reach);
    const bottom = Math.min(img.height, y1 + reach);
    strips.push({
      img: { data: img.data.slice(top * row, bottom * row), width: img.width, height: bottom - top },
      job: { type: 'filter', filter: job.filter, area: { x: area.x, y: y0 - top, width: area.width, height: y1 - y0 } },
      top,
      y0,
      y1,
    });
  }
  return strips;
}

/** Složí výsledky pruhů do kopie vstupu (řádky mimo oblast zůstanou beze změny). */
export function mergeStrips(img: Img, strips: readonly Strip[], outputs: readonly Uint8ClampedArray[]): Uint8ClampedArray {
  const row = img.width * 4;
  const out = new Uint8ClampedArray(img.data);
  strips.forEach((s, i) => out.set(outputs[i].subarray((s.y0 - s.top) * row, (s.y1 - s.top) * row), s.y0 * row));
  return out;
}
