import type { Guide } from '../core/guides';
import { createId } from '../core/id';
import { sanitizePaths, type VectorPath } from '../core/paths/path';
import { clipSlices, newSlice } from '../core/slices';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { createCanvas, get2d } from '../core/canvas';
import { getPattern, isBuiltinPattern, patternCanvas, registerPattern } from '../core/patterns';
import { ImageDocument } from '../core/ImageDocument';
import { normalizeBlending } from '../core/blend';
import { AlphaChannel, channelCanvas, type ChannelOptions } from '../core/channels';
import { isBlendMode, LAYER_COLORS, Layer, type BlendMode, type LayerProps } from '../core/Layer';
import { layerPatternIds, setFillData, type FillContent } from '../core/fillLayer';
import { setTextData, type TextData } from '../core/text';
import { canvasToBlob } from './files';

export const PROJECT_EXTENSION = '.ptsp';
const FORMAT = 'photoshop-ts-project';
/**
 * 1 = vrstvy, 2 = + masky vrstev, 3 = + textové vrstvy a skupiny, 4 = skupina v režimu Normální je izolovaná
 * (průchozí skupina má režim Průchod; dřív byla průchozí každá skupina se 100 %, Normální a bez masky).
 */
const VERSION = 4;

interface LayerManifest extends Omit<LayerProps, 'maskEnabled'> {
  id: string;
  width: number;
  height: number;
  file: string;
  /** Od verze 2. Hodnota masky je v alfa kanálu PNG. Rozměry jen u masky skupiny (jinak = rozměry vrstvy). */
  mask?: { file: string; enabled: boolean; width?: number; height?: number };
  /** Od verze 3: textová vrstva (PNG obsahuje vykreslený text, takže ji otevře i starší verze jako rastr). */
  text?: TextData;
  /** Výplňová vrstva (PNG obsahuje vykreslenou výplň). */
  fill?: FillContent;
  /** Od verze 3: skupina (bez PNG, `file` je prázdný) a zařazení vrstvy do skupiny. */
  group?: { collapsed: boolean };
  parentId?: string | null;
}

interface ProjectManifest {
  format: typeof FORMAT;
  version: number;
  width: number;
  height: number;
  activeLayerId: string | null;
  /** Odspodu nahoru. */
  layers: LayerManifest[];
  /** Vzorky použité ve stylech vrstev (kromě vestavěných), aby projekt fungoval i bez knihovny. */
  patterns?: Array<{ id: string; name: string; file: string }>;
  /** Vodítka (h = vodorovné ve výšce pos, v = svislé). */
  guides?: Guide[];
  /** Uživatelské řezy (automatické se dopočítají). */
  slices?: Array<{ x: number; y: number; width: number; height: number; name?: string }>;
  /** Vektorové cesty (panel Cesty) – body v px dokumentu. */
  paths?: VectorPath[];
  /** Alfa kanály a rychlá maska (PNG s hodnotou v alfě, přes celý dokument). */
  channels?: Array<{ id: string; name: string; file: string; quick?: boolean } & Partial<ChannelOptions>>;
}

/** Zámky vrstvy (starší projekty je nemají). */
function locksOf(lm: Partial<LayerManifest>): Pick<LayerProps, 'lockTransparency' | 'lockPixels' | 'lockPosition' | 'clipped' | 'effects' | 'fillOpacity' | 'adjustment' | 'color' | 'linkGroup' | 'blending'> {
  return {
    lockTransparency: !!lm.lockTransparency,
    lockPixels: !!lm.lockPixels,
    lockPosition: !!lm.lockPosition,
    clipped: !!lm.clipped,
    effects: lm.effects ?? null,
    fillOpacity: lm.fillOpacity ?? 1,
    adjustment: lm.adjustment ?? null,
    color: LAYER_COLORS.some((c) => c.value === lm.color) ? lm.color! : 'none',
    linkGroup: typeof lm.linkGroup === 'string' ? lm.linkGroup : null,
    blending: normalizeBlending(lm.blending),
  };
}

/** Režim prolnutí z manifestu (neznámý → Normální); skupiny starších verzí viz VERSION. */
function blendOf(lm: LayerManifest, version: number): BlendMode {
  const group = !!lm.group;
  const mode = isBlendMode(lm.blendMode, group) ? lm.blendMode : 'source-over';
  if (group && version < 4 && mode === 'source-over' && lm.opacity >= 1 && !(lm.mask && lm.mask.enabled !== false)) return 'pass-through';
  return mode;
}

async function toPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Uint8Array(await (await canvasToBlob(canvas, 'image/png')).arrayBuffer());
}

async function fromPng(bytes: Uint8Array, target: HTMLCanvasElement): Promise<void> {
  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }), {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });
  get2d(target).drawImage(bitmap, 0, 0);
  bitmap.close();
}

/**
 * Projekt = ZIP s `project.json` (struktura, vlastnosti vrstev) a bezeztrátovými PNG vrstvami a maskami.
 * Formát je verzovaný; starší verze se dají dál otevírat.
 */
export async function saveProject(doc: ImageDocument): Promise<Blob> {
  const files: Record<string, Uint8Array> = {};
  const layers: LayerManifest[] = [];
  for (const layer of doc.layers) {
    const { maskEnabled, ...props } = layer.getProps();
    if (layer.isGroup) {
      const entry: LayerManifest = { id: layer.id, width: 1, height: 1, file: '', ...props, group: { collapsed: layer.collapsed }, parentId: layer.parentId };
      if (layer.mask) {
        const maskFile = `layers/${layer.id}.mask.png`;
        files[maskFile] = await toPng(layer.mask);
        entry.mask = { file: maskFile, enabled: maskEnabled, width: layer.mask.width, height: layer.mask.height };
      }
      layers.push(entry);
      continue;
    }
    const file = `layers/${layer.id}.png`;
    files[file] = await toPng(layer.canvas);
    const entry: LayerManifest = { id: layer.id, width: layer.width, height: layer.height, file, ...props, parentId: layer.parentId };
    if (layer.mask) {
      const maskFile = `layers/${layer.id}.mask.png`;
      files[maskFile] = await toPng(layer.mask);
      entry.mask = { file: maskFile, enabled: maskEnabled };
    }
    const text = layer.text;
    if (text) entry.text = text;
    const fill = layer.fill;
    if (fill) entry.fill = fill;
    layers.push(entry);
  }
  const patterns: NonNullable<ProjectManifest['patterns']> = [];
  for (const id of new Set(doc.layers.flatMap(layerPatternIds))) {
    const p = getPattern(id);
    if (!p || isBuiltinPattern(id)) continue;
    const file = `patterns/${patterns.length}.png`;
    files[file] = await toPng(patternCanvas(p));
    patterns.push({ id, name: p.name, file });
  }
  const channels: NonNullable<ProjectManifest['channels']> = [];
  for (const ch of doc.channels) {
    const file = `channels/${channels.length}.png`;
    files[file] = await toPng(channelCanvas(ch, doc.width, doc.height));
    channels.push({ id: ch.id, name: ch.name, file, ...(ch.quick ? { quick: true } : {}), ...ch.options });
  }
  const manifest: ProjectManifest = {
    format: FORMAT,
    version: VERSION,
    width: doc.width,
    height: doc.height,
    activeLayerId: doc.activeLayerId,
    layers,
    ...(patterns.length ? { patterns } : {}),
    ...(doc.guides.length ? { guides: doc.guides.map((g) => ({ dir: g.dir, pos: g.pos })) } : {}),
    ...(channels.length ? { channels } : {}),
    ...(doc.paths.length ? { paths: [...doc.paths] } : {}),
    ...(doc.slices.length ? { slices: doc.slices.map(({ x, y, width, height, name }) => ({ x, y, width, height, ...(name ? { name } : {}) })) } : {}),
  };
  files['project.json'] = strToU8(JSON.stringify(manifest, null, 2));
  // PNG jsou už komprimované – ukládáme bez další komprese (rychlejší).
  const zipped = zipSync(files, { level: 0 });
  return new Blob([zipped as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}

export async function loadProject(data: ArrayBuffer): Promise<ImageDocument> {
  const files = unzipSync(new Uint8Array(data));
  const json = files['project.json'];
  if (!json) throw new Error('Soubor neobsahuje project.json – nejde o projekt PhotoshopTS.');
  const manifest = JSON.parse(strFromU8(json)) as ProjectManifest;
  if (manifest.format !== FORMAT) throw new Error('Neznámý formát projektu.');
  if (manifest.version > VERSION) throw new Error(`Projekt je z novější verze (${manifest.version}).`);

  // Vzorky ze souboru – do registru, pokud ho ještě nezná (knihovna má přednost, obsah je stejný).
  for (const pm of manifest.patterns ?? []) {
    const bytes = files[pm.file];
    if (!bytes || getPattern(pm.id)) continue;
    const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = createCanvas(bitmap.width, bitmap.height);
    get2d(c).drawImage(bitmap, 0, 0);
    bitmap.close();
    registerPattern({ id: pm.id, name: pm.name, width: c.width, height: c.height, data: get2d(c).getImageData(0, 0, c.width, c.height).data });
  }

  const doc = new ImageDocument(manifest.width, manifest.height);
  for (const lm of manifest.layers) {
    if (lm.group) {
      const { id, name, visible, opacity, x, y } = lm;
      const blendMode = blendOf(lm, manifest.version);
      const group = new Layer(1, 1, { id, name, visible, opacity, blendMode, x, y, maskEnabled: lm.mask?.enabled ?? true, group: true, parentId: lm.parentId ?? null, ...locksOf(lm) });
      group.collapsed = lm.group.collapsed;
      if (lm.mask) {
        const maskBytes = files[lm.mask.file];
        if (!maskBytes) throw new Error(`Chybí maska skupiny ${lm.name}.`);
        group.mask = createCanvas(lm.mask.width ?? manifest.width, lm.mask.height ?? manifest.height);
        await fromPng(maskBytes, group.mask);
      }
      doc.insertLayer(group);
      continue;
    }
    const bytes = files[lm.file];
    if (!bytes) throw new Error(`Chybí data vrstvy ${lm.name}.`);
    const { id, name, visible, opacity, x, y } = lm;
    const blendMode = blendOf(lm, manifest.version);
    const layer = new Layer(lm.width, lm.height, { id, name, visible, opacity, blendMode, x, y, maskEnabled: lm.mask?.enabled ?? true, parentId: lm.parentId ?? null, ...locksOf(lm) });
    await fromPng(bytes, layer.canvas);
    if (lm.text) setTextData(layer.canvas, lm.text);
    if (lm.fill) setFillData(layer.canvas, lm.fill);
    if (lm.mask) {
      const maskBytes = files[lm.mask.file];
      if (!maskBytes) throw new Error(`Chybí maska vrstvy ${lm.name}.`);
      layer.mask = createCanvas(lm.width, lm.height);
      await fromPng(maskBytes, layer.mask);
    }
    doc.insertLayer(layer);
  }
  for (const cm of manifest.channels ?? []) {
    const bytes = files[cm.file];
    if (!bytes) continue;
    const data = createCanvas(manifest.width, manifest.height);
    await fromPng(bytes, data);
    const { overlayColor, overlayOpacity, selectedAreas } = cm;
    doc.insertChannel(new AlphaChannel(manifest.width, manifest.height, { id: cm.id, name: String(cm.name ?? 'Alfa'), quick: !!cm.quick, visible: !!cm.quick, overlayColor, overlayOpacity, selectedAreas: !!selectedAreas }, data));
  }
  doc.setActive(manifest.activeLayerId);
  doc.setPaths(sanitizePaths(manifest.paths, createId));
  doc.guides = (manifest.guides ?? []).filter((g) => (g.dir === 'h' || g.dir === 'v') && Number.isFinite(g.pos));
  doc.slices = clipSlices(
    (manifest.slices ?? []).filter((s) => [s.x, s.y, s.width, s.height].every(Number.isFinite)).map((s) => newSlice(s, typeof s.name === 'string' ? s.name : undefined)),
    doc.width,
    doc.height,
  );
  return doc;
}