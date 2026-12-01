import { X } from 'lucide';
import type { Editor } from '../core/Editor';
import { drawTipThumb } from '../core/paint/brushDraw';
import { drawStrokePreview } from '../core/paint/dabStroke';
import { allTipShapes, DEFAULT_TIP, hasColorDynamics, onTipShapesChange, type BrushTip, type TextureMode } from '../core/paint/brushTip';
import { getPattern, onPatternsChange } from '../core/patterns';
import { patternCss, showPatternPicker } from './patternPicker';
import { allBrushPresets, matchesPreset, onBrushPresetsChange, type BrushPreset } from '../core/paint/brushPresets';
import { removeUserBrushPreset, removeUserTipShape } from '../io/library';
import { h } from './dom';
import { icon } from './icons';

/*
 * Panel Štětec (F5, Okno → Štětec, ikona v doku): předvolby, špičky (kulaté a tvary z obrázku), tvar špičky,
 * dynamika tvaru, rozptyl, přenos, barevná dynamika a textura. Nastavení sdílí Štětec, Guma a Tužka a pamatuje si ho prohlížeč.
 */

type NumKey = { [K in keyof BrushTip]: BrushTip[K] extends number ? K : never }[keyof BrushTip];
type BoolKey = { [K in keyof BrushTip]: BrushTip[K] extends boolean ? K : never }[keyof BrushTip];

interface SliderSpec {
  key: NumKey | 'size';
  label: string;
  min: number;
  max: number;
  unit: string;
  /** Hodnota v panelu = hodnota v nastavení × scale (procenta). */
  scale: number;
}

/** Kulaté špičky na začátku seznamu: tvrdá a měkká. */
const ROUND_TIPS: Array<{ title: string; hardness: number }> = [
  { title: 'Kulatý tvrdý', hardness: 1 },
  { title: 'Kulatý měkký', hardness: 0 },
];

export class BrushPanel {
  readonly element: HTMLElement;
  private readonly tips: HTMLElement;
  private readonly presets: HTMLElement;
  private presetButtons: Array<{ preset: BrushPreset; button: HTMLElement }> = [];
  private readonly preview: HTMLCanvasElement;
  private readonly updaters: Array<() => void> = [];

  constructor(private readonly editor: Editor) {
    this.tips = h('div', { class: 'brush-tips' });
    this.presets = h('div', { class: 'brush-presets' });
    this.preview = h('canvas', { class: 'brush-preview', width: 240, height: 64 });
    const section = (title: string, ...rows: HTMLElement[]) => h('div', { class: 'brush-section' }, h('div', { class: 'brush-section-title' }, title), ...rows);
    this.element = h(
      'div',
      { class: 'brush-panel' },
      this.tips,
      h(
        'div',
        { class: 'brush-settings' },
        section('Předvolby', this.presets),
        section(
          'Tvar špičky',
          this.slider({ key: 'size', label: 'Velikost', min: 1, max: 500, unit: 'px', scale: 1 }),
          this.slider({ key: 'hardness', label: 'Tvrdost', min: 0, max: 100, unit: '%', scale: 100 }),
          this.slider({ key: 'angle', label: 'Úhel', min: -180, max: 180, unit: '°', scale: 1 }),
          this.slider({ key: 'roundness', label: 'Kulatost', min: 1, max: 100, unit: '%', scale: 100 }),
          this.slider({ key: 'spacing', label: 'Rozestup', min: 1, max: 1000, unit: '%', scale: 100 }),
        ),
        section(
          'Dynamika tvaru',
          this.slider({ key: 'sizeJitter', label: 'Kolísání velikosti', min: 0, max: 100, unit: '%', scale: 100 }),
          this.slider({ key: 'minDiameter', label: 'Nejmenší průměr', min: 0, max: 100, unit: '%', scale: 100 }),
          this.slider({ key: 'angleJitter', label: 'Kolísání úhlu', min: 0, max: 100, unit: '%', scale: 100 }),
          this.check('angleFollow', 'Úhel podle směru tahu'),
          this.slider({ key: 'roundnessJitter', label: 'Kolísání kulatosti', min: 0, max: 100, unit: '%', scale: 100 }),
        ),
        section(
          'Rozptyl',
          this.slider({ key: 'scatter', label: 'Rozptyl', min: 0, max: 1000, unit: '%', scale: 100 }),
          this.check('scatterBothAxes', 'Obě osy'),
          this.slider({ key: 'count', label: 'Počet', min: 1, max: 16, unit: '', scale: 1 }),
          this.slider({ key: 'countJitter', label: 'Kolísání počtu', min: 0, max: 100, unit: '%', scale: 100 }),
        ),
        section(
          'Přenos',
          this.slider({ key: 'opacityJitter', label: 'Kolísání krytí', min: 0, max: 100, unit: '%', scale: 100 }),
          this.slider({ key: 'flowJitter', label: 'Kolísání toku', min: 0, max: 100, unit: '%', scale: 100 }),
        ),
        section(
          'Barevná dynamika',
          this.slider({ key: 'fgBgJitter', label: 'Popředí / pozadí', min: 0, max: 100, unit: '%', scale: 100 }),
          this.slider({ key: 'hueJitter', label: 'Kolísání odstínu', min: 0, max: 100, unit: '%', scale: 100 }),
          this.slider({ key: 'saturationJitter', label: 'Kolísání sytosti', min: 0, max: 100, unit: '%', scale: 100 }),
          this.slider({ key: 'brightnessJitter', label: 'Kolísání jasu', min: 0, max: 100, unit: '%', scale: 100 }),
          this.slider({ key: 'purity', label: 'Čistota', min: -100, max: 100, unit: '%', scale: 100 }),
          this.check('colorPerTip', 'Na každý otisk (jinak jednou za tah)'),
        ),
        section(
          'Textura',
          this.texturePicker(),
          this.slider({ key: 'textureScale', label: 'Měřítko', min: 10, max: 1000, unit: '%', scale: 100 }),
          this.slider({ key: 'textureDepth', label: 'Hloubka', min: 0, max: 100, unit: '%', scale: 100 }),
          this.check('textureInvert', 'Invertovat'),
          this.textureMode(),
        ),
      ),
      this.preview,
    );
    editor.on('brushTip', () => this.update());
    editor.on('settings', () => this.update());
    onTipShapesChange(() => {
      this.renderPresets();
      this.update();
    });
    onBrushPresetsChange(() => {
      this.renderPresets();
      this.update();
    });
    this.renderPresets();
    this.update();
  }

  /** Řádek s posuvníkem a číslem; dvojklik na posuvník vrátí výchozí hodnotu. */
  private slider(spec: SliderSpec): HTMLElement {
    const editor = this.editor;
    const get = () => (spec.key === 'size' ? editor.settings.brushSize : editor.brushTip[spec.key]) * spec.scale;
    const set = (v: number) => {
      const clamped = Math.max(spec.min, Math.min(spec.max, Math.round(v)));
      if (spec.key === 'size') editor.updateSettings({ brushSize: clamped });
      else editor.updateBrushTip({ [spec.key]: clamped / spec.scale });
    };
    const range = h('input', { type: 'range', class: 'brush-range', min: String(spec.min), max: String(spec.max), tabIndex: -1 });
    const input = h('input', { type: 'text', class: 'opt-input brush-value' });
    const row = h(
      'div',
      { class: 'brush-row', 'data-key': spec.key },
      h('span', { class: 'brush-label' }, spec.label),
      range,
      input,
      h('span', { class: 'brush-unit' }, spec.unit),
    );
    range.addEventListener('input', () => set(range.valueAsNumber));
    range.addEventListener('dblclick', () => set(spec.key === 'size' ? 20 : DEFAULT_TIP[spec.key] * spec.scale));
    const commit = () => {
      const v = Number.parseFloat(input.value.replace(',', '.'));
      if (Number.isFinite(v)) set(v);
      else input.value = String(Math.round(get()));
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') input.blur();
      if (e.key === 'Escape') {
        input.value = String(Math.round(get()));
        input.blur();
      }
    });
    input.addEventListener('blur', commit);
    this.updaters.push(() => {
      const v = Math.round(get());
      range.value = String(v);
      if (document.activeElement !== input) input.value = String(v);
      // Tvrdost platí jen pro kulatou špičku.
      if (spec.key === 'hardness') row.classList.toggle('disabled', editor.brushTip.shape !== null);
    });
    return row;
  }

  /** Vzorek textury: náhled (klik = výběr vzorku) a zrušení textury. */
  private texturePicker(): HTMLElement {
    const editor = this.editor;
    const swatch = h('button', { type: 'button', class: 'pattern-swatch brush-texture-swatch' });
    const none = h('span', { class: 'muted' });
    const clear = h('button', { type: 'button', class: 'text-btn', title: 'Bez textury', onClick: () => editor.updateBrushTip({ texture: null }) }, 'Žádná');
    swatch.addEventListener('click', async () => {
      const id = await showPatternPicker(editor.brushTip.texture ?? 'builtin:noise');
      if (id) editor.updateBrushTip({ texture: id });
    });
    const sync = () => {
      const id = editor.brushTip.texture;
      const p = id ? getPattern(id) : undefined;
      swatch.style.background = p ? patternCss(p) : '';
      swatch.title = p ? `Textura: ${p.name}` : 'Vybrat vzorek textury';
      none.textContent = id ? (p?.name ?? 'chybí vzorek') : 'bez textury';
      clear.disabled = !id;
    };
    this.updaters.push(sync);
    onPatternsChange(() => this.update());
    return h('div', { class: 'brush-row' }, h('span', { class: 'brush-label' }, 'Vzorek'), swatch, none, h('span', { class: 'panel-header-spacer' }), clear);
  }

  private textureMode(): HTMLElement {
    const editor = this.editor;
    const select = h(
      'select',
      { class: 'opt-select' },
      h('option', { value: 'multiply' }, 'Násobit (plynule)'),
      h('option', { value: 'subtract' }, 'Odečíst (zrnitě)'),
    );
    select.addEventListener('change', () => editor.updateBrushTip({ textureMode: select.value as TextureMode }));
    this.updaters.push(() => (select.value = editor.brushTip.textureMode));
    return h('div', { class: 'brush-row' }, h('span', { class: 'brush-label' }, 'Režim'), select);
  }

  private check(key: BoolKey, label: string): HTMLElement {
    const input = h('input', { type: 'checkbox' });
    input.addEventListener('change', () => this.editor.updateBrushTip({ [key]: input.checked }));
    this.updaters.push(() => (input.checked = this.editor.brushTip[key]));
    return h('label', { class: 'opt-check brush-check' }, input, label);
  }

  /** Obnoví ovládací prvky, seznam špiček a náhled tahu (i po zobrazení záložky – náhled se přizpůsobí šířce). */
  update(): void {
    for (const u of this.updaters) u();
    this.renderTips();
    const { brushSize } = this.editor.settings;
    for (const { preset, button } of this.presetButtons) button.classList.toggle('active', matchesPreset(preset, brushSize, this.editor.brushTip));
    const w = Math.round(this.preview.clientWidth * (window.devicePixelRatio || 1));
    if (w > 0 && w !== this.preview.width) {
      this.preview.width = w;
      this.preview.height = Math.round(64 * (window.devicePixelRatio || 1));
    }
    // S barevnou dynamikou náhled ukazuje skutečné barvy popředí a pozadí.
    const { color, secondaryColor } = this.editor.settings;
    const tip = this.editor.brushTip;
    drawStrokePreview(this.preview, tip, brushSize, '#e8e8e8', hasColorDynamics(tip) ? { fg: color, bg: secondaryColor } : undefined);
  }

  /** Předvolby: náhled tahu každé předvolby, vlastní jdou smazat křížkem; tlačítko + uloží aktuální nastavení. */
  private renderPresets(): void {
    const editor = this.editor;
    this.presetButtons = allBrushPresets().map((preset) => {
      const canvas = h('canvas', { width: 76, height: 26 });
      drawStrokePreview(canvas, preset.tip, preset.size, '#e8e8e8');
      const button = h(
        'button',
        {
          class: 'brush-preset',
          type: 'button',
          title: `${preset.name} (${preset.size} px)`,
          onClick: () => {
            editor.updateBrushTip({ ...preset.tip });
            editor.updateSettings({ brushSize: preset.size });
          },
        },
        canvas,
        preset.builtin
          ? null
          : h(
              'span',
              {
                class: 'brush-tip-remove',
                title: 'Smazat předvolbu',
                onClick: (e: MouseEvent) => {
                  e.stopPropagation();
                  removeUserBrushPreset(preset.id);
                },
              },
              icon(X, 10),
            ),
      );
      return { preset, button };
    });
    const add = h('button', { class: 'brush-preset brush-preset-add', type: 'button', title: 'Nová předvolba z aktuálního nastavení', onClick: () => editor.actions.run('brush.newPreset') }, '+');
    this.presets.replaceChildren(...this.presetButtons.map((b) => b.button), add);
  }

  /** Seznam špiček: kulatá tvrdá a měkká, vestavěné tvary, vlastní tvary (smazat křížkem). */
  private renderTips(): void {
    const editor = this.editor;
    const tip = editor.brushTip;
    const cell = (title: string, thumbTip: BrushTip, active: boolean, pick: () => void, remove?: () => void) => {
      const canvas = h('canvas', { width: 34, height: 34 });
      drawTipThumb(canvas, thumbTip, '#e8e8e8');
      return h(
        'button',
        { class: `brush-tip${active ? ' active' : ''}`, type: 'button', title, onClick: pick },
        canvas,
        remove
          ? h(
              'span',
              {
                class: 'brush-tip-remove',
                title: 'Smazat tvar',
                onClick: (e: MouseEvent) => {
                  e.stopPropagation();
                  remove();
                },
              },
              icon(X, 10),
            )
          : null,
      );
    };
    const plain = { ...DEFAULT_TIP };
    this.tips.replaceChildren(
      ...ROUND_TIPS.map((r) =>
        cell(r.title, { ...plain, hardness: r.hardness }, tip.shape === null && tip.hardness === r.hardness, () =>
          editor.updateBrushTip({ shape: null, hardness: r.hardness }),
        ),
      ),
      ...allTipShapes().map((s) =>
        cell(
          s.name,
          { ...plain, shape: s.id },
          tip.shape === s.id,
          () => editor.updateBrushTip({ shape: s.id }),
          s.builtin
            ? undefined
            : () => {
                removeUserTipShape(s.id);
                if (editor.brushTip.shape === s.id) editor.updateBrushTip({ shape: null });
              },
        ),
      ),
    );
  }
}
