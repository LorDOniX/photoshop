import type { Editor } from '../core/Editor';
import { createId } from '../core/id';
import { MAX_TIP_SIZE, registerTipShape, tipShapeFromImage } from '../core/paint/brushTip';
import { registerBrushPreset } from '../core/paint/brushPresets';
import { addUserBrushPreset, addUserTipShape } from '../io/library';
import { showForm, showMessage } from '../ui/dialogs';

let counter = 1;

/**
 * Úpravy → Definovat štětec…: sloučený obraz ve výběru (bez výběru celé plátno) se převede na tvar špičky
 * – tmavé pixely kreslí, bílé a průhledné ne – a uloží do knihovny. Štětec ho hned použije s velikostí tvaru.
 */
export async function defineBrush(editor: Editor): Promise<void> {
  const image = editor.patternSource();
  const shape = image ? tipShapeFromImage(`user:${createId()}`, 'Štětec', image) : null;
  if (!shape) {
    await showMessage('Definovat štětec', ['Ve výběru nejsou žádné tmavé pixely – štětec kreslí tmavou částí obrazu (bílá je průhledná).']);
    return;
  }
  const notes = [`Tvar ${shape.width} × ${shape.height} px ze sloučeného obrazu ve výběru (tmavé = kreslí).`];
  if (image && Math.max(image.width, image.height) > MAX_TIP_SIZE && Math.max(shape.width, shape.height) === MAX_TIP_SIZE) {
    notes.push(`Delší strana je zmenšená na ${MAX_TIP_SIZE} px.`);
  }
  const v = await showForm('Definovat štětec', [
    ...notes.map((label, i) => ({ kind: 'note' as const, key: `note${i}`, label })),
    { kind: 'text', key: 'name', label: 'Název', value: `Štětec ${counter}`, required: true },
  ]);
  if (!v) return;
  counter++;
  shape.name = String(v.name).trim() || 'Štětec';
  try {
    addUserTipShape(shape);
  } catch (e) {
    registerTipShape(shape);
    await showMessage('Definovat štětec', [(e as Error).message, 'Tvar půjde použít do zavření stránky.']);
  }
  editor.updateBrushTip({ shape: shape.id });
  editor.updateSettings({ brushSize: Math.max(1, Math.min(500, Math.max(shape.width, shape.height))) });
}

let presetCounter = 1;

/** Nová předvolba štětce: aktuální velikost, tvar a dynamika pod zadaným názvem (panel Štětec). */
export async function newBrushPreset(editor: Editor): Promise<void> {
  const v = await showForm('Nová předvolba štětce', [
    { kind: 'note', key: 'info', label: `Uloží velikost (${editor.settings.brushSize} px), tvar a dynamiku štětce.` },
    { kind: 'text', key: 'name', label: 'Název', value: `Předvolba ${presetCounter}`, required: true },
  ]);
  if (!v) return;
  presetCounter++;
  const preset = { id: `user:${createId()}`, name: String(v.name).trim() || 'Předvolba', size: editor.settings.brushSize, tip: { ...editor.brushTip } };
  try {
    addUserBrushPreset(preset);
  } catch (e) {
    registerBrushPreset(preset);
    await showMessage('Nová předvolba štětce', [(e as Error).message, 'Předvolba půjde použít do zavření stránky.']);
  }
}
