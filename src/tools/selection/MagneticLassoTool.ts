import { Magnet } from 'lucide';
import type { Editor } from '../../core/Editor';
import { polylineLength } from '../../core/selection/livewire';
import { polygonMask, samplePixels } from '../../core/selection/raster';
import { liveWireAsync, snapToEdgeAsync } from '../../core/selection/selectionCompute';
import type { SelectionMode } from '../../core/selection/SelectionMask';
import type { Tool, ToolOptionsUI, ToolPointer } from '../Tool';
import { strokePolyline } from './LassoTool';
import { selectionOptionsUI } from './selectionOptions';
import { nudgeSelection } from './outlineMove';

const CLOSE_DISTANCE = 8;
const DOUBLE_CLICK_MS = 350;

/**
 * Magnetické laso: klik = první kotva, pak stačí vést myš podél hrany – cesta se k hraně
 * „přilepí“ (livewire) a kotvy se přidávají automaticky podle frekvence.
 * Klik přidá kotvu ručně, dvojklik / Enter / klik na počátek uzavře, Backspace smaže kotvu, Esc zruší.
 * Mapa hran, přichycení i hledání cesty běží ve výběrovém workeru: naráz je rozpracovaný nejvýš jeden
 * požadavek (pohyb myši mezitím jen přepíše cíl) a odpověď ke změněné cestě se zahodí.
 */
export class MagneticLassoTool implements Tool {
  readonly id = 'lasso-magnetic';
  readonly name = 'Magnetické laso';
  readonly icon = Magnet;
  readonly shortcut = 'L';
  readonly cursor = 'crosshair';
  /** Pevná část cesty [x0, y0, ...]. */
  private path: number[] = [];
  /** Indexy (do `path` po dvojicích) kotevních bodů. */
  private anchors: number[] = [];
  /** Živý úsek od poslední kotvy ke kurzoru. */
  private live: number[] = [];
  private mode: SelectionMode = 'replace';
  private lastClick = { time: 0, x: 0, y: 0 };
  /** Mění se při zrušení / dokončení – odpovědi pro staré laso se zahodí. */
  private gen = 0;
  /** Mění se s každou změnou pevné cesty – živý úsek k ní musí navazovat. */
  private pathVersion = 0;
  private wireBusy = false;
  /** Poslední cíl (kurzor), ke kterému se má živý úsek spočítat. */
  private target: { x: number; y: number } | null = null;

  constructor(private readonly editor: Editor) {}

  private get active(): boolean {
    return this.path.length > 0;
  }

  private params() {
    const { selectionOptions: o, viewport } = this.editor;
    return {
      width: o.lassoWidth,
      minEdge: (o.lassoContrast / 100) * 255 * 0.5,
      // Vyšší frekvence = kratší úseky mezi automatickými kotvami (v px obrazovky).
      spacing: Math.max(12, 130 - o.lassoFrequency) / viewport.zoom,
    };
  }

  /** Složený obraz dokumentu (mezipaměť podle verze – v workeru se drží i jeho mapa hran). */
  private image(): ImageData {
    return samplePixels(this.editor.doc, 'all');
  }

  private lastPoint(): { x: number; y: number } {
    const n = this.path.length;
    return { x: this.path[n - 2], y: this.path[n - 1] };
  }

  /** Připojí živý úsek k pevné cestě a jeho konec udělá kotvou. */
  private commitLive(): void {
    if (this.live.length >= 4) {
      this.path.push(...this.live.slice(2));
      this.anchors.push(this.path.length / 2 - 1);
      this.pathVersion++;
    }
    this.live = [];
  }

  pointerDown(p: ToolPointer): void {
    if (p.button !== 0) return;
    const now = performance.now();
    const isDouble =
      now - this.lastClick.time < DOUBLE_CLICK_MS && Math.hypot(p.screenX - this.lastClick.x, p.screenY - this.lastClick.y) < 5;
    this.lastClick = { time: now, x: p.screenX, y: p.screenY };

    if (!this.active) {
      this.mode = this.editor.selectionModeFor(p);
      const gen = ++this.gen;
      const { doc } = this.editor;
      // Hned bod pod kurzorem; přichycený k hraně ho nahradí, dokud za ním nic nepřibylo.
      this.path = [Math.max(0, Math.min(doc.width - 1, Math.round(p.x))), Math.max(0, Math.min(doc.height - 1, Math.round(p.y)))];
      this.anchors = [0];
      this.live = [];
      const version = ++this.pathVersion;
      const prm = this.params();
      void snapToEdgeAsync(this.image(), p.x, p.y, prm.width, prm.minEdge)
        .then((s) => {
          if (gen !== this.gen || version !== this.pathVersion) return;
          this.path = [s.x, s.y];
          this.pathVersion++;
          this.editor.notifyView();
        })
        .catch((err) => console.error(err));
      return;
    }
    if (isDouble || this.nearStart(p)) {
      void this.finish();
      return;
    }
    this.commitLive();
  }

  pointerMove(p: ToolPointer): void {
    if (!this.active) return;
    this.target = { x: p.x, y: p.y };
    this.requestWire();
  }

  /** Spočítá živý úsek k poslednímu cíli (nejvýš jeden požadavek naráz). */
  private requestWire(): void {
    const to = this.target;
    if (this.wireBusy || !to || !this.active) return;
    this.wireBusy = true;
    const gen = this.gen;
    const version = this.pathVersion;
    const prm = this.params();
    let stale = false;
    liveWireAsync(this.image(), this.lastPoint(), to, { snapRadius: prm.width, minEdge: prm.minEdge, margin: prm.width + 8 })
      .then(({ path }) => {
        if (gen !== this.gen) return;
        if (version !== this.pathVersion) {
          stale = true;
          return;
        }
        this.live = path;
        if (polylineLength(path) > prm.spacing) this.commitLive();
        this.editor.notifyView();
      })
      .catch((err) => console.error(err))
      .finally(() => {
        this.wireBusy = false;
        // Kurzor se mezitím pohnul, nebo se změnila cesta – spočítat znovu k poslednímu cíli.
        if (gen === this.gen && (stale || this.target !== to)) this.requestWire();
      });
  }

  keyDown(e: KeyboardEvent): boolean {
    if (!this.active) return nudgeSelection(this.editor, e);
    if (e.key === 'Escape') this.cancel();
    else if (e.key === 'Enter') void this.finish();
    else if (e.key === 'Backspace') this.removeAnchor();
    else return false;
    this.editor.notifyView();
    return true;
  }

  deactivate(): void {
    this.cancel();
  }

  private removeAnchor(): void {
    this.live = [];
    if (this.anchors.length <= 1) return this.cancel();
    this.anchors.pop();
    const keep = this.anchors[this.anchors.length - 1];
    this.path.length = (keep + 1) * 2;
    this.pathVersion++;
  }

  private cancel(): void {
    this.path = [];
    this.anchors = [];
    this.live = [];
    this.target = null;
    this.gen++;
    this.pathVersion++;
  }

  private nearStart(p: ToolPointer): boolean {
    if (this.path.length + this.live.length < 8) return false;
    const s = this.editor.viewport.toScreen(this.path[0], this.path[1]);
    return Math.hypot(p.screenX - s.x, p.screenY - s.y) <= CLOSE_DISTANCE;
  }

  /** Uzavře laso livewirem zpět na začátek a vytvoří výběr (nástroj je hned volný pro další laso). */
  private async finish(): Promise<void> {
    this.commitLive();
    const path = this.path;
    const mode = this.mode;
    const { doc } = this.editor;
    const prm = this.params();
    const image = this.image();
    const last = this.lastPoint();
    this.cancel();
    this.editor.notifyView();
    let pts = path;
    if (path.length >= 4) {
      try {
        const closing = await liveWireAsync(image, last, { x: path[0], y: path[1] }, { snapRadius: null, minEdge: prm.minEdge, margin: prm.width + 8 });
        pts = [...path, ...closing.path.slice(2)];
      } catch (err) {
        console.error(err);
      }
    }
    if (this.editor.doc !== doc) return;
    if (pts.length < 6) {
      if (mode === 'replace') this.editor.deselect();
      this.editor.notifyView();
      return;
    }
    // Body jsou středy pixelů → posun o půl pixelu, aby obrys seděl na hranách.
    const shifted = pts.map((v) => v + 0.5);
    this.editor.applySelectionShape(polygonMask(doc.width, doc.height, shifted, this.editor.selectionOptions.antiAlias), mode, this.name);
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    if (!this.active) return;
    const shift = (pts: number[]) => pts.map((v) => v + 0.5);
    strokePolyline(ctx, editor, shift([...this.path, ...this.live.slice(2)]));
    ctx.save();
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#000';
    for (const a of this.anchors) {
      const s = editor.viewport.toScreen(this.path[a * 2] + 0.5, this.path[a * 2 + 1] + 0.5);
      ctx.fillRect(Math.round(s.x) - 2, Math.round(s.y) - 2, 5, 5);
      ctx.strokeRect(Math.round(s.x) - 2.5, Math.round(s.y) - 2.5, 6, 6);
    }
    ctx.restore();
  }

  createOptions(): ToolOptionsUI {
    return selectionOptionsUI(this.editor, { antiAlias: true, magnetic: true });
  }
}
