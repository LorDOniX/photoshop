import { createCanvas, get2d, type Rect } from './canvas';

/*
 * Textové vrstvy. Text se vykresluje do běžného plátna vrstvy; textová data jsou svázaná
 * s KONKRÉTNÍM plátnem (WeakMap). Každá operace, která plátno nahradí (transformace, oříznutí,
 * sloučení…), tak vrstvu automaticky „zrastruje“ a undo vrátí původní plátno i s textem.
 * Úpravy pixelů na místě (štětec, výplň) musí vrstvu nejdřív zrastrovat – viz Editor.rasterizeLayer.
 */

export type FontStyle = 'normal' | 'bold' | 'italic' | 'bold italic';
/** Zarovnání odstavce; „do bloku“ roztáhne řádky odstavcového textu na šířku rámečku (poslední řádek vlevo). */
export type TextAlign = 'left' | 'center' | 'right' | 'justify';

export interface TextData {
  content: string;
  family: string;
  style: FontStyle;
  /** Velikost písma v px dokumentu. */
  size: number;
  color: string;
  align: TextAlign;
  /** Řádkování jako násobek velikosti písma. */
  lineHeight: number;
  /** Prostrkání v tisícinách velikosti písma (jako ve Photoshopu). */
  tracking?: number;
  /** Verzálky – text se zobrazí velkými písmeny (obsah zůstane, jak byl napsán). */
  caps?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  /** Odstavec: odsazení zleva, zprava a prvního řádku, mezera před a za odstavcem (px dokumentu). */
  indentLeft?: number;
  indentRight?: number;
  indentFirst?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  /**
   * Odstavcový text: rámeček (px dokumentu), do jehož šířky se text zalamuje; řádky, které se nevejdou na výšku,
   * se nezobrazí. Bez rámečku je text bodový (řádky jen podle Enter).
   */
  box?: { width: number; height: number };
  /**
   * Text převzatý z PSD: pixely vykreslil Photoshop, `origin` je začátek účaří prvního řádku v dokumentu
   * (u odstavcového textu levý horní roh rámečku).
   * Při první úpravě se text vykreslí editorem a umístí podle tohoto bodu (pak se `origin` zahodí).
   */
  origin?: { x: number; y: number };
}

export const FONT_FAMILIES = [
  'Arial',
  'Helvetica',
  'Verdana',
  'Trebuchet MS',
  'Georgia',
  'Times New Roman',
  'Courier New',
  'Impact',
  'Comic Sans MS',
  'system-ui',
];

export const FONT_STYLES: ReadonlyArray<{ value: FontStyle; label: string }> = [
  { value: 'normal', label: 'Normální' },
  { value: 'bold', label: 'Tučné' },
  { value: 'italic', label: 'Kurzíva' },
  { value: 'bold italic', label: 'Tučná kurzíva' },
];

export const DEFAULT_TEXT: TextData = {
  content: '',
  family: 'Arial',
  style: 'normal',
  size: 48,
  color: '#000000',
  align: 'left',
  lineHeight: 1.2,
};

const textOfCanvas = new WeakMap<HTMLCanvasElement, TextData>();

/** Textová data plátna (null = rastrová vrstva). */
export function getTextData(canvas: HTMLCanvasElement): TextData | null {
  return textOfCanvas.get(canvas) ?? null;
}

export function setTextData(canvas: HTMLCanvasElement, data: TextData): void {
  textOfCanvas.set(canvas, { ...data });
}

/** CSS zápis písma (stejný pro canvas i textové pole editoru). */
export function cssFont(d: TextData, size = d.size): string {
  const family = d.family === 'system-ui' ? 'system-ui' : `"${d.family}"`;
  return `${d.style === 'normal' ? '' : `${d.style} `}${size}px ${family}, sans-serif`;
}

/** Svislý okraj kolem textu (diakritika, dotažnice). */
export function padY(d: TextData): number {
  return Math.ceil(d.size * 0.3);
}

/** Vodorovný okraj – kurzíva přesahuje šířku znaků. */
export function padX(d: TextData): number {
  return Math.ceil(d.size * (d.style.includes('italic') ? 0.35 : 0.15));
}

/** Jeden zobrazený řádek (u odstavcového textu i zalomený). Souřadnice v plátně bez okrajů (padX / padY). */
export interface TextRow {
  /** Zobrazený text řádku (s verzálkami velkými písmeny) včetně mezer na konci. */
  text: string;
  /** Index prvního znaku v `content` a index za posledním (bez konce řádku). */
  start: number;
  end: number;
  /** Levý okraj a horní hrana řádku. */
  x: number;
  y: number;
  /** Šířka viditelného textu (bez mezer na konci; u zarovnání do bloku roztažená). */
  width: number;
  /** Polohy hranic znaků od `x` (délka text.length + 1). */
  positions: number[];
  /** Mezera navíc za každou mezerou (zarovnání do bloku). */
  gap: number;
  /** Řádek se vejde do rámečku (bez rámečku vždy). */
  visible: boolean;
  /** Poslední řádek odstavce (do bloku se neroztahuje). */
  paragraphEnd: boolean;
}

export interface TextLayout {
  /** Zobrazené řádky (text). */
  lines: string[];
  widths: number[];
  rows: TextRow[];
  /** Šířka obsahu (u odstavcového textu šířka rámečku). */
  contentWidth: number;
  width: number;
  height: number;
  padX: number;
  padY: number;
  /** Výška řádku v px. */
  lineHeight: number;
  /** Odstavcový text se nevešel do rámečku. */
  overflow: boolean;
}

/** Hodnoty textu s doplněnými výchozími (starší data a PSD je nemusí mít). */
export function textProps(d: TextData) {
  return {
    tracking: d.tracking ?? 0,
    caps: d.caps ?? false,
    underline: d.underline ?? false,
    strikethrough: d.strikethrough ?? false,
    indentLeft: d.indentLeft ?? 0,
    indentRight: d.indentRight ?? 0,
    indentFirst: d.indentFirst ?? 0,
    spaceBefore: d.spaceBefore ?? 0,
    spaceAfter: d.spaceAfter ?? 0,
  };
}

/** Text tak, jak se zobrazí (verzálky po znacích, aby indexy seděly s obsahem). */
export function displayText(d: TextData): string {
  if (!d.caps) return d.content;
  let out = '';
  for (const ch of d.content) {
    const up = ch.toUpperCase();
    out += up.length === ch.length ? up : ch;
  }
  return out;
}

/**
 * Zalomení odstavce do šířky (hladově po slovech, slovo delší než řádek se rozdělí po znacích). Vrací délky
 * řádků; mezery na konci řádku k němu patří, do šířky se nepočítají. `avail(i)` = dostupná šířka i-tého řádku.
 */
export function wrapParagraph(text: string, measure: (s: string) => number, avail: (row: number) => number): number[] {
  if (!text) return [0];
  const segs = text.match(/\S*\s*/g)!.filter((x) => x.length > 0);
  const out: number[] = [];
  let line = '';
  const fits = (s: string) => measure(s.trimEnd()) <= avail(out.length) + 1e-6;
  for (let seg of segs) {
    if (fits(line + seg)) {
      line += seg;
      continue;
    }
    if (line) {
      out.push(line.length);
      line = '';
    }
    // Slovo samo je delší než řádek – rozdělí se po znacích (aspoň jeden znak na řádek).
    while (!fits(seg)) {
      let n = 1;
      while (n < seg.length && fits(seg.slice(0, n + 1))) n++;
      if (n >= seg.trimEnd().length) break;
      out.push(n);
      seg = seg.slice(n);
    }
    line = seg;
  }
  out.push(line.length);
  return out;
}

/**
 * Rozložení textu (čistá funkce – měření šířky dodá volající, včetně prostrkání). Odstavce = řádky oddělené Enter;
 * odstavcový text (`box`) se zalamuje do šířky rámečku.
 */
export function layoutText(d: TextData, measure: (line: string) => number): TextLayout {
  const t = textProps(d);
  const shown = displayText(d);
  const lineHeight = d.size * d.lineHeight;
  const box = d.box;
  const paragraphs = shown.split('\n');
  const rows: TextRow[] = [];
  let y = 0;
  let index = 0;
  paragraphs.forEach((para, pi) => {
    if (pi > 0) y += t.spaceBefore;
    const left = (row: number) => t.indentLeft + (row === 0 ? t.indentFirst : 0);
    const lengths = box ? wrapParagraph(para, measure, (row) => Math.max(1, box.width - left(row) - t.indentRight)) : [para.length];
    let offset = 0;
    lengths.forEach((len, ri) => {
      const text = para.slice(offset, offset + len);
      const positions = [0];
      for (let k = 1; k <= text.length; k++) positions.push(measure(text.slice(0, k)));
      const width = measure(text.trimEnd());
      rows.push({ text, start: index + offset, end: index + offset + len, x: left(ri), y, width, positions, gap: 0, visible: true, paragraphEnd: ri === lengths.length - 1 });
      // Zalomený řádek bez mezery na konci (rozdělené slovo) – další začíná hned za ním.
      offset += len;
      y += lineHeight;
    });
    if (pi < paragraphs.length - 1) y += t.spaceAfter;
    index += para.length + 1;
  });
  const contentWidth = box ? box.width : Math.max(d.size * 0.5, ...rows.map((r) => r.x + r.width + t.indentRight));
  let overflow = false;
  for (const r of rows) {
    const right = contentWidth - t.indentRight;
    const free = right - r.x - r.width;
    if (d.align === 'center') r.x += free / 2;
    else if (d.align === 'right') r.x += free;
    else if (d.align === 'justify' && box && !r.paragraphEnd) {
      const trimmed = r.text.trimEnd();
      const spaces = (trimmed.match(/ /g) ?? []).length;
      if (spaces > 0 && free > 0) {
        r.gap = free / spaces;
        let extra = 0;
        r.positions = r.positions.map((p, k) => {
          if (k > 0 && k <= trimmed.length && r.text[k - 1] === ' ') extra += r.gap;
          return p + extra;
        });
        r.width += free;
      }
    }
    if (box && r.y + lineHeight > box.height + 0.5) {
      r.visible = false;
      overflow = true;
    }
  }
  const px = padX(d);
  const py = padY(d);
  return {
    lines: rows.map((r) => r.text),
    widths: rows.map((r) => r.width),
    rows,
    contentWidth,
    width: Math.ceil(contentWidth + px * 2),
    height: Math.ceil((box ? box.height : y) + py * 2),
    padX: px,
    padY: py,
    lineHeight,
    overflow,
  };
}

/** Začátek řádku `i` v plátně (podle zarovnání – je už v rozložení). */
export function lineStart(layout: TextLayout, i: number, _align?: TextAlign): number {
  return layout.padX + layout.rows[i].x;
}

/** Prostrkání v px. */
export function trackingPx(d: TextData): number {
  return ((d.tracking ?? 0) / 1000) * d.size;
}

/** Řádek a poloha kurzoru před znakem `index` obsahu (souřadnice plátna vrstvy, horní hrana řádku). */
export function caretPosition(layout: TextLayout, index: number): { x: number; y: number; row: number } {
  const rows = layout.rows;
  let r = rows.length - 1;
  for (let i = 0; i < rows.length; i++) {
    // Na hranici zalomení patří kurzor na začátek dalšího řádku.
    if (index >= rows[i].start && (index < rows[i].end || (index === rows[i].end && (i === rows.length - 1 || rows[i + 1].start !== index)))) {
      r = i;
      break;
    }
  }
  const row = rows[r];
  const k = Math.max(0, Math.min(row.text.length, index - row.start));
  return { x: layout.padX + row.x + row.positions[k], y: layout.padY + row.y, row: r };
}

/** Index v obsahu nejblíž bodu (souřadnice plátna vrstvy) – klik do textu. */
export function indexAtPoint(layout: TextLayout, x: number, y: number): number {
  const rows = layout.rows;
  let r = 0;
  for (let i = 0; i < rows.length; i++) if (y >= layout.padY + rows[i].y) r = i;
  const row = rows[r];
  const lx = x - layout.padX - row.x;
  // Mezery na konci zalomeného řádku se nevybírají (kurzor skončí za posledním slovem).
  const max = row.end === (rows[r + 1]?.start ?? -1) ? row.text.trimEnd().length : row.text.length;
  let best = 0;
  for (let k = 1; k <= max; k++) if (Math.abs(row.positions[k] - lx) < Math.abs(row.positions[best] - lx)) best = k;
  return row.start + best;
}

let measureCtx: CanvasRenderingContext2D | null = null;

/** Nastaví písmo a prostrkání kontextu. */
function applyFont(ctx: CanvasRenderingContext2D, d: TextData): void {
  ctx.font = cssFont(d);
  ctx.letterSpacing = `${trackingPx(d)}px`;
}

export function measureLayout(d: TextData): TextLayout {
  measureCtx ??= get2d(createCanvas(1, 1));
  applyFont(measureCtx, d);
  const ctx = measureCtx;
  return layoutText(d, (line) => ctx.measureText(line).width);
}

/** Vykreslí text do nového plátna a sváže s ním textová data. */
export function renderText(d: TextData): HTMLCanvasElement {
  const layout = measureLayout(d);
  const canvas = createCanvas(layout.width, layout.height);
  const ctx = get2d(canvas);
  applyFont(ctx, d);
  ctx.fillStyle = d.color;
  ctx.textBaseline = 'middle';
  const t = textProps(d);
  const thick = Math.max(1, d.size / 16);
  for (const row of layout.rows) {
    if (!row.visible) continue;
    const mid = layout.padY + row.y + layout.lineHeight / 2;
    const x0 = layout.padX + row.x;
    const visible = row.text.trimEnd();
    if (!visible) continue;
    if (row.gap > 0) {
      // Do bloku: slova jednotlivě na roztažených pozicích.
      for (const m of visible.matchAll(/\S+/g)) ctx.fillText(m[0], x0 + row.positions[m.index], mid);
    } else ctx.fillText(visible, x0, mid);
    // Podtržení pod účařím, přeškrtnutí ve výšce malých písmen (účaří ≈ střed řádku + 0,3 velikosti).
    if (t.underline) ctx.fillRect(x0, mid + d.size * 0.38, row.width, thick);
    if (t.strikethrough) ctx.fillRect(x0, mid + d.size * 0.03 - thick / 2, row.width, thick);
  }
  setTextData(canvas, d);
  return canvas;
}

/**
 * Nová poloha levého horního rohu po změně textu tak, aby zůstal na místě zarovnaný okraj
 * (vlevo / střed / vpravo) a střed prvního řádku.
 */
export function anchoredPosition(
  old: { x: number; y: number; width: number; data: TextData },
  next: { width: number; data: TextData },
): { x: number; y: number } {
  const op = padX(old.data);
  const np = padX(next.data);
  // Odstavcový text drží levý horní roh rámečku (i při přechodu z bodového textu na rámeček a zpět).
  if (next.data.box || old.data.box) return { x: Math.round(old.x + op - np), y: Math.round(old.y + padY(old.data) - padY(next.data)) };
  let x: number;
  if (next.data.align === 'left') x = old.x + op - np;
  else if (next.data.align === 'right') x = old.x + old.width - op - (next.width - np);
  else x = old.x + old.width / 2 - next.width / 2;
  const firstLine = (d: TextData) => padY(d) + (d.size * d.lineHeight) / 2;
  return { x: Math.round(x), y: Math.round(old.y + firstLine(old.data) - firstLine(next.data)) };
}

/**
 * Poloha nové textové vrstvy, aby kliknutí leželo na účaří prvního řádku na začátku textu (u odstavcového textu
 * bod = levý horní roh rámečku).
 */
export function positionForClick(px: number, py: number, d: TextData, width: number): { x: number; y: number } {
  if (d.box) return { x: Math.round(px - padX(d)), y: Math.round(py - padY(d)) };
  const p = padX(d);
  const x = d.align === 'left' ? px - p : d.align === 'right' ? px - width + p : px - width / 2;
  // Účaří leží zhruba 0,3 velikosti písma pod středem řádku.
  const y = py - padY(d) - (d.size * d.lineHeight) / 2 - d.size * 0.3;
  return { x: Math.round(x), y: Math.round(y) };
}

/** Začátek účaří prvního řádku textové vrstvy v dokumentu (opak `positionForClick`; u zarovnání na střed / vpravo jeho střed / konec). */
export function textOrigin(l: { x: number; y: number; width: number }, d: TextData): { x: number; y: number } {
  if (d.box) return { x: l.x + padX(d), y: l.y + padY(d) };
  const p = padX(d);
  const x = d.align === 'left' ? l.x + p : d.align === 'right' ? l.x + l.width - p : l.x + l.width / 2;
  return { x, y: l.y + padY(d) + (d.size * d.lineHeight) / 2 + d.size * 0.3 };
}

/** Výchozí název textové vrstvy = začátek prvního řádku. */
export function autoLayerName(content: string): string {
  const first = content.split('\n').find((l) => l.trim())?.trim() ?? '';
  return first.length > 30 ? `${first.slice(0, 30)}…` : first || 'Text';
}

/**
 * Přizpůsobí masku novému obdélníku vrstvy: nová plocha je odkrytá, stará maska zůstane
 * na stejném místě v dokumentu (volitelně zvětšená na `oldRect.width/height`).
 */
export function refitMask(mask: HTMLCanvasElement, oldRect: Rect, newRect: Rect): HTMLCanvasElement {
  const out = createCanvas(newRect.width, newRect.height);
  const ctx = get2d(out);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  const dx = oldRect.x - newRect.x;
  const dy = oldRect.y - newRect.y;
  ctx.clearRect(dx, dy, oldRect.width, oldRect.height);
  ctx.drawImage(mask, dx, dy, oldRect.width, oldRect.height);
  return out;
}
