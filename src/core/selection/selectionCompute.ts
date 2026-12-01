import { SelectionMask } from './SelectionMask';
import { SelectionState, type SelectionReply, type SelectionRequest } from './selectionJobs';

/*
 * Výběr na pozadí: kouzelná hůlka a magnetické laso (přichycení k hraně, livewire) se počítají ve výběrovém
 * Web Workeru, takže rozhraní nezamrzá ani u velkých obrázků. Obraz (ImageData z `samplePixels`) se workeru
 * pošle jen poprvé a po změně dokumentu; po minutě bez použití ho worker uvolní. Bez workeru (testy, zakázané
 * workery) se počítá na hlavním vlákně stejným kódem.
 */

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** Tělo požadavku nad obrazem (id a obraz doplní `request`). */
type Out = DistributiveOmit<Extract<SelectionRequest, { id: number }>, 'id' | 'imageId'>;

/** Za jak dlouho bez použití worker zahodí obraz (paměť). */
const RELEASE_AFTER = 60_000;

const local = new SelectionState();
const imageIds = new WeakMap<ImageData, number>();
let nextImageId = 0;
let worker: Worker | null = null;
let failed = false;
let seq = 0;
/** Obraz, který má worker (id), a poslední obraz pro případný přechod na hlavní vlákno. */
let sentImage = -1;
let lastImage: ImageData | null = null;
let releaseTimer = 0;
const pending = new Map<number, { req: SelectionRequest; resolve: (r: SelectionReply) => void }>();

function idOf(img: ImageData): number {
  let id = imageIds.get(img);
  if (id === undefined) {
    id = ++nextImageId;
    imageIds.set(img, id);
  }
  return id;
}

function getWorker(): Worker | null {
  if (worker || failed || typeof Worker === 'undefined') return worker;
  try {
    const w = new Worker(new URL('./selectionWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<SelectionReply>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      p.resolve(e.data);
    };
    w.onerror = (e) => {
      // Worker nejde spustit – rozpracované požadavky se dopočítají na hlavním vlákně.
      e.preventDefault();
      failed = true;
      worker = null;
      if (lastImage) loadLocal(lastImage);
      for (const [id, p] of pending) {
        pending.delete(id);
        p.resolve(local.handle(p.req) ?? { id, error: 'výpočet selhal' });
      }
    };
    worker = w;
  } catch {
    failed = true;
  }
  return worker;
}

function loadLocal(img: ImageData): void {
  const id = idOf(img);
  // Na hlavním vlákně se data jen čtou – kopie není potřeba.
  if (local.imageId !== id) local.handle({ type: 'image', imageId: id, data: img.data, width: img.width, height: img.height });
}

/** Pošle požadavek nad obrazem `img` (workeru, nebo spočítá hned). */
function request(img: ImageData, body: Out): Promise<SelectionReply> {
  const id = ++seq;
  const imageId = idOf(img);
  const req = { ...body, id, imageId } as SelectionRequest;
  lastImage = img;
  const w = getWorker();
  if (!w) {
    loadLocal(img);
    return Promise.resolve(local.handle(req) ?? { id, error: 'výpočet selhal' });
  }
  if (sentImage !== imageId) {
    const data = img.data.slice();
    w.postMessage({ type: 'image', imageId, data, width: img.width, height: img.height } satisfies SelectionRequest, [data.buffer]);
    sentImage = imageId;
  }
  window.clearTimeout(releaseTimer);
  releaseTimer = window.setTimeout(() => {
    worker?.postMessage({ type: 'clear' } satisfies SelectionRequest);
    sentImage = -1;
  }, RELEASE_AFTER);
  return new Promise((resolve) => {
    pending.set(id, { req, resolve });
    w.postMessage(req);
  });
}

function check(r: SelectionReply): SelectionReply {
  if (r.error) throw new Error(r.error);
  return r;
}

/** Kouzelná hůlka (a rychlý výběr s `radius`): pixely podobné barvě v bodě (x, y). */
export async function floodSelectAsync(img: ImageData, x: number, y: number, tolerance: number, contiguous: boolean, radius?: number): Promise<SelectionMask> {
  const r = check(await request(img, { type: 'flood', x, y, tolerance, contiguous, radius }));
  return new SelectionMask(img.width, img.height, r.mask);
}

/** Přichycení bodu k nejsilnější hraně v okolí. */
export async function snapToEdgeAsync(img: ImageData, x: number, y: number, radius: number, minEdge: number): Promise<{ x: number; y: number }> {
  return check(await request(img, { type: 'snap', x, y, radius, minEdge })).point!;
}

/**
 * Livewire (nejlevnější cesta po hranách) z bodu `from` k cíli `to`, který se nejdřív přichytí k hraně
 * (`snapRadius` null = nepřichytávat). Vrací body [x0, y0, x1, y1, …] a přichycený cíl.
 */
export async function liveWireAsync(
  img: ImageData,
  from: { x: number; y: number },
  to: { x: number; y: number },
  o: { snapRadius: number | null; minEdge: number; margin: number },
): Promise<{ path: number[]; target: { x: number; y: number } }> {
  const r = check(await request(img, { type: 'wire', fx: from.x, fy: from.y, tx: to.x, ty: to.y, ...o }));
  return { path: Array.from(r.path!), target: r.point! };
}

/** Čeká se na výsledek výběru z workeru? */
export function selectionPending(): boolean {
  return pending.size > 0;
}
