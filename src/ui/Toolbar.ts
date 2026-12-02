import { ArrowLeftRight, CircleDot, Monitor } from 'lucide';
import type { Editor } from '../core/Editor';
import type { Tool } from '../tools/Tool';
import { iconButton } from './controls';
import { h } from './dom';
import { icon } from './icons';

interface Slot {
  tools: Tool[];
  current: Tool;
  button: HTMLButtonElement;
}

const LONG_PRESS_MS = 350;
/** Výška tlačítka nástroje včetně mezery (viz .tool-btn v CSS). */
const SLOT_HEIGHT = 29;
const MAX_COLUMNS = 3;

/**
 * Levý panel nástrojů. Nástroje jsou ve skupinách (jako ve Photopea) – tlačítko ukazuje
 * naposledy použitý nástroj skupiny, pravé tlačítko / podržení rozbalí celou skupinu.
 * Když se nástroje nevejdou pod sebe (nízké okno), rozloží se do více sloupců – lišta se nikdy neposouvá.
 */
export class Toolbar {
  readonly element: HTMLElement;
  private readonly slots: Slot[] = [];
  private flyout: HTMLElement | null = null;

  /** Rychlá maska (Q): klik přepne, dvojklik otevře možnosti; zvýrazněná, dokud je zapnutá. */
  private createQuickMaskButton(): HTMLButtonElement {
    const { editor } = this;
    let timer = 0;
    const button = iconButton(CircleDot, 'Rychlá maska (Q) – dvojklik = možnosti', () => {
      // Dvojklik nemá přepnout dvakrát – klik se provede až po krátké prodlevě.
      clearTimeout(timer);
      timer = window.setTimeout(() => editor.actions.run('select.quickMask'), 220);
    }, 'tool-btn quick-mask-btn');
    button.addEventListener('dblclick', () => {
      clearTimeout(timer);
      editor.actions.run('select.quickMaskOptions');
    });
    const sync = () => button.classList.toggle('active', !!editor.doc.quickMask);
    editor.on('docChange', (c) => c.kind === 'channels' && sync());
    editor.on('document', sync);
    return button;
  }

  constructor(
    private readonly editor: Editor,
    groups: string[][],
  ) {
    for (const ids of groups) {
      const tools = ids.map((id) => editor.tools.get(id)).filter((t): t is Tool => !!t);
      if (!tools.length) continue;
      const button = h('button', { class: `tool-btn${tools.length > 1 ? ' has-group' : ''}`, type: 'button' });
      const slot: Slot = { tools, current: tools[0], button };
      this.slots.push(slot);
      this.renderSlot(slot);

      let timer = 0;
      let longPressed = false;
      button.addEventListener('pointerdown', (e) => {
        longPressed = false;
        if (e.button !== 0 || tools.length < 2) return;
        timer = window.setTimeout(() => {
          longPressed = true;
          this.openFlyout(slot);
        }, LONG_PRESS_MS);
      });
      const cancel = () => clearTimeout(timer);
      button.addEventListener('pointerup', cancel);
      button.addEventListener('pointerleave', cancel);
      button.addEventListener('click', () => {
        if (!longPressed) editor.setTool(slot.current.id);
      });
      button.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (tools.length > 1) this.openFlyout(slot);
      });
    }

    document.addEventListener('pointerdown', (e) => {
      if (this.flyout && !this.flyout.contains(e.target as Node)) this.closeFlyout();
    });

    const bottom = h(
      'div',
      { class: 'toolbar-bottom' },
      h('div', { class: 'toolbar-sep' }),
      this.createColorWell(),
      this.createQuickMaskButton(),
      iconButton(Monitor, 'Režim zobrazení (F) – připravujeme', undefined, 'tool-btn'),
    );
    this.element = h('aside', { class: 'toolbar' }, h('div', { class: 'tool-grid' }, ...this.slots.map((s) => s.button)), bottom);

    // Počet sloupců podle dostupné výšky (padding lišty 8 px).
    let columns = 0;
    new ResizeObserver(() => {
      const available = this.element.clientHeight - 8 - bottom.offsetHeight;
      if (available <= 0) return;
      const needed = this.slots.length * SLOT_HEIGHT;
      const next = Math.max(1, Math.min(MAX_COLUMNS, Math.ceil(needed / available)));
      if (next === columns) return;
      columns = next;
      this.element.style.setProperty('--cols', String(next));
      this.closeFlyout();
    }).observe(this.element);

    editor.on('tool', (tool) => {
      for (const slot of this.slots) {
        if (slot.tools.includes(tool)) slot.current = tool;
        this.renderSlot(slot);
      }
    });
  }

  private renderSlot(slot: Slot): void {
    const t = slot.current;
    slot.button.replaceChildren(icon(t.icon, 18));
    slot.button.title = `${t.name}${t.shortcut ? ` (${t.shortcut})` : ''}${t.placeholder ? ' – připravujeme' : ''}`;
    slot.button.classList.toggle('active', this.editor.activeTool === t);
  }

  private openFlyout(slot: Slot): void {
    this.closeFlyout();
    const r = slot.button.getBoundingClientRect();
    this.flyout = h(
      'div',
      { class: 'flyout', style: { left: `${r.right + 2}px`, top: `${r.top}px` } },
      ...slot.tools.map((tool) =>
        h(
          'button',
          {
            class: `flyout-item${tool === slot.current ? ' current' : ''}`,
            type: 'button',
            onClick: () => {
              this.closeFlyout();
              this.editor.setTool(tool.id);
            },
          },
          icon(tool.icon, 16),
          h('span', { class: 'flyout-name' }, tool.name),
          h('span', { class: 'shortcut' }, tool.shortcut ?? ''),
        ),
      ),
    );
    document.body.append(this.flyout);
  }

  private closeFlyout(): void {
    this.flyout?.remove();
    this.flyout = null;
  }

  /** Barva popředí / pozadí, prohození (X) a výchozí barvy (D). */
  private createColorWell(): HTMLElement {
    const { editor } = this;
    const pickFg = h('input', { type: 'color', class: 'hidden-input', tabIndex: -1 });
    const pickBg = h('input', { type: 'color', class: 'hidden-input', tabIndex: -1 });
    pickFg.addEventListener('input', () => editor.updateSettings({ color: pickFg.value }));
    pickBg.addEventListener('input', () => editor.updateSettings({ secondaryColor: pickBg.value }));

    const fg = h('button', { class: 'swatch fg', type: 'button', title: 'Barva popředí', onClick: () => pickFg.click() });
    const bg = h('button', { class: 'swatch bg', type: 'button', title: 'Barva pozadí', onClick: () => pickBg.click() });
    const swap = h(
      'button',
      { class: 'swap', type: 'button', title: 'Prohodit barvy (X)', onClick: () => editor.actions.run('color.swap') },
      icon(ArrowLeftRight, 9, 2.5),
    );
    const reset = h('button', {
      class: 'reset',
      type: 'button',
      title: 'Výchozí barvy (D)',
      onClick: () => editor.actions.run('color.reset'),
    });

    const sync = () => {
      fg.style.background = pickFg.value = editor.settings.color;
      bg.style.background = pickBg.value = editor.settings.secondaryColor;
    };
    editor.on('settings', sync);
    sync();
    return h('div', { class: 'color-well' }, bg, fg, swap, reset, pickFg, pickBg);
  }
}
