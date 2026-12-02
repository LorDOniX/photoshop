import { clipRect, createCanvas, get2d, unionRect, type Rect } from '../core/canvas';
import { effectPadding } from '../core/effects';
import { buildTree, expandPassThrough, type TreeNode } from '../core/groups';
import type { DocChange, ImageDocument } from '../core/ImageDocument';
import type { Layer } from '../core/Layer';
import { layerRectWithEffects } from '../core/merge';
import { compositeRegion, drawNodes } from './composite';

/*
 * Rychlé překreslování velkých dokumentů. Uzly stromu vrstev (průchozí skupiny rozvinuté na svůj obsah – kreslí se
 * stejně) se rozdělí na tři úseky:
 *   pod   – hotové složení v plátně `under`,
 *   střed – uzel s aktivní vrstvou (u ořezové masky celá ořezová skupina) – skládá se při každé změně,
 *   nad   – hotové složení v plátně `over`.
 * Úpravy aktivní vrstvy (tah štětcem, krytí, přesun) tak stojí jen „pod + střed + nad“ a jen ve změněném výřezu:
 * u tahu výřez tahu, u změny vlastností (krytí, režim, posun, maska) rozsah středu před a po změně. Úsek „nad“
 * jde předskládat jen tehdy, když se celý skládá režimem Normální (operace „přes“ je asociativní); jinak se rozdělení
 * nepoužije a skládá se vše (ale stále jen ve výřezu).
 */

interface Split {
  /** Klíč struktury, pro kterou rozdělení platí. */
  key: string;
  mid: TreeNode<Layer>[];
  /** Id všech vrstev ve středu (včetně potomků skupin). */
  midIds: Set<string>;
  hasUnder: boolean;
  hasOver: boolean;
}

/** Skládá se uzel do okolí jen operací „přes“ (source-over)? */
function overSafe(node: TreeNode<Layer>): boolean {
  const l = node.item;
  // Vrstva úprav mění všechno pod sebou – úsek s ní nejde předskládat zvlášť.
  // Možnosti prolnutí (Prolnout, pokud, vykrojení) závisí na podkladu.
  if (!l.isGroup) return l.blendMode === 'source-over' && !l.adjustment && !l.blending;
  // Průchozí skupina skládá potomky přímo do okolí (s krytím / maskou je výsledek „přes“, pokud jsou potomci „přes“).
  if (l.blendMode === 'pass-through') return node.children.every(overSafe);
  return l.blendMode === 'source-over' && !l.blending;
}

function collectIds(nodes: readonly TreeNode<Layer>[], out: Set<string>): Set<string> {
  for (const n of nodes) {
    out.add(n.item.id);
    collectIds(n.children, out);
  }
  return out;
}

/**
 * Kam až uzly kreslí (vrstvy včetně přesahu stylů); 'all' = vrstva úprav (mění všechno pod sebou), null = nic.
 * Skupiny a ořezané vrstvy nekreslí mimo své vrstvy, takže stačí sjednocení vrstev s pixely.
 */
function extentOf(nodes: readonly TreeNode<Layer>[]): Rect | 'all' | null {
  let rect: Rect | null = null;
  for (const n of nodes) {
    const l = n.item;
    if (l.adjustment) return 'all';
    const inner = l.isGroup ? extentOf(n.children) : layerRectWithEffects(l);
    if (inner === 'all') return 'all';
    if (inner) rect = unionRect(rect, inner);
  }
  return rect;
}

/** Strom vrstev pro dělení: průchozí skupiny rozvinuté na obsah. */
const splitNodes = (doc: ImageDocument) => expandPassThrough(buildTree(doc.layers));

export class CompositeCache {
  /** Výsledné složení dokumentu. */
  composite: HTMLCanvasElement;
  private under: HTMLCanvasElement | null = null;
  private over: HTMLCanvasElement | null = null;
  private split: Split | null = null;
  /** Celé složení (i úseky pod / nad) je neplatné. */
  private allDirty = true;
  /** Neplatný střed – celý (true) nebo jen výřez. */
  private midDirty: Rect | true | null = null;
  /** Rozsah středu při posledním skládání (null = nic, 'all' = celý dokument). */
  private midExtent: Rect | 'all' | null = 'all';

  constructor(private doc: ImageDocument) {
    this.composite = createCanvas(doc.width, doc.height);
  }

  setDocument(doc: ImageDocument): void {
    this.doc = doc;
    this.invalidate();
  }

  invalidate(): void {
    this.allDirty = true;
  }

  /** Zpracuje změnu dokumentu – rozhodne, co je potřeba přeskládat. */
  onChange(c: DocChange): void {
    if (c.kind === 'selection' || c.kind === 'guides' || c.kind === 'slices' || c.kind === 'channels' || c.kind === 'channelPixels') return;
    if (c.kind === 'pixels' || c.kind === 'props') {
      if (this.split?.midIds.has(c.layerId)) {
        if (this.midDirty === true) return;
        if (c.kind === 'pixels' && c.rect) {
          // Stín / tah vrstvy sahá i mimo změněné pixely.
          const pad = effectPadding(this.doc.getLayer(c.layerId)?.effects);
          const r = c.rect;
          this.midDirty = unionRect(this.midDirty, { x: r.x - pad, y: r.y - pad, width: r.width + pad * 2, height: r.height + pad * 2 });
        } else {
          // Krytí, režim, posun, maska…: změnit se může jen to, kam střed kreslil předtím a kam kreslí teď.
          const now = extentOf(this.split.mid);
          const before = this.midExtent;
          if (now === 'all' || before === 'all') this.midDirty = true;
          else for (const r of [before, now]) if (r) this.midDirty = unionRect(this.midDirty, r);
        }
        // Změna režimu prolnutí apod. se projeví v klíči struktury – update() pak rozdělení přepočítá.
        return;
      }
    }
    this.allDirty = true;
  }

  /** Klíč struktury: pořadí, rodiče, aktivní vrstva a vlastnosti ovlivňující rozdělení (i rozvinutí skupin). */
  private structureKey(): string {
    const d = this.doc;
    const group = (l: Layer) => (l.isGroup ? `${l.opacity >= 1 ? 'g1' : 'g'}${l.visible ? 'v' : ''}${l.hasActiveMask ? 'm' : ''}` : '');
    return `${d.width}x${d.height}|${d.activeLayerId}|${d.layers.map((l) => `${l.id}:${l.parentId}:${l.clipped ? 1 : 0}:${l.blendMode}:${group(l)}${l.adjustment ? 'a' : ''}${l.blending ? `b${l.knockout}` : ''}`).join(',')}`;
  }

  /** Rozdělí kořenové uzly na pod / střed / nad podle aktivní vrstvy. */
  private computeSplit(roots: TreeNode<Layer>[]): { under: TreeNode<Layer>[]; mid: TreeNode<Layer>[]; over: TreeNode<Layer>[] } {
    const all = { under: [], mid: roots, over: [] };
    const active = this.doc.activeLayerId;
    if (!active) return all;
    let i = roots.findIndex((n) => collectIds([n], new Set()).has(active));
    if (i < 0) return all;
    // Ořezová maska se musí skládat celá: základ + ořezané vrstvy nad ním.
    const isClipped = (n: TreeNode<Layer> | undefined) => !!n && !n.item.isGroup && n.item.clipped;
    let start = i;
    while (start > 0 && isClipped(roots[start])) start--;
    let end = i + 1;
    while (end < roots.length && isClipped(roots[end])) end++;
    i = start;
    const over = roots.slice(end);
    if (!over.every(overSafe)) return all;
    return { under: roots.slice(0, i), mid: roots.slice(i, end), over };
  }

  private canvasFor(current: HTMLCanvasElement | null): HTMLCanvasElement {
    const { width, height } = this.doc;
    return current && current.width === width && current.height === height ? current : createCanvas(width, height);
  }

  /**
   * Přeskládá, co je potřeba. Vrací změněný výřez složení (null = beze změny, 'all' = celé).
   */
  update(): Rect | 'all' | null {
    const doc = this.doc;
    if (this.composite.width !== doc.width || this.composite.height !== doc.height) {
      this.composite = createCanvas(doc.width, doc.height);
      this.allDirty = true;
    }
    const key = this.split ? this.structureKey() : '';
    if (!this.allDirty && this.split && this.split.key !== key) this.allDirty = true;

    if (this.allDirty) {
      const roots = splitNodes(doc);
      const parts = this.computeSplit(roots);
      this.under = parts.under.length ? this.canvasFor(this.under) : null;
      this.over = parts.over.length ? this.canvasFor(this.over) : null;
      if (this.under) compositeRegion(get2d(this.under), parts.under, null);
      if (this.over) compositeRegion(get2d(this.over), parts.over, null);
      this.split = {
        key: this.structureKey(),
        mid: parts.mid,
        midIds: collectIds(parts.mid, new Set()),
        hasUnder: !!this.under,
        hasOver: !!this.over,
      };
      compositeRegion(get2d(this.composite), parts.mid, null, this.under, this.over);
      this.allDirty = false;
      this.midDirty = null;
      this.midExtent = extentOf(parts.mid);
      return 'all';
    }
    if (!this.midDirty || !this.split) return null;
    const dirty = this.midDirty;
    this.midDirty = null;
    // Strom středu se staví znovu (vlastnosti uzlů se mohly změnit, objekty vrstev zůstávají).
    const mid = splitNodes(doc).filter((n) => this.split!.midIds.has(n.item.id));
    this.midExtent = extentOf(mid);
    const rect = dirty === true ? null : clipRect(dirty, doc.width, doc.height);
    // Výřez úplně mimo dokument nic viditelného nemění.
    if (dirty !== true && !rect) return null;
    compositeRegion(get2d(this.composite), mid, rect, this.under, this.over);
    return rect ?? 'all';
  }

  /** Pro ladění / testy: kolik úseků se právě předskládává. */
  get stats(): { split: boolean; under: boolean; over: boolean; mid: number } {
    return { split: !!this.split, under: !!this.under, over: !!this.over, mid: this.split?.mid.length ?? 0 };
  }
}

/** Vykreslení celého dokumentu bez cache (export, testy). */
export function compositeAll(doc: ImageDocument, ctx: CanvasRenderingContext2D): void {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  drawNodes(ctx, buildTree(doc.layers));
}
