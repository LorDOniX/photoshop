import { Check, Crop, X } from 'lucide';
import type { Editor } from '../core/Editor';
import type { Command } from '../core/History';
import { straightenAngle, straightenCropSize } from '../core/measure';
import { dragHandle, identityTransform, type Point, type Transform } from '../core/transform/geometry';
import { checkbox, iconButton, selectField, separator, textButton } from '../ui/controls';
import { h } from '../ui/dom';
import { cursorForHit, drawBox, hitTestBox, type BoxHit } from './boxHandles';
import type { Tool, ToolOptionsUI, ToolPointer } from './Tool';

const RATIOS: Array<{ value: string; label: string }> = [
  { value: 'free', label: 'Volný poměr' },
  { value: 'original', label: 'Původní poměr' },
  { value: '1:1', label: '1 : 1' },
  { value: '4:3', label: '4 : 3' },
  { value: '3:2', label: '3 : 2' },
  { value: '16:9', label: '16 : 9' },
  { value: '3:4', label: '3 : 4 (na výšku)' },
  { value: '2:3', label: '2 : 3 (na výšku)' },
];

/**
 * Oříznutí (C): rámeček přes celé plátno, úchyty mění velikost, tažení uvnitř posouvá,
 * tažení mimo rámeček vytvoří nový. Enter / ✓ ořízne, Esc / ✗ vrátí rámeček na celé plátno.
 * *Narovnat*: tažením se natáhne čára, která má být vodorovná (nebo svislá) – obraz se otočí (krok historie) a rámeček
 * se nastaví na největší obdélník bez průhledných rohů. Další čára otočení upraví, Esc ho vrátí.
 */
export class CropTool implements Tool {
  readonly id = 'crop';
  readonly name = 'Oříznutí';
  readonly icon = Crop;
  readonly shortcut = 'C';
  readonly cursor = 'crosshair';
  private rect: Transform | null = null;
  private ratio = 'free';
  private deletePixels = true;
  private drag: { hit: BoxHit; start: Transform; from: Point } | null = null;
  private sizeLabel: HTMLElement | null = null;
  /** Režim narovnání (tlačítko Narovnat) a právě tažená čára. */
  private straightenMode = false;
  private straightenButton: HTMLButtonElement | null = null;
  private line: { a: Point; b: Point } | null = null;
  /** Otočení z narovnání, které Esc vrátí (dokud je posledním krokem historie), a jeho celkový úhel. */
  private rotation: { command: Command; angle: number } | null = null;

  constructor(private readonly editor: Editor) {
    editor.on('document', () => {
      this.rect = null;
      this.rotation = null;
    });
    editor.on('docChange', (c) => {
      if (c.kind === 'size') this.rect = null;
    });
  }

  /** Aktuální rámeček (výchozí = celé plátno). */
  private get box(): Transform {
    return this.rect ?? identityTransform(0, 0, this.editor.doc.width, this.editor.doc.height);
  }

  private ratioValue(): number | null {
    if (this.ratio === 'free') return null;
    if (this.ratio === 'original') return this.editor.doc.width / this.editor.doc.height;
    const [a, b] = this.ratio.split(':').map(Number);
    return a / b;
  }

  /** Přizpůsobí rámeček zvolenému poměru (zmenší se kolem středu). */
  private applyRatio(): void {
    const r = this.ratioValue();
    if (!r) return;
    const t = this.box;
    const w = Math.min(t.w, t.h * r);
    this.rect = { ...t, w, h: w / r };
    this.changed();
  }

  activate(): void {
    this.rect = null;
    this.rotation = null;
  }

  deactivate(): void {
    this.line = null;
    this.setStraighten(false);
  }

  private setStraighten(on: boolean): void {
    this.straightenMode = on;
    this.straightenButton?.classList.toggle('active', on);
    this.editor.notifyView();
  }

  /** Otočí obraz podle natažené čáry a nastaví rámeček bez průhledných rohů. */
  private straighten(l: { a: Point; b: Point }): void {
    const { editor } = this;
    const a = editor.viewport.toScreen(l.a.x, l.a.y);
    const b = editor.viewport.toScreen(l.b.x, l.b.y);
    if (Math.hypot(b.x - a.x, b.y - a.y) < 4) return;
    const rot = straightenAngle(l);
    if (Math.abs(rot) < 1e-6) return;
    const { history } = editor;
    let angle = rot;
    // Opakované narovnání nahradí předchozí otočení (jinak by se zvětšovalo plátno i ořez dvakrát).
    if (this.rotation && history.entries[history.position - 1] === this.rotation.command) {
      history.undo();
      angle += this.rotation.angle;
    }
    const W = editor.doc.width;
    const H = editor.doc.height;
    editor.rotateDocumentBy(angle, false, 'Narovnat');
    this.rotation = { command: history.entries[history.position - 1], angle };
    const inner = straightenCropSize(W, H, angle);
    const { width, height } = editor.doc;
    this.rect = identityTransform(Math.round((width - inner.width) / 2), Math.round((height - inner.height) / 2), inner.width, inner.height);
    this.applyRatio();
    this.changed();
  }

  pointerDown(p: ToolPointer): void {
    if (p.button !== 0) return;
    if (this.straightenMode) {
      this.line = { a: { x: p.x, y: p.y }, b: { x: p.x, y: p.y } };
      return;
    }
    const t = this.box;
    let hit = hitTestBox(this.editor, t, p, { rotate: false, edges: !this.ratioValue() });
    // Výchozí rámeček (celé plátno): tah uvnitř nakreslí nový rámeček, jako ve Photoshopu.
    if (!this.rect && hit.kind === 'move') hit = { kind: 'outside' };
    // Nový rámeček začíná v přichyceném bodě (vodítka, okraje).
    this.drag = { hit, start: t, from: hit.kind === 'outside' ? this.editor.snap(p) : { x: p.x, y: p.y } };
  }

  pointerMove(pointer: ToolPointer): void {
    if (this.line) {
      this.line.b = { x: pointer.x, y: pointer.y };
      this.editor.notifyView();
      return;
    }
    const d = this.drag;
    if (!d) return;
    // Úchyty a nový rámeček se přichytávají, posun celého rámečku ne.
    const p = d.hit.kind === 'move' ? pointer : { ...pointer, ...this.editor.snap(pointer) };
    const ratio = this.ratioValue();
    if (d.hit.kind === 'handle') this.rect = dragHandle(d.start, d.hit.handle, p, !!ratio, p.altKey);
    else if (d.hit.kind === 'move') this.rect = { ...d.start, cx: d.start.cx + (p.x - d.from.x), cy: d.start.cy + (p.y - d.from.y) };
    else {
      // Nový rámeček tažením.
      let w = p.x - d.from.x;
      let hh = p.y - d.from.y;
      if (ratio || p.shiftKey) {
        const r = ratio ?? 1;
        const size = Math.max(Math.abs(w), Math.abs(hh) * r);
        w = Math.sign(w || 1) * size;
        hh = Math.sign(hh || 1) * (size / r);
      }
      if (Math.abs(w) < 1 || Math.abs(hh) < 1) return;
      this.rect = identityTransform(Math.min(d.from.x, d.from.x + w), Math.min(d.from.y, d.from.y + hh), Math.abs(w), Math.abs(hh));
    }
    this.changed();
  }

  pointerUp(): void {
    this.drag = null;
    const l = this.line;
    if (!l) return;
    this.line = null;
    this.setStraighten(false);
    this.straighten(l);
  }

  cursorAt(p: ToolPointer): string | null {
    if (this.drag) return null;
    if (this.straightenMode) return 'crosshair';
    const hit = hitTestBox(this.editor, this.box, p, { rotate: false, edges: !this.ratioValue() });
    return !this.rect && hit.kind === 'move' ? 'crosshair' : cursorForHit(hit, this.box);
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Enter') this.commit();
    else if (e.key === 'Escape') this.reset();
    else return false;
    return true;
  }

  private reset(): void {
    if (this.line || this.straightenMode) {
      this.line = null;
      this.setStraighten(false);
      return;
    }
    const { history } = this.editor;
    // Zrušení vrátí i otočení z narovnání, pokud po něm nic dalšího nebylo.
    if (this.rotation && history.entries[history.position - 1] === this.rotation.command) history.undo();
    this.rotation = null;
    this.rect = null;
    this.changed();
  }

  private commit(): void {
    const t = this.box;
    const x = Math.round(t.cx - t.w / 2);
    const y = Math.round(t.cy - t.h / 2);
    const rect = { x, y, width: Math.max(1, Math.round(t.w)), height: Math.max(1, Math.round(t.h)) };
    const { doc } = this.editor;
    this.rect = null;
    this.rotation = null;
    if (rect.x === 0 && rect.y === 0 && rect.width === doc.width && rect.height === doc.height) return;
    this.editor.cropDocument(rect, this.deletePixels);
  }

  private changed(): void {
    const t = this.box;
    if (this.sizeLabel) this.sizeLabel.textContent = `${Math.round(t.w)} × ${Math.round(t.h)} px`;
    this.editor.notifyView();
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    const t = this.box;
    const vp = editor.viewport;
    const a = vp.toScreen(t.cx - t.w / 2, t.cy - t.h / 2);
    const b = vp.toScreen(t.cx + t.w / 2, t.cy + t.h / 2);
    ctx.save();
    // Ztmavení všeho mimo rámeček.
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath();
    ctx.rect(0, 0, vp.width, vp.height);
    ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.fill('evenodd');
    ctx.restore();
    drawBox(ctx, editor, t, { edges: !this.ratioValue(), thirds: true });
    const l = this.line;
    if (!l) return;
    const la = vp.toScreen(l.a.x, l.a.y);
    const lb = vp.toScreen(l.b.x, l.b.y);
    ctx.save();
    for (const [color, width] of [
      ['rgba(0,0,0,0.85)', 3],
      ['#fff', 1],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(la.x, la.y);
      ctx.lineTo(lb.x, lb.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  createOptions(): ToolOptionsUI {
    this.sizeLabel = h('span', { class: 'muted' });
    this.changed();
    this.straightenButton = textButton('Narovnat', () => this.setStraighten(!this.straightenMode), 'Natáhněte čáru podél horizontu – obraz se otočí a rámeček se ořízne');
    this.straightenButton.classList.toggle('active', this.straightenMode);
    const element = h(
      'div',
      { class: 'tool-options' },
      selectField(null, RATIOS, this.ratio, (v) => {
        this.ratio = v;
        this.applyRatio();
      }),
      this.sizeLabel,
      separator(),
      this.straightenButton,
      separator(),
      checkbox('Smazat oříznuté pixely', this.deletePixels, (v) => (this.deletePixels = v)),
      separator(),
      iconButton(X, 'Zrušit (Esc)', () => this.reset()),
      iconButton(Check, 'Oříznout (Enter)', () => this.commit()),
    );
    return {
      element,
      dispose: () => {
        this.sizeLabel = null;
        this.straightenButton = null;
      },
    };
  }
}
