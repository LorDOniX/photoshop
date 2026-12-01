import { describe, expect, it, vi } from 'vitest';

// Plátna jsou v Node jen atrapy – textová data se k nim váží přes WeakMap.
vi.mock('../src/core/canvas', () => ({
  createCanvas: (width: number, height: number) => ({ width, height }),
  cloneCanvas: (c: { width: number; height: number }) => ({ ...c }),
  get2d: () => ({ drawImage: () => {} }),
}));

import { LayerStateCommand } from '../src/core/commands/stateCommands';
import { History } from '../src/core/History';
import { captureLayer, ImageDocument } from '../src/core/ImageDocument';
import { Layer } from '../src/core/Layer';
import { textFromPsd, textToPsd } from '../src/io/psd';
import {
  anchoredPosition,
  autoLayerName,
  caretPosition,
  displayText,
  indexAtPoint,
  wrapParagraph,
  DEFAULT_TEXT,
  layoutText,
  lineStart,
  padX,
  padY,
  positionForClick,
  setTextData,
  type TextData,
} from '../src/core/text';

const data = (patch: Partial<TextData> = {}): TextData => ({ ...DEFAULT_TEXT, size: 20, ...patch });
/** Měření: 10 px na znak. */
const measure = (line: string) => line.length * 10;

describe('rozložení textu', () => {
  it('rozměry podle nejdelšího řádku, řádkování a okrajů', () => {
    const d = data({ content: 'ab\nabcd', lineHeight: 1.5 });
    const l = layoutText(d, measure);
    expect(l.lines).toEqual(['ab', 'abcd']);
    expect(l.contentWidth).toBe(40);
    expect(l.width).toBe(40 + 2 * padX(d));
    expect(l.height).toBe(2 * 30 + 2 * padY(d));
  });

  it('prázdný text má minimální šířku pro kurzor', () => {
    expect(layoutText(data(), measure).contentWidth).toBe(10);
  });

  it('kurzíva má větší vodorovný okraj', () => {
    expect(padX(data({ style: 'italic' }))).toBeGreaterThan(padX(data()));
  });

  it('začátek řádku podle zarovnání', () => {
    const at = (align: TextData['align'], i: number) => {
      const l = layoutText(data({ content: 'ab\nabcd', align }), measure);
      return lineStart(l, i) - l.padX;
    };
    expect(at('left', 0)).toBe(0);
    expect(at('center', 0)).toBe(10);
    expect(at('right', 0)).toBe(20);
    expect(at('right', 1)).toBe(0);
    // Bodový text do bloku = vlevo.
    expect(at('justify', 0)).toBe(0);
  });
});

describe('ukotvení textu', () => {
  const old = { x: 100, y: 50, width: 80, data: data() };
  it('vlevo zarovnaný text drží levý okraj', () => {
    expect(anchoredPosition(old, { width: 200, data: data() })).toEqual({ x: 100, y: 50 });
  });
  it('vpravo zarovnaný drží pravý okraj, na střed drží střed', () => {
    expect(anchoredPosition({ ...old, data: data({ align: 'right' }) }, { width: 120, data: data({ align: 'right' }) }).x).toBe(60);
    expect(anchoredPosition({ ...old, data: data({ align: 'center' }) }, { width: 120, data: data({ align: 'center' }) }).x).toBe(80);
  });
  it('větší písmo drží střed prvního řádku', () => {
    const p = anchoredPosition(old, { width: 80, data: data({ size: 40 }) });
    const mid = (y: number, d: TextData) => y + padY(d) + (d.size * d.lineHeight) / 2;
    expect(Math.abs(mid(p.y, data({ size: 40 })) - mid(50, data()))).toBeLessThan(1);
  });
  it('klik = začátek účaří prvního řádku', () => {
    const d = data();
    const p = positionForClick(200, 100, d, 60);
    expect(p.x).toBe(200 - padX(d));
    expect(p.y).toBeLessThan(100 - d.size * 0.5);
    expect(positionForClick(200, 100, data({ align: 'right' }), 60).x).toBe(200 - 60 + padX(d));
  });
});

describe('textová vrstva', () => {
  it('název z prvního neprázdného řádku', () => {
    expect(autoLayerName('\n  Ahoj světe  \ndruhý')).toBe('Ahoj světe');
    expect(autoLayerName('')).toBe('Text');
    expect(autoLayerName('x'.repeat(40))).toBe(`${'x'.repeat(30)}…`);
  });

  it('text patří k plátnu – nové plátno = rastr, undo vrátí text', () => {
    const doc = new ImageDocument(100, 100);
    const layer = new Layer(10, 10, { id: 't' });
    setTextData(layer.canvas, data({ content: 'Ahoj' }));
    doc.insertLayer(layer);
    expect(layer.text?.content).toBe('Ahoj');
    const before = captureLayer(layer);
    const h = new History();
    h.execute(new LayerStateCommand(doc, 't', before, { ...before, canvas: { width: 10, height: 10 } as HTMLCanvasElement }, 'Rastrovat'));
    expect(layer.text).toBeNull();
    h.undo();
    expect(layer.text?.content).toBe('Ahoj');
    // Posun vrstvy plátno nemění – text zůstává.
    doc.updateLayer('t', { x: 30 });
    expect(layer.text?.content).toBe('Ahoj');
  });

  it('duplikát textové vrstvy je také textový', () => {
    const layer = new Layer(10, 10);
    setTextData(layer.canvas, data({ content: 'X' }));
    const copy = layer.duplicate() as Layer;
    expect(copy.text?.content).toBe('X');
  });
});

describe('odstavce a odstavcový text', () => {
  it('zalomení do šířky po slovech, dlouhé slovo po znacích', () => {
    // 10 px na znak, šířka 50 = 5 znaků.
    const w = (s: string) => wrapParagraph(s, measure, () => 50);
    expect(w('ab cd ef')).toEqual([6, 2]);
    expect(w('abcdefghij')).toEqual([5, 5]);
    expect(w('ab abcdefg')).toEqual([3, 5, 2]);
    expect(w('')).toEqual([0]);
    // Mezery na konci řádku se do šířky nepočítají.
    expect(w('abcde   fg')).toEqual([8, 2]);
  });

  it('rámeček: řádky, šířka, přetečení', () => {
    const d = data({ content: 'aa bb cc dd', box: { width: 50, height: 50 }, lineHeight: 1 });
    const l = layoutText(d, measure);
    expect(l.lines).toEqual(['aa bb ', 'cc dd']);
    expect(l.contentWidth).toBe(50);
    expect(l.height).toBe(50 + 2 * padY(d));
    expect(l.overflow).toBe(false);
    const small = layoutText({ ...d, box: { width: 50, height: 30 } }, measure);
    expect(small.overflow).toBe(true);
    expect(small.rows.map((r) => r.visible)).toEqual([true, false]);
  });

  it('odsazení a mezery mezi odstavci', () => {
    const d = data({ content: 'ab\ncd', indentLeft: 5, indentFirst: 10, indentRight: 3, spaceBefore: 4, spaceAfter: 6, lineHeight: 1 });
    const l = layoutText(d, measure);
    expect(l.rows.map((r) => [r.x, r.y])).toEqual([
      [15, 0],
      [15, 30],
    ]);
    expect(l.contentWidth).toBe(15 + 20 + 3);
    expect(l.height).toBe(20 + 10 + 20 + 2 * padY(d));
    // V rámečku má první řádek odstavce odsazení, další ne.
    const box = layoutText(data({ content: 'aa bb cc', box: { width: 60, height: 100 }, indentFirst: 20 }), measure);
    expect(box.rows.map((r) => [r.text, r.x])).toEqual([
      ['aa ', 20],
      ['bb cc', 0],
    ]);
  });

  it('zarovnání do bloku roztáhne řádky kromě posledního', () => {
    const l = layoutText(data({ content: 'a b cc dd', box: { width: 60, height: 100 }, align: 'justify' }), measure);
    expect(l.lines).toEqual(['a b cc ', 'dd']);
    const [first, last] = l.rows;
    // 'a b cc' = 60 px → bez volného místa; druhý řádek je poslední → vlevo.
    expect(first.gap).toBe(0);
    expect(last.gap).toBe(0);
    const wide = layoutText(data({ content: 'a b cc dd', box: { width: 80, height: 100 }, align: 'justify' }), measure);
    expect(wide.lines).toEqual(['a b cc ', 'dd']);
    expect(wide.rows[0].gap).toBe(10);
    expect(wide.rows[0].width).toBe(80);
    expect(wide.rows[0].positions[6]).toBe(80);
  });

  it('verzálky po znacích (indexy zůstanou)', () => {
    expect(displayText(data({ content: 'Žluťoučký ß', caps: true }))).toBe('ŽLUŤOUČKÝ ß');
    expect(displayText(data({ content: 'abc' }))).toBe('abc');
  });

  it('kurzor a index z bodu', () => {
    const d = data({ content: 'aa bb\ncc', box: { width: 30, height: 200 }, lineHeight: 1 });
    const l = layoutText(d, measure);
    expect(l.lines).toEqual(['aa ', 'bb', 'cc']);
    // Na hranici zalomení patří kurzor na začátek dalšího řádku.
    expect(caretPosition(l, 3)).toEqual({ x: l.padX, y: l.padY + 20, row: 1 });
    expect(caretPosition(l, 5)).toEqual({ x: l.padX + 20, y: l.padY + 20, row: 1 });
    expect(caretPosition(l, 6).row).toBe(2);
    expect(indexAtPoint(l, l.padX + 14, l.padY + 25)).toBe(4);
    expect(indexAtPoint(l, l.padX + 99, l.padY + 5)).toBe(2);
    expect(indexAtPoint(l, l.padX + 99, l.padY + 45)).toBe(8);
  });

  it('odstavcový text drží levý horní roh rámečku', () => {
    const d = data({ box: { width: 100, height: 50 } });
    expect(positionForClick(200, 100, d, 0)).toEqual({ x: 200 - padX(d), y: 100 - padY(d) });
    const old = { x: 50, y: 60, width: 130, data: d };
    expect(anchoredPosition(old, { width: 200, data: { ...d, size: 40, align: 'right' } })).toEqual({
      x: 50 + padX(d) - padX({ ...d, size: 40 }),
      y: 60 + padY(d) - padY({ ...d, size: 40 }),
    });
  });
});

describe('text v PSD', () => {
  it('znak, odstavec a rámeček tam a zpět', () => {
    const d = data({
      content: 'Ahoj světe',
      tracking: 50,
      caps: true,
      underline: true,
      strikethrough: true,
      align: 'justify',
      indentLeft: 4,
      indentRight: 6,
      indentFirst: 12,
      spaceBefore: 3,
      spaceAfter: 7,
      box: { width: 300, height: 120 },
    });
    const psd = textToPsd(d, { x: 40, y: 50 });
    expect(psd.shapeType).toBe('box');
    expect(psd.boxBounds).toEqual([0, 0, 300, 120]);
    expect(psd.paragraphStyle?.justification).toBe('justify-left');
    const notes: string[] = [];
    const back = textFromPsd(psd, (n) => notes.push(n))!;
    expect(notes).toEqual([]);
    const { origin, ...rest } = back;
    expect(origin).toEqual({ x: 40, y: 50 });
    expect(rest).toEqual(d);
    // Bodový text bez nových voleb – žádná pole navíc.
    const plain = textFromPsd(textToPsd(data({ content: 'x' }), { x: 0, y: 0 }), () => {})!;
    expect(Object.entries(plain).filter(([, v]) => v !== undefined).map(([k]) => k).sort()).toEqual(
      ['align', 'color', 'content', 'family', 'lineHeight', 'origin', 'size', 'style'],
    );
  });
});
