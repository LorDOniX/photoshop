import { AlignCenter, AlignJustify, AlignLeft, AlignRight, CaseUpper, Strikethrough, Underline } from 'lucide';
import type { Editor } from '../core/Editor';
import { FONT_FAMILIES, FONT_STYLES, textProps, type FontStyle, type TextAlign, type TextData } from '../core/text';
import type { TextTool } from '../tools/TextTool';
import { iconButton, selectField, SliderField, textButton } from './controls';
import { h } from './dom';

/*
 * Panel Text (Okno → Znak / Odstavec, ikony Tt a ¶ v doku): písmo a odstavec upravovaného textu, aktivní textové
 * vrstvy (krok historie), nebo výchozí písmo nového textu – stejně jako lišta voleb nástroje Text. Platí pro celou vrstvu.
 */

const ALIGNS: Array<{ value: TextAlign; icon: typeof AlignLeft; title: string }> = [
  { value: 'left', icon: AlignLeft, title: 'Zarovnat vlevo' },
  { value: 'center', icon: AlignCenter, title: 'Zarovnat na střed' },
  { value: 'right', icon: AlignRight, title: 'Zarovnat vpravo' },
  { value: 'justify', icon: AlignJustify, title: 'Do bloku (odstavcový text, poslední řádek vlevo)' },
];

export class TextPanel {
  readonly element: HTMLElement;
  private readonly sync: Array<(d: TextData, layer: boolean) => void> = [];

  constructor(
    editor: Editor,
    private readonly tool: TextTool,
  ) {
    const apply = (patch: Partial<TextData>, label: string) => this.tool.applyOption(patch, label);

    // ---- Znak ----
    const family = selectField(null, FONT_FAMILIES, undefined, (v) => apply({ family: v }, 'Písmo')) as HTMLSelectElement;
    const style = selectField(null, FONT_STYLES, undefined, (v) => apply({ style: v as FontStyle }, 'Řez písma')) as HTMLSelectElement;
    this.sync.push((d) => {
      if (![...family.options].some((o) => o.value === d.family)) family.add(new Option(d.family, d.family));
      family.value = d.family;
      style.value = d.style;
    });
    const color = h('input', { type: 'color', class: 'color-input', title: 'Barva textu' });
    color.addEventListener('change', () => apply({ color: color.value }, 'Barva textu'));
    this.sync.push((d) => (color.value = d.color));
    const toggle = (icon: typeof Underline, title: string, key: 'caps' | 'underline' | 'strikethrough') => {
      const b = iconButton(icon, title, () => apply({ [key]: !textProps(this.tool.optionsSource().data)[key] }, title));
      b.addEventListener('pointerdown', (e) => e.preventDefault());
      this.sync.push((d) => b.classList.toggle('active', textProps(d)[key]));
      return b;
    };

    // ---- Odstavec ----
    const aligns = ALIGNS.map((a) => {
      const b = iconButton(a.icon, a.title, () => apply({ align: a.value }, 'Zarovnání textu'));
      b.addEventListener('pointerdown', (e) => e.preventDefault());
      this.sync.push((d) => b.classList.toggle('active', d.align === a.value));
      return b;
    });
    const convert = textButton('Převést na odstavcový text', () => this.tool.toggleBox());
    convert.addEventListener('pointerdown', (e) => e.preventDefault());
    this.sync.push((d, layer) => {
      convert.textContent = d.box ? 'Převést na bodový text' : 'Převést na odstavcový text';
      convert.disabled = !layer;
    });
    const boxRows = h(
      'div',
      { class: 'text-panel-box' },
      this.number('Šířka rámečku', (d) => d.box?.width ?? 0, 1, 10000, 'px', (v) => {
        const b = this.tool.optionsSource().data.box;
        if (b) apply({ box: { ...b, width: v } }, 'Rámeček textu');
      }),
      this.number('Výška rámečku', (d) => d.box?.height ?? 0, 1, 10000, 'px', (v) => {
        const b = this.tool.optionsSource().data.box;
        if (b) apply({ box: { ...b, height: v } }, 'Rámeček textu');
      }),
    );
    this.sync.push((d) => (boxRows.style.display = d.box ? '' : 'none'));

    const note = h('p', { class: 'muted note' });
    this.sync.push((_d, layer) => {
      note.textContent = this.tool.editing ? 'Upravovaný text' : layer ? 'Aktivní textová vrstva (krok historie)' : 'Výchozí písmo nového textu';
    });

    const section = (title: string, ...rows: Array<HTMLElement | null>) =>
      h('div', { class: 'brush-section' }, h('div', { class: 'brush-section-title' }, title), ...rows);
    this.element = h(
      'div',
      { class: 'text-panel' },
      note,
      section(
        'Znak',
        h('div', { class: 'text-panel-row' }, family),
        h('div', { class: 'text-panel-row' }, style, h('span', { class: 'panel-header-spacer' }), color),
        this.number('Velikost', (d) => d.size, 1, 999, 'px', (v) => apply({ size: v }, 'Velikost písma')),
        this.number('Řádkování', (d) => d.lineHeight * 100, 50, 300, '%', (v) => apply({ lineHeight: v / 100 }, 'Řádkování')),
        this.number('Prostrkání', (d) => textProps(d).tracking, -200, 1000, '‰', (v) => apply({ tracking: v }, 'Prostrkání')),
        h(
          'div',
          { class: 'text-panel-row' },
          toggle(CaseUpper, 'Verzálky', 'caps'),
          toggle(Underline, 'Podtržení', 'underline'),
          toggle(Strikethrough, 'Přeškrtnutí', 'strikethrough'),
        ),
      ),
      section(
        'Odstavec',
        h('div', { class: 'text-panel-row' }, ...aligns),
        this.number('Odsazení zleva', (d) => textProps(d).indentLeft, 0, 2000, 'px', (v) => apply({ indentLeft: v }, 'Odsazení')),
        this.number('Odsazení zprava', (d) => textProps(d).indentRight, 0, 2000, 'px', (v) => apply({ indentRight: v }, 'Odsazení')),
        this.number('První řádek', (d) => textProps(d).indentFirst, -2000, 2000, 'px', (v) => apply({ indentFirst: v }, 'Odsazení prvního řádku')),
        this.number('Mezera před', (d) => textProps(d).spaceBefore, 0, 2000, 'px', (v) => apply({ spaceBefore: v }, 'Mezera před odstavcem')),
        this.number('Mezera za', (d) => textProps(d).spaceAfter, 0, 2000, 'px', (v) => apply({ spaceAfter: v }, 'Mezera za odstavcem')),
        h('div', { class: 'text-panel-row' }, convert),
        boxRows,
      ),
    );
    tool.onChange(() => this.update());
    editor.on('settings', () => this.update());
    this.update();
  }

  /** Číselný řádek (posuvník v rozbalovacím okénku jako v liště voleb); hodnota se použije po potvrzení. */
  private number(label: string, get: (d: TextData) => number, min: number, max: number, unit: string, set: (v: number) => void): HTMLElement {
    const field = new SliderField({ label: '', value: 0, min, max, unit: unit === 'px' ? ' px' : unit, onCommit: set });
    this.sync.push((d) => field.setValue(Math.round(get(d))));
    return h('div', { class: 'brush-row text-panel-number' }, h('span', { class: 'brush-label' }, label), field.element);
  }

  /** Obnoví hodnoty podle textu, na který se volby vztahují. */
  update(): void {
    const { data, layerId } = this.tool.optionsSource();
    for (const s of this.sync) s(data, layerId !== null);
  }
}
