import { zipSync } from 'fflate';
import { createCanvas, get2d } from '../core/canvas';
import type { ImageDocument } from '../core/ImageDocument';
import { numberedSlices, sliceLabel } from '../core/slices';
import { flattenDocument } from '../render/composite';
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
