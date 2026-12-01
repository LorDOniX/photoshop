import { zipSync } from 'fflate';
import { createCanvas, get2d } from '../core/canvas';
import type { ImageDocument } from '../core/ImageDocument';
import { numberedSlices, sliceLabel } from '../core/slices';
import { compositeLayers, flattenDocument } from '../render/composite';
import { alphaBounds } from '../core/align';
import type { Layer } from '../core/Layer';
import { canvasToBlob } from './files';

export type ExportFormat = 'png' | 'jpeg' | 'webp';

const MIME: Record<ExportFormat, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };

/** Výřez sloučeného obrazu jako soubor (JPEG s bílým podkladem – nemá průhlednost). */
function encode(flat: HTMLCanvasElement, x: number, y: number, w: number, h: number, format: ExportFormat, quality: number): Promise<Blob> {
  const out = createCanvas(w, h);
  const ctx = get2d(out);
  if (format === 'jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(flat, -x, -y);
  return canvasToBlob(out, MIME[format], format === 'png' ? undefined : quality);
}

export async function exportImage(doc: ImageDocument, format: ExportFormat, quality = 0.92): Promise<Blob> {
  const flat = flattenDocument(doc);
  if (format === 'png') return canvasToBlob(flat, 'image/png');
  // WEBP umí průhlednost; prohlížeč bez kodéru WEBP (starší Safari) vrátí PNG – volající to pozná podle typu.
  if (format === 'webp') return canvasToBlob(flat, 'image/webp', quality);
  return encode(flat, 0, 0, doc.width, doc.height, 'jpeg', quality);
}

/**
 * Řezy jako ZIP: každý řez (`onlyUser` = jen uživatelské) jeden soubor `<název>_<číslo>.<přípona>`, nebo vlastní
 * název řezu. Sloučený obraz se počítá jen jednou.
 */
export async function exportSlices(doc: ImageDocument, format: ExportFormat, quality: number, baseName: string, onlyUser: boolean): Promise<{ zip: Blob; count: number }> {
  const flat = flattenDocument(doc);
  const ext = format === 'jpeg' ? 'jpg' : format;
  const files: Record<string, Uint8Array> = {};
  let count = 0;
  for (const s of numberedSlices(doc.slices, doc.width, doc.height)) {
    if (onlyUser && s.auto) continue;
    const custom = s.auto ? '' : (doc.slices[s.index].name ?? '');
    const stem = (custom || `${baseName}_${sliceLabel(s.number)}`).replace(/[\\/:*?"<>|]+/g, '_');
    let name = `${stem}.${ext}`;
    // Dva řezy se stejným názvem se nesmí přepsat.
    for (let k = 2; files[name]; k++) name = `${stem}_${k}.${ext}`;
    const blob = await encode(flat, s.x, s.y, s.width, s.height, format, quality);
    files[name] = new Uint8Array(await blob.arrayBuffer());
    count++;
  }
  const zipped = zipSync(files, { level: 0 });
  return { zip: new Blob([zipped as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), count };
}

/**
 * Uloží vybrané vrstvy: každá (skupina i s obsahem, se styly a maskou) oříznutá na svůj obsah jako PNG.
 * Vrací soubory podle názvů vrstev; prázdné vrstvy se vynechají. Skrytá vrstva se vykreslí, jako by byla vidět.
 */
export async function exportLayers(layers: ReadonlyArray<{ name: string; list: Layer[] }>, width: number, height: number): Promise<Array<{ name: string; blob: Blob }>> {
  const out: Array<{ name: string; blob: Blob }> = [];
  const used = new Set<string>();
  for (const { name, list } of layers) {
    const root = list[list.length - 1];
    const wasVisible = root.visible;
    root.visible = true;
    const c = createCanvas(width, height);
    const ctx = get2d(c);
    compositeLayers(ctx, list);
    root.visible = wasVisible;
    const b = alphaBounds(ctx.getImageData(0, 0, width, height).data, width, height);
    if (!b) continue;
    const piece = createCanvas(b.width, b.height);
    get2d(piece).drawImage(c, -b.x, -b.y);
    const stem = (name.trim() || 'vrstva').replace(/[\\/:*?"<>|]+/g, '_');
    let file = `${stem}.png`;
    for (let k = 2; used.has(file); k++) file = `${stem}_${k}.png`;
    used.add(file);
    out.push({ name: file, blob: await canvasToBlob(piece, 'image/png') });
  }
  return out;
}

/** Soubory do jednoho ZIP. */
export async function zipFiles(files: ReadonlyArray<{ name: string; blob: Blob }>): Promise<Blob> {
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) entries[f.name] = new Uint8Array(await f.blob.arrayBuffer());
  return new Blob([zipSync(entries, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}
