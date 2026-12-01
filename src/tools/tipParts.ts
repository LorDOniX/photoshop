import type { Editor } from '../core/Editor';
import { drawTipThumb } from '../core/paint/brushDraw';
import { getTipShape } from '../core/paint/brushTip';
import { SliderField } from '../ui/controls';
import { h } from '../ui/dom';

/*
 * Sdílené prvky nástrojů se špičkou z panelu Štětec (štětec, guma, tužka, razítka, retušovací štětce).
 */

/**
 * Náhled špičky (klik otevře panel Štětec) a posuvník *Tvrdost* pro lištu voleb. Drží se v souladu s panelem;
 * `dispose` odhlásí posluchače.
 */
export function tipOptions(editor: Editor): { elements: HTMLElement[]; dispose: () => void } {
  const thumb = h('canvas', { class: 'brush-tip-thumb', width: 26, height: 26 });
  const button = h('button', { class: 'brush-tip-btn', type: 'button', title: 'Tvar a dynamika štětce (F5)', onClick: () => editor.actions.run('window.brush') }, thumb);
  const hardness = new SliderField({
    label: 'Tvrdost:',
    value: Math.round(editor.brushTip.hardness * 100),
    min: 0,
    max: 100,
    unit: '%',
    onInput: (v) => editor.updateBrushTip({ hardness: v / 100 }),
  });
  const sync = () => {
    drawTipThumb(thumb, editor.brushTip, '#ddd');
    hardness.setValue(Math.round(editor.brushTip.hardness * 100));
  };
  sync();
  return { elements: [button, hardness.element], dispose: editor.on('brushTip', sync) };
}

/**
 * Obrys špičky kolem kurzoru (souřadnice obrazovky, `r` = poloměr na obrazovce): elipsa podle úhlu a kulatosti,
 * tvar z obrázku jako obdélník jeho poměru stran. S úhlem podle směru tahu se kreslí neotočený.
 */
export function drawTipOutline(ctx: CanvasRenderingContext2D, editor: Editor, x: number, y: number, r: number): void {
  const tip = editor.brushTip;
  const shape = tip.shape ? getTipShape(tip.shape) : undefined;
  const rotation = tip.angleFollow ? 0 : (-tip.angle * Math.PI) / 180;
  const outline = (grow: number) => {
    ctx.beginPath();
    if (shape) {
      const k = r / Math.max(shape.width, shape.height);
      const w = shape.width * k + grow;
      const hh = shape.height * k * tip.roundness + grow;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.rect(-w, -hh, w * 2, hh * 2);
      ctx.restore();
    } else {
      ctx.ellipse(x, y, r + grow, Math.max(1, r * tip.roundness) + grow, rotation, 0, Math.PI * 2);
    }
    ctx.stroke();
  };
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(0,0,0,0.8)';
  outline(0);
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  outline(1);
  ctx.restore();
}
