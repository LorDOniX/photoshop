import type { Editor } from '../../core/Editor';
import { PATH_OPS, type PathOp } from '../../core/paths/path';
import { checkbox, selectField, separator, textButton } from '../../ui/controls';
import { h } from '../../ui/dom';

/** Volby sdílené nástroji pera (jako ve Photoshopu platí pro celou skupinu). */
export const penSettings = {
  /** Operace nové podcesty s předchozími. */
  op: 'combine' as PathOp,
  /** Pero: klik na úsek přidá bod, klik na bod ho odebere. */
  autoAddDelete: true,
  /** Pero: náhled dalšího úseku za kurzorem. */
  rubberBand: false,
  /** Volné pero: tolerance proložení křivkou (px). */
  curveFit: 2,
};

/** Režim (zatím jen Cesta), Vytvořit výběr a operace s tvary. */
export function penModeOptions(editor: Editor): Node[] {
  const mode = selectField(null, [{ value: 'shape', label: 'Tvar' }, { value: 'path', label: 'Cesta' }, { value: 'pixels', label: 'Pixely' }], 'path');
  const select = mode instanceof HTMLSelectElement ? mode : mode.querySelector('select');
  select?.querySelectorAll('option').forEach((o) => {
    if (o.value !== 'path') o.disabled = true;
  });
  if (select) select.title = 'Režim nástroje (tvarové vrstvy a pixely zatím nejsou)';
  return [
    mode,
    h('span', { class: 'muted' }, 'Vytvořit:'),
    textButton('Výběr…', () => editor.actions.run('path.makeSelection'), 'Vytvořit výběr z aktivní cesty'),
    separator(),
    opSelect(penSettings.op, (v) => (penSettings.op = v), 'Operace nové podcesty s předchozími'),
  ];
}

export function opSelect(value: PathOp, onChange: (v: PathOp) => void, title: string): HTMLElement {
  const el = selectField(null, PATH_OPS, value, (v) => onChange(v as PathOp));
  el.title = title;
  return el;
}

export function autoAddOption(): Node {
  return checkbox('Automaticky přidat / odebrat', penSettings.autoAddDelete, (v) => (penSettings.autoAddDelete = v));
}
