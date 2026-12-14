import type { Rect } from './canvas';
import type { AlphaChannel } from './channels';
import { Emitter } from './Emitter';
import type { Guide } from './guides';
import type { VectorPath } from './paths/path';
import { Layer, type LayerProps } from './Layer';
import type { SelectionMask } from './selection/SelectionMask';
import type { Slice } from './slices';

export type DocChange =
  | { kind: 'structure' }
  | { kind: 'active' }
  | { kind: 'props'; layerId: string }
  /** `rect` = změněná oblast v souřadnicích dokumentu (chybí = celá vrstva). */
  | { kind: 'pixels'; layerId: string; rect?: Rect }
  | { kind: 'selection' }
  /** Vodítka (nemění pixely). */
  | { kind: 'guides' }
  /** Řezy (nemění pixely). */
  | { kind: 'slices' }
  | { kind: 'size' }
  /** Seznam alfa kanálů nebo jejich vlastnosti (název, viditelnost, barva překryvu). */
  | { kind: 'channels' }
  /** Pixely alfa kanálu (`rect` v souřadnicích dokumentu). */
  | { kind: 'channelPixels'; id: string; rect?: Rect }
  /** Cesty (seznam, tvar) nebo aktivní cesta – nemění pixely. */
  | { kind: 'paths' };

/**
 * Dokument = rozměry plátna + seznam vrstev (index 0 = nejspodnější) + výběr.
 * Metody jsou „nízkoúrovňové“ a nezapisují do historie – to dělají příkazy (commands).
 */
export class ImageDocument extends Emitter<{ change: DocChange }> {
  layers: Layer[] = [];
  activeLayerId: string | null = null;
  /** Další vrstvy vybrané v panelu spolu s aktivní (výběr více vrstev, není v historii). */
  private extraSelected = new Set<string>();
  /** Aktuální výběr (maska o velikosti dokumentu) nebo null = nic není vybráno. */
  selection: SelectionMask | null = null;
  /** Vodítka (px dokumentu). */
  guides: readonly Guide[] = [];
  /** Uživatelské řezy (automatické se dopočítají – core/slices.ts). */
  slices: readonly Slice[] = [];
  /** Alfa kanály (shora dolů jako v panelu Kanály), na konci případně rychlá maska. Viz core/channels.ts. */
  channels: AlphaChannel[] = [];
  /** Cesty (panel Cesty) – neměnná data, mění se celé pole (viz core/paths/path.ts). */
  paths: readonly VectorPath[] = [];
  /** Cesta zobrazená na plátně a upravovaná nástroji cest (stav pohledu, ne historie). */
  activePathId: string | null = null;
  /** Zvyšuje se při každé změně – slouží k invalidaci cache (vzorkování pixelů apod.). */
  version = 0;

  constructor(
    public width: number,
    public height: number,
  ) {
    super();
  }

  private changed(change: DocChange): void {
    this.version++;
    this.emit('change', change);
  }

  setSelection(mask: SelectionMask | null): void {
    const next = mask && !mask.isEmpty() ? mask : null;
    if (next === this.selection) return;
    this.selection = next;
    this.changed({ kind: 'selection' });
  }

  setGuides(guides: readonly Guide[]): void {
    if (guides === this.guides) return;
    this.guides = guides;
    this.emit('change', { kind: 'guides' });
  }

  setPaths(paths: readonly VectorPath[]): void {
    if (paths === this.paths) return;
    this.paths = paths;
    if (this.activePathId && !paths.some((p) => p.id === this.activePathId)) this.activePathId = null;
    this.emit('change', { kind: 'paths' });
  }

  get activePath(): VectorPath | null {
    return this.paths.find((p) => p.id === this.activePathId) ?? null;
  }

  setActivePath(id: string | null): void {
    const next = id && this.paths.some((p) => p.id === id) ? id : null;
    if (next === this.activePathId) return;
    this.activePathId = next;
    this.emit('change', { kind: 'paths' });
  }

  setSlices(slices: readonly Slice[]): void {
    if (slices === this.slices) return;
    this.slices = slices;
    this.emit('change', { kind: 'slices' });
  }

  /** Změní rozměry plátna (vrstvy ani výběr neupravuje – to dělají příkazy). */
  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.changed({ kind: 'size' });
  }

  get activeLayer(): Layer | null {
    return this.activeLayerId ? this.getLayer(this.activeLayerId) : null;
  }

  getLayer(id: string): Layer | null {
    return this.layers.find((l) => l.id === id) ?? null;
  }

  getChannel(id: string): AlphaChannel | null {
    return this.channels.find((c) => c.id === id) ?? null;
  }

  /** Vrstva, nebo alfa kanál (zástupná vrstva) – cíl kreslení a příkazů s pixely. */
  getTarget(id: string): Layer | null {
    return this.getLayer(id) ?? this.getChannel(id);
  }

  /** Rychlá maska, pokud je zapnutá. */
  get quickMask(): AlphaChannel | null {
    return this.channels.find((c) => c.quick) ?? null;
  }

  private requireTarget(id: string): Layer {
    const t = this.getTarget(id);
    if (!t) throw new Error(`Vrstva ${id} neexistuje`);
    return t;
  }

  /** Změna vrstvy, nebo kanálu (ten má vlastní druh změny – nepřeskládává vrstvy). */
  private targetChanged(id: string): void {
    this.changed(this.getChannel(id) ? { kind: 'channels' } : { kind: 'props', layerId: id });
  }

  insertChannel(channel: AlphaChannel, index = this.channels.length): void {
    const i = Math.max(0, Math.min(index, this.channels.length));
    this.channels.splice(i, 0, channel);
    this.changed({ kind: 'channels' });
  }

  removeChannel(id: string): { channel: AlphaChannel; index: number } | null {
    const index = this.channels.findIndex((c) => c.id === id);
    if (index < 0) return null;
    const [channel] = this.channels.splice(index, 1);
    this.changed({ kind: 'channels' });
    return { channel, index };
  }

  /** Nahradí celý seznam kanálů (snímek historie, otevření). */
  setChannels(channels: AlphaChannel[]): void {
    this.channels = [...channels];
    this.changed({ kind: 'channels' });
  }

  /** Oznámí změnu vlastností kanálu, která nejde přes updateLayer (barva překryvu…). */
  notifyChannels(): void {
    this.changed({ kind: 'channels' });
  }

  indexOf(id: string): number {
    return this.layers.findIndex((l) => l.id === id);
  }

  private requireIndex(id: string): number {
    const index = this.indexOf(id);
    if (index < 0) throw new Error(`Vrstva ${id} neexistuje`);
    return index;
  }

  insertLayer(layer: Layer, index = this.layers.length): void {
    const i = Math.max(0, Math.min(index, this.layers.length));
    this.layers.splice(i, 0, layer);
    if (!this.activeLayerId) this.activeLayerId = layer.id;
    this.changed({ kind: 'structure' });
  }

  removeLayer(id: string): { layer: Layer; index: number } {
    const index = this.requireIndex(id);
    const [layer] = this.layers.splice(index, 1);
    if (this.activeLayerId === id) {
      const neighbour = this.layers[Math.min(index, this.layers.length - 1)] ?? null;
      this.activeLayerId = neighbour?.id ?? null;
    }
    this.changed({ kind: 'structure' });
    return { layer, index };
  }

  moveLayer(id: string, toIndex: number): void {
    const from = this.requireIndex(id);
    const to = Math.max(0, Math.min(toIndex, this.layers.length - 1));
    if (from === to) return;
    const [layer] = this.layers.splice(from, 1);
    this.layers.splice(to, 0, layer);
    this.changed({ kind: 'structure' });
  }

  /** Nahradí celý seznam vrstev (slučování, zploštění, skupiny). Rodiče vrstev nastavuje volající. */
  setLayers(layers: Layer[], activeId: string | null): void {
    this.layers = [...layers];
    this.activeLayerId = activeId && this.getLayer(activeId) ? activeId : (this.layers.at(-1)?.id ?? null);
    this.extraSelected.clear();
    this.changed({ kind: 'structure' });
  }

  setActive(id: string | null): void {
    if (id !== null && !this.getLayer(id)) return;
    if (this.activeLayerId === id && !this.extraSelected.size) return;
    this.activeLayerId = id;
    this.extraSelected.clear();
    this.changed({ kind: 'active' });
  }

  /** Vybrané vrstvy (aktivní + další vybrané) v pořadí seznamu, odspodu nahoru. */
  get selectedLayerIds(): string[] {
    return this.layers.filter((l) => l.id === this.activeLayerId || this.extraSelected.has(l.id)).map((l) => l.id);
  }

  isSelected(id: string): boolean {
    return id === this.activeLayerId || this.extraSelected.has(id);
  }

  /** Výběr více vrstev v panelu: `active` je hlavní (vlastnosti, kreslení), ostatní jsou přibrané. */
  setLayerSelection(ids: readonly string[], active: string): void {
    if (!this.getLayer(active)) return;
    this.activeLayerId = active;
    this.extraSelected = new Set(ids.filter((id) => id !== active && this.getLayer(id)));
    this.changed({ kind: 'active' });
  }

  updateLayer(id: string, props: Partial<LayerProps>): void {
    this.requireTarget(id).setProps(props);
    this.targetChanged(id);
  }

  /** Nastaví / odebere masku vrstvy (null = bez masky). */
  setLayerMask(id: string, mask: HTMLCanvasElement | null): void {
    this.requireTarget(id).mask = mask;
    this.targetChanged(id);
  }

  /** Oznámí změnu struktury bez změny seznamu (sbalení skupiny v panelu). */
  notifyStructure(): void {
    this.changed({ kind: 'structure' });
  }

  /** Oznámí změnu pixelů vrstvy (překreslení, náhledy). */
  notifyPixels(layerId: string, rect?: Rect): void {
    const layer = this.getTarget(layerId);
    if (layer) layer.pixelVersion++;
    this.changed(layer && this.getChannel(layerId) ? { kind: 'channelPixels', id: layerId, rect } : { kind: 'pixels', layerId, rect });
  }

  /** Nahradí plátno, masku a pozici vrstvy (transformace, přesun pixelů, změna velikosti). */
  setLayerState(id: string, state: LayerState): void {
    const layer = this.requireTarget(id);
    layer.setCanvas(state.canvas);
    layer.mask = state.mask;
    layer.x = state.x;
    layer.y = state.y;
    this.targetChanged(id);
  }

  /** Stav celého dokumentu (rozměry, plátna vrstev, výběr) – reference, ne kopie. */
  captureState(): DocState {
    return {
      width: this.width,
      height: this.height,
      selection: this.selection,
      // I alfa kanály (zástupné vrstvy) – operace s celým dokumentem je přepočítají jako masky skupin.
      layers: new Map([...this.layers, ...this.channels].map((l) => [l.id, captureLayer(l)])),
      guides: this.guides,
      slices: this.slices,
      paths: this.paths,
    };
  }

  applyState(state: DocState): void {
    if (state.width !== this.width || state.height !== this.height) this.resize(state.width, state.height);
    for (const [id, ls] of state.layers) if (this.getTarget(id)) this.setLayerState(id, ls);
    this.setSelection(state.selection);
    if (state.guides) this.setGuides(state.guides);
    if (state.slices) this.setSlices(state.slices);
    if (state.paths) this.setPaths(state.paths);
  }
}

/** Plátno, maska a pozice vrstvy. Plátna se při operacích nahrazují novými, proto stačí reference. */
export interface LayerState {
  canvas: HTMLCanvasElement;
  mask: HTMLCanvasElement | null;
  x: number;
  y: number;
}

export interface DocState {
  width: number;
  height: number;
  selection: SelectionMask | null;
  layers: Map<string, LayerState>;
  /** Vodítka po operaci (chybí = beze změny). */
  guides?: readonly Guide[];
  /** Řezy po operaci (chybí = beze změny). */
  slices?: readonly Slice[];
  /** Cesty po operaci (chybí = beze změny). */
  paths?: readonly VectorPath[];
}

export function captureLayer(layer: Layer): LayerState {
  return { canvas: layer.canvas, mask: layer.mask, x: layer.x, y: layer.y };
}

export function createBlankDocument(width: number, height: number, background: string | null): ImageDocument {
  const doc = new ImageDocument(width, height);
  const layer = new Layer(width, height, { name: background ? 'Pozadí' : 'Vrstva 1' });
  if (background) {
    layer.ctx.fillStyle = background;
    layer.ctx.fillRect(0, 0, width, height);
  }
  doc.insertLayer(layer);
  return doc;
}
