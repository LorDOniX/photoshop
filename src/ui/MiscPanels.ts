import { Eye } from 'lucide';
import type { Editor } from '../core/Editor';
import { pickFile } from '../io/files';
import { defaultSwatches, loadSwatches, readSwatchFile, saveSwatches, type Swatch } from '../io/swatches';
import { confirmDialog, showForm, showMessage } from './dialogs';
import { h } from './dom';
import { showContextMenu } from './Menu';
import { icon } from './icons';

/**
 * Vzorník – klik nastaví barvu popředí, Alt+klik barvu pozadí, pravé tlačítko = smazat. Nabídka panelu:
 * přidat barvu popředí, načíst vzorník (ACO, ASE, GPL), obnovit výchozí. Vzorník se pamatuje v prohlížeči.
 */
export function createSwatchesPanel(editor: Editor): HTMLElement {
  let list = loadSwatches();
  let target = -1;
  const element = h('div', { class: 'swatches' });
  const set = (next: Swatch[]) => {
    list = next;
    saveSwatches(list);
    render();
  };
  const render = () => {
    element.replaceChildren(
      ...list.map((s, i) => {
        const cell = h('button', {
          class: 'swatch-cell',
          type: 'button',
          title: s.name ? `${s.name} (${s.color})` : s.color,
          style: { background: s.color },
          onClick: (e: MouseEvent) => editor.updateSettings(e.altKey ? { secondaryColor: s.color } : { color: s.color }),
        });
        cell.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          target = i;
          showContextMenu(editor.actions, ['swatches.delete', '-', 'swatches.add'], e.clientX, e.clientY);
        });
        return cell;
      }),
      h('button', { class: 'swatch-cell swatch-add', type: 'button', title: 'Přidat barvu popředí do vzorníku', onClick: () => editor.actions.run('swatches.add') }, '+'),
    );
  };
  editor.actions.register(
    {
      id: 'swatches.add',
      label: 'Přidat barvu popředí',
      run: () => {
        const color = editor.settings.color.toLowerCase();
        set([...list.filter((s) => s.color.toLowerCase() !== color), { color }]);
      },
    },
    {
      id: 'swatches.delete',
      label: 'Smazat barvu',
      run: () => {
        if (target >= 0 && target < list.length) set(list.filter((_, i) => i !== target));
        target = -1;
      },
    },
    {
      id: 'swatches.load',
      label: 'Načíst vzorník…',
      run: async () => {
        const file = await pickFile('.aco,.ase,.gpl');
        if (!file) return;
        let loaded: Swatch[];
        try {
          loaded = await readSwatchFile(file);
        } catch (e) {
          await showMessage('Načíst vzorník', [(e as Error).message]);
          return;
        }
        if (!loaded.length) {
          await showMessage('Načíst vzorník', ['Soubor neobsahuje žádné barvy RGB, CMYK, Lab ani šedé.']);
          return;
        }
        const v = await showForm('Načíst vzorník', [
          { kind: 'note', key: 'n', label: `${file.name}: ${loaded.length} barev.` },
          {
            kind: 'select',
            key: 'mode',
            label: 'Barvy',
            value: 'append',
            options: [
              { value: 'append', label: 'Přidat ke vzorníku' },
              { value: 'replace', label: 'Nahradit vzorník' },
            ],
          },
        ]);
        if (!v) return;
        set(v.mode === 'replace' ? loaded : [...list, ...loaded]);
      },
    },
    {
      id: 'swatches.reset',
      label: 'Obnovit výchozí',
      run: async () => {
        if (await confirmDialog('Obnovit výchozí', 'Nahradit vzorník výchozími barvami?')) set(defaultSwatches());
      },
    },
  );
  render();
  return element;
}

/** Kanály – zatím jen připravené zobrazení. */
export function createChannelsPanel(): HTMLElement {
  const row = (name: string, shortcut: string) =>
    h(
      'div',
      { class: 'list-row' },
      h('span', { class: 'eye' }, icon(Eye, 14)),
      h('span', { class: 'channel-thumb' }),
      h('span', { class: 'list-name' }, name),
      h('span', { class: 'shortcut' }, shortcut),
    );
  return h(
    'div',
    { class: 'placeholder-panel' },
    row('RGB', 'Ctrl+2'),
    row('Červený', 'Ctrl+3'),
    row('Zelený', 'Ctrl+4'),
    row('Modrý', 'Ctrl+5'),
    h('p', { class: 'muted note' }, 'Kanály – připravujeme'),
  );
}

export function createPathsPanel(): HTMLElement {
  return h('div', { class: 'placeholder-panel' }, h('p', { class: 'muted note' }, 'Žádné cesty – připravujeme'));
}
