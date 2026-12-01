import { floodSelect } from './floodFill';
import { computeEdgeMap, findLiveWire, snapToEdge } from './livewire';

/*
 * Výpočty výběru nad obrazem dokumentu – stejný kód běží ve výběrovém Web Workeru (selectionWorker.ts)
 * i na hlavním vlákně, když worker není k dispozici. Stav drží poslední obraz (podle id) a jeho mapu hran,
 * takže se obraz posílá jen po změně dokumentu a mapa hran se počítá jednou.
 */

export type SelectionRequest =
  | { type: 'image'; imageId: number; data: Uint8ClampedArray; width: number; height: number }
  /** Uvolnění obrazu (dlouho nepoužívaný). */
  | { type: 'clear' }
  | { type: 'flood'; id: number; imageId: number; x: number; y: number; tolerance: number; contiguous: boolean; radius?: number }
  | { type: 'snap'; id: number; imageId: number; x: number; y: number; radius: number; minEdge: number }
  /** Livewire z (fx, fy) do (tx, ty); cíl se nejdřív přichytí k hraně (`snapRadius` null = nepřichytávat). */
  | { type: 'wire'; id: number; imageId: number; fx: number; fy: number; tx: number; ty: number; snapRadius: number | null; minEdge: number; margin: number };

export interface SelectionReply {
  id: number;
  mask?: Uint8ClampedArray;
  point?: { x: number; y: number };
  path?: Int32Array;
  error?: string;
}

export class SelectionState {
  private image: { id: number; data: Uint8ClampedArray; width: number; height: number } | null = null;
  private edges: Uint8Array | null = null;

  /** Id obrazu, který stav drží (-1 = žádný). */
  get imageId(): number {
    return this.image?.id ?? -1;
  }

  /** Zpracuje požadavek; `image` a `clear` nic nevracejí. */
  handle(req: SelectionRequest): SelectionReply | null {
    if (req.type === 'image') {
      this.image = { id: req.imageId, data: req.data, width: req.width, height: req.height };
      this.edges = null;
      return null;
    }
    if (req.type === 'clear') {
      this.image = null;
      this.edges = null;
      return null;
    }
    const img = this.image;
    if (!img || img.id !== req.imageId) return { id: req.id, error: 'obraz pro výběr chybí' };
    const { width: w, height: h } = img;
    switch (req.type) {
      case 'flood':
        return { id: req.id, mask: floodSelect(img.data, w, h, req.x, req.y, req.tolerance, req.contiguous, req.radius).data };
      case 'snap':
        return { id: req.id, point: snapToEdge(this.edgeMap(), w, h, req.x, req.y, req.radius, req.minEdge) };
      case 'wire': {
        const edges = this.edgeMap();
        const t = req.snapRadius === null ? { x: Math.round(req.tx), y: Math.round(req.ty) } : snapToEdge(edges, w, h, req.tx, req.ty, req.snapRadius, req.minEdge);
        const path = findLiveWire(edges, w, h, req.fx, req.fy, t.x, t.y, { margin: req.margin, minEdge: req.minEdge });
        return { id: req.id, path: Int32Array.from(path), point: t };
      }
    }
  }

  private edgeMap(): Uint8Array {
    const img = this.image!;
    this.edges ??= computeEdgeMap(img.data, img.width, img.height);
    return this.edges;
  }
}
