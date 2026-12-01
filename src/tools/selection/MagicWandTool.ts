import { Wand } from 'lucide';
import type { Editor } from '../../core/Editor';
import { samplePixels } from '../../core/selection/raster';
import { floodSelectAsync } from '../../core/selection/selectionCompute';
import { withBusy } from '../../ui/busy';
import type { Tool, ToolOptionsUI, ToolPointer } from '../Tool';
import { selectionOptionsUI } from './selectionOptions';
import { nudgeSelection } from './outlineMove';

/**
 * Kouzelná hůlka – vybere oblast podobné barvy (tolerance, souvislé, ze všech vrstev). Výplň se počítá
 * ve výběrovém workeru; u velkého obrázku se mezitím ukáže indikátor a vstup se pozdrží.
 */
export class MagicWandTool implements Tool {
  readonly id = 'magic-wand';
  readonly name = 'Kouzelná hůlka';
  readonly icon = Wand;
  readonly shortcut = 'W';
  readonly cursor = 'crosshair';

  constructor(private readonly editor: Editor) {}

  pointerDown(p: ToolPointer): void {
    if (p.button !== 0) return;
    const { doc } = this.editor;
    const mode = this.editor.selectionModeFor(p);
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    if (x < 0 || y < 0 || x >= doc.width || y >= doc.height) {
      if (mode === 'replace') this.editor.deselect();
      return;
    }
    const o = this.editor.selectionOptions;
    const img = samplePixels(doc, o.sampleAll);
    void withBusy(floodSelectAsync(img, x, y, o.tolerance, o.contiguous), 'Vybírám…')
      .then((shape) => {
        // Mezitím přepnutá záložka – výsledek patří jinému dokumentu.
        if (this.editor.doc === doc) this.editor.applySelectionShape(shape, mode, this.name);
      })
      .catch((err) => console.error(err));
  }

  createOptions(): ToolOptionsUI {
    return selectionOptionsUI(this.editor, { wand: true });
  }

  keyDown(e: KeyboardEvent): boolean {
    return nudgeSelection(this.editor, e);
  }
}
