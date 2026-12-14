import { cloneCanvas } from './canvas';
import { AlphaChannel } from './channels';
import { getFillData, setFillData } from './fillLayer';
import { canvasBytes, type Command } from './History';
import { ImageDocument } from './ImageDocument';
import { Layer } from './Layer';
import type { Guide } from './guides';
import type { VectorPath } from './paths/path';
import type { SelectionMask } from './selection/SelectionMask';
import type { Slice } from './slices';
import { getTextData, setTextData } from './text';

/*
 * Snímky historie (panel Historie → Nový snímek): úplná kopie dokumentu. Obnovení snímku je krok historie –
 * vrstvy dokumentu se vymění za kopii snímku (snímek sám zůstává nedotčený, jde ho obnovit znovu).
 */

/** Stav celého dokumentu: vrstvy (pořadí odspodu, rodiče jsou v `parentId`), rozměry, výběr, vodítka, řezy. */
export interface DocContent {
  width: number;
  height: number;
  layers: Layer[];
  activeLayerId: string | null;
  selection: SelectionMask | null;
  guides: readonly Guide[];
  slices: readonly Slice[];
  /** Alfa kanály (i rychlá maska). */
  channels: AlphaChannel[];
  /** Cesty (neměnná data – stačí reference). */
  paths: readonly VectorPath[];
}

export interface Snapshot {
  id: string;
  name: string;
  content: DocContent;
}

/** Kopie vrstvy se stejným id (plátno, maska, text, výplň, styly a úprava jako nové objekty). */
export function cloneLayer(l: Layer): Layer {
  const props = structuredClone({ effects: l.effects, adjustment: l.adjustment });
  const c = new Layer(l.width, l.height, { ...l.getProps(), ...props, id: l.id, group: l.isGroup, parentId: l.parentId });
  c.collapsed = l.collapsed;
  if (!l.isGroup) c.ctx.drawImage(l.canvas, 0, 0);
  const text = getTextData(l.canvas);
  if (text) setTextData(c.canvas, structuredClone(text));
  const fill = getFillData(l.canvas);
  if (fill) setFillData(c.canvas, structuredClone(fill));
  if (l.mask) c.mask = cloneCanvas(l.mask);
  return c;
}

/** Kopie alfa kanálu se stejným id (`fresh` = nové id). */
export function cloneChannel(ch: AlphaChannel, fresh = false): AlphaChannel {
  const c = new AlphaChannel(1, 1, { id: fresh ? undefined : ch.id, name: ch.name, quick: ch.quick, visible: ch.visible, ...ch.options }, cloneCanvas(ch.data));
  c.x = ch.x;
  c.y = ch.y;
  return c;
}

/** Aktuální obsah dokumentu – reference na živé vrstvy (pro krok zpět). */
export function liveContent(doc: ImageDocument): DocContent {
  return {
    width: doc.width,
    height: doc.height,
    layers: [...doc.layers],
    activeLayerId: doc.activeLayerId,
    selection: doc.selection,
    guides: doc.guides,
    slices: doc.slices,
    channels: [...doc.channels],
    paths: doc.paths,
  };
}

/** Hluboká kopie obsahu (snímek nesmí sdílet plátna, která se dál kreslí). */
export function copyContent(c: DocContent): DocContent {
  return { ...c, layers: c.layers.map(cloneLayer), channels: c.channels.map((ch) => cloneChannel(ch)) };
}

/** Paměť pixelů obsahu (vrstvy a masky). */
export function contentBytes(c: DocContent): number {
  return [...c.layers, ...c.channels].reduce((sum, l) => sum + (l.isGroup ? 0 : canvasBytes(l.canvas)) + canvasBytes(l.mask), 0);
}

export function applyContent(doc: ImageDocument, c: DocContent): void {
  if (doc.width !== c.width || doc.height !== c.height) doc.resize(c.width, c.height);
  doc.setLayers(c.layers, c.activeLayerId);
  doc.setSelection(c.selection);
  doc.setGuides(c.guides);
  doc.setSlices(c.slices);
  doc.setChannels(c.channels);
  doc.setPaths(c.paths ?? []);
}

/** Obnovení snímku jako krok historie. */
export class RestoreSnapshotCommand implements Command {
  readonly label: string;
  private readonly before: DocContent;
  private readonly after: DocContent;

  constructor(
    private readonly doc: ImageDocument,
    snapshot: Snapshot,
  ) {
    this.label = `Snímek: ${snapshot.name}`;
    this.before = liveContent(doc);
    this.after = copyContent(snapshot.content);
  }

  get bytes(): number {
    return contentBytes(this.after);
  }

  do(): void {
    applyContent(this.doc, this.after);
  }

  undo(): void {
    applyContent(this.doc, this.before);
  }
}

/**
 * Kopie dokumentu do nové záložky (Obraz → Duplikovat): vrstvy s novými id (rodiče přemapované), vodítka, řezy
 * a výběr. `mergedOnly` = jen jedna vrstva se sloučeným obrazem (jako „Jen sloučené vrstvy“ ve Photoshopu).
 */
export function duplicateDocument(doc: ImageDocument, mergedOnly: boolean, flatten: (doc: ImageDocument) => HTMLCanvasElement): ImageDocument {
  const out = new ImageDocument(doc.width, doc.height);
  if (mergedOnly) {
    const layer = new Layer(doc.width, doc.height, { name: 'Sloučené' });
    layer.ctx.drawImage(flatten(doc), 0, 0);
    out.insertLayer(layer);
  } else {
    const ids = new Map<string, string>();
    const copies = doc.layers.map((l) => {
      const c = cloneLayer(l);
      const fresh = new Layer(c.width, c.height, { ...c.getProps(), group: c.isGroup });
      ids.set(l.id, fresh.id);
      fresh.collapsed = c.collapsed;
      if (!c.isGroup) fresh.setCanvas(c.canvas);
      fresh.mask = c.mask;
      return { fresh, parent: l.parentId };
    });
    for (const { fresh, parent } of copies) fresh.parentId = parent ? (ids.get(parent) ?? null) : null;
    out.setLayers(
      copies.map((c) => c.fresh),
      doc.activeLayerId ? (ids.get(doc.activeLayerId) ?? null) : null,
    );
  }
  out.setSelection(doc.selection);
  out.setGuides(doc.guides);
  out.setSlices(doc.slices);
  // Alfa kanály se kopírují vždy (jako Photoshop), rychlá maska ne.
  out.setChannels(doc.channels.filter((c) => !c.quick).map((c) => cloneChannel(c, true)));
  out.setPaths(doc.paths);
  return out;
}
