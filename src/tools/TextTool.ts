import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Check, PanelRight, Type, X } from 'lucide';
import { AddLayerCommand, MacroCommand, RemoveLayerCommand, SetLayerPropsCommand } from '../core/commands/layerCommands';
import { LayerStateCommand } from '../core/commands/stateCommands';
import type { Command } from '../core/History';
import type { Editor } from '../core/Editor';
import { captureLayer, type LayerState } from '../core/ImageDocument';
import { Layer } from '../core/Layer';
import {
  autoLayerName,
  cssFont,
  DEFAULT_TEXT,
  FONT_FAMILIES,
  FONT_STYLES,
  caretPosition,
  getTextData,
  indexAtPoint,
  measureLayout,
  padX,
  padY,
  positionForClick,
  renderText,
  trackingPx,
  type FontStyle,
  type TextAlign,
  type TextData,
  type TextLayout,
} from '../core/text';
import { iconButton, segmented, selectField, separator, SliderField } from '../ui/controls';
import { h } from '../ui/dom';
import type { Tool, ToolOptionsUI, ToolPointer } from './Tool';

interface EditSession {
  layer: Layer;
  /** Nová vrstva – při zrušení nebo prázdném textu zmizí. */
  add: AddLayerCommand | null;
  /** Stav existující vrstvy před úpravou. */
  before: LayerState | null;
  beforeName: string;
  data: TextData;
  /** Rozložení aktuálního textu (kurzor a výběr se kreslí podle něj). */
  layout: TextLayout;
  textarea: HTMLTextAreaElement;
  unsubscribe: () => void;
}

/** Úchyty rámečku odstavcového textu. */
type BoxHandle = 'right' | 'bottom' | 'corner';

const ALIGNS: TextAlign[] = ['left', 'center', 'right', 'justify'];

/** Nejmenší rámeček odstavcového textu (px dokumentu); kratší tažení = bodový text. */
const MIN_BOX = 8;

/**
 * Vodorovný text (T). Klik do plátna založí bodový text, tažení odstavcový text v rámečku, klik na existující text
 * ho upraví. Píše se přímo na plátně: vstup přijímá průhledné textové pole, kurzor a výběr se kreslí podle
 * rozložení textu editoru (zalomení, odsazení, mezery mezi odstavci). Rámeček jde měnit úchyty. Ctrl/Cmd+Enter
 * nebo ✓ = potvrdit, Esc nebo ✗ = zrušit, klik mimo text = potvrdit. Změna voleb bez úprav změní aktivní textovou vrstvu.
 */
export class TextTool implements Tool {
  readonly id = 'text';
  readonly name = 'Vodorovný text';
  readonly icon = Type;
  readonly shortcut = 'T';
  readonly cursor = 'text';
  /** Výchozí písmo pro nový text (barva se bere z popředí). */
  style: Omit<TextData, 'content' | 'color'> = { ...DEFAULT_TEXT };
  private session: EditSession | null = null;
  /** Posluchači změny písma, na které se volby vztahují (lišta voleb, panel Text). */
  private readonly listeners = new Set<() => void>();
  /** Tažení nového rámečku (body v dokumentu). */
  private pending: { x: number; y: number; x2: number; y2: number } | null = null;
  /** Tažení úchytu rámečku. */
  private resizing: { handle: BoxHandle; x: number; y: number; box: { width: number; height: number } } | null = null;
  /** Kurzor bliká (viditelný / skrytý). */
  private caretOn = true;
  private blink = 0;
  /** Tažení výběru v textu: kotva výběru. */
  private selectAnchor: number | null = null;

  constructor(private readonly editor: Editor) {
    // Výběr textové vrstvy načte její písmo do voleb.
    editor.on('docChange', (c) => {
      if (!this.session && c.kind !== 'pixels') this.notify();
    });
    editor.on('document', () => this.notify());
    document.addEventListener('selectionchange', () => {
      if (this.session && document.activeElement === this.session.textarea) this.restartBlink();
    });
  }

  /** Přihlásí posluchače změny písma (lišta voleb, panel Text); vrací odhlášení. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    this.listeners.forEach((l) => l());
  }

  get editing(): boolean {
    return this.session !== null;
  }

  pointerDown(p: ToolPointer): void {
    if (p.button !== 0) return;
    const handle = this.handleAt(p.screenX, p.screenY);
    if (handle && this.session?.data.box) {
      this.resizing = { handle, x: p.x, y: p.y, box: { ...this.session.data.box } };
      return;
    }
    // Klik na plátno mimo textové pole rozpracovaný text potvrdí.
    if (this.session) this.commit();
    const hit = this.textLayerAt(p.x, p.y);
    if (hit) this.editLayer(hit.id);
    else this.pending = { x: p.x, y: p.y, x2: p.x, y2: p.y };
  }

  pointerMove(p: ToolPointer): void {
    if (this.resizing) return this.resizeTo(p.x, p.y);
    if (this.pending) {
      this.pending.x2 = p.x;
      this.pending.y2 = p.y;
      this.editor.notifyView();
    }
  }

  pointerUp(): void {
    if (this.resizing) {
      this.resizing = null;
      this.session?.textarea.focus();
      return;
    }
    const d = this.pending;
    if (!d) return;
    this.pending = null;
    const w = Math.abs(d.x2 - d.x);
    const hh = Math.abs(d.y2 - d.y);
    if (w >= MIN_BOX && hh >= MIN_BOX) this.createBox(Math.min(d.x, d.x2), Math.min(d.y, d.y2), Math.round(w), Math.round(hh));
    else this.createAt(d.x, d.y);
  }

  cursorAt(p: ToolPointer): string | null {
    const h = this.handleAt(p.screenX, p.screenY);
    return h === 'right' ? 'ew-resize' : h === 'bottom' ? 'ns-resize' : h === 'corner' ? 'nwse-resize' : null;
  }

  deactivate(): void {
    this.pending = null;
    this.resizing = null;
    this.commit();
  }

  /** Tažení úchytu rámečku do bodu dokumentu. */
  private resizeTo(x: number, y: number): void {
    const r = this.resizing;
    if (!r || !this.session?.data.box) return;
    const w = r.handle === 'bottom' ? r.box.width : Math.max(MIN_BOX, Math.round(r.box.width + x - r.x));
    const hh = r.handle === 'right' ? r.box.height : Math.max(MIN_BOX, Math.round(r.box.height + y - r.y));
    this.update({ box: { width: w, height: hh } });
  }

  /** Bod okna → obrazovka plátna a dokument. */
  private fromClient(clientX: number, clientY: number): { sx: number; sy: number; x: number; y: number } | null {
    const view = document.querySelector<HTMLCanvasElement>('.viewport-canvas');
    if (!view) return null;
    const r = view.getBoundingClientRect();
    const sx = clientX - r.left;
    const sy = clientY - r.top;
    return { sx, sy, ...this.editor.viewport.toDoc(sx, sy) };
  }

  /** Obdélník rámečku odstavcového textu na obrazovce. */
  private boxScreenRect(): { x: number; y: number; w: number; h: number } | null {
    const s = this.session;
    const box = s?.data.box;
    if (!s || !box) return null;
    const a = this.editor.viewport.toScreen(s.layer.x + padX(s.data), s.layer.y + padY(s.data));
    const z = this.editor.viewport.zoom;
    return { x: a.x, y: a.y, w: box.width * z, h: box.height * z };
  }

  /** Úchyt rámečku pod bodem obrazovky (pravá hrana, spodní hrana, roh). */
  private handleAt(sx: number, sy: number): BoxHandle | null {
    const r = this.boxScreenRect();
    if (!r) return null;
    const near = (a: number, b: number) => Math.abs(a - b) <= 6;
    if (near(sx, r.x + r.w) && near(sy, r.y + r.h)) return 'corner';
    if (near(sx, r.x + r.w) && sy > r.y && sy < r.y + r.h) return 'right';
    if (near(sy, r.y + r.h) && sx > r.x && sx < r.x + r.w) return 'bottom';
    return null;
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' && !this.session) {
      const layer = this.editor.doc.activeLayer;
      if (layer?.text) {
        this.editLayer(layer.id);
        return true;
      }
    }
    return false;
  }

  /** Nejvyšší viditelná textová vrstva pod bodem dokumentu. */
  private textLayerAt(x: number, y: number): Layer | null {
    const layers = this.editor.doc.layers;
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i];
      if (l.visible && l.text && x >= l.x && y >= l.y && x < l.x + l.width && y < l.y + l.height) return l;
    }
    return null;
  }

  private currentStyle(): TextData {
    return { ...this.style, content: '', color: this.editor.settings.color };
  }

  /** Nová textová vrstva s účařím v bodě kliknutí. */
  createAt(x: number, y: number): void {
    this.createWith(this.currentStyle(), x, y);
  }

  /** Nový odstavcový text v rámečku (levý horní roh a rozměry v px dokumentu). */
  createBox(x: number, y: number, width: number, height: number): void {
    this.createWith({ ...this.currentStyle(), box: { width, height } }, x, y);
  }

  private createWith(data: TextData, x: number, y: number): void {
    const { editor } = this;
    const canvas = renderText(data);
    const pos = positionForClick(x, y, data, canvas.width);
    const layer = new Layer(canvas.width, canvas.height, { name: 'Text', ...pos });
    layer.setCanvas(canvas);
    const active = editor.doc.activeLayerId;
    const add = new AddLayerCommand(editor.doc, layer, active ? editor.doc.indexOf(active) + 1 : editor.doc.layers.length, 'Vodorovný text');
    add.do();
    this.begin(layer, data, add, null);
  }

  /** Úprava existující textové vrstvy. */
  editLayer(id: string): void {
    const { editor } = this;
    if (this.session?.layer.id === id) return;
    this.commit();
    const layer = editor.doc.getLayer(id);
    const data = layer?.text;
    if (!layer || !data || editor.isLocked(layer, 'lockPixels')) return;
    if (editor.activeTool !== this) editor.setTool(this.id);
    editor.doc.setActive(id);
    editor.setMaskTarget(false);
    this.begin(layer, data, null, captureLayer(layer));
    // Text z PSD (pixely z Photoshopu) se hned vykreslí editorem, aby kurzor seděl na písmenech.
    if (data.origin) this.update({});
  }

  private begin(layer: Layer, data: TextData, add: AddLayerCommand | null, before: LayerState | null): void {
    const textarea = h('textarea', { class: 'text-editor', spellcheck: false, wrap: data.box ? 'soft' : 'off' });
    textarea.value = data.content;
    textarea.addEventListener('input', () => this.update({ content: textarea.value }));
    // Kurzor a výběr myší podle rozložení editoru (textové pole má jen přibližně stejné zalomení).
    textarea.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      textarea.focus();
      // Úchyty rámečku leží i nad textovým polem.
      const at = this.fromClient(e.clientX, e.clientY);
      const handle = at && this.handleAt(at.sx, at.sy);
      if (at && handle && this.session?.data.box) {
        this.resizing = { handle, x: at.x, y: at.y, box: { ...this.session.data.box } };
        textarea.setPointerCapture(e.pointerId);
        return;
      }
      const i = this.indexAtClient(e.clientX, e.clientY);
      if (i === null) return;
      if (e.detail >= 2) {
        this.selectWord(i);
        return;
      }
      const anchor = e.shiftKey ? (textarea.selectionDirection === 'backward' ? textarea.selectionEnd : textarea.selectionStart) : i;
      this.selectAnchor = anchor;
      this.setSelection(anchor, i);
      textarea.setPointerCapture(e.pointerId);
    });
    textarea.addEventListener('pointermove', (e) => {
      const at = this.fromClient(e.clientX, e.clientY);
      if (this.resizing) {
        if (at) this.resizeTo(at.x, at.y);
        return;
      }
      if (at && !e.buttons) {
        const handle = this.handleAt(at.sx, at.sy);
        textarea.style.cursor = handle === 'right' ? 'ew-resize' : handle === 'bottom' ? 'ns-resize' : handle === 'corner' ? 'nwse-resize' : '';
      }
      if (this.selectAnchor === null) return;
      const i = this.indexAtClient(e.clientX, e.clientY);
      if (i !== null) this.setSelection(this.selectAnchor, i);
    });
    const endSelect = () => {
      this.selectAnchor = null;
      this.resizing = null;
    };
    textarea.addEventListener('pointerup', endSelect);
    textarea.addEventListener('pointercancel', endSelect);
    textarea.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        this.cancel();
      } else if ((e.key === 'Enter' && (e.ctrlKey || e.metaKey)) || e.code === 'NumpadEnter') {
        e.preventDefault();
        this.commit();
      }
    });
    textarea.addEventListener('pointerdown', (e) => e.stopPropagation());
    document.body.append(textarea);
    const unsubscribe = this.editor.on('view', () => this.place());
    this.session = { layer, add, before, beforeName: layer.name, data: { ...data }, layout: measureLayout(data), textarea, unsubscribe };
    this.place();
    this.restartBlink();
    this.notify();
    // Fokus zůstane i po dokončení kliknutí – CanvasView v tom případě ruší výchozí akci mousedown.
    textarea.focus();
    textarea.select();
    this.editor.notifyView();
  }

  /** Změna textu nebo písma během úprav – vrstva se překreslí naživo (bez historie). */
  private update(patch: Partial<TextData>): void {
    const s = this.session;
    if (!s) return;
    s.data = { ...s.data, ...patch };
    this.editor.doc.setLayerState(s.layer.id, this.editor.textLayerState(s.layer, s.data));
    s.layout = measureLayout(s.data);
    s.textarea.wrap = s.data.box ? 'soft' : 'off';
    this.place();
    this.restartBlink();
  }

  /** Index v textu pod bodem okna (null = mimo plátno). */
  private indexAtClient(clientX: number, clientY: number): number | null {
    const s = this.session;
    const p = this.fromClient(clientX, clientY);
    if (!s || !p) return null;
    return indexAtPoint(s.layout, p.x - s.layer.x, p.y - s.layer.y);
  }

  private setSelection(anchor: number, focus: number): void {
    const ta = this.session?.textarea;
    if (!ta) return;
    if (focus < anchor) ta.setSelectionRange(focus, anchor, 'backward');
    else ta.setSelectionRange(anchor, focus, 'forward');
    this.restartBlink();
  }

  /** Dvojklik: slovo kolem indexu. */
  private selectWord(i: number): void {
    const text = this.session?.data.content ?? '';
    const word = /[\p{L}\p{N}_]/u;
    let a = i;
    let b = i;
    while (a > 0 && word.test(text[a - 1])) a--;
    while (b < text.length && word.test(text[b])) b++;
    this.setSelection(a, b);
  }

  /** Kurzor po změně hned viditelný, pak bliká. */
  private restartBlink(): void {
    window.clearInterval(this.blink);
    this.caretOn = true;
    this.editor.notifyView();
    if (!this.session) return;
    this.blink = window.setInterval(() => {
      this.caretOn = !this.caretOn;
      this.editor.notifyView();
    }, 530);
  }

  /** Umístí textové pole přesně nad vykreslený text (souřadnice obrazovky). */
  private place(): void {
    const s = this.session;
    const view = document.querySelector<HTMLCanvasElement>('.viewport-canvas');
    if (!s || !view) return;
    const { zoom } = this.editor.viewport;
    const r = view.getBoundingClientRect();
    const p = this.editor.viewport.toScreen(s.layer.x, s.layer.y);
    const d = s.data;
    Object.assign(s.textarea.style, {
      left: `${r.left + p.x}px`,
      top: `${r.top + p.y}px`,
      width: `${s.layer.width * zoom}px`,
      height: `${s.layer.height * zoom}px`,
      padding: `${padY(d) * zoom}px ${padX(d) * zoom}px`,
      font: cssFont(d, d.size * zoom),
      lineHeight: `${d.size * d.lineHeight * zoom}px`,
      letterSpacing: `${trackingPx(d) * zoom}px`,
      textAlign: d.align === 'justify' ? 'left' : d.align,
      whiteSpace: d.box ? 'pre-wrap' : 'pre',
    });
    s.textarea.scrollLeft = 0;
    s.textarea.scrollTop = 0;
  }

  private end(): EditSession | null {
    const s = this.session;
    if (!s) return null;
    this.session = null;
    this.selectAnchor = null;
    window.clearInterval(this.blink);
    s.unsubscribe();
    s.textarea.remove();
    this.notify();
    this.editor.notifyView();
    return s;
  }

  /** Potvrdí úpravy jako jeden krok historie. Prázdný text vrstvu odstraní. */
  commit(): void {
    const s = this.end();
    if (!s) return;
    const { editor } = this;
    const { doc } = editor;
    const empty = !s.data.content.trim();
    if (s.add) {
      if (empty) return s.add.undo();
      s.layer.name = autoLayerName(s.data.content);
      editor.history.push(s.add);
      return;
    }
    if (!s.before) return;
    if (empty) {
      doc.setLayerState(s.layer.id, s.before);
      editor.execute(new RemoveLayerCommand(doc, s.layer.id, 'Smazat text'));
      return;
    }
    if (s.layer.canvas === s.before.canvas) return;
    // Beze změny textu i písma (jen otevřeno a zavřeno) se vrátí původní pixely – žádný krok historie.
    const { origin: _o, ...now } = s.data;
    const { origin: _p, ...was } = getTextData(s.before.canvas) ?? s.data;
    if (JSON.stringify(now) === JSON.stringify(was)) {
      doc.setLayerState(s.layer.id, s.before);
      return;
    }
    const cmds: Command[] = [new LayerStateCommand(doc, s.layer.id, s.before, captureLayer(s.layer), 'Upravit text')];
    // Název odvozený z textu se aktualizuje, ručně přejmenovaná vrstva si název nechá.
    const oldText = getTextData(s.before.canvas)?.content ?? null;
    const newName = autoLayerName(s.data.content);
    if (oldText !== null && s.beforeName === autoLayerName(oldText) && newName !== s.beforeName) {
      const rename = new SetLayerPropsCommand(doc, s.layer.id, { name: s.beforeName }, { name: newName }, 'Přejmenovat');
      rename.do();
      cmds.push(rename);
    }
    editor.history.push(cmds.length === 1 ? cmds[0] : new MacroCommand('Upravit text', cmds));
  }

  /** Zahodí rozpracované úpravy. */
  cancel(): void {
    const s = this.end();
    if (!s) return;
    if (s.add) s.add.undo();
    else if (s.before) this.editor.doc.setLayerState(s.layer.id, s.before);
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    const { viewport } = editor;
    const dashed = (x: number, y: number, w: number, hh: number) => {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w), Math.round(hh));
      ctx.lineDashOffset = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w), Math.round(hh));
      ctx.restore();
    };
    const pend = this.pending;
    if (pend) {
      const a = viewport.toScreen(Math.min(pend.x, pend.x2), Math.min(pend.y, pend.y2));
      const z = viewport.zoom;
      dashed(a.x, a.y, Math.abs(pend.x2 - pend.x) * z, Math.abs(pend.y2 - pend.y) * z);
    }
    const s = this.session;
    if (!s) return;
    const z = viewport.zoom;
    const box = this.boxScreenRect();
    if (box) {
      dashed(box.x, box.y, box.w, box.h);
      // Úchyty (pravá hrana, spodní hrana, roh) a značka přetečení jako ve Photoshopu.
      ctx.save();
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#000';
      for (const [hx, hy] of [
        [box.x + box.w, box.y + box.h / 2],
        [box.x + box.w / 2, box.y + box.h],
        [box.x + box.w, box.y + box.h],
      ]) {
        ctx.fillRect(Math.round(hx) - 3, Math.round(hy) - 3, 7, 7);
        ctx.strokeRect(Math.round(hx) - 2.5, Math.round(hy) - 2.5, 6, 6);
      }
      if (s.layout.overflow) {
        const x = Math.round(box.x + box.w) - 14;
        const y = Math.round(box.y + box.h) - 14;
        ctx.fillRect(x - 5, y - 5, 11, 11);
        ctx.strokeRect(x - 4.5, y - 4.5, 10, 10);
        ctx.beginPath();
        ctx.moveTo(x - 3, y + 0.5);
        ctx.lineTo(x + 4, y + 0.5);
        ctx.moveTo(x + 0.5, y - 3);
        ctx.lineTo(x + 0.5, y + 4);
        ctx.stroke();
      }
      ctx.restore();
    } else {
      const a = viewport.toScreen(s.layer.x, s.layer.y);
      dashed(a.x, a.y, s.layer.width * z, s.layer.height * z);
    }
    // Výběr a kurzor podle rozložení editoru.
    const ta = s.textarea;
    if (document.activeElement !== ta) return;
    const L = s.layout;
    const toScreen = (x: number, y: number) => viewport.toScreen(s.layer.x + x, s.layer.y + y);
    const lh = L.lineHeight * z;
    if (ta.selectionStart !== ta.selectionEnd) {
      ctx.save();
      ctx.fillStyle = 'rgba(58, 142, 230, 0.4)';
      for (const row of L.rows) {
        const a = Math.max(ta.selectionStart, row.start);
        const b = Math.min(ta.selectionEnd, row.end);
        // Výběr přes konec odstavce (Enter) ukáže kousek za koncem řádku.
        const pastEnd = ta.selectionEnd > row.end && ta.selectionStart <= row.end;
        if (a > b || (a === b && !pastEnd)) continue;
        const x0 = L.padX + row.x + row.positions[a - row.start];
        const x1 = L.padX + row.x + row.positions[b - row.start] + (pastEnd ? s.data.size * 0.25 : 0);
        const p = toScreen(x0, L.padY + row.y);
        ctx.fillRect(p.x, p.y, (x1 - x0) * z, lh);
      }
      ctx.restore();
    } else if (this.caretOn) {
      const c = caretPosition(L, ta.selectionStart);
      const p = toScreen(c.x, c.y);
      ctx.save();
      ctx.fillStyle = s.data.color;
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.fillRect(Math.round(p.x), p.y, Math.max(1, Math.round(z)), lh);
      ctx.restore();
    }
  }

  /** Písmo, na které se volby právě vztahují: upravovaný text, aktivní textová vrstva, nebo výchozí. */
  optionsSource(): { data: TextData; layerId: string | null } {
    if (this.session) return { data: this.session.data, layerId: this.session.layer.id };
    const layer = this.editor.doc.activeLayer;
    if (layer?.text) return { data: layer.text, layerId: layer.id };
    return { data: this.currentStyle(), layerId: null };
  }

  /**
   * Změna volby: během úprav naživo, u aktivní textové vrstvy jako krok historie, jinak jen výchozí písmo.
   * Rámeček odstavcového textu patří jen vrstvě (do výchozího písma se nepřenáší).
   */
  applyOption(patch: Partial<TextData>, label: string): void {
    const { color: _c, content: _t, box: _b, origin: _o, ...stylePatch } = patch;
    Object.assign(this.style, stylePatch);
    if (this.session) {
      this.update(patch);
      this.session.textarea.focus();
      return;
    }
    const { data, layerId } = this.optionsSource();
    if (layerId) this.editor.setTextData(layerId, { ...data, ...patch }, label);
    else if (patch.color) this.editor.updateSettings({ color: patch.color });
    this.notify();
  }

  /**
   * Bodový text ↔ odstavcový: bodový dostane rámeček velikosti svého obsahu, odstavcový rámeček ztratí
   * (řádky zůstanou podle Enter).
   */
  toggleBox(): void {
    const { data, layerId } = this.optionsSource();
    if (!layerId) return;
    if (data.box) return this.applyOption({ box: undefined }, 'Převést na bodový text');
    const l = measureLayout(data);
    this.applyOption({ box: { width: Math.ceil(l.contentWidth), height: Math.ceil(l.height - 2 * l.padY) } }, 'Převést na odstavcový text');
  }

  createOptions(): ToolOptionsUI {
    const family = selectField(null, FONT_FAMILIES, this.style.family, (v) => this.applyOption({ family: v }, 'Písmo')) as HTMLSelectElement;
    const style = selectField(null, FONT_STYLES, this.style.style, (v) => this.applyOption({ style: v as FontStyle }, 'Řez písma')) as HTMLSelectElement;
    const size = new SliderField({
      label: 'Velikost:',
      value: this.style.size,
      min: 1,
      max: 999,
      unit: ' px',
      onCommit: (v) => this.applyOption({ size: v }, 'Velikost písma'),
    });
    const color = h('input', { type: 'color', class: 'color-input', title: 'Barva textu' });
    color.addEventListener('change', () => this.applyOption({ color: color.value }, 'Barva textu'));
    const lineHeight = new SliderField({
      label: 'Řádkování:',
      value: Math.round(this.style.lineHeight * 100),
      min: 50,
      max: 300,
      unit: '%',
      onCommit: (v) => this.applyOption({ lineHeight: v / 100 }, 'Řádkování'),
    });
    let alignButtons: HTMLElement | null = null;
    const alignHost = h('span', {});
    const renderAlign = (align: TextAlign) => {
      alignButtons = segmented(
        [
          { icon: AlignLeft, title: 'Zarovnat vlevo' },
          { icon: AlignCenter, title: 'Zarovnat na střed' },
          { icon: AlignRight, title: 'Zarovnat vpravo' },
          { icon: AlignJustify, title: 'Do bloku (odstavcový text, poslední řádek vlevo)' },
        ],
        ALIGNS.indexOf(align),
        (i) => this.applyOption({ align: ALIGNS[i] }, 'Zarovnání textu'),
      );
      alignHost.replaceChildren(alignButtons);
    };

    const commit = iconButton(Check, 'Potvrdit (Ctrl+Enter)', () => this.commit());
    const cancel = iconButton(X, 'Zrušit (Esc)', () => this.cancel());
    // Tlačítka voleb nesmí vzít textovému poli fokus dřív, než se změna použije.
    for (const el of [commit, cancel]) el.addEventListener('pointerdown', (e) => e.preventDefault());

    const sync = () => {
      const { data } = this.optionsSource();
      // Písmo převzaté z PSD nemusí být v seznamu – doplní se.
      if (![...family.options].some((o) => o.value === data.family)) family.add(new Option(data.family, data.family));
      family.value = data.family;
      style.value = data.style;
      size.setValue(Math.round(data.size));
      color.value = data.color;
      lineHeight.setValue(Math.round(data.lineHeight * 100));
      renderAlign(data.align);
      commit.disabled = cancel.disabled = !this.session;
    };
    const unsubscribers = [
      this.onChange(sync),
      this.editor.on('settings', () => {
        if (!this.optionsSource().layerId) sync();
      }),
    ];
    const panel = iconButton(PanelRight, 'Panel Znak a odstavec', () => this.editor.actions.run('window.character'));
    panel.addEventListener('pointerdown', (e) => e.preventDefault());
    sync();
    return {
      element: h(
        'div',
        { class: 'tool-options' },
        family,
        style,
        size.element,
        h('label', { class: 'opt-field' }, 'Barva:', color),
        lineHeight.element,
        alignHost,
        panel,
        separator(),
        cancel,
        commit,
      ),
      dispose: () => unsubscribers.forEach((u) => u()),
    };
  }
}
