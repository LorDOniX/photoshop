import { describe, expect, it } from 'vitest';
import { dragDistort, dragRotate, identityTransform, moveTransform, rotateTransformTo, scaleTransform } from '../src/core/transform/geometry';
import {
  bezierPoint,
  dragSurface,
  fitMesh,
  inverseWarp,
  moveMeshCorner,
  presetPoint,
  presetWarpPoint,
  startWarp,
  warpFunction,
  warpRender,
  WARP_STYLES,
  type Warp,
} from '../src/core/transform/warp';

const close = (a: number, b: number, d = 6) => expect(a).toBeCloseTo(b, d);
const t0 = identityTransform(10, 20, 100, 50);

describe('Bézierova plocha', () => {
  it('proložení afinního zobrazení dá stejnou plochu', () => {
    const f = (u: number, v: number) => ({ x: 10 + 100 * u + 20 * v, y: 20 + 50 * v - 5 * u });
    const mesh = fitMesh(f);
    for (const [u, v] of [
      [0, 0],
      [0.3, 0.7],
      [1, 1],
      [0.5, 0.25],
    ]) {
      const p = bezierPoint(mesh, u, v);
      const q = f(u, v);
      close(p.x, q.x);
      close(p.y, q.y);
    }
  });

  it('proložení prochází 16 body i u nelineární plochy', () => {
    const f = (u: number, v: number) => ({ x: u * 100 + Math.sin(v * 3) * 10, y: v * 80 + u * u * 30 });
    const mesh = fitMesh(f);
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const p = bezierPoint(mesh, i / 3, j / 3);
        close(p.x, f(i / 3, j / 3).x);
        close(p.y, f(i / 3, j / 3).y);
      }
    }
  });

  it('tažení plochy posune bod pod kurzorem přesně o posun', () => {
    const mesh = startWarp(t0).mesh!;
    const before = bezierPoint(mesh, 0.4, 0.6);
    const moved = dragSurface(mesh, 0.4, 0.6, { x: 7, y: -3 });
    const after = bezierPoint(moved, 0.4, 0.6);
    close(after.x - before.x, 7);
    close(after.y - before.y, -3);
    // Rohy se pohnou méně než bod uprostřed.
    expect(Math.abs(moved[0].x - mesh[0].x)).toBeLessThan(7);
  });

  it('roh sítě se posune i s úchyty a vnitřním bodem', () => {
    const mesh = startWarp(t0).mesh!;
    const m = moveMeshCorner(mesh, 15, { x: 5, y: 5 });
    for (const i of [15, 14, 11, 10]) close(m[i].x, mesh[i].x + 5);
    close(m[0].x, mesh[0].x);
  });

  it('inverze najde (u, v) bodu na ploše, mimo plochu null', () => {
    const f = warpFunction({ ...t0, warp: startWarp(t0) });
    const uv = inverseWarp(f, { x: 10 + 30, y: 20 + 40 });
    close(uv!.u, 0.3, 4);
    close(uv!.v, 0.8, 4);
    expect(inverseWarp(f, { x: 0, y: 0 })).toBeNull();
  });
});

describe('předvolby deformace', () => {
  it('nulový ohyb nic nemění', () => {
    for (const { value } of WARP_STYLES) {
      const p = presetPoint(value, 0, 0.2, -0.3, 0.5);
      close(p.x, 0.2);
      close(p.y, -0.3);
    }
  });

  it('oblouk: střed zůstane, konce klesnou (b > 0)', () => {
    const c = presetPoint('arc', 0.5, 0, 0, 0.5);
    close(c.x, 0);
    close(c.y, 0);
    const end = presetPoint('arc', 0.5, 0.5, 0, 0.5);
    expect(end.y).toBeGreaterThan(0.1);
    expect(end.x).toBeLessThan(0.5);
  });

  it('svislá orientace prohodí osy', () => {
    const w: Warp = { style: 'arch', bend: 0.5, hDistort: 0, vDistort: 0, vertical: true };
    const p = presetWarpPoint(w, 0, 0, 1);
    close(p.x, -0.2);
    close(p.y, 0);
  });

  it('předvolba se vztahuje k rámečku (posun rámečku posune výsledek)', () => {
    const w: Warp = { style: 'flag', bend: 0.6, hDistort: 0, vDistort: 0, vertical: false };
    const a = warpFunction({ ...t0, warp: w })(0.25, 0.5);
    const b = warpFunction({ ...moveTransform(t0, 10, 5), warp: w })(0.25, 0.5);
    close(b.x - a.x, 10);
    close(b.y - a.y, 5);
  });
});

describe('vlastní síť se transformuje s rámečkem', () => {
  const t = { ...t0, warp: startWarp(t0) };

  it('posun, měřítko a otočení', () => {
    const m = moveTransform(t, 3, 4);
    close(m.warp!.mesh![0].x, t.warp.mesh![0].x + 3);
    const s = scaleTransform(t, { x: 10, y: 20 }, 2, 2);
    close(s.warp!.mesh![15].x, 210);
    close(s.warp!.mesh![15].y, 120);
    const r = rotateTransformTo(t, Math.PI);
    close(r.warp!.mesh![0].x, 110);
    close(r.warp!.mesh![0].y, 70);
  });

  it('zkreslení rámečku přenese síť homografií', () => {
    const d = dragDistort(t, { hx: 1, hy: 1 }, { x: 20, y: 10 }, 'distort', false);
    close(d.warp!.mesh![15].x, 130);
    close(d.warp!.mesh![15].y, 80);
    close(d.warp!.mesh![0].x, 10);
  });
});

describe('referenční bod', () => {
  it('otočení kolem referenčního bodu', () => {
    const t = { ...t0, ref: { x: 10, y: 20 } };
    const r = rotateTransformTo(t, Math.PI / 2);
    // Střed (60, 45) se otočí kolem (10, 20) o 90° → (−15, 70).
    close(r.cx, -15);
    close(r.cy, 70);
    expect(r.ref).toEqual({ x: 10, y: 20 });
    const d = dragRotate(t, { x: 20, y: 20 }, { x: 10, y: 30 }, false);
    close(d.angle, Math.PI / 2);
    close(d.cx, -15);
  });
});

describe('vykreslení deformace', () => {
  const src = {
    width: 4,
    height: 4,
    data: new Uint8ClampedArray(64).map((_, i) => (i % 4 === 3 ? 255 : i % 4 === 0 ? (i >> 2) * 10 : 0)),
  };
  const at = (img: { data: Uint8ClampedArray; width: number }, x: number, y: number) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

  it('identická síť vrátí stejné pixely s vyhlazeným okrajem kolem', () => {
    const f = warpFunction({ ...identityTransform(5, 7, 4, 4), warp: startWarp(identityTransform(5, 7, 4, 4)) });
    const { img, x, y } = warpRender(src, f, true);
    // Výsledek přesahuje o přesah okraje (~1,5 px).
    expect(x).toBeLessThanOrEqual(5);
    expect(y).toBeLessThanOrEqual(7);
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const got = at(img, i + 5 - x, j + 7 - y);
        const want = at(src, i, j);
        got.forEach((v, k) => expect(Math.abs(v - want[k])).toBeLessThanOrEqual(1));
      }
    }
    // Pixel vedle obsahu je průhledný (přesah jen do 1,5 px, vzorek mimo zdroj = průhledno).
    expect(at(img, 0, 0)[3]).toBe(0);
  });
});
