import { Minus, Plus } from 'lucide';
import { createCanvas, get2d } from '../core/canvas';
import type { Editor } from '../core/Editor';
import { MAX_ZOOM, MIN_ZOOM } from '../core/Viewport';
import { iconButton } from './controls';
import { h, rafThrottle } from './dom';

/*
 * Panel Navigátor: zmenšený náhled dokumentu s červeným rámečkem viditelné části. Klik mimo rámeček na to místo
 * přesune pohled, tažením (i rámečku) se pohled posouvá. Dole zoom: pole s procenty, tlačítka a posuvník
 * (logaritmický). Náhled obrazu se překresluje nejvýš 4× za sekundu, rámeček při každé změně pohledu – vše jen při
 * zobrazeném panelu.
 */

/** Rozsah posuvníku zoomu (logaritmická stupnice MIN_ZOOM..MAX_ZOOM). */
const SLIDER_MAX = 1000;
const THUMB_INTERVAL = 250;

const zoomToSlider = (z: number) => Math.round((Math.log(z / MIN_ZOOM) / Math.log(MAX_ZOOM / MIN_ZOOM)) * SLIDER_MAX);
const sliderToZoom = (v: number) => MIN_ZOOM * Math.pow(MAX_ZOOM / MIN_ZOOM, v / SLIDER_MAX);

export class NavigatorPanel {
  readonly element: HTMLElement;
  private readonly view: HTMLCanvasElement;
  private readonly box: HTMLElement;
  private readonly zoomInput: HTMLInputElement;
  private readonly slider: HTMLInputElement;
  /** Zmenšený obraz (v px zařízení) a jeho umístění v náhledu (CSS px). */
  private thumb: HTMLCanvasElement | null = null;
  private layout = { x: 0, y: 0, scale: 1 };
  private thumbVersion = -1;
  private thumbDoc: unknown = null;
  private lastThumb = 0;
  private thumbTimer = 0;
  /** Tažení pohledu: posun bodu pod kurzorem vůči středu pohledu (px dokumentu). */
  private drag: { pointerId: number; dx: number; dy: number } | null = null;
  private readonly checker: CanvasPattern | null;

  constructor(
    private readonly editor: Editor,
    /** Složený obraz dokumentu v plném rozlišení (mezipaměť rendereru). */
    private readonly composite: () => HTMLCanvasElement,
  ) {
    this.view = h('canvas', { class: 'navigator-view' });
    this.box = h('div', { class: 'navigator-box' }, this.view);
    this.zoomInput = h('input', {
      type: 'text',
      class: 'opt-input navigator-zoom',
      title: 'Zvětšení (Enter = použít)',
      onKeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter') this.applyZoomInput();
        if (e.key === 'Escape') this.update();
      },
      onChange: () => this.applyZoomInput(),
    });
    this.slider = h('input', {
      type: 'range',
      class: 'navigator-slider',
      min: '0',
      max: String(SLIDER_MAX),
      step: '1',
      title: 'Zvětšení',
      onInput: () => this.zoomTo(sliderToZoom(Number(this.slider.value))),
    });
    this.element = h(
      'div',
      { class: 'navigator-panel' },
      this.box,
      h(
        'div',
        { class: 'navigator-controls' },
        this.zoomInput,
        iconButton(Minus, 'Oddálit', () => this.step(-1)),
        this.slider,
        iconButton(Plus, 'Přiblížit', () => this.step(1)),
      ),
    );
    const tile = createCanvas(8, 8);
    const t = get2d(tile);
    t.fillStyle = '#fff';
    t.fillRect(0, 0, 8, 8);
    t.fillStyle = '#ccc';
    t.fillRect(0, 0, 4, 4);
    t.fillRect(4, 4, 4, 4);
    this.checker = get2d(this.view).createPattern(tile, 'repeat');

    this.view.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.view.addEventListener('pointermove', (e) => this.onPointerMove(e));
    const end = (e: PointerEvent) => {
      if (this.drag?.pointerId !== e.pointerId) return;
      this.drag = null;
      this.view.style.cursor = '';
    };
    this.view.addEventListener('pointerup', end);
    this.view.addEventListener('pointercancel', end);
    this.view.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.step(e.deltaY < 0 ? 1 : -1);
    }, { passive: false });

    new ResizeObserver(() => this.update(true)).observe(this.box);
    const update = rafThrottle(() => this.update());
    editor.on('view', update);
    editor.on('docChange', update);
    editor.on('document', () => requestAnimationFrame(() => this.update(true)));
  }

  /** Překreslí panel; `force` = i náhled obrazu (jinak jen po změně dokumentu, nejvýš 4× za sekundu). */
  update(force = false): void {
    if (!this.element.isConnected) return;
    const { doc } = this.editor;
    const stale = force || this.thumbDoc !== doc || this.thumbVersion !== doc.version || !this.thumb;
    if (stale) {
      const wait = force ? 0 : THUMB_INTERVAL - (performance.now() - this.lastThumb);
      if (wait <= 0) this.renderThumb();
      else if (!this.thumbTimer) {
        this.thumbTimer = window.setTimeout(() => {
          this.thumbTimer = 0;
          // Až po snímku rendereru, který mezipaměť složení obnoví.
          requestAnimationFrame(() => this.update(true));
        }, wait);
      }
    }
    this.draw();
    this.syncZoom();
  }

  /** Zmenšený obraz dokumentu na velikost náhledu. */
  private renderThumb(): void {
    const { doc } = this.editor;
    const dpr = window.devicePixelRatio || 1;
    const bw = Math.max(1, this.box.clientWidth);
    const bh = Math.max(1, this.box.clientHeight);
    const scale = Math.min((bw - 8) / doc.width, (bh - 8) / doc.height);
    if (!(scale > 0)) return;
    const w = Math.max(1, Math.round(doc.width * scale));
    const hh = Math.max(1, Math.round(doc.height * scale));
    this.layout = { x: Math.round((bw - w) / 2), y: Math.round((bh - hh) / 2), scale };
    const thumb = createCanvas(Math.max(1, Math.round(w * dpr)), Math.max(1, Math.round(hh * dpr)));
    const ctx = get2d(thumb);
    ctx.fillStyle = this.checker ?? '#fff';
    ctx.fillRect(0, 0, thumb.width, thumb.height);
    const c = this.composite();
    if (c.width === doc.width && c.height === doc.height) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(c, 0, 0, thumb.width, thumb.height);
    }
    this.thumb = thumb;
    this.thumbDoc = doc;
    this.thumbVersion = doc.version;
    this.lastThumb = performance.now();
  }

  /** Náhled + rámeček viditelné části pohledu. */
  private draw(): void {
    const dpr = window.devicePixelRatio || 1;
    const bw = this.box.clientWidth;
    const bh = this.box.clientHeight;
    const cw = Math.max(1, Math.round(bw * dpr));
    const ch = Math.max(1, Math.round(bh * dpr));
    if (this.view.width !== cw || this.view.height !== ch) {
      this.view.width = cw;
      this.view.height = ch;
      this.view.style.width = `${bw}px`;
      this.view.style.height = `${bh}px`;
    }
    const ctx = get2d(this.view);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    const thumb = this.thumb;
    if (!thumb) return;
    const { x, y, scale } = this.layout;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(thumb, x, y, thumb.width / dpr, thumb.height / dpr);
    const r = this.viewRect();
    // Rámeček oříznutý na náhled (při oddálení je pohled větší než dokument).
    const { doc } = this.editor;
    const x0 = x + Math.max(0, r.x) * scale;
    const y0 = y + Math.max(0, r.y) * scale;
    const x1 = x + Math.min(doc.width, r.x + r.width) * scale;
    const y1 = y + Math.min(doc.height, r.y + r.height) * scale;
    if (x1 <= x0 || y1 <= y0) return;
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ff2b2b';
    ctx.strokeRect(Math.round(x0) + 1, Math.round(y0) + 1, Math.max(1, Math.round(x1 - x0) - 2), Math.max(1, Math.round(y1 - y0) - 2));
  }

  /** Viditelná část dokumentu (px dokumentu). */
  private viewRect(): { x: number; y: number; width: number; height: number } {
    const vp = this.editor.viewport;
    const a = vp.toDoc(0, 0);
    return { x: a.x, y: a.y, width: vp.width / vp.zoom, height: vp.height / vp.zoom };
  }

  private toDoc(e: PointerEvent): { x: number; y: number } {
    const rect = this.view.getBoundingClientRect();
    const { x, y, scale } = this.layout;
    return { x: (e.clientX - rect.left - x) / scale, y: (e.clientY - rect.top - y) / scale };
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || !this.thumb) return;
    this.view.setPointerCapture(e.pointerId);
    const p = this.toDoc(e);
    const r = this.viewRect();
    const inside = p.x >= r.x && p.y >= r.y && p.x <= r.x + r.width && p.y <= r.y + r.height;
    // V rámečku se táhne s ním (bez skoku), mimo něj se pohled nejdřív vystředí na místo kliku.
    this.drag = inside ? { pointerId: e.pointerId, dx: p.x - (r.x + r.width / 2), dy: p.y - (r.y + r.height / 2) } : { pointerId: e.pointerId, dx: 0, dy: 0 };
    this.view.style.cursor = 'grabbing';
    this.centerOn(p.x - this.drag.dx, p.y - this.drag.dy);
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.drag || e.pointerId !== this.drag.pointerId) return;
    const p = this.toDoc(e);
    this.centerOn(p.x - this.drag.dx, p.y - this.drag.dy);
  }

  /** Vystředí pohled na bod dokumentu. */
  private centerOn(x: number, y: number): void {
    const vp = this.editor.viewport;
    vp.panX = vp.width / 2 - x * vp.zoom;
    vp.panY = vp.height / 2 - y * vp.zoom;
    this.editor.notifyView();
  }

  /** Zoom kolem středu pohledu. */
  private zoomTo(zoom: number): void {
    this.editor.viewport.zoomAt(zoom);
    this.editor.notifyView();
  }

  private step(direction: 1 | -1): void {
    this.editor.viewport.stepZoom(direction);
    this.editor.notifyView();
  }

  private applyZoomInput(): void {
    const v = parseFloat(this.zoomInput.value.replace(',', '.'));
    if (Number.isFinite(v) && v > 0) this.zoomTo(v / 100);
    this.syncZoom(true);
  }

  private syncZoom(force = false): void {
    const z = this.editor.viewport.zoom;
    if (force || document.activeElement !== this.zoomInput) {
      const pct = z * 100;
      this.zoomInput.value = `${(pct >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10).toLocaleString('cs-CZ')} %`;
    }
    if (document.activeElement !== this.slider) this.slider.value = String(zoomToSlider(z));
  }
}
