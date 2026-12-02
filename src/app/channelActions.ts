import { get2d } from '../core/canvas';
import {
  AlphaChannel,
  canvasFromValues,
  channelValues,
  COLOR_CHANNELS,
  colorChannelValues,
  combineValues,
  DEFAULT_CHANNEL_OPTIONS,
  nextChannelName,
  selectionFromChannel,
  type ChannelOp,
  type ChannelOptions,
} from '../core/channels';
import type { Action } from '../core/actions';
import { AddChannelCommand, ChannelPropsCommand, RemoveChannelCommand, type ChannelProps } from '../core/commands/channelCommands';
import { MacroCommand } from '../core/commands/layerCommands';
import { SetSelectionCommand } from '../core/commands/selectionCommands';
import type { Editor } from '../core/Editor';
import { layerAlphaMask, rasterizeMask } from '../core/selection/raster';
import { SelectionMask, type SelectionMode } from '../core/selection/SelectionMask';
import { flattenDocument } from '../render/composite';
import { showForm } from '../ui/dialogs';
import { loadPreferences, savePreferences } from './preferences';

/*
 * Operace s alfa kanály a rychlou maskou (panel Kanály, menu Výběr). Kanál = core/channels.ts AlphaChannel.
 * Zdroj výběru / kanálu: alfa kanál (id), barevný kanál 'r' | 'g' | 'b', jas 'rgb', průhlednost nebo maska aktivní vrstvy.
 */

export type ChannelSource = string;
const COLOR_SOURCES = ['r', 'g', 'b', 'rgb'];

/** Hodnoty 0..255 přes celý dokument pro zdroj (null = zdroj neexistuje). */
export function sourceValues(editor: Editor, source: ChannelSource): Uint8ClampedArray | null {
  const doc = editor.doc;
  const { width, height } = doc;
  const color = COLOR_SOURCES.indexOf(source);
  if (color >= 0) return colorChannelValues(get2d(flattenDocument(doc)).getImageData(0, 0, width, height).data, color);
  if (source === 'transparency') {
    const l = doc.activeLayer;
    return l && !l.isGroup ? layerAlphaMask(doc, l).data : null;
  }
  if (source === 'mask') {
    const l = doc.activeLayer;
    return l?.mask ? rasterizeMask(width, height, (ctx) => ctx.drawImage(l.mask!, l.x, l.y)).data : null;
  }
  const ch = doc.getChannel(source);
  if (!ch) return null;
  return selectionFromChannel(ch, width, height).data;
}

/** Výběr ze zdroje (Ctrl+klik v panelu Kanály, Načíst výběr) v daném režimu. */
export function loadSelection(editor: Editor, source: ChannelSource, mode: SelectionMode = 'replace', invert = false): void {
  const v = sourceValues(editor, source);
  if (!v) return;
  const { width, height } = editor.doc;
  let shape = new SelectionMask(width, height, v);
  if (invert) shape = shape.invert();
  const current = editor.doc.selection;
  editor.setSelection(!current || mode === 'replace' ? shape : current.combine(shape, mode), 'Načíst výběr');
}

/** Pozice nového kanálu – nad rychlou maskou (ta je vždy poslední). */
const insertIndex = (editor: Editor) => {
  const i = editor.doc.channels.findIndex((c) => c.quick);
  return i < 0 ? editor.doc.channels.length : i;
};

function addChannel(editor: Editor, channel: AlphaChannel, label: string, select = true): void {
  editor.execute(new AddChannelCommand(editor.doc, channel, insertIndex(editor), label));
  if (select) editor.setChannelTarget(channel.id);
}

/** Nový (černý) alfa kanál, rovnou cíl úprav. */
export function newChannel(editor: Editor, name = nextChannelName(editor.doc.channels)): void {
  const { width, height } = editor.doc;
  addChannel(editor, new AlphaChannel(width, height, { name }), 'Nový kanál');
}

/** Duplikát alfa kanálu, nebo nový kanál ze šedi barevného kanálu (`r` / `g` / `b`). */
export function duplicateChannel(editor: Editor, source: ChannelSource): void {
  const doc = editor.doc;
  const { width, height } = doc;
  const color = COLOR_SOURCES.indexOf(source);
  const ch = doc.getChannel(source);
  const v = color >= 0 && color < 3 ? sourceValues(editor, source) : ch ? channelValues(ch, width, height) : null;
  if (!v) return;
  const name = `${ch ? ch.name : COLOR_CHANNELS[color].name} kopie`;
  const copy = new AlphaChannel(width, height, { name, ...(ch && !ch.quick ? ch.options : {}), selectedAreas: false }, canvasFromValues(v, width, height));
  addChannel(editor, copy, 'Duplikovat kanál');
}

export function deleteChannel(editor: Editor, id: string): void {
  const ch = editor.doc.getChannel(id);
  if (!ch) return;
  editor.execute(new RemoveChannelCommand(editor.doc, id, ch.quick ? 'Smazat rychlou masku' : 'Smazat kanál'));
}

/** Uloží výběr do nového kanálu (`target` = null) nebo zkombinuje s existujícím. */
export function saveSelection(editor: Editor, target: string | null, op: ChannelOp = 'replace', name?: string): void {
  const doc = editor.doc;
  const sel = doc.selection;
  if (!sel) return;
  const { width, height } = doc;
  const ch = target ? doc.getChannel(target) : null;
  if (!ch) {
    const channel = new AlphaChannel(width, height, { name: name?.trim() || nextChannelName(doc.channels) }, canvasFromValues(sel.data, width, height));
    editor.execute(new AddChannelCommand(doc, channel, insertIndex(editor), 'Uložit výběr'));
    return;
  }
  const values = combineValues(channelValues(ch, width, height), sel.data, op);
  const cmd = editor.paintLayer(
    ch,
    { x: -ch.x, y: -ch.y, width, height },
    'Uložit výběr',
    (ctx) => {
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      ctx.drawImage(canvasFromValues(values, width, height), -ch.x, -ch.y);
    },
    'mask',
  );
  if (cmd) editor.history.push(cmd);
}

// ---- rychlá maska ----

export function quickMaskOptions(): ChannelOptions {
  return { ...DEFAULT_CHANNEL_OPTIONS, ...loadPreferences().quickMask };
}

/**
 * Režim rychlé masky (Q): výběr → dočasný kanál „Rychlá maska“ (překryv barvou na nevybraných místech), který se
 * upravuje nástroji a filtry; opětovné Q z něj udělá výběr. Obojí je krok historie.
 */
export function toggleQuickMask(editor: Editor): void {
  const doc = editor.doc;
  const { width, height } = doc;
  const quick = doc.quickMask;
  if (quick) {
    const sel = selectionFromChannel(quick, width, height);
    editor.execute(
      new MacroCommand('Ukončit rychlou masku', [
        new SetSelectionCommand(doc, doc.selection, sel.isEmpty() ? null : sel, 'Ukončit rychlou masku'),
        new RemoveChannelCommand(doc, quick.id, 'Ukončit rychlou masku'),
      ]),
    );
    return;
  }
  const o = quickMaskOptions();
  const sel = doc.selection;
  // Bez výběru je kanál bílý (žádný překryv); barva vždy označuje černou v kanálu.
  const values = sel ? (o.selectedAreas ? sel.data.map((a) => 255 - a) : sel.data) : new Uint8ClampedArray(width * height).fill(255);
  const channel = new AlphaChannel(width, height, { name: 'Rychlá maska', quick: true, visible: true, ...o }, canvasFromValues(values, width, height));
  editor.execute(
    new MacroCommand('Režim rychlé masky', [
      new AddChannelCommand(doc, channel, doc.channels.length, 'Režim rychlé masky'),
      new SetSelectionCommand(doc, sel, null, 'Režim rychlé masky'),
    ]),
  );
}

// ---- dialogy ----

/** Možnosti kanálu (název, barva a krytí překryvu); u rychlé masky i co barva označuje – uloží se jako výchozí. */
export async function editChannelOptions(editor: Editor, id: string): Promise<void> {
  const ch = editor.doc.getChannel(id);
  if (!ch) return;
  const v = await showForm(ch.quick ? 'Možnosti rychlé masky' : 'Možnosti kanálu', [
    ...(ch.quick ? [] : [{ kind: 'text' as const, key: 'name', label: 'Název', value: ch.name, required: true }]),
    ...(ch.quick
      ? [
          {
            kind: 'select' as const,
            key: 'areas',
            label: 'Barva označuje',
            value: ch.selectedAreas ? 'selected' : 'masked',
            options: [
              { value: 'masked', label: 'Maskované oblasti' },
              { value: 'selected', label: 'Vybrané oblasti' },
            ],
          },
        ]
      : []),
    { kind: 'color', key: 'color', label: 'Barva', value: ch.overlayColor },
    { kind: 'number', key: 'opacity', label: 'Krytí', value: Math.round(ch.overlayOpacity * 100), min: 0, max: 100, unit: '%' },
  ]);
  if (!v) return;
  const after: ChannelProps = { overlayColor: String(v.color), overlayOpacity: Math.max(0, Math.min(100, Number(v.opacity))) / 100 };
  if (!ch.quick) after.name = String(v.name).trim() || ch.name;
  const cmds = [];
  if (ch.quick) {
    const selectedAreas = v.areas === 'selected';
    savePreferences({ quickMask: { overlayColor: after.overlayColor!, overlayOpacity: after.overlayOpacity!, selectedAreas } });
    // Změna významu barvy obrátí data kanálu (výběr zůstane stejný, barva přejde na druhou stranu).
    if (selectedAreas !== ch.selectedAreas) {
      after.selectedAreas = selectedAreas;
      const { width, height } = editor.doc;
      const values = channelValues(ch, width, height).map((a) => 255 - a);
      const paint = editor.paintLayer(ch, { x: -ch.x, y: -ch.y, width, height }, 'Možnosti rychlé masky', (ctx) => {
        ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.drawImage(canvasFromValues(values, width, height), -ch.x, -ch.y);
      }, 'mask');
      if (paint) cmds.push(paint);
    }
  }
  const before: ChannelProps = Object.fromEntries(Object.keys(after).map((k) => [k, ch[k as keyof ChannelProps]]));
  if (cmds.length || JSON.stringify(before) !== JSON.stringify(after)) {
    const props = new ChannelPropsCommand(editor.doc, id, before, after, ch.quick ? 'Možnosti rychlé masky' : 'Možnosti kanálu');
    props.do();
    editor.history.push(cmds.length ? new MacroCommand(props.label, [...cmds, props]) : props);
  }
}

/** Zdroje pro Načíst výběr: alfa kanály, průhlednost a maska aktivní vrstvy. */
function loadSources(editor: Editor): Array<{ value: string; label: string }> {
  const doc = editor.doc;
  const l = doc.activeLayer;
  return [
    ...doc.channels.filter((c) => !c.quick).map((c) => ({ value: c.id, label: c.name })),
    ...(l && !l.isGroup ? [{ value: 'transparency', label: `${l.name} – průhlednost` }] : []),
    ...(l?.mask ? [{ value: 'mask', label: `${l.name} – maska` }] : []),
  ];
}

const SELECTION_OPS: Array<{ value: SelectionMode; label: string }> = [
  { value: 'replace', label: 'Nový výběr' },
  { value: 'add', label: 'Přidat k výběru' },
  { value: 'subtract', label: 'Odečíst od výběru' },
  { value: 'intersect', label: 'Průnik s výběrem' },
];

const CHANNEL_OPS: Array<{ value: ChannelOp; label: string }> = [
  { value: 'replace', label: 'Nahradit kanál' },
  { value: 'add', label: 'Přidat ke kanálu' },
  { value: 'subtract', label: 'Odečíst od kanálu' },
  { value: 'intersect', label: 'Průnik s kanálem' },
];

/** Výběr → Načíst výběr…: zdroj, invertovat a operace s aktuálním výběrem. */
export async function loadSelectionDialog(editor: Editor): Promise<void> {
  const sources = loadSources(editor);
  if (!sources.length) return;
  const hasSel = !!editor.doc.selection;
  const v = await showForm('Načíst výběr', [
    { kind: 'select', key: 'source', label: 'Kanál', value: sources[0].value, options: sources },
    { kind: 'checkbox', key: 'invert', label: 'Invertovat', value: false },
    ...(hasSel ? [{ kind: 'select' as const, key: 'op', label: 'Operace', value: 'replace', options: SELECTION_OPS }] : []),
  ]);
  if (v) loadSelection(editor, String(v.source), (v.op as SelectionMode) ?? 'replace', !!v.invert);
}

/** Výběr → Uložit výběr…: nový kanál (s názvem) nebo existující kanál s operací. */
export async function saveSelectionDialog(editor: Editor): Promise<void> {
  if (!editor.doc.selection) return;
  const channels = editor.doc.channels.filter((c) => !c.quick);
  const v = await showForm(
    'Uložit výběr',
    [
      { kind: 'select', key: 'target', label: 'Kanál', value: '', options: [{ value: '', label: 'Nový' }, ...channels.map((c) => ({ value: c.id, label: c.name }))] },
      { kind: 'text', key: 'name', label: 'Název', value: nextChannelName(editor.doc.channels) },
      { kind: 'select', key: 'op', label: 'Operace', value: 'replace', options: CHANNEL_OPS },
    ],
    (key, form) => {
      if (key && key !== 'target') return;
      // Název jen u nového kanálu, operace jen u existujícího.
      const isNew = !form.get('target');
      const dialog = document.querySelector('dialog[open] form');
      dialog?.querySelectorAll('label').forEach((row) => {
        const input = row.querySelector('input[type="text"]');
        const select = row.querySelectorAll('select');
        if (input) row.style.display = isNew ? '' : 'none';
        if (select.length && row.textContent?.startsWith('Operace')) row.style.display = isNew ? 'none' : '';
      });
    },
  );
  if (!v) return;
  saveSelection(editor, String(v.target) || null, v.op as ChannelOp, String(v.name));
}

// ---- akce ----

/** Kanál, ke kterému se vztahují příkazy panelu (upravovaný alfa kanál, jinak jediný zobrazený barevný). */
export function currentChannel(editor: Editor): ChannelSource | null {
  const t = editor.targetChannel;
  if (t) return t.id;
  const shown = editor.channelView.colors.flatMap((c, i) => (c ? [i] : []));
  return shown.length === 1 ? COLOR_SOURCES[shown[0]] : null;
}

export function channelActions(editor: Editor): Action[] {
  const current = () => currentChannel(editor);
  const target = () => editor.targetChannel;
  return [
    { id: 'channel.new', label: 'Nový kanál', run: () => newChannel(editor) },
    { id: 'channel.duplicate', label: 'Duplikovat kanál', run: () => duplicateChannel(editor, current()!), isEnabled: () => current() !== null },
    { id: 'channel.delete', label: 'Smazat kanál', run: () => deleteChannel(editor, target()!.id), isEnabled: () => !!target() },
    { id: 'channel.options', label: 'Možnosti kanálu…', run: () => void editChannelOptions(editor, target()!.id), isEnabled: () => !!target() },
    {
      id: 'channel.loadSelection',
      label: 'Načíst kanál jako výběr',
      run: () => loadSelection(editor, current() ?? 'rgb'),
    },
    { id: 'channel.saveSelection', label: 'Uložit výběr jako kanál', run: () => saveSelection(editor, null), isEnabled: () => !!editor.doc.selection },
    { id: 'select.load', label: 'Načíst výběr…', run: () => void loadSelectionDialog(editor), isEnabled: () => loadSources(editor).length > 0 },
    { id: 'select.save', label: 'Uložit výběr…', run: () => void saveSelectionDialog(editor), isEnabled: () => !!editor.doc.selection },
    {
      id: 'select.quickMask',
      label: 'Režim rychlé masky',
      shortcuts: ['Q'],
      run: () => toggleQuickMask(editor),
      isChecked: () => !!editor.doc.quickMask,
    },
    {
      id: 'select.quickMaskOptions',
      label: 'Možnosti rychlé masky…',
      run: async () => {
        const q = editor.doc.quickMask;
        if (q) return editChannelOptions(editor, q.id);
        // Bez rychlé masky se jen nastaví výchozí volby.
        const o = quickMaskOptions();
        const v = await showForm('Možnosti rychlé masky', [
          {
            kind: 'select',
            key: 'areas',
            label: 'Barva označuje',
            value: o.selectedAreas ? 'selected' : 'masked',
            options: [
              { value: 'masked', label: 'Maskované oblasti' },
              { value: 'selected', label: 'Vybrané oblasti' },
            ],
          },
          { kind: 'color', key: 'color', label: 'Barva', value: o.overlayColor },
          { kind: 'number', key: 'opacity', label: 'Krytí', value: Math.round(o.overlayOpacity * 100), min: 0, max: 100, unit: '%' },
        ]);
        if (v) savePreferences({ quickMask: { overlayColor: String(v.color), overlayOpacity: Number(v.opacity) / 100, selectedAreas: v.areas === 'selected' } });
      },
    },
  ];
}
