import { clipRect, createCanvas, get2d, unionRect, type Rect } from '../core/canvas';
import type { AlphaChannel } from '../core/channels';
import { parseHex } from '../core/color';
import type { ChannelViewState } from '../core/Editor';
import type { ImageDocument } from '../core/ImageDocument';

/*
 * Zobrazení kanálů (panel Kanály, rychlá maska). Výchozí stav (všechny barevné kanály, žádný viditelný alfa kanál)
 * kreslí přímo složení vrstev. Jinak se z něj ve změněném výřezu spočítá obraz pro zobrazení:
 *   - barevné kanály: jeden viditelný = šedě, víc = barevně bez skrytých (přes bílou), všechny = složení;
 *   - bez barevných kanálů: první viditelný alfa kanál šedě;
 *   - ostatní viditelné alfa kanály (i rychlá maska) = překryv barvou kanálu tam, kde je kanál černý.
 */

interface Overlay {
  channel: AlphaChannel;
  r: number;
  g: number;
  b: number;
  opacity: number;
}

export class ChannelView {
  private canvas: HTMLCanvasElement | null = null;
  private dirty: Rect | 'all' | null = 'all';
  private key = '';

  /** Změnily se kanály (pixely v `rect`, nebo vše). */
  invalidate(rect: Rect | 'all' | null | undefined = 'all'): void {
    if (!rect || this.dirty === 'all') return;
    this.dirty = rect === 'all' ? 'all' : unionRect(this.dirty, rect);
  }

  /**
   * Obraz pro zobrazení a jeho změněný výřez. `changed` = výřez, který se změnil ve složení vrstev. Ve výchozím
   * stavu vrací přímo složení.
   */
  update(composite: HTMLCanvasElement, doc: ImageDocument, state: ChannelViewState, changed: Rect | 'all' | null): { canvas: HTMLCanvasElement; changed: Rect | 'all' | null } {
    const colors = state.colors;
    const visible = doc.channels.filter((c) => c.visible);
    const allColors = colors.every(Boolean);
    if (allColors && !visible.length) {
      this.key = '';
      this.canvas = null;
      this.dirty = 'all';
      return { canvas: composite, changed };
    }
    const anyColor = colors.some(Boolean);
    const base = anyColor ? null : (visible[0] ?? null);
    const overlays: Overlay[] = visible
      .filter((c) => c !== base)
      .map((channel) => {
        const { r, g, b } = parseHex(channel.overlayColor);
        return { channel, r, g, b, opacity: channel.overlayOpacity };
      });
    const key = JSON.stringify([doc.width, doc.height, colors, base?.id, overlays.map((o) => [o.channel.id, o.channel.overlayColor, o.opacity])]);
    if (key !== this.key || !this.canvas || this.canvas.width !== doc.width || this.canvas.height !== doc.height) {
      this.key = key;
      if (!this.canvas || this.canvas.width !== doc.width || this.canvas.height !== doc.height) this.canvas = createCanvas(doc.width, doc.height);
      this.dirty = 'all';
    }
    if (changed) this.invalidate(changed);
    const dirty = this.dirty;
    this.dirty = null;
    const rect = dirty === 'all' ? { x: 0, y: 0, width: doc.width, height: doc.height } : dirty && clipRect(dirty, doc.width, doc.height);
    if (rect) this.compute(composite, rect, colors, base, overlays);
    return { canvas: this.canvas, changed: dirty === 'all' ? 'all' : rect };
  }

  private compute(composite: HTMLCanvasElement, r: Rect, colors: readonly boolean[], base: AlphaChannel | null, overlays: Overlay[]): void {
    const img = get2d(composite).getImageData(r.x, r.y, r.width, r.height);
    const d = img.data;
    const n = r.width * r.height;
    const shown = colors.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
    const values = (ch: AlphaChannel) => get2d(ch.data).getImageData(r.x - ch.x, r.y - ch.y, r.width, r.height).data;
    if (base) {
      const v = values(base);
      for (let p = 0, i = 0; p < n; p++, i += 4) {
        d[i] = d[i + 1] = d[i + 2] = v[i + 3];
        d[i + 3] = 255;
      }
    } else if (shown.length < 3) {
      for (let p = 0, i = 0; p < n; p++, i += 4) {
        // Přes bílou (průhlednost = bílá jako ve Photoshopu).
        const a = d[i + 3] / 255;
        const c = [0, 1, 2].map((k) => d[i + k] * a + 255 * (1 - a));
        if (shown.length === 1) d[i] = d[i + 1] = d[i + 2] = c[shown[0]];
        else for (let k = 0; k < 3; k++) d[i + k] = colors[k] ? c[k] : 0;
        d[i + 3] = 255;
      }
    }
    for (const o of overlays) {
      const v = values(o.channel);
      for (let p = 0, i = 0; p < n; p++, i += 4) {
        // Černá v kanálu = barva překryvu.
        const a = ((255 - v[i + 3]) / 255) * o.opacity;
        if (a <= 0) continue;
        const ab = d[i + 3] / 255;
        const ao = a + ab * (1 - a);
        d[i] = (o.r * a + d[i] * ab * (1 - a)) / ao;
        d[i + 1] = (o.g * a + d[i + 1] * ab * (1 - a)) / ao;
        d[i + 2] = (o.b * a + d[i + 2] * ab * (1 - a)) / ao;
        d[i + 3] = ao * 255;
      }
    }
    get2d(this.canvas!).putImageData(img, r.x, r.y);
  }
}
