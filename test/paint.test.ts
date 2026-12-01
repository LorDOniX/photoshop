import { describe, expect, it } from 'vitest';
import { averageColor, hsbToRgb, parseHex, rgbToHsb, toHex } from '../src/core/color';
import { restoreAlphaData } from '../src/core/paint/alpha';
import { placeDabs, smoothTowards } from '../src/core/paint/dabs';
import {
  applyTexture,
  dabColor,
  hasColorDynamics,
  textureLuminance,
  allTipShapes,
  dabSpacing,
  DEFAULT_TIP,
  getTipShape,
  isPlainTip,
  MAX_TIP_SIZE,
  normalizeTip,
  registerTipShape,
  seededRandom,
  softness,
  tipDabs,
  tipReach,
  tipShapeFromImage,
  unregisterTipShape,
} from '../src/core/paint/brushTip';
import { allBrushPresets, getBrushPreset, matchesPreset, onBrushPresetsChange, registerBrushPreset, unregisterBrushPreset } from '../src/core/paint/brushPresets';
import { multiplyMasks, softenEdge } from '../src/core/paint/fill';
import { buildLut, gradientParam, gradientStops, presetStops, renderGradient, reverseGradient, sampleGradient, snapAngle, twoColorGradient, type GradientDef } from '../src/core/paint/gradient';
import { SelectionMask } from '../src/core/selection/SelectionMask';

/** RGBA buffer w × h vyplněný barvou. */
function solid(w: number, h: number, rgba: [number, number, number, number]): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) d.set(rgba, i);
  return d;
}

describe('barvy', () => {
  it('hex ↔ rgb', () => {
    expect(parseHex('#ff8000')).toEqual({ r: 255, g: 128, b: 0, a: 255 });
    expect(parseHex('#0f0')).toEqual({ r: 0, g: 255, b: 0, a: 255 });
    expect(toHex({ r: 255, g: 128, b: 0 })).toBe('#ff8000');
    expect(toHex({ r: 300, g: -5, b: 15.6 })).toBe('#ff0010');
  });

  it('kapátko: bod, průměr a vážení alfou', () => {
    const d = solid(3, 3, [0, 0, 0, 255]);
    d.set([255, 0, 0, 255], (1 * 3 + 1) * 4); // střed červený
    expect(averageColor(d, 3, 3, 1, 1, 1)).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(averageColor(d, 3, 3, 1, 1, 3)?.r).toBe(Math.round(255 / 9));
    // Průhledné pixely barvu neovlivní, jen sníží alfu.
    const t = solid(2, 1, [0, 0, 255, 0]);
    t.set([0, 255, 0, 255], 0);
    expect(averageColor(t, 2, 1, 0, 0, 3)).toEqual({ r: 0, g: 255, b: 0, a: 128 });
    expect(averageColor(solid(2, 2, [9, 9, 9, 0]), 2, 2, 0, 0, 3)).toBeNull();
  });
});

describe('přechod', () => {
  const start = { x: 0, y: 0 };
  const end = { x: 10, y: 0 };

  it('poloha v přechodu podle typu', () => {
    expect(gradientParam('linear', start, end)(5, 3)).toBeCloseTo(0.5);
    expect(gradientParam('linear', start, end)(-4, 0)).toBe(0);
    expect(gradientParam('linear', start, end)(20, 0)).toBe(1);
    expect(gradientParam('reflected', start, end)(-5, 0)).toBeCloseTo(0.5);
    expect(gradientParam('radial', start, end)(0, 5)).toBeCloseTo(0.5);
    expect(gradientParam('diamond', start, end)(2.5, 2.5)).toBeCloseTo(0.5);
    expect(gradientParam('diamond', start, end)(0, 10)).toBe(1);
    const angle = gradientParam('angle', start, end);
    expect(angle(10, 0)).toBeCloseTo(0);
    // Proti směru hodinových ručiček na obrazovce (osa y míří dolů).
    expect(angle(0, -10)).toBeCloseTo(0.25);
    expect(angle(-10, 0)).toBeCloseTo(0.5);
    expect(gradientParam('linear', start, start)(3, 3)).toBe(0);
  });

  it('tabulka barev interpoluje mezi body', () => {
    const lut = buildLut(presetStops('black-white', '#123456', '#654321'));
    expect([lut[0], lut[3]]).toEqual([0, 255]);
    const last = lut.length - 4;
    expect([lut[last], lut[last + 1], lut[last + 2]]).toEqual([255, 255, 255]);
    const mid = Math.round((lut.length / 4 - 1) / 2) * 4;
    expect(lut[mid]).toBeCloseTo(127.6, 0);
  });

  it('předvolby podle barev popředí a pozadí', () => {
    expect(presetStops('fg-bg', '#ff0000', '#0000ff').map((s) => s.color)).toEqual([
      { r: 255, g: 0, b: 0, a: 255 },
      { r: 0, g: 0, b: 255, a: 255 },
    ]);
    expect(presetStops('fg-transparent', '#ff0000', '#000000')[1].color).toEqual({ r: 255, g: 0, b: 0, a: 0 });
  });

  it('vykreslení lineárního přechodu, obrácení a rozptýlení', () => {
    const lut = buildLut(presetStops('black-white', '#000', '#fff'));
    const out = new Uint8ClampedArray(10 * 4);
    renderGradient(out, 10, 1, 0, 0, { type: 'linear', start, end, lut });
    const reds = Array.from({ length: 10 }, (_, i) => out[i * 4]);
    expect(reds[0]).toBeLessThan(20);
    expect(reds[9]).toBeGreaterThan(235);
    for (let i = 1; i < 10; i++) expect(reds[i]).toBeGreaterThan(reds[i - 1]);

    renderGradient(out, 10, 1, 0, 0, { type: 'linear', start, end, lut, reverse: true });
    expect(out[0]).toBeGreaterThan(235);

    const plain = new Uint8ClampedArray(10 * 4);
    const noisy = new Uint8ClampedArray(10 * 4);
    renderGradient(plain, 10, 1, 0, 0, { type: 'linear', start, end, lut });
    renderGradient(noisy, 10, 1, 0, 0, { type: 'linear', start, end, lut, dither: true, random: () => 0.99 });
    for (let i = 0; i < 10; i++) expect(Math.abs(noisy[i * 4] - plain[i * 4])).toBeLessThan(2);
  });

  it('Shift přichytí úhel k 45°', () => {
    const p = snapAngle({ x: 0, y: 0 }, { x: 10, y: 1 });
    expect(p.y).toBeCloseTo(0);
    expect(p.x).toBeCloseTo(Math.hypot(10, 1));
    const d = snapAngle({ x: 0, y: 0 }, { x: 10, y: 9 });
    expect(d.x).toBeCloseTo(d.y);
  });
});

describe('plechovka', () => {
  it('vyhlazení přidá lem jen kolem oblasti', () => {
    const m = SelectionMask.rect(6, 6, { x: 2, y: 2, width: 2, height: 2 });
    const s = softenEdge(m);
    expect(s.get(2, 2)).toBe(255);
    expect(s.get(1, 2)).toBe(Math.round((2 * 255) / 9));
    expect(s.get(1, 1)).toBe(Math.round(255 / 9));
    expect(s.get(0, 0)).toBe(0);
    expect(softenEdge(new SelectionMask(4, 4)).isEmpty()).toBe(true);
  });

  it('oblast se násobí výběrem', () => {
    const a = SelectionMask.all(2, 1);
    const b = new SelectionMask(2, 1, new Uint8ClampedArray([255, 128]));
    expect(Array.from(multiplyMasks(a, b).data)).toEqual([255, 128]);
    expect(multiplyMasks(a, null)).toBe(a);
  });
});

describe('zámek průhlednosti', () => {
  it('vrátí původní alfu, průhledné zůstane průhledné', () => {
    const after = new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255, 9, 9, 9, 10]);
    const before = new Uint8ClampedArray([0, 0, 255, 128, 0, 0, 0, 0, 0, 0, 0, 200]);
    restoreAlphaData(after, before);
    expect(Array.from(after)).toEqual([255, 0, 0, 128, 0, 0, 0, 0, 9, 9, 9, 200]);
  });
});

describe('vícebarevné přechody', () => {
  const def: GradientDef = {
    colors: [
      { pos: 0, color: '#ff0000' },
      { pos: 0.5, color: '#00ff00' },
      { pos: 1, color: '#0000ff' },
    ],
    alphas: [
      { pos: 0, opacity: 1 },
      { pos: 0.25, opacity: 0 },
      { pos: 1, opacity: 1 },
    ],
  };

  it('barva a krytí se interpolují zvlášť', () => {
    expect(sampleGradient(def, 0.25)).toEqual({ r: 127.5, g: 127.5, b: 0, a: 0 });
    expect(sampleGradient(def, 0.75)).toEqual({ r: 0, g: 127.5, b: 127.5, a: (2 / 3) * 255 });
    expect(sampleGradient(def, -1).r).toBe(255);
  });

  it('zastávky = sjednocení poloh, tabulka sedí', () => {
    expect(gradientStops(def).map((s) => s.pos)).toEqual([0, 0.25, 0.5, 1]);
    const lut = buildLut(gradientStops(def));
    const at = (t: number) => Math.round(t * 1023) * 4;
    expect(Math.round(lut[at(0.25) + 3])).toBeLessThan(2);
    expect(Math.round(lut[at(0.5) + 1])).toBe(255);
  });

  it('obrácení a dvoubarevný přechod', () => {
    expect(reverseGradient(def).colors.map((c) => c.color)).toEqual(['#0000ff', '#00ff00', '#ff0000']);
    expect(reverseGradient(def).alphas.map((a) => a.pos)).toEqual([0, 0.75, 1]);
    expect(gradientStops(twoColorGradient('#000000', '#ffffff')).length).toBe(2);
  });
});

describe('otisky štětce', () => {
  const P = (x: number, y: number, pressure = 1) => ({ x, y, pressure });

  it('stejné rozestupy přes více úseků, tlak se interpoluje', () => {
    const first = placeDabs(P(0, 0), P(0, 0), 10, 0);
    expect(first.dabs).toEqual([P(0, 0)]);
    const a = placeDabs(P(0, 0, 0.2), P(25, 0, 0.7), 10, first.next);
    expect(a.dabs.map((d) => d.x)).toEqual([10, 20]);
    expect(a.dabs[0].pressure).toBeCloseTo(0.4);
    expect(a.next).toBeCloseTo(5);
    // Další úsek pokračuje tam, kde předchozí skončil (25 + 5 = 30, 40).
    const b = placeDabs(P(25, 0), P(42, 0), 10, a.next);
    expect(b.dabs.map((d) => d.x)).toEqual([30, 40]);
    expect(b.next).toBeCloseTo(8);
    // Krátký úsek bez otisku jen ubere ze zbytku.
    const c = placeDabs(P(42, 0), P(45, 0), 10, b.next);
    expect(c.dabs).toEqual([]);
    expect(c.next).toBeCloseTo(5);
  });

  it('vyhlazení: 0 = hned v cíli, víc = pomaleji (nejvýš na desetinu)', () => {
    expect(smoothTowards(P(0, 0), P(10, 20, 0.5), 0)).toEqual(P(10, 20, 0.5));
    expect(smoothTowards(P(0, 0), P(10, 0), 0.5).x).toBeCloseTo(5.5);
    expect(smoothTowards(P(0, 0), P(10, 0), 1).x).toBeCloseTo(1);
  });
});

describe('tvar a dynamika štětce', () => {
  const p = { x: 10, y: 20, pressure: 1 };
  const none = { pressureSize: false, pressureOpacity: false };
  /** Generátor, který vrací pořád stejné číslo. */
  const constant = (v: number) => () => v;

  it('výchozí špička = jeden otisk v bodě bez změn', () => {
    expect(isPlainTip(DEFAULT_TIP)).toBe(true);
    expect(tipDabs(p, 1, 20, DEFAULT_TIP, none, Math.random)).toEqual([{ x: 10, y: 20, scale: 1, rotation: -0, roundness: 1, flow: 1, opacity: 1 }]);
    expect(tipReach(20, DEFAULT_TIP)).toBe(10);
    for (const patch of [{ hardness: 0.5 }, { roundness: 0.5 }, { shape: 'builtin:star' }, { scatter: 1 }, { count: 2 }, { flowJitter: 0.1 }]) {
      expect(isPlainTip({ ...DEFAULT_TIP, ...patch })).toBe(false);
    }
    // Úhel a rozestup souvislou čáru nemění.
    expect(isPlainTip({ ...DEFAULT_TIP, angle: 30, spacing: 0.5 })).toBe(true);
  });

  it('normalizace uložené špičky', () => {
    expect(normalizeTip(undefined)).toEqual(DEFAULT_TIP);
    const t = normalizeTip({ hardness: 2, roundness: 0, count: 3.6, spacing: Number.NaN, angle: 400, shape: 5 as unknown as string });
    expect([t.hardness, t.roundness, t.count, t.spacing, t.angle, t.shape]).toEqual([1, 0.01, 4, DEFAULT_TIP.spacing, 180, null]);
  });

  it('tlak, kolísání velikosti a nejmenší průměr', () => {
    const half = { ...p, pressure: 0.5 };
    expect(tipDabs(half, 0, 20, DEFAULT_TIP, { pressureSize: true, pressureOpacity: true }, Math.random)[0]).toMatchObject({ scale: 0.5, opacity: 0.5 });
    // Tlak skoro nulový – otisk nezmizí úplně.
    expect(tipDabs({ ...p, pressure: 0 }, 0, 20, DEFAULT_TIP, { pressureSize: true, pressureOpacity: false }, Math.random)[0].scale).toBe(0.02);
    const jitter = { ...DEFAULT_TIP, sizeJitter: 1 };
    expect(tipDabs(p, 0, 20, jitter, none, constant(0.75))[0].scale).toBeCloseTo(0.25);
    expect(tipDabs(p, 0, 20, { ...jitter, minDiameter: 0.4 }, none, constant(0.75))[0].scale).toBeCloseTo(0.4);
    expect(tipDabs(half, 0, 20, { ...DEFAULT_TIP, minDiameter: 0.8 }, { pressureSize: true, pressureOpacity: false }, Math.random)[0].scale).toBe(0.8);
  });

  it('úhel, směr tahu, kulatost', () => {
    const tip = { ...DEFAULT_TIP, angle: 90, roundness: 0.5 };
    expect(tipDabs(p, 0, 20, tip, none, Math.random)[0]).toMatchObject({ rotation: -Math.PI / 2, roundness: 0.5 });
    expect(tipDabs(p, 1, 20, { ...tip, angleFollow: true }, none, Math.random)[0].rotation).toBeCloseTo(1 - Math.PI / 2);
    // Kolísání úhlu 100 % = ±180°.
    expect(tipDabs(p, 0, 20, { ...DEFAULT_TIP, angleJitter: 1 }, none, constant(1))[0].rotation).toBeCloseTo(Math.PI);
    expect(tipDabs(p, 0, 20, { ...tip, roundnessJitter: 0.5 }, none, constant(1))[0].roundness).toBeCloseTo(0.25);
  });

  it('rozptyl kolmo na tah (s oběma osami i podél), počet otisků', () => {
    const tip = { ...DEFAULT_TIP, scatter: 1 };
    // Tah doprava: rozptyl jen svisle, nejvýš ± průměr.
    const right = tipDabs(p, 0, 20, tip, none, constant(1))[0];
    expect([right.x, right.y]).toEqual([10, 40]);
    // Tah dolů: rozptyl vodorovně.
    const down = tipDabs(p, Math.PI / 2, 20, tip, none, constant(0))[0];
    expect(down.x).toBeCloseTo(30);
    expect(down.y).toBeCloseTo(20);
    const both = tipDabs(p, 0, 20, { ...tip, scatterBothAxes: true }, none, constant(1))[0];
    expect([both.x, both.y]).toEqual([30, 40]);
    expect(tipReach(20, tip)).toBe(30);
    // Rozestup od kratší osy, nejméně půl pixelu.
    expect(dabSpacing(20, { ...DEFAULT_TIP, spacing: 0.5, roundness: 0.5 })).toBe(5);
    expect(dabSpacing(2, DEFAULT_TIP)).toBe(0.5);
    expect(tipDabs(p, 0, 20, { ...DEFAULT_TIP, count: 5 }, none, Math.random)).toHaveLength(5);
    expect(tipDabs(p, 0, 20, { ...DEFAULT_TIP, count: 5, countJitter: 1 }, none, constant(0.99))).toHaveLength(1);
  });

  it('kolísání krytí a toku', () => {
    const d = tipDabs({ ...p, pressure: 0.5 }, 0, 20, { ...DEFAULT_TIP, opacityJitter: 0.5, flowJitter: 1 }, { pressureSize: false, pressureOpacity: true }, constant(0.5));
    expect(d[0].opacity).toBeCloseTo(0.375);
    expect(d[0].flow).toBeCloseTo(0.5);
  });

  it('měkký okraj a generátor se semínkem', () => {
    expect(softness(0.3, 0.5)).toBe(1);
    expect(softness(0.75, 0.5)).toBeCloseTo(0.5);
    expect(softness(1, 0)).toBe(0);
    expect(softness(0.2, 0)).toBeGreaterThan(softness(0.6, 0));
    const a = seededRandom(1);
    const b = seededRandom(1);
    const values = Array.from({ length: 100 }, () => a());
    expect(values).toEqual(Array.from({ length: 100 }, () => b()));
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
  });

  it('tvar z obrazu: tmavé kreslí, oříznutí, zmenšení', () => {
    const img = { width: 6, height: 4, data: solid(6, 4, [255, 255, 255, 255]) };
    // Černý obdélník 2 × 2 na (1, 1) a šedý pixel na (4, 2).
    for (const [x, y] of [[1, 1], [2, 1], [1, 2], [2, 2]]) img.data.set([0, 0, 0, 255], (y * 6 + x) * 4);
    img.data.set([128, 128, 128, 255], (2 * 6 + 4) * 4);
    const s = tipShapeFromImage('t', 'T', img)!;
    expect([s.width, s.height]).toEqual([4, 2]);
    expect(Array.from(s.alpha)).toEqual([255, 255, 0, 0, 255, 255, 0, 127]);
    // Průhledné pixely nekreslí.
    expect(tipShapeFromImage('t', 'T', { width: 2, height: 2, data: solid(2, 2, [0, 0, 0, 0]) })).toBeNull();
    const big = tipShapeFromImage('t', 'T', { width: 1000, height: 250, data: solid(1000, 250, [0, 0, 0, 255]) })!;
    expect([big.width, big.height]).toEqual([MAX_TIP_SIZE, 125]);
    expect(big.alpha.every((v) => v === 255)).toBe(true);
  });

  it('vestavěné tvary a registr', () => {
    const ids = allTipShapes().map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(['builtin:square', 'builtin:star', 'builtin:chalk']));
    const star = getTipShape('builtin:star')!;
    expect(star.alpha[32 * 64 + 32]).toBe(255);
    expect(star.alpha[0]).toBe(0);
    registerTipShape({ id: 'user:x', name: 'X', width: 1, height: 1, alpha: new Uint8ClampedArray([255]) });
    expect(getTipShape('user:x')?.name).toBe('X');
    unregisterTipShape('user:x');
    expect(getTipShape('user:x')).toBeUndefined();
  });
});

describe('předvolby štětce', () => {
  it('vestavěné předvolby jsou platné a různé', () => {
    const all = allBrushPresets();
    expect(all.length).toBeGreaterThanOrEqual(7);
    expect(new Set(all.map((p) => p.id)).size).toBe(all.length);
    for (const p of all) {
      expect(normalizeTip(p.tip)).toEqual(p.tip);
      if (p.tip.shape) expect(getTipShape(p.tip.shape)).toBeDefined();
    }
    expect(matchesPreset(getBrushPreset('builtin:hard')!, 20, DEFAULT_TIP)).toBe(true);
    expect(matchesPreset(getBrushPreset('builtin:hard')!, 21, DEFAULT_TIP)).toBe(false);
    expect(matchesPreset(getBrushPreset('builtin:soft')!, 40, { ...DEFAULT_TIP, hardness: 0 })).toBe(true);
  });

  it('vlastní předvolba: normalizace, náhrada stejného id, smazání', () => {
    let calls = 0;
    const off = onBrushPresetsChange(() => calls++);
    const p = registerBrushPreset({ id: 'user:p', name: 'P', size: 900, tip: { hardness: 5, scatter: 1 } });
    expect([p.size, p.tip.hardness, p.tip.scatter, p.tip.roundness]).toEqual([500, 1, 1, 1]);
    registerBrushPreset({ id: 'user:p', name: 'P2', size: 30, tip: {} });
    expect(allBrushPresets().filter((x) => x.id === 'user:p').map((x) => x.name)).toEqual(['P2']);
    unregisterBrushPreset('user:p');
    expect(getBrushPreset('user:p')).toBeUndefined();
    off();
    expect(calls).toBe(3);
  });
});

describe('barevná dynamika a textura štětce', () => {
  const constant = (v: number) => () => v;

  it('HSB tam a zpět', () => {
    expect(rgbToHsb(255, 0, 0)).toEqual([0, 1, 1]);
    expect(rgbToHsb(0, 0, 0)).toEqual([0, 0, 0]);
    expect(rgbToHsb(0, 128, 255)[0]).toBeCloseTo(209.9 / 360, 3);
    for (const c of [[12, 200, 90], [255, 255, 255], [100, 50, 180], [0, 0, 0]]) {
      const back = hsbToRgb(...rgbToHsb(c[0], c[1], c[2]));
      expect([back.r, back.g, back.b].map(Math.round)).toEqual(c);
    }
    expect(hsbToRgb(1.5, 1, 1)).toMatchObject({ r: 0, g: 255, b: 255 });
  });

  it('barva otisku', () => {
    const tip = { ...DEFAULT_TIP };
    expect(dabColor('#ff0000', '#0000ff', tip, Math.random)).toBe('#ff0000');
    expect(hasColorDynamics(tip)).toBe(false);
    // Popředí / pozadí: náhoda 1 při 100 % = pozadí, při 50 % = půl cesty.
    expect(dabColor('#ff0000', '#0000ff', { ...tip, fgBgJitter: 1 }, constant(1))).toBe('#0000ff');
    expect(dabColor('#000000', '#ffffff', { ...tip, fgBgJitter: 0.5 }, constant(1))).toBe('#808080');
    // Odstín 100 % = ±180°: červená → azurová.
    expect(dabColor('#ff0000', '#000', { ...tip, hueJitter: 1 }, constant(1))).toBe('#00ffff');
    expect(dabColor('#ff0000', '#000', { ...tip, brightnessJitter: 0.5 }, constant(0))).toBe('#800000');
    expect(dabColor('#ff8080', '#000', { ...tip, saturationJitter: 1 }, constant(1))).toBe('#ff0000');
    // Čistota: −100 % = šedá, +100 % = plně sytá.
    expect(dabColor('#ff8080', '#000', { ...tip, purity: -1 }, Math.random)).toBe('#ffffff');
    expect(dabColor('#ff8080', '#000', { ...tip, purity: 1 }, Math.random)).toBe('#ff0000');
    expect(isPlainTip({ ...tip, purity: 0.2 })).toBe(false);
    expect(isPlainTip({ ...tip, texture: 'builtin:noise' })).toBe(false);
  });

  it('normalizace nových polí', () => {
    const t = normalizeTip({ purity: -3, textureScale: 0, textureMode: 'x' as never, colorPerTip: false, texture: 'builtin:noise' });
    expect([t.purity, t.textureScale, t.textureMode, t.colorPerTip, t.texture, t.textureDepth]).toEqual([-1, 0.1, 'multiply', false, 'builtin:noise', 1]);
    expect(normalizeTip({}).colorPerTip).toBe(true);
  });

  it('textura: jas vzorku a ubrání krytí', () => {
    const lum = textureLuminance({ width: 3, height: 1, data: new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0]) }, false);
    expect(Array.from(lum)).toEqual([0, 1, 1]);
    expect(Array.from(textureLuminance({ width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 0, 255]) }, true))).toEqual([1]);
    expect(applyTexture(200, 1, 1, 'multiply')).toBe(200);
    expect(applyTexture(200, 0, 1, 'multiply')).toBe(0);
    expect(applyTexture(200, 0.5, 0.5, 'multiply')).toBe(150);
    expect(applyTexture(200, 0.5, 1, 'subtract')).toBeCloseTo(72.5);
    expect(applyTexture(100, 0.5, 1, 'subtract')).toBe(0);
  });
});
