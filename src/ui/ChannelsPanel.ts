import { CircleDashed, Eye, FilePlus, SquareDashed, Trash2 } from 'lucide';
import { deleteChannel, duplicateChannel, editChannelOptions, loadSelection, newChannel } from '../app/channelActions';
import { createCanvas, get2d } from '../core/canvas';
import { COLOR_CHANNELS, type AlphaChannel } from '../core/channels';
import { ChannelPropsCommand } from '../core/commands/channelCommands';
import type { Editor } from '../core/Editor';
import type { SelectionMode } from '../core/selection/SelectionMask';
import { iconButton } from './controls';
import { h, rafThrottle } from './dom';
import { icon } from './icons';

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
 * Panel Kanály: složený RGB, barevné kanály R / G / B, alfa kanály a rychlá maska. Klik na barevný kanál ho zobrazí
 * samotný (šedě, Shift = přidat / odebrat), klik na RGB vrátí všechny; klik na alfa kanál = upravovat kanál
 * (nástroje, filtry). Oko = viditelnost (alfa kanál jako barevný překryv). Ctrl+klik = výběr z kanálu
 * (Shift / Alt = přidat / odečíst), dvojklik na název = přejmenovat, na náhled = možnosti kanálu.
 */
export class ChannelsPanel {
  readonly element: HTMLElement;
  private readonly list: HTMLElement;
  private readonly thumbs: Array<{ canvas: HTMLCanvasElement; source: number | AlphaChannel }> = [];

  constructor(
    private readonly editor: Editor,
    private readonly composite: () => HTMLCanvasElement,
  ) {
    this.list = h('div', { class: 'layer-list channel-list' });
    this.element = h(
      'div',
      { class: 'layers-panel channels-panel' },
      this.list,
      h(
        'footer',
        { class: 'panel-footer' },
        iconButton(CircleDashed, 'Načíst kanál jako výběr', () => editor.actions.run('channel.loadSelection')),
        iconButton(SquareDashed, 'Uložit výběr jako kanál', () => editor.actions.run('channel.saveSelection')),
        iconButton(FilePlus, 'Nový kanál (přetažením kanálu na ikonu duplikát)', () => newChannel(editor)),
        iconButton(Trash2, 'Smazat kanál', () => editor.actions.run('channel.delete')),
      ),
    );
    const rebuild = rafThrottle(() => this.render());
    const refreshThumbs = rafThrottle(() => this.drawThumbs());
    editor.on('document', rebuild);
    editor.on('channelView', rebuild);
    editor.on('docChange', (c) => {
      if (c.kind === 'channels' || c.kind === 'structure' || c.kind === 'size') rebuild();
      else if (c.kind === 'pixels' || c.kind === 'channelPixels' || c.kind === 'props') refreshThumbs();
    });
    this.render();
  }

  private render(): void {
    const { editor } = this;
    const doc = editor.doc;
    const view = editor.channelView;
    const target = editor.targetChannel;
    this.thumbs.length = 0;
    const rows: HTMLElement[] = [];
    const allColors = view.colors.every(Boolean);
    // RGB a barevné kanály
    rows.push(
      this.row({
        name: 'RGB',
        shortcut: 'Ctrl+2',
        source: -1,
        visible: allColors,
        active: !target && allColors,
        onEye: () => editor.setColorChannels(allColors ? [false, false, false] : [true, true, true]),
        onClick: () => editor.setChannelTarget(null),
        onCtrlClick: (e) => loadSelection(editor, 'rgb', selectionMode(e)),
      }),
    );
    COLOR_CHANNELS.forEach((c, i) => {
      rows.push(
        this.row({
          name: c.name,
          shortcut: `Ctrl+${i + 3}`,
          source: i,
          visible: view.colors[i],
          active: !target && view.colors[i] && !allColors,
          onEye: () => {
            const next = [...view.colors] as [boolean, boolean, boolean];
            next[i] = !next[i];
            editor.setColorChannels(next);
          },
          onClick: (e) => showColorChannel(editor, i, e.shiftKey),
          onCtrlClick: (e) => loadSelection(editor, ['r', 'g', 'b'][i], selectionMode(e)),
        }),
      );
    });
    for (const ch of doc.channels) {
      rows.push(
        this.row({
          name: ch.name,
          quick: ch.quick,
          source: ch,
          visible: ch.visible,
          active: target === ch,
          onEye: () => editor.setChannelVisible(ch.id, !ch.visible),
          onClick: () => editor.setChannelTarget(ch.id),
          onCtrlClick: (e) => loadSelection(editor, ch.id, selectionMode(e)),
          onRename: ch.quick ? undefined : (name) => editor.execute(new ChannelPropsCommand(doc, ch.id, { name: ch.name }, { name }, 'Přejmenovat kanál')),
          onOptions: () => void editChannelOptions(editor, ch.id),
          onDropDuplicate: () => duplicateChannel(editor, ch.id),
          onDropDelete: () => deleteChannel(editor, ch.id),
        }),
      );
    }
    this.list.replaceChildren(...rows);
    this.drawThumbs();
  }

  private row(o: {
    name: string;
    shortcut?: string;
    quick?: boolean;
    source: number | AlphaChannel;
    visible: boolean;
    active: boolean;
    onEye: () => void;
    onClick: (e: MouseEvent) => void;
    onCtrlClick: (e: MouseEvent) => void;
    onRename?: (name: string) => void;
    onOptions?: () => void;
    onDropDuplicate?: () => void;
    onDropDelete?: () => void;
  }): HTMLElement {
    const eye = h(
      'button',
      {
        class: 'eye',
        type: 'button',
        title: o.visible ? 'Skrýt kanál' : 'Zobrazit kanál',
        onClick: (e: Event) => {
          e.stopPropagation();
          o.onEye();
        },
      },
      o.visible ? icon(Eye, 15) : null,
    );
    const thumb = createCanvas(THUMB_W, THUMB_H);
    thumb.className = 'thumb';
    this.thumbs.push({ canvas: thumb, source: o.source });
    if (o.onOptions) {
      thumb.title = 'Dvojklik = možnosti kanálu';
      thumb.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        o.onOptions!();
      });
    }
    const name = h('span', { class: `layer-name${o.quick ? ' quick-mask-name' : ''}`, title: o.onRename ? 'Dvojklikem přejmenujete' : undefined }, o.name);
    if (o.onRename) name.addEventListener('dblclick', (e) => (e.stopPropagation(), this.startRename(name, o.name, o.onRename!)));
    const row = h(
      'div',
      {
        class: `layer-row channel-row${o.active ? ' active' : ''}${o.visible ? '' : ' hidden'}`,
        'data-channel': typeof o.source === 'number' ? ['rgb', 'r', 'g', 'b'][o.source + 1] : o.source.id,
        onClick: (e: MouseEvent) => (e.ctrlKey || e.metaKey ? o.onCtrlClick(e) : o.onClick(e)),
      },
      eye,
      thumb,
      name,
      o.shortcut ? h('span', { class: 'shortcut' }, o.shortcut) : null,
    );
    // Přetažení alfa kanálu na tlačítko Nový / Smazat v patičce (jako ve Photoshopu).
    if (o.onDropDuplicate) {
      row.draggable = true;
      row.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('text/x-channel', '1');
        this.dragged = { duplicate: o.onDropDuplicate!, remove: o.onDropDelete! };
      });
      row.addEventListener('dragend', () => (this.dragged = null));
    }
    return row;
  }

  private dragged: { duplicate: () => void; remove: () => void } | null = null;

  /** Náhledy: barevné kanály ze složení (šedě), alfa kanály z dat. */
  private drawThumbs(): void {
    const { doc } = this.editor;
    const scale = Math.min(THUMB_W / doc.width, THUMB_H / doc.height);
    const w = Math.max(1, Math.round(doc.width * scale));
    const hgt = Math.max(1, Math.round(doc.height * scale));
    const x0 = Math.floor((THUMB_W - w) / 2);
    const y0 = Math.floor((THUMB_H - hgt) / 2);
    const small = createCanvas(w, hgt);
    const sctx = get2d(small);
    sctx.fillStyle = '#fff';
    sctx.fillRect(0, 0, w, hgt);
    sctx.drawImage(this.composite(), 0, 0, w, hgt);
    const rgb = sctx.getImageData(0, 0, w, hgt);
    for (const { canvas, source } of this.thumbs) {
      const ctx = get2d(canvas);
      ctx.fillStyle = '#2b2b2b';
      ctx.fillRect(0, 0, THUMB_W, THUMB_H);
      if (source === -1) {
        ctx.putImageData(rgb, x0, y0);
        continue;
      }
      const out = new ImageData(w, hgt);
      if (typeof source === 'number') {
        for (let i = 0; i < out.data.length; i += 4) {
          out.data[i] = out.data[i + 1] = out.data[i + 2] = rgb.data[i + source];
          out.data[i + 3] = 255;
        }
      } else {
        const tmp = createCanvas(w, hgt);
        get2d(tmp).drawImage(source.data, source.x * scale, source.y * scale, source.data.width * scale, source.data.height * scale);
        const a = get2d(tmp).getImageData(0, 0, w, hgt).data;
        for (let i = 0; i < out.data.length; i += 4) {
          out.data[i] = out.data[i + 1] = out.data[i + 2] = a[i + 3];
          out.data[i + 3] = 255;
        }
      }
      ctx.putImageData(out, x0, y0);
    }
  }

  private startRename(nameEl: HTMLElement, current: string, commit: (name: string) => void): void {
    const input = h('input', { class: 'rename', value: current });
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      const value = input.value.trim();
      if (ok && value && value !== current) commit(value);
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

  /** Cíl přetažení kanálu: tlačítko Nový (duplikát) a Koš (smazat). */
  bindFooterDrops(): void {
    const [, , newBtn, delBtn] = this.element.querySelectorAll<HTMLButtonElement>('.panel-footer button');
    for (const [btn, run] of [
      [newBtn, () => this.dragged?.duplicate()],
      [delBtn, () => this.dragged?.remove()],
    ] as const) {
      btn.addEventListener('dragover', (e) => this.dragged && e.preventDefault());
      btn.addEventListener('drop', (e) => {
        e.preventDefault();
        run();
        this.dragged = null;
      });
    }
  }
}

/** Zobrazí jen barevný kanál `i` (Shift = přidat / odebrat ke zobrazeným). */
export function showColorChannel(editor: Editor, i: number, toggle = false): void {
  const current = editor.channelView.colors;
  const allShown = current.every(Boolean);
  if (editor.targetChannel || !toggle) editor.setChannelTarget(null);
  const next: [boolean, boolean, boolean] = toggle && !allShown ? [...current] : [false, false, false];
  next[i] = toggle && !allShown ? !next[i] : true;
  if (!next.some(Boolean)) next[i] = true;
  editor.setColorChannels(next);
}

/** Akce zobrazení kanálů (Ctrl+2 … Ctrl+5). */
export function channelViewActions(editor: Editor) {
  return [
    { id: 'channel.show.rgb', label: 'RGB', shortcuts: ['Ctrl+2'], run: () => editor.setChannelTarget(null) },
    ...COLOR_CHANNELS.map((c, i) => ({ id: `channel.show.${c.short.toLowerCase()}`, label: c.name, shortcuts: [`Ctrl+${i + 3}`], run: () => showColorChannel(editor, i) })),
  ];
}
