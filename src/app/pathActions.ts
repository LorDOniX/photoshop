import type { Action } from '../core/actions';
import type { Editor } from '../core/Editor';
import { createId } from '../core/id';
import { nextPathName, type VectorPath } from '../core/paths/path';
import { fillPath, makeSelectionFromPath, strokePath, workPathFromSelection, type StrokePathOptions } from '../core/paths/pathOps';
import type { SelectionMode } from '../core/selection/SelectionMask';
import { showForm } from '../ui/dialogs';

/*
 * Akce panelu Cesty (menu panelu, patička, klávesy). Pracují s aktivní cestou; každá změna cest je krok historie.
 */

/** Poslední volby dialogů (v rámci relace, jako Photoshop). */
const last = {
  feather: 0,
  antiAlias: true,
  tolerance: 2,
  fillContent: 'fg',
  fillColor: '#000000',
  fillOpacity: 100,
  fillFeather: 0,
  strokeTool: 'brush' as StrokePathOptions['tool'],
  strokePressure: false,
};

const SELECTION_MODES: Array<{ value: SelectionMode; label: string }> = [
  { value: 'replace', label: 'Nový výběr' },
  { value: 'add', label: 'Přidat do výběru' },
  { value: 'subtract', label: 'Odečíst od výběru' },
  { value: 'intersect', label: 'Průnik s výběrem' },
];

const hasPoints = (p: VectorPath | null): p is VectorPath => !!p && p.subpaths.some((s) => s.points.length > 0);

/** Nová prázdná uložená cesta (aktivní). */
export function newPath(editor: Editor, name = nextPathName(editor.doc.paths)): void {
  const path: VectorPath = { id: createId(), name, kind: 'saved', subpaths: [] };
  editor.pathSelection.clear();
  editor.setPaths([...editor.doc.paths, path], 'Nová cesta', path.id);
}

/** Uloží pracovní cestu pod jménem (z pracovní se stane uložená). */
export async function savePath(editor: Editor, id: string): Promise<void> {
  const path = editor.doc.paths.find((p) => p.id === id);
  if (!path || path.kind !== 'work') return;
  const v = await showForm('Uložit cestu', [{ kind: 'text', key: 'name', label: 'Název', value: nextPathName(editor.doc.paths), required: true }]);
  if (!v) return;
  renamePath(editor, id, String(v.name).trim() || nextPathName(editor.doc.paths), 'Uložit cestu');
}

/** Přejmenování (pracovní cesta se tím uloží). */
export function renamePath(editor: Editor, id: string, name: string, label = 'Přejmenovat cestu'): void {
  editor.setPaths(
    editor.doc.paths.map((p) => (p.id === id ? { ...p, name, kind: 'saved' as const } : p)),
    label,
  );
}

export function duplicatePath(editor: Editor, id: string): void {
  const { paths } = editor.doc;
  const i = paths.findIndex((p) => p.id === id);
  if (i < 0) return;
  const src = paths[i];
  const copy: VectorPath = { ...src, id: createId(), kind: 'saved', name: src.kind === 'work' ? nextPathName(paths) : `${src.name} kopie` };
  editor.setPaths([...paths.slice(0, i + 1), copy, ...paths.slice(i + 1)], 'Duplikovat cestu', copy.id);
}

export function deletePath(editor: Editor, id: string): void {
  const { paths, activePathId } = editor.doc;
  if (!paths.some((p) => p.id === id)) return;
  editor.pathSelection.clear();
  editor.setPaths(
    paths.filter((p) => p.id !== id),
    'Smazat cestu',
    activePathId === id ? null : activePathId,
  );
}

/** Vytvořit výběr z cesty – s dialogem (prolnutí, vyhlazení, operace) nebo hned s posledními volbami. */
export async function makeSelection(editor: Editor, path: VectorPath, dialog: boolean, mode: SelectionMode = 'replace'): Promise<void> {
  if (dialog) {
    const hasSel = !!editor.doc.selection;
    const v = await showForm('Vytvořit výběr', [
      { kind: 'number', key: 'feather', label: 'Poloměr prolnutí', value: last.feather, min: 0, max: 250, step: 0.5, unit: 'px' },
      { kind: 'checkbox', key: 'antiAlias', label: 'Vyhlazení', value: last.antiAlias },
      { kind: 'select', key: 'mode', label: 'Operace', value: hasSel ? mode : 'replace', options: hasSel ? SELECTION_MODES : SELECTION_MODES.slice(0, 1) },
    ]);
    if (!v) return;
    last.feather = Math.max(0, Number(v.feather) || 0);
    last.antiAlias = !!v.antiAlias;
    mode = v.mode as SelectionMode;
  }
  makeSelectionFromPath(editor, path, { feather: last.feather, antiAlias: last.antiAlias, mode });
}

export async function workPathDialog(editor: Editor): Promise<void> {
  const v = await showForm('Vytvořit pracovní cestu', [
    { kind: 'number', key: 'tolerance', label: 'Tolerance', value: last.tolerance, min: 0.5, max: 10, step: 0.5, unit: 'px' },
  ]);
  if (!v) return;
  last.tolerance = Math.min(10, Math.max(0.5, Number(v.tolerance) || 2));
  workPathFromSelection(editor, last.tolerance);
}

export async function fillPathDialog(editor: Editor, path: VectorPath, dialog = true): Promise<void> {
  if (dialog) {
    const v = await showForm(
      'Vyplnit cestu',
      [
        {
          kind: 'select',
          key: 'content',
          label: 'Obsah',
          value: last.fillContent,
          options: [
            { value: 'fg', label: 'Barva popředí' },
            { value: 'bg', label: 'Barva pozadí' },
            { value: 'color', label: 'Barva…' },
            { value: 'black', label: 'Černá' },
            { value: 'gray', label: '50% šedá' },
            { value: 'white', label: 'Bílá' },
          ],
        },
        { kind: 'color', key: 'color', label: 'Barva', value: last.fillColor },
        { kind: 'number', key: 'opacity', label: 'Krytí', value: last.fillOpacity, min: 0, max: 100, unit: '%' },
        { kind: 'number', key: 'feather', label: 'Poloměr prolnutí', value: last.fillFeather, min: 0, max: 250, step: 0.5, unit: 'px' },
        { kind: 'checkbox', key: 'antiAlias', label: 'Vyhlazení', value: last.antiAlias },
      ],
    );
    if (!v) return;
    last.fillContent = String(v.content);
    last.fillColor = String(v.color);
    last.fillOpacity = Math.min(100, Math.max(0, Number(v.opacity)));
    last.fillFeather = Math.max(0, Number(v.feather) || 0);
    last.antiAlias = !!v.antiAlias;
  }
  const { settings } = editor;
  const color = { fg: settings.color, bg: settings.secondaryColor, color: last.fillColor, black: '#000000', gray: '#808080', white: '#ffffff' }[last.fillContent] ?? settings.color;
  fillPath(editor, path, { color, opacity: last.fillOpacity / 100, feather: last.fillFeather, antiAlias: last.antiAlias });
}

export async function strokePathDialog(editor: Editor, path: VectorPath, dialog = true): Promise<void> {
  if (dialog) {
    const v = await showForm('Obtáhnout cestu', [
      {
        kind: 'select',
        key: 'tool',
        label: 'Nástroj',
        value: last.strokeTool,
        options: [
          { value: 'brush', label: 'Štětec' },
          { value: 'pencil', label: 'Tužka' },
          { value: 'eraser', label: 'Guma' },
        ],
      },
      { kind: 'checkbox', key: 'pressure', label: 'Simulovat tlak', value: last.strokePressure },
      { kind: 'note', key: 'note', label: 'Velikost, krytí a tvar štětce se berou z lišty voleb a panelu Štětec.' },
    ]);
    if (!v) return;
    last.strokeTool = v.tool as StrokePathOptions['tool'];
    last.strokePressure = !!v.pressure;
  }
  strokePath(editor, path, { tool: last.strokeTool, pressure: last.strokePressure });
}

export function pathActions(editor: Editor): Action[] {
  const active = () => editor.doc.activePath;
  const drawable = () => hasPoints(active()) && !!editor.paintTarget();
  return [
    { id: 'path.new', label: 'Nová cesta', run: () => newPath(editor) },
    {
      id: 'path.save',
      label: 'Uložit cestu…',
      run: () => savePath(editor, active()!.id),
      isEnabled: () => active()?.kind === 'work',
    },
    { id: 'path.duplicate', label: 'Duplikovat cestu', run: () => duplicatePath(editor, active()!.id), isEnabled: () => !!active() },
    { id: 'path.delete', label: 'Smazat cestu', run: () => deletePath(editor, active()!.id), isEnabled: () => !!active() },
    {
      id: 'path.makeSelection',
      label: 'Vytvořit výběr…',
      run: () => makeSelection(editor, active()!, true),
      isEnabled: () => hasPoints(active()),
    },
    {
      id: 'path.loadSelection',
      label: 'Načíst cestu jako výběr',
      shortcuts: ['Ctrl+Enter'],
      run: () => makeSelection(editor, active()!, false),
      isEnabled: () => hasPoints(active()),
    },
    {
      id: 'path.fromSelection',
      label: 'Vytvořit pracovní cestu…',
      run: () => workPathDialog(editor),
      isEnabled: () => !!editor.doc.selection,
    },
    { id: 'path.fill', label: 'Vyplnit cestu…', run: () => fillPathDialog(editor, active()!), isEnabled: drawable },
    { id: 'path.stroke', label: 'Obtáhnout cestu…', run: () => strokePathDialog(editor, active()!), isEnabled: drawable },
    {
      id: 'path.deselect',
      label: 'Skrýt cestu',
      shortcuts: ['Ctrl+Shift+H'],
      run: () => {
        editor.setActivePath(null);
        editor.notifyView();
      },
      isEnabled: () => !!active(),
    },
  ];
}
