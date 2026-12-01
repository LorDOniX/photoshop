import { describe, expect, it } from 'vitest';
import { cmykToHex, labToHex, parseAco, parseAse, parseGpl } from '../src/io/swatches';
import { layerColorFromPsd } from '../src/io/psd';

/** ACO: verze 1 (bez jmen) + verze 2 (se jmény). */
function aco(colors: Array<{ space: number; v: [number, number, number, number]; name: string }>): ArrayBuffer {
  const parts: number[] = [];
  const u16 = (n: number) => parts.push((n >> 8) & 255, n & 255);
  const u32 = (n: number) => parts.push((n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255);
  for (const version of [1, 2]) {
    u16(version);
    u16(colors.length);
    for (const c of colors) {
      u16(c.space);
      c.v.forEach((x) => u16(x & 0xffff));
      if (version === 2) {
        u32(c.name.length + 1);
        for (const ch of c.name) u16(ch.charCodeAt(0));
        u16(0);
      }
    }
  }
  return new Uint8Array(parts).buffer;
}

function ase(colors: Array<{ name: string; model: string; values: number[] }>): ArrayBuffer {
  const parts: number[] = [];
  const u16 = (n: number) => parts.push((n >> 8) & 255, n & 255);
  const u32 = (n: number) => parts.push((n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255);
  const f32 = (n: number) => {
    const b = new DataView(new ArrayBuffer(4));
    b.setFloat32(0, n);
    for (let i = 0; i < 4; i++) parts.push(b.getUint8(i));
  };
  for (const ch of 'ASEF') parts.push(ch.charCodeAt(0));
  u16(1);
  u16(0);
  u32(colors.length);
  for (const c of colors) {
    const body: number[] = [];
    const save = parts.splice(0);
    u16(c.name.length + 1);
    for (const ch of c.name) u16(ch.charCodeAt(0));
    u16(0);
    for (const ch of c.model) parts.push(ch.charCodeAt(0));
    c.values.forEach(f32);
    u16(2);
    body.push(...parts.splice(0));
    parts.push(...save);
    u16(1);
    u32(body.length);
    parts.push(...body);
  }
  return new Uint8Array(parts).buffer;
}

describe('vzorníky', () => {
  it('GPL', () => {
    const list = parseGpl('GIMP Palette\nName: Test\nColumns: 4\n#\n255   0   0 Červená\n  0 128 255\n12 34 56 Untitled\n');
    expect(list).toEqual([{ color: '#ff0000', name: 'Červená' }, { color: '#0080ff' }, { color: '#0c2238' }]);
    expect(() => parseGpl('JASC-PAL')).toThrow();
  });

  it('ACO verze 1 + 2 se jmény a prostory', () => {
    const list = parseAco(
      aco([
        { space: 0, v: [65535, 32896, 0, 0], name: 'Oranžová' },
        { space: 2, v: [65535, 0, 65535, 65535], name: 'Purpurová' },
        { space: 8, v: [10000, 0, 0, 0], name: 'Černá' },
        { space: 1, v: [0, 65535, 65535, 0], name: 'HSB červená' },
      ]),
    );
    expect(list).toEqual([
      { color: '#ff8000', name: 'Oranžová' },
      { color: '#ff00ff', name: 'Purpurová' },
      { color: '#000000', name: 'Černá' },
      { color: '#ff0000', name: 'HSB červená' },
    ]);
    expect(() => parseAco(new Uint8Array([0, 9, 0, 0]).buffer)).toThrow();
  });

  it('ASE: RGB, CMYK, šedá, Lab', () => {
    const list = parseAse(
      ase([
        { name: 'Zelená', model: 'RGB ', values: [0, 1, 0] },
        { name: 'Azurová', model: 'CMYK', values: [1, 0, 0, 0] },
        { name: 'Šedá', model: 'Gray', values: [0.5] },
        { name: 'Bílá', model: 'LAB ', values: [1, 0, 0] },
      ]),
    );
    expect(list).toEqual([
      { color: '#00ff00', name: 'Zelená' },
      { color: '#00ffff', name: 'Azurová' },
      { color: '#808080', name: 'Šedá' },
      { color: '#ffffff', name: 'Bílá' },
    ]);
  });

  it('převody CMYK a Lab', () => {
    expect(cmykToHex(0, 0, 0, 1)).toBe('#000000');
    expect(cmykToHex(0, 1, 1, 0)).toBe('#ff0000');
    expect(labToHex(0, 0, 0)).toBe('#000000');
    expect(labToHex(100, 0, 0)).toBe('#ffffff');
    // Lab červená (D50) ≈ sRGB červená.
    const red = labToHex(54.29, 80.81, 69.89);
    expect(parseInt(red.slice(1, 3), 16)).toBeGreaterThan(240);
    expect(parseInt(red.slice(3, 5), 16)).toBeLessThan(30);
  });

  it('barevné štítky z PSD', () => {
    expect(layerColorFromPsd('red')).toBe('red');
    expect(layerColorFromPsd('seafoam')).toBe('green');
    expect(layerColorFromPsd('fuchsia')).toBe('violet');
    expect(layerColorFromPsd(undefined)).toBe('none');
  });
});
