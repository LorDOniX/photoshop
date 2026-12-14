import { Circle, CircleDashed, FilePlus, PaintBucket, Spline, Trash2 } from 'lucide';
import { deletePath, fillPathDialog, makeSelection, newPath, renamePath, strokePathDialog, workPathDialog } from '../app/pathActions';
import { createCanvas } from '../core/canvas';
import type { Editor } from '../core/Editor';
import { workPathFromSelection } from '../core/paths/pathOps';
import { drawPathThumb } from '../core/paths/raster';
import { nextPathName, type VectorPath } from '../core/paths/path';
import type { SelectionMode } from '../core/selection/SelectionMask';
import { iconButton } from './controls';
import { h, rafThrottle } from './dom';

const THUMB_W = 34;
const THUMB_H = 24;

/** Režim výběru podle kláves při Ctrl+klik (Shift = přidat, Alt = odečíst, obojí = průnik). */
function selectionMode(e: MouseEvent): SelectionMode {
  if (e.shiftKey && e.altKey) return 'intersect';
  if (e.shiftKey) return 'add';
  if (e.altKey) return 'subtract';
  return 'replace';
}

/**
 * Panel Cesty: uložené cesty a pracovní cesta (kurzívou). Klik = aktivní cesta (kreslí do ní pero, ukazuje se na
 * plátně), klik do prázdna = žádná aktivní. Ctrl+klik = výběr z cesty (Shift / Alt = přidat / odečíst), dvojklik
 * na název = přejmenovat (pracovní cesta se tím uloží). Patička: vyplnit / obtáhnout (Alt = s dialogem), načíst
 * jako výběr, pracovní cesta z výběru, nová cesta, smazat.
 */
export class PathsPanel {
  readonly element: HTMLElement;
  private readonly list: HTMLElement;
  private readonly thumbs: Array<{ canvas: HTMLCanvasElement; path: VectorPath }> = [];

  constructor(private readonly editor: Editor) {
    this.list = h('div', { class: 'layer-list path-list' });
    this.list.addEventListener('click', (e) => {
      if (e.target === this.list && editor.doc.activePathId) {
        editor.setActivePath(null);
        editor.notifyView();
      }
    });
    const active = () => editor.doc.activePath;
    const withPath = (f: (p: VectorPath, e: MouseEvent) => void) => (e: MouseEvent) => {
      const p = active();
      if (p) f(p, e);
    };
    this.element = h(
      'div',
      { class: 'layers-panel paths-panel' },
      this.list,
      h(
        'footer',
        { class: 'panel-footer' },
        iconButton(PaintBucket, 'Vyplnit cestu barvou popředí (Alt = s dialogem)', withPath((p, e) => void fillPathDialog(editor, p, e.altKey))),
        iconButton(Circle, 'Obtáhnout cestu štětcem (Alt = s dialogem)', withPath((p, e) => void strokePathDialog(editor, p, e.altKey))),
        iconButton(CircleDashed, 'Načíst cestu jako výběr', withPath((p) => void makeSelection(editor, p, false))),
        iconButton(Spline, 'Vytvořit pracovní cestu z výběru (Alt = s dialogem)', (e) => {
          if (!editor.doc.selection) return;
          if (e.altKey) void workPathDialog(editor);
          else workPathFromSelection(editor, 2);
        }),
        iconButton(FilePlus, 'Nová cesta', () => newPath(editor)),
        iconButton(Trash2, 'Smazat cestu', withPath((p) => deletePath(editor, p.id))),
      ),
    );
    const rebuild = rafThrottle(() => this.render());
    const refreshThumbs = rafThrottle(() => this.drawThumbs());
    editor.on('document', rebuild);
    editor.on('docChange', (c) => {
      if (c.kind === 'paths' || c.kind === 'size') {
        // Při tažení (stejné cesty, jiné body) stačí překreslit náhledy.
        if (this.sameRows()) refreshThumbs();
        else rebuild();
      }
    });
    this.render();
  }

  /** Řádky odpovídají cestám dokumentu (pořadí, názvy, druh, aktivní). */
  private shown = '';

  private key(): string {
    const { doc } = this.editor;
    return JSON.stringify([doc.activePathId, doc.paths.map((p) => [p.id, p.name, p.kind])]);
  }

  private sameRows(): boolean {
    return this.key() === this.shown;
  }

  private render(): void {
    const { editor } = this;
    const { doc } = editor;
    this.thumbs.length = 0;
    this.shown = this.key();
    // Pracovní cesta je vždy nahoře (jako Photoshop).
    const ordered = [...doc.paths.filter((p) => p.kind === 'work'), ...doc.paths.filter((p) => p.kind !== 'work')];
    this.list.replaceChildren(...ordered.map((p) => this.row(p, p.id === doc.activePathId)));
    this.drawThumbs();
  }

  private row(path: VectorPath, active: boolean): HTMLElement {
    const { editor } = this;
    const thumb = createCanvas(THUMB_W, THUMB_H);
    thumb.className = 'thumb';
    this.thumbs.push({ canvas: thumb, path });
    const name = h('span', { class: `layer-name${path.kind === 'work' ? ' work-path' : ''}`, title: 'Dvojklikem přejmenujete' + (path.kind === 'work' ? ' (uloží pracovní cestu)' : '') }, path.name);
    name.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const work = path.kind === 'work';
      this.startRename(name, work ? nextPathName(editor.doc.paths) : path.name, work, (v) => renamePath(editor, path.id, v, path.kind === 'work' ? 'Uložit cestu' : 'Přejmenovat cestu'));
    });
    return h(
      'div',
      {
        class: `layer-row path-row${active ? ' active' : ''}`,
        'data-path': path.id,
        onClick: (e: MouseEvent) => {
          const p = editor.doc.paths.find((x) => x.id === path.id);
          if (!p) return;
          if (e.ctrlKey || e.metaKey) void makeSelection(editor, p, false, editor.doc.selection ? selectionMode(e) : 'replace');
          else {
            editor.setActivePath(p.id);
            editor.notifyView();
          }
        },
      },
      thumb,
      name,
    );
  }

  private drawThumbs(): void {
    const { doc } = this.editor;
    for (const t of this.thumbs) {
      const p = doc.paths.find((x) => x.id === t.path.id) ?? t.path;
      drawPathThumb(t.canvas, p, doc.width, doc.height);
    }
  }

  private startRename(nameEl: HTMLElement, current: string, always: boolean, commit: (name: string) => void): void {
    const input = h('input', { class: 'rename', value: current });
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      const value = input.value.trim();
      if (ok && value && (always || value !== current)) commit(value);
      else input.replaceWith(nameEl);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
    nameEl.replaceWith(input);
    input.focus();
    input.select();
  }
}
