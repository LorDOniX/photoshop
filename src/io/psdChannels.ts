/*
 * Alfa kanály v PSD. ag-psd je při čtení přeskočí (jen jejich názvy jsou v `alphaChannelNames`) a zapisovat je
 * neumí, proto je čteme / připisujeme sami v sekci sloučeného obrazu (image data) na konci souboru:
 *   hlavička (26 B, počet kanálů na bajtu 12) → barevná data → zdroje obrazu → vrstvy a masky → image data
 *   (u16 komprese; RLE = tabulka délek řádků všech kanálů, pak data kanálů za sebou, PackBits po řádcích).
 * Pořadí kanálů sloučeného obrazu: R, G, B, (průhlednost), uživatelské alfa kanály.
 * Podporujeme RGB, 8 bitů, PSD (ne PSB).
 */

interface ImageSection {
  width: number;
  height: number;
  channels: number;
  /** Záporný počet vrstev = sloučený obraz má průhlednost jako první kanál navíc. */
  globalAlpha: boolean;
  /** Začátek sekce image data (pole komprese). */
  offset: number;
}

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const i16 = (b: Uint8Array, o: number) => {
  const v = u16(b, o);
  return v & 0x8000 ? v - 0x10000 : v;
};

/** Najde sekci sloučeného obrazu; null = nepodporovaný soubor (PSB, jiná hloubka nebo barevný režim). */
export function locateImageData(b: Uint8Array): ImageSection | null {
  if (b.length < 26 || String.fromCharCode(b[0], b[1], b[2], b[3]) !== '8BPS' || u16(b, 4) !== 1) return null;
  const channels = u16(b, 12);
  const height = u32(b, 14);
  const width = u32(b, 18);
  if (u16(b, 22) !== 8 || u16(b, 24) !== 3) return null;
  let o = 26;
  o += 4 + u32(b, o); // barevná data
  o += 4 + u32(b, o); // zdroje obrazu
  const layerMaskLen = u32(b, o);
  let globalAlpha = false;
  if (layerMaskLen >= 6 && u32(b, o + 4) >= 2) globalAlpha = i16(b, o + 8) < 0;
  o += 4 + layerMaskLen;
  if (o + 2 > b.length) return null;
  return { width, height, channels, globalAlpha, offset: o };
}

export interface AlphaChannelData {
  name: string;
  index: number;
  values: Uint8Array;
}

/** PackBits jednoho řádku. */
export function packBits(row: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  const n = row.length;
  while (i < n) {
    // Běh stejných hodnot (aspoň 3) → (1 − délka, hodnota).
    let run = 1;
    while (i + run < n && run < 128 && row[i + run] === row[i]) run++;
    if (run >= 3) {
      out.push(257 - run, row[i]);
      i += run;
      continue;
    }
    // Doslovné hodnoty až do dalšího běhu → (délka − 1, hodnoty…).
    const start = i;
    while (i < n && i - start < 128) {
      if (i + 2 < n && row[i] === row[i + 1] && row[i] === row[i + 2]) break;
      i++;
    }
    out.push(i - start - 1);
    for (let k = start; k < i; k++) out.push(row[k]);
  }
  return Uint8Array.from(out);
}

/** Rozbalí PackBits do `out` (délka řádku), vrací pozici za přečtenými daty. */
export function unpackBits(src: Uint8Array, offset: number, end: number, out: Uint8Array): number {
  let o = offset;
  let i = 0;
  while (i < out.length && o < end) {
    const h = src[o++];
    if (h < 128) {
      const count = h + 1;
      for (let k = 0; k < count && i < out.length; k++) out[i++] = src[o++];
    } else if (h > 128) {
      const count = 257 - h;
      const v = src[o++];
      for (let k = 0; k < count && i < out.length; k++) out[i++] = v;
    }
  }
  return o;
}

/**
 * Uživatelské alfa kanály ze sloučeného obrazu. `names` = alphaChannelNames ze zdrojů obrazu (ag-psd).
 * Vrací hodnoty 0..255 (width × height) pro každý pojmenovaný kanál; `index` = pořadí v `names` (i v
 * alphaChannelDisplayInfo).
 */
export function readAlphaChannels(b: Uint8Array, names: readonly string[]): AlphaChannelData[] {
  const s = locateImageData(b);
  if (!s || !names.length) return [];
  const extra = s.channels - 3;
  const skip = names[0] === 'Transparency' && extra === names.length ? 1 : 0;
  const userNames = names.slice(skip);
  const hasTransparency = s.globalAlpha || extra > userNames.length;
  const first = 3 + (hasTransparency ? 1 : 0);
  const count = Math.min(userNames.length, s.channels - first);
  if (count <= 0) return [];
  const { width, height } = s;
  const compression = u16(b, s.offset);
  const out: AlphaChannelData[] = [];
  if (compression === 0) {
    const size = width * height;
    for (let c = 0; c < count; c++) {
      const start = s.offset + 2 + (first + c) * size;
      out.push({ name: userNames[c], index: skip + c, values: b.slice(start, start + size) });
    }
    return out;
  }
  if (compression !== 1) return [];
  const table = s.offset + 2;
  let data = table + s.channels * height * 2;
  // Začátek dat kanálu = součet délek řádků předchozích kanálů.
  for (let c = 0; c < first; c++) for (let y = 0; y < height; y++) data += u16(b, table + (c * height + y) * 2);
  for (let c = 0; c < count; c++) {
    const values = new Uint8Array(width * height);
    const row = new Uint8Array(width);
    for (let y = 0; y < height; y++) {
      const len = u16(b, table + ((first + c) * height + y) * 2);
      unpackBits(b, data, data + len, row);
      values.set(row, y * width);
      data += len;
    }
    out.push({ name: userNames[c], index: skip + c, values });
  }
  return out;
}

/**
 * Připíše alfa kanály za kanály sloučeného obrazu souboru, který zapsal ag-psd (RLE nebo nekomprimovaný), a opraví
 * počet kanálů v hlavičce. Názvy kanálů musí být ve zdrojích obrazu (alphaChannelNames) už zapsané.
 */
export function appendAlphaChannels(b: Uint8Array, channels: readonly Uint8Array[]): Uint8Array {
  const s = locateImageData(b);
  if (!s || !channels.length) return b;
  const { width, height } = s;
  const compression = u16(b, s.offset);
  const parts: Uint8Array[] = [];
  if (compression === 1) {
    const tableEnd = s.offset + 2 + s.channels * height * 2;
    const rows = channels.flatMap((v) => Array.from({ length: height }, (_, y) => packBits(v.subarray(y * width, (y + 1) * width))));
    const table = new Uint8Array(rows.length * 2);
    rows.forEach((r, i) => {
      table[i * 2] = r.length >> 8;
      table[i * 2 + 1] = r.length & 255;
    });
    parts.push(b.subarray(0, tableEnd), table, b.subarray(tableEnd), ...rows);
  } else if (compression === 0) {
    parts.push(b, ...channels);
  } else return b;
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  const count = s.channels + channels.length;
  out[12] = count >> 8;
  out[13] = count & 255;
  return out;
}
