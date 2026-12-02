import { BLEND_IF_CHANNELS, defaultBlending, KNOCKOUTS, normalizeBlending, type BlendingOptions, type Knockout } from '../core/blend';
import type { Editor } from '../core/Editor';
import { BLEND_MODES, PASS_THROUGH, type BlendMode, type LayerProps } from '../core/Layer';
import { BlendRangeSlider } from '../ui/blendRange';
import { showForm, type FormAccess, type FormField } from '../ui/dialogs';
import { h } from '../ui/dom';

type BlendProps = Pick<LayerProps, 'blendMode' | 'opacity' | 'fillOpacity' | 'blending'>;

const heading = (key: string, text: string): FormField => ({ kind: 'element', key, element: h('div', { class: 'dialog-heading' }, text) });

/**
 * Vrstva → Možnosti prolnutí: režim a krytí, krytí výplně, kanály R / G / B, vykrojení a Prolnout, pokud (šedá
 * nebo kanál; tato / podkladová vrstva, jezdce dělitelné s Alt). Změny se ukazují naživo, OK = jeden krok historie,
 * Zrušit vrátí původní stav.
 */
export async function editBlendingOptions(editor: Editor): Promise<void> {
  const doc = editor.doc;
  const layer = doc.activeLayer;
  if (!layer) return;
  const group = layer.isGroup;
  const before: BlendProps = { blendMode: layer.blendMode, opacity: layer.opacity, fillOpacity: layer.fillOpacity, blending: layer.blending };
  const blending: BlendingOptions = structuredClone(layer.blending ?? defaultBlending());
  let channel = 0;
  let form: FormAccess | null = null;

  const current = (f: FormAccess): BlendProps => {
    blending.channels = [!!f.get('r'), !!f.get('g'), !!f.get('b')];
    if (!group && !layer.adjustment) blending.knockout = f.get('knockout') as Knockout;
    return {
      blendMode: f.get('mode') as BlendMode,
      opacity: Number(f.get('opacity')) / 100,
      fillOpacity: group ? layer.fillOpacity : Number(f.get('fill')) / 100,
      blending: normalizeBlending(structuredClone(blending)),
    };
  };
  const preview = () => {
    if (form) doc.updateLayer(layer.id, current(form));
  };
  const self = new BlendRangeSlider('Tato vrstva:', (r) => {
    blending.blendIf[channel].self = r;
    preview();
  });
  const under = new BlendRangeSlider('Podkladová vrstva:', (r) => {
    blending.blendIf[channel].under = r;
    preview();
  });
  const showChannel = () => {
    self.set(blending.blendIf[channel].self);
    under.set(blending.blendIf[channel].under);
    self.setChannel(channel);
    under.setChannel(channel);
  };
  showChannel();

  const modes = [...(group ? [PASS_THROUGH] : []), ...BLEND_MODES].map((m) => ({ value: m.value, label: m.label }));
  const fields: FormField[] = [
    heading('h-general', 'Obecné prolnutí'),
    { kind: 'select', key: 'mode', label: 'Režim prolnutí', value: layer.blendMode, options: modes },
    { kind: 'number', key: 'opacity', label: 'Krytí', value: Math.round(layer.opacity * 100), min: 0, max: 100, unit: '%', slider: true },
    heading('h-advanced', 'Rozšířené prolnutí'),
    ...(group ? [] : [{ kind: 'number', key: 'fill', label: 'Krytí výplně', value: Math.round(layer.fillOpacity * 100), min: 0, max: 100, unit: '%', slider: true } as FormField]),
    { kind: 'checkbox', key: 'r', label: 'Kanál R', value: blending.channels[0] },
    { kind: 'checkbox', key: 'g', label: 'Kanál G', value: blending.channels[1] },
    { kind: 'checkbox', key: 'b', label: 'Kanál B', value: blending.channels[2] },
    ...(group || layer.adjustment ? [] : [{ kind: 'select', key: 'knockout', label: 'Vykrojení', value: blending.knockout, options: [...KNOCKOUTS] } as FormField]),
    heading('h-blendif', 'Prolnout, pokud'),
    { kind: 'select', key: 'channel', label: 'Kanál', value: '0', options: BLEND_IF_CHANNELS.map((label, i) => ({ value: String(i), label })) },
    { kind: 'element', key: 'self', element: self.element },
    { kind: 'element', key: 'under', element: under.element },
    { kind: 'note', key: 'hint', label: 'Alt + tažení rozdělí jezdec (postupné prolnutí), dvojklik vrátí celý rozsah.' },
  ];
  const v = await showForm(`Možnosti prolnutí – ${layer.name}`, fields, (key, f) => {
    form = f;
    if (key === 'channel') {
      channel = Number(f.get('channel'));
      showChannel();
      return;
    }
    if (key) preview();
  });
  if (!v || !form) {
    doc.updateLayer(layer.id, before);
    return;
  }
  const after = current(form);
  doc.updateLayer(layer.id, before);
  const changed = (Object.keys(after) as (keyof BlendProps)[]).some((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k]));
  if (changed) editor.setLayerProps(layer.id, after, 'Možnosti prolnutí');
}
