import { MacroCommand } from '../commands/layerCommands';
import { SetSelectionCommand } from '../commands/selectionCommands';
import { LayerStateCommand } from '../commands/stateCommands';
import { createCanvas, get2d } from '../canvas';
import type { Editor } from '../Editor';
import { captureLayer, type LayerState } from '../ImageDocument';
import type { Layer } from '../Layer';
import { extractPixels, maskToCanvas, rasterizeMask } from '../selection/raster';
import type { SelectionMask } from '../selection/SelectionMask';
import { identityTransform, sameTransform, sourceQuad, type Transform } from './geometry';
import { quadToQuad, type Mat3 } from './perspective';
import { clearSelected, composeOnto, renderTransformed, transformLayerState, type Piece } from './render';

/** Co se transformuje: celá vrstva, vybrané pixely vrstvy, nebo jen obrys výběru. */
export type TransformMode = 'layer' | 'pixels' | 'selection';

/**
 * Relace transformace: drží výchozí stav, umí průběžně aplikovat transformaci (náhled bez historie),
 * potvrdit (jeden krok historie) nebo zrušit (návrat do výchozího stavu).
 */
export class TransformSession {
  readonly initial: Transform;
  private current: Transform;

  private constructor(
    private readonly editor: Editor,
    readonly mode: TransformMode,
    private readonly layer: Layer | null,
    private readonly base: LayerState | null,
    private readonly cleared: LayerState | null,
    private readonly source: Piece,
    private readonly selection: SelectionMask | null,
  ) {
    this.initial = identityTransform(source.x, source.y, source.canvas.width, source.canvas.height);
    this.current = this.initial;
  }

  /**
   * Začne transformaci. `selectionOnly` = Výběr → Transformovat výběr; jinak se s výběrem transformují
   * vybrané pixely, bez výběru celá aktivní vrstva.
   */
  static start(editor: Editor, selectionOnly = false): TransformSession | null {
    const { doc } = editor;
    const sel = doc.selection;
    if (selectionOnly) {
      const b = sel?.bounds();
      if (!sel || !b) return null;
      const canvas = createCanvas(b.width, b.height);
      get2d(canvas).drawImage(maskToCanvas(sel), -b.x, -b.y);
      return new TransformSession(editor, 'selection', null, null, null, { canvas, x: b.x, y: b.y }, sel);
    }
    const layer = doc.activeLayer;
    if (!layer || layer.isGroup || editor.isLocked(layer, 'lockPixels') || editor.isLocked(layer, 'lockPosition')) return null;
    const base = captureLayer(layer);
    if (sel) {
      const piece = extractPixels(layer, sel);
      if (!piece) return null;
      return new TransformSession(editor, 'pixels', layer, base, clearSelected(base, sel), piece, sel);
    }
    return new TransformSession(editor, 'layer', layer, base, null, { canvas: layer.canvas, x: layer.x, y: layer.y }, null);
  }

  get transform(): Transform {
    return this.current;
  }

  /** Původní velikost zdroje (pro výpočet procent). */
  get sourceSize(): { width: number; height: number } {
    return { width: this.source.canvas.width, height: this.source.canvas.height };
  }

  /**
   * Náhled transformace (bez zápisu do historie). `preview` = rychlá kvalita u projektivního převzorkování
   * (během tažení); před potvrzením se transformace použije znovu v plné kvalitě.
   */
  apply(t: Transform, preview = false): void {
    this.current = t;
    this.previewQuality = preview && (!!t.quad || !!t.warp);
    const smooth = !this.previewQuality;
    const { doc } = this.editor;
    if (this.mode === 'selection') {
      doc.setSelection(this.transformedSelection(t, smooth));
      return;
    }
    if (this.mode === 'layer') {
      doc.setLayerState(this.layer!.id, transformLayerState(this.base!, t, smooth));
      return;
    }
    doc.setLayerState(this.layer!.id, composeOnto(this.cleared!, renderTransformed(this.source.canvas, t, smooth)));
    doc.setSelection(this.transformedSelection(t, smooth));
  }

  /** Poslední náhled byl v rychlé kvalitě. */
  private previewQuality = false;

  /**
   * Transformace jako homografie v souřadnicích dokumentu (rohy zdroje → nové rohy) – pro Transformovat znovu.
   * Zahrnuje posun, měřítko, otočení, převrácení i zkreslení; deformaci ne (pak null).
   */
  get matrix(): Mat3 | null {
    if (this.current.warp) return null;
    return quadToQuad(sourceQuad(this.initial), sourceQuad(this.current));
  }

  private transformedSelection(t: Transform, smooth = true): SelectionMask | null {
    if (!this.selection) return null;
    const sel = this.selection;
    // Výběr se ořízne na rámeček zdroje (u vybraných pixelů průnik s vrstvou) – jinak by se celý výběr
    // „smáčkl“ do rámečku pixelů.
    const { x, y, canvas } = this.source;
    const crop = createCanvas(canvas.width, canvas.height);
    get2d(crop).drawImage(maskToCanvas(sel), -x, -y);
    const piece = renderTransformed(crop, t, smooth);
    const mask = rasterizeMask(sel.width, sel.height, (ctx) => ctx.drawImage(piece.canvas, piece.x, piece.y));
    return mask.isEmpty() ? null : mask;
  }

  /** Zapíše transformaci do historie; false = nic se nezměnilo (stav se vrátil). */
  commit(label: string): boolean {
    const { doc, history } = this.editor;
    if (sameTransform(this.current, this.initial)) {
      this.cancel();
      return false;
    }
    if (this.previewQuality) this.apply(this.current);
    if (this.mode === 'selection') {
      history.push(new SetSelectionCommand(doc, this.selection, doc.selection, label));
      return true;
    }
    const layerCmd = new LayerStateCommand(doc, this.layer!.id, this.base!, captureLayer(this.layer!), label);
    if (this.mode === 'layer') history.push(layerCmd);
    else history.push(new MacroCommand(label, [layerCmd, new SetSelectionCommand(doc, this.selection, doc.selection, label)]));
    return true;
  }

  cancel(): void {
    const { doc } = this.editor;
    if (this.layer && this.base) doc.setLayerState(this.layer.id, this.base);
    if (this.mode !== 'layer') doc.setSelection(this.selection);
  }
}
