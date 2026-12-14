import { createCanvas, get2d } from '../canvas';
import { luminance } from '../mask';
import type { Editor } from '../Editor';
import { createId } from '../id';
import { DabStroke } from '../paint/dabStroke';
import type { SelectionMode } from '../selection/SelectionMask';
import { maskToSubpaths } from './fit';
import { flattenSubpath, WORK_PATH_NAME, type VectorPath } from './path';
import { pathToCanvas, pathToSelection } from './raster';

/*
 * Operace panelu Cesty, které pracují s pixely nebo výběrem: Vytvořit výběr, Vytvořit pracovní cestu, Vyplnit
 * a Obtáhnout cestu. Každá je jeden krok historie.
 */

export interface MakeSelectionOptions {
  feather: number;
  antiAlias: boolean;
  mode: SelectionMode;
}

/** Cesta → výběr (s prolnutím a operací s aktuálním výběrem). */
export function makeSelectionFromPath(editor: Editor, path: VectorPath, o: MakeSelectionOptions): boolean {
  const { doc } = editor;
  const shape = pathToSelection(path.subpaths, doc.width, doc.height, o.antiAlias).feather(o.feather);
  if (shape.isEmpty() && o.mode !== 'intersect' && o.mode !== 'replace') return false;
  const current = doc.selection;
  editor.setSelection(!current || o.mode === 'replace' ? shape : current.combine(shape, o.mode), 'Vytvořit výběr');
  return true;
}

/** Výběr → nová pracovní cesta (nahradí dosavadní pracovní) s tolerancí proložení v px. */
export function workPathFromSelection(editor: Editor, tolerance: number): boolean {
  const { doc } = editor;
  const sel = doc.selection;
  if (!sel) return false;
  const subpaths = maskToSubpaths(sel.data, sel.width, sel.height, Math.max(0.5, Math.min(10, tolerance)));
  if (!subpaths.length) return false;
  const work: VectorPath = { id: createId(), name: WORK_PATH_NAME, kind: 'work', subpaths };
  editor.pathSelection.clear();
  editor.setPaths([...doc.paths.filter((p) => p.kind !== 'work'), work], 'Vytvořit pracovní cestu', work.id);
  return true;
}

export interface FillPathOptions {
  color: string;
  /** 0..1 */
  opacity: number;
  feather: number;
  antiAlias: boolean;
}

/** Plocha cesty (alfa) s prolnutím. */
function pathCoverage(editor: Editor, path: VectorPath, feather: number, antiAlias: boolean): HTMLCanvasElement {
  const { width, height } = editor.doc;
  if (feather <= 0) return pathToCanvas(path.subpaths, width, height, antiAlias);
  const mask = pathToSelection(path.subpaths, width, height, antiAlias).feather(feather);
  const canvas = createCanvas(width, height);
  const ctx = get2d(canvas);
  const img = ctx.createImageData(width, height);
  for (let p = 0, i = 0; p < mask.data.length; p++, i += 4) {
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
    img.data[i + 3] = mask.data[p];
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Vyplní plochu cesty barvou do aktivní vrstvy (do masky / kanálu jasem barvy). */
export function fillPath(editor: Editor, path: VectorPath, o: FillPathOptions): boolean {
  const t = editor.paintTarget();
  if (!t) return false;
  const cover = pathCoverage(editor, path, o.feather, o.antiAlias);
  const { layer } = t;
  const label = 'Vyplnit cestu';
  if (t.kind === 'mask') {
    // Maska = alfa: v ploše nahradí hodnotu jasem barvy (odečíst pokrytí, přičíst jas × pokrytí).
    const level = luminance(o.color);
    const cmd = editor.paintLayer(
      layer,
      { x: 0, y: 0, width: t.canvas.width, height: t.canvas.height },
      label,
      (ctx) => {
        ctx.globalAlpha = o.opacity;
        ctx.globalCompositeOperation = 'destination-out';
        ctx.drawImage(cover, -layer.x, -layer.y);
        ctx.globalAlpha = o.opacity * level;
        ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(cover, -layer.x, -layer.y);
      },
      'mask',
    );
    if (cmd) editor.history.push(cmd);
    return !!cmd;
  }
  const colored = createCanvas(cover.width, cover.height);
  const c = get2d(colored);
  c.drawImage(cover, 0, 0);
  c.globalCompositeOperation = 'source-in';
  c.fillStyle = o.color;
  c.fillRect(0, 0, colored.width, colored.height);
  const cmd = editor.paintLayer(layer, { x: 0, y: 0, width: layer.width, height: layer.height }, label, (ctx) => {
    ctx.globalAlpha = o.opacity;
    ctx.drawImage(colored, -layer.x, -layer.y);
  });
  if (cmd) editor.history.push(cmd);
  return !!cmd;
}

export interface StrokePathOptions {
  tool: 'brush' | 'pencil' | 'eraser';
  /** Simulovat tlak – stopa se na koncích zužuje. */
  pressure: boolean;
}

/** Obtáhne cestu aktuálním štětcem (tvar a dynamika z panelu Štětec, velikost a krytí z lišty). */
export function strokePath(editor: Editor, path: VectorPath, o: StrokePathOptions): boolean {
  const t = editor.paintTarget();
  if (!t) return false;
  const { width, height } = editor.doc;
  const { brushSize, brushOpacity, color } = editor.settings;
  const tip = o.tool === 'pencil' ? { ...editor.brushTip, hardness: 1 } : { ...editor.brushTip };
  const stroke = new DabStroke(width, height, {
    tip,
    size: brushSize,
    color: t.kind === 'mask' || o.tool === 'eraser' ? '#ffffff' : color,
    flow: 1,
    pressureSize: o.pressure,
    pressureOpacity: false,
    pencil: o.tool === 'pencil',
  });
  let any = false;
  for (const sub of path.subpaths) {
    const pts = flattenSubpath(sub, 1);
    if (!pts.length) continue;
    if (sub.closed) pts.push(pts[0]);
    // Délky podél tahu pro simulovaný tlak (sinus: 0 na koncích, 1 uprostřed).
    const acc = [0];
    for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    const total = acc[acc.length - 1] || 1;
    const pressure = (i: number) => (o.pressure && !sub.closed ? Math.max(0.05, Math.sin((Math.PI * acc[i]) / total)) : 1);
    if (pts.length === 1) {
      stroke.dab({ ...pts[0], pressure: 1 });
      any = true;
      continue;
    }
    for (let i = 1; i < pts.length; i++) {
      if (stroke.segment({ ...pts[i - 1], pressure: pressure(i - 1) }, { ...pts[i], pressure: pressure(i) })) any = true;
    }
  }
  if (!any) return false;
  stroke.update({ x: 0, y: 0, width, height });
  const { layer } = t;
  const target = t.kind === 'mask' ? 'mask' : 'pixels';
  const cmd = editor.paintLayer(
    layer,
    { x: 0, y: 0, width: t.canvas.width, height: t.canvas.height },
    'Obtáhnout cestu',
    (ctx) => {
      ctx.globalAlpha = brushOpacity;
      if (o.tool === 'eraser') ctx.globalCompositeOperation = 'destination-out';
      else if (t.kind === 'mask') {
        // Do masky kreslí štětec jasem barvy popředí (bílá odkrývá, černá skrývá).
        const level = luminance(color);
        ctx.globalCompositeOperation = 'destination-out';
        ctx.drawImage(stroke.output, -layer.x, -layer.y);
        ctx.globalAlpha = brushOpacity * level;
        ctx.globalCompositeOperation = 'lighter';
      }
      ctx.drawImage(stroke.output, -layer.x, -layer.y);
    },
    target,
  );
  if (cmd) editor.history.push(cmd);
  return !!cmd;
}
