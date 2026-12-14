import { Check, Scaling, X } from 'lucide';
import type { Editor } from '../core/Editor';
import {
  dragDistort,
  dragHandle,
  dragRotate,
  handlePosition,
  moveTransform,
  pivot,
  rotate,
  rotateTransformTo,
  scaleTransform,
  type DistortMode,
  type Handle,
  type Point,
  type Transform,
} from '../core/transform/geometry';
import { TransformSession } from '../core/transform/session';
import {
  bendHandle,
  dragSurface,
  inverseWarp,
  MESH_CORNERS,
  moveMeshCorner,
  startWarp,
  WARP_STYLES,
  warpFunction,
  warpMesh,
  type Warp,
  type WarpStyle,
} from '../core/transform/warp';
import type { MenuItem } from '../ui/Menu';
import { iconButton, selectField, separator } from '../ui/controls';
import { h } from '../ui/dom';
import { cursorForHit, drawBox, hitTestBox, type BoxHit } from './boxHandles';
import { arrowOffset } from './MoveTool';
import type { Tool, ToolOptionsUI, ToolPointer } from './Tool';

/** Režim úchytů: volná transformace (změna velikosti), zkosit / zkreslit / perspektiva, nebo deformace. */
export type TransformMode = 'free' | DistortMode | 'warp';

const MODES: Array<{ value: TransformMode; label: string }> = [
  { value: 'free', label: 'Volná transformace' },
  { value: 'skew', label: 'Zkosit' },
  { value: 'distort', label: 'Zkreslit' },
  { value: 'perspective', label: 'Perspektiva' },
  { value: 'warp', label: 'Deformace' },
];

/** Rychlé změny v rozpracované transformaci (kontextové menu, Úpravy → Transformovat). */
export type QuickTransform = 'cw' | 'ccw' | '180' | 'flipH' | 'flipV';

const HIT_RADIUS = 6; // px obrazovky

type Hit =
  | BoxHit
  | { kind: 'ref' }
  | { kind: 'bend' }
  | { kind: 'meshPoint'; index: number }
  | { kind: 'meshCorner'; index: number }
  | { kind: 'surface'; u: number; v: number }
  | { kind: 'none' };

/** Síť převrácená vodorovně / svisle (pořadí zdroje se zrcadlí). */
function flipMesh(mesh: readonly { x: number; y: number }[], horizontal: boolean): { x: number; y: number }[] {
  return mesh.map((_, k) => {
    const i = k & 3;
    const j = k >> 2;
    return horizontal ? mesh[j * 4 + (3 - i)] : mesh[(3 - j) * 4 + i];
  });
}

/**
 * Volná transformace (Ctrl+Alt+T), Zkosit / Zkreslit / Perspektiva / Deformace a Transformovat výběr. Nástroj není
 * v liště – spouští se akcí, po potvrzení (Enter / ✓) nebo zrušení (Esc / ✗) se vrátí předchozí nástroj.
 * Táhnutí: uvnitř = posun, úchyty = změna velikosti (Shift = poměr, Alt = od referenčního bodu), mimo = otočení kolem
 * referenčního bodu (Shift = po 15°), kroužek uprostřed = přesun referenčního bodu (i mřížkou 3 × 3 v liště).
 * Ve volné transformaci jako ve Photoshopu: Ctrl + úchyt = zkreslit, Ctrl+Shift + strana = zkosit, Ctrl+Alt + strana
 * = zkosit souměrně, Ctrl+Alt + roh = zkreslit souměrně, Ctrl+Shift+Alt + roh = perspektiva.
 * Deformace: rohy a úchyty sítě, tažení plochy; předvolba (oblouk, vlajka…) má úchyt ohybu a tažením plochy se
 * převede na vlastní síť. Pravé tlačítko = menu s režimy a otočením / převrácením.
 */
export class TransformTool implements Tool {
  readonly id = 'transform';
  readonly name = 'Volná transformace';
  readonly icon = Scaling;
  readonly cursor = 'default';
  private session: TransformSession | null = null;
  private label = '';
  private mode: TransformMode = 'free';
  private previousTool = 'move';
  private drag: { hit: Hit; start: Transform; from: Point } | null = null;
  private frame = 0;
  private pending: Transform | null = null;
  private fields: Record<'x' | 'y' | 'w' | 'h' | 'angle', HTMLInputElement> | null = null;
  private warpFields: { style: HTMLSelectElement; params: HTMLInputElement[] } | null = null;
  /** Zvýrazní v mřížce 3 × 3 aktuální referenční bod. */
  private markReference: ((t: Transform) => void) | null = null;

  constructor(private readonly editor: Editor) {}

  /** Spustí transformaci (v rozpracované jen přepne režim); false = není co transformovat. */
  begin(selectionOnly: boolean, mode: TransformMode = 'free'): boolean {
    if (this.session) {
      this.setMode(mode);
      return true;
    }
    const session = TransformSession.start(this.editor, selectionOnly);
    if (!session) return false;
    this.session = session;
    this.mode = 'free';
    this.label = selectionOnly ? 'Transformovat výběr' : (MODES.find((m) => m.value === mode)?.label ?? 'Volná transformace');
    const current = this.editor.activeTool?.id;
    if (current && current !== this.id) this.previousTool = current;
    this.editor.setTool(this.id);
    this.setMode(mode);
    return true;
  }

  private setMode(mode: TransformMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    const t = this.transform;
    // Deformace začíná vlastní sítí ve tvaru rámečku (nic se nezmění).
    if (mode === 'warp' && t && !t.warp) this.update({ ...t, warp: startWarp(t) });
    this.editor.refreshToolOptions();
    this.editor.notifyView();
  }

  /** Probíhá transformace (Úpravy → Transformovat → Zkosit… ji jen přepne). */
  get active(): boolean {
    return !!this.session;
  }

  /** Aktuální režim úchytů (zaškrtnutí v menu). */
  get currentMode(): TransformMode | null {
    return this.session ? this.mode : null;
  }

  finish(commit: boolean): void {
    const s = this.session;
    if (!s) return;
    this.session = null;
    this.drag = null;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.pending) s.apply(this.pending);
    this.pending = null;
    if (!commit) s.cancel();
    else if (s.commit(this.label)) this.editor.rememberTransform(s);
    this.editor.setTool(this.previousTool);
    this.editor.notifyView();
  }

  deactivate(): void {
    // Přepnutí na jiný nástroj transformaci potvrdí (jako Photopea).
    if (this.session) this.finish(true);
  }

  /** Otočení / převrácení uvnitř rozpracované transformace (kolem referenčního bodu). */
  quick(kind: QuickTransform): void {
    const t = this.transform;
    if (!t) return;
    if (kind === 'cw' || kind === 'ccw' || kind === '180') {
      const d = kind === 'cw' ? Math.PI / 2 : kind === 'ccw' ? -Math.PI / 2 : Math.PI;
      this.update(rotateTransformTo(t, t.angle + d));
      return;
    }
    const horizontal = kind === 'flipH';
    const warp = t.warp?.mesh ? { ...t.warp, mesh: flipMesh(t.warp.mesh, horizontal) } : t.warp;
    this.update(horizontal ? { ...t, flipX: !t.flipX, warp } : { ...t, flipY: !t.flipY, warp });
  }

  /** Naplánuje náhled (nejvýš jednou za snímek); během tažení v rychlé kvalitě. */
  private update(t: Transform): void {
    this.pending = t;
    this.syncFields(t);
    this.markReference?.(t);
    this.editor.notifyView();
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.pending && this.session) this.session.apply(this.pending, !!this.drag);
      this.pending = null;
    });
  }

  /** Druh tažení úchytu podle režimu a modifikátorů (null = změna velikosti). */
  private distortFor(h: Handle, p: ToolPointer): { mode: DistortMode; symmetric: boolean } | null {
    const corner = !!(h.hx && h.hy);
    if (this.mode === 'skew' || this.mode === 'distort' || this.mode === 'perspective') {
      return { mode: this.mode, symmetric: p.altKey && this.mode !== 'perspective' };
    }
    if (!p.ctrlKey) return null;
    if (corner) return p.shiftKey && p.altKey ? { mode: 'perspective', symmetric: false } : { mode: 'distort', symmetric: p.altKey };
    return p.shiftKey || p.altKey ? { mode: 'skew', symmetric: p.altKey } : { mode: 'distort', symmetric: false };
  }

  private get transform(): Transform | null {
    return this.pending ?? this.session?.transform ?? null;
  }

  private near(p: ToolPointer, at: Point): boolean {
    const s = this.editor.viewport.toScreen(at.x, at.y);
    return Math.abs(s.x - p.screenX) <= HIT_RADIUS && Math.abs(s.y - p.screenY) <= HIT_RADIUS;
  }

  private hitTest(t: Transform, p: ToolPointer): Hit {
    if (this.mode !== 'warp') {
      const box = hitTestBox(this.editor, t, p, { rotate: true, edges: true });
      if (box.kind !== 'handle' && this.near(p, pivot(t))) return { kind: 'ref' };
      return box;
    }
    const w = t.warp;
    if (w && !w.mesh && w.style !== 'custom' && this.near(p, bendHandle(t))) return { kind: 'bend' };
    const mesh = warpMesh(t);
    if (w?.mesh) {
      for (const c of MESH_CORNERS) for (const i of c.handles) if (this.near(p, mesh[i])) return { kind: 'meshPoint', index: i };
    }
    for (const c of MESH_CORNERS) if (this.near(p, mesh[c.corner])) return { kind: 'meshCorner', index: c.corner };
    const uv = inverseWarp(warpFunction(t), p, Math.max(0.5, 2 / this.editor.viewport.zoom));
    return uv ? { kind: 'surface', ...uv } : { kind: 'none' };
  }

  pointerDown(p: ToolPointer): void {
    let t = this.transform;
    if (p.button !== 0 || !t) return;
    const hit = this.hitTest(t, p);
    // Tažení plochy nebo rohu u předvolby ji převede na vlastní síť.
    if ((hit.kind === 'surface' || hit.kind === 'meshCorner') && t.warp && !t.warp.mesh) {
      t = { ...t, warp: { ...t.warp, style: 'custom', mesh: warpMesh(t) } };
      this.update(t);
      this.syncWarpFields(t.warp!);
    }
    this.drag = { hit, start: t, from: { x: p.x, y: p.y } };
  }

  pointerMove(p: ToolPointer): void {
    const d = this.drag;
    if (!d) return;
    const s = d.start;
    const delta = { x: p.x - d.from.x, y: p.y - d.from.y };
    const withMesh = (mesh: Point[]): Transform => ({ ...s, warp: { ...s.warp!, mesh } });
    let t: Transform | null = null;
    switch (d.hit.kind) {
      case 'handle': {
        const distort = this.distortFor(d.hit.handle, p);
        t = distort ? dragDistort(s, d.hit.handle, delta, distort.mode, distort.symmetric) : dragHandle(s, d.hit.handle, p, p.shiftKey, p.altKey);
        break;
      }
      case 'rotate':
        t = dragRotate(s, d.from, p, p.shiftKey);
        break;
      case 'move':
        t = moveTransform(s, delta.x, delta.y);
        break;
      case 'ref':
        t = { ...s, ref: this.editor.snap(p) };
        break;
      case 'bend': {
        const w = s.warp!;
        const dir = rotate(w.vertical ? { x: -1, y: 0 } : { x: 0, y: -1 }, s.angle);
        const extent = (w.vertical ? s.w : s.h) / 2;
        const bend = Math.max(-1, Math.min(1, w.bend + (delta.x * dir.x + delta.y * dir.y) / Math.max(1, extent)));
        t = { ...s, warp: { ...w, bend } };
        this.syncWarpFields(t.warp!);
        break;
      }
      case 'meshPoint':
        t = withMesh(s.warp!.mesh!.map((q, i) => (i === (d.hit as { index: number }).index ? { x: q.x + delta.x, y: q.y + delta.y } : q)));
        break;
      case 'meshCorner':
        t = withMesh(moveMeshCorner(s.warp!.mesh!, d.hit.index, delta));
        break;
      case 'surface':
        t = withMesh(dragSurface(s.warp!.mesh!, d.hit.u, d.hit.v, delta));
        break;
    }
    if (t) this.update(t);
  }

  pointerUp(): void {
    if (!this.drag) return;
    this.drag = null;
    // Náhled během tažení mohl být v rychlé kvalitě – po puštění se překreslí v plné.
    const t = this.transform;
    if (t && (t.quad || t.warp)) this.update(t);
  }

  cursorAt(p: ToolPointer): string | null {
    const t = this.transform;
    if (!t) return null;
    const hit = this.hitTest(t, p);
    switch (hit.kind) {
      case 'ref':
        return 'crosshair';
      case 'handle':
        return this.distortFor(hit.handle, p) ? 'default' : cursorForHit(hit, t);
      case 'move':
      case 'rotate':
      case 'outside':
        return cursorForHit(hit, t);
      case 'none':
        return 'default';
      default:
        return 'move';
    }
  }

  contextMenu(): MenuItem[] | null {
    if (!this.session) return null;
    return ['edit.freeTransform', 'transform.skew', 'transform.distort', 'transform.perspective', 'transform.warp', '-', 'transform.cw', 'transform.ccw', 'transform.180', '-', 'transform.flipH', 'transform.flipV'];
  }

  keyDown(e: KeyboardEvent): boolean {
    if (!this.session) return false;
    if (e.key === 'Enter') this.finish(true);
    else if (e.key === 'Escape') this.finish(false);
    else {
      const off = arrowOffset(e);
      const t = this.transform;
      if (!off || !t) return false;
      this.update(moveTransform(t, off.dx, off.dy));
    }
    return true;
  }

  drawOverlay(ctx: CanvasRenderingContext2D, editor: Editor): void {
    const t = this.transform;
    if (!t) return;
    const vp = editor.viewport;
    const toScreen = (q: Point) => vp.toScreen(q.x, q.y);
    if (t.warp) this.drawWarpGrid(ctx, editor, t, this.mode === 'warp' ? 1 : 0.4);
    if (this.mode !== 'warp') {
      drawBox(ctx, editor, t, { edges: true });
      // Referenční bod.
      const c = toScreen(pivot(t));
      ctx.save();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(c.x, c.y, 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(c.x, c.y, 5, 0, Math.PI * 2);
      ctx.moveTo(c.x - 8, c.y);
      ctx.lineTo(c.x + 8, c.y);
      ctx.moveTo(c.x, c.y - 8);
      ctx.lineTo(c.x, c.y + 8);
      ctx.stroke();
      ctx.restore();
      return;
    }
    const square = (q: Point) => {
      const s = toScreen(q);
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#000';
      ctx.fillRect(Math.round(s.x) - 3.5, Math.round(s.y) - 3.5, 7, 7);
      ctx.strokeRect(Math.round(s.x) - 3.5, Math.round(s.y) - 3.5, 7, 7);
    };
    ctx.save();
    ctx.lineWidth = 1;
    if (t.warp?.mesh) {
      const mesh = t.warp.mesh;
      // Úchyty (tečny) u rohů.
      ctx.strokeStyle = '#fff';
      ctx.beginPath();
      for (const c of MESH_CORNERS) {
        const a = toScreen(mesh[c.corner]);
        for (const i of c.handles) {
          const b = toScreen(mesh[i]);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
      }
      ctx.stroke();
      for (const c of MESH_CORNERS) {
        for (const i of c.handles) {
          const s = toScreen(mesh[i]);
          ctx.fillStyle = '#fff';
          ctx.strokeStyle = '#000';
          ctx.beginPath();
          ctx.arc(s.x, s.y, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        square(mesh[c.corner]);
      }
    } else {
      const mesh = warpMesh(t);
      for (const c of MESH_CORNERS) square(mesh[c.corner]);
      if (t.warp && t.warp.style !== 'custom') {
        // Úchyt ohybu (kosočtverec).
        const s = toScreen(bendHandle(t));
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#000';
        ctx.beginPath();
        ctx.moveTo(s.x, s.y - 5);
        ctx.lineTo(s.x + 5, s.y);
        ctx.lineTo(s.x, s.y + 5);
        ctx.lineTo(s.x - 5, s.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Mřížka deformace (okraje a třetiny plochy). */
  private drawWarpGrid(ctx: CanvasRenderingContext2D, editor: Editor, t: Transform, alpha: number): void {
    const f = warpFunction(t);
    const vp = editor.viewport;
    const n = 32;
    const path = new Path2D();
    for (let k = 0; k <= 3; k++) {
      for (const along of [true, false]) {
        for (let i = 0; i <= n; i++) {
          const q = along ? f(i / n, k / 3) : f(k / 3, i / n);
          const s = vp.toScreen(q.x, q.y);
          if (i) path.lineTo(s.x, s.y);
          else path.moveTo(s.x, s.y);
        }
      }
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 3;
    ctx.stroke(path);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1;
    ctx.stroke(path);
    ctx.restore();
  }

  private syncFields(t: Transform): void {
    const f = this.fields;
    const s = this.session?.sourceSize;
    if (!f || !s) return;
    const set = (input: HTMLInputElement, v: number) => {
      if (document.activeElement !== input) input.value = String(Math.round(v * 10) / 10);
    };
    set(f.x, t.cx);
    set(f.y, t.cy);
    set(f.w, (t.w / s.width) * 100);
    set(f.h, (t.h / s.height) * 100);
    set(f.angle, (t.angle * 180) / Math.PI);
  }

  private syncWarpFields(w: Warp): void {
    const f = this.warpFields;
    if (!f) return;
    f.style.value = w.style;
    const values = [w.bend, w.hDistort, w.vDistort];
    f.params.forEach((input, i) => {
      input.disabled = w.style === 'custom';
      if (document.activeElement !== input) input.value = String(Math.round(values[i] * 100));
    });
  }

  /** Pole s číslem a jednotkou; Enter / opuštění = použít. */
  private numberField(label: string, unit: string, onValue: (v: number) => void, width = 56): { input: HTMLInputElement; element: HTMLElement } {
    const input = h('input', { type: 'text', class: 'opt-input', style: { width: `${width}px` } });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') input.blur();
    });
    input.addEventListener('change', () => {
      const v = Number.parseFloat(input.value.replace(',', '.'));
      if (Number.isFinite(v)) onValue(v);
    });
    return { input, element: h('label', { class: 'opt-field' }, label, input, h('span', { class: 'muted' }, unit)) };
  }

  /** Mřížka 3 × 3 pro umístění referenčního bodu na rámeček. */
  private referenceGrid(): HTMLElement {
    const t = this.transform;
    const buttons: HTMLButtonElement[] = [];
    const mark = (cur: Transform | null) => {
      if (!cur) return;
      const r = cur?.ref;
      buttons.forEach((b, k) => {
        const hd: Handle = { hx: ((k % 3) - 1) as Handle['hx'], hy: (Math.floor(k / 3) - 1) as Handle['hy'] };
        const at = hd.hx || hd.hy ? handlePosition(cur, hd) : null;
        b.classList.toggle('active', at ? !!r && Math.hypot(r.x - at.x, r.y - at.y) < 0.5 : !r);
      });
    };
    for (let k = 0; k < 9; k++) {
      const hd: Handle = { hx: ((k % 3) - 1) as Handle['hx'], hy: (Math.floor(k / 3) - 1) as Handle['hy'] };
      const b = h('button', { type: 'button', title: 'Referenční bod' });
      b.addEventListener('click', () => {
        const cur = this.transform;
        if (!cur) return;
        this.update({ ...cur, ref: hd.hx || hd.hy ? handlePosition(cur, hd) : undefined });
      });
      buttons.push(b);
    }
    mark(t);
    this.markReference = mark;
    return h('span', { class: 'ref-grid', title: 'Referenční bod (střed otáčení; jde i přetáhnout na plátně)' }, ...buttons);
  }

  createOptions(): ToolOptionsUI {
    const modeField = selectField(null, MODES, this.mode, (v) => this.setMode(v as TransformMode)) as HTMLSelectElement;
    modeField.title = 'Chování úchytů (Ctrl / Ctrl+Shift / Ctrl+Shift+Alt při tažení = zkreslit / zkosit / perspektiva)';
    const tail = [separator(), iconButton(X, 'Zrušit (Esc)', () => this.finish(false)), iconButton(Check, 'Potvrdit (Enter)', () => this.finish(true))];
    const head = [h('span', {}, this.label), separator(), modeField, separator()];
    const t = this.transform;
    if (this.mode === 'warp') {
      const setWarp = (patch: Partial<Warp>) => {
        const cur = this.transform;
        if (!cur?.warp) return;
        const warp = { ...cur.warp, ...patch };
        this.update({ ...cur, warp });
        this.syncWarpFields(warp);
      };
      const style = selectField('Deformace:', WARP_STYLES, t?.warp?.style ?? 'custom', (v) => {
        const cur = this.transform;
        if (!cur?.warp) return;
        const w = cur.warp;
        if (v === 'custom') setWarp({ style: 'custom', mesh: warpMesh(cur) });
        else setWarp({ style: v as WarpStyle, mesh: undefined, bend: w.style === 'custom' ? 0.5 : w.bend });
      });
      const orientation = selectField(null, [
        { value: 'h', label: 'Vodorovně' },
        { value: 'v', label: 'Svisle' },
      ], t?.warp?.vertical ? 'v' : 'h', (v) => setWarp({ vertical: v === 'v' }));
      const pct = (v: number) => Math.max(-1, Math.min(1, v / 100));
      const bend = this.numberField('Ohyb:', '%', (v) => setWarp({ bend: pct(v) }), 44);
      const hd = this.numberField('H:', '%', (v) => setWarp({ hDistort: pct(v) }), 44);
      const vd = this.numberField('V:', '%', (v) => setWarp({ vDistort: pct(v) }), 44);
      this.warpFields = { style: style.querySelector('select')!, params: [bend.input, hd.input, vd.input] };
      if (t?.warp) this.syncWarpFields(t.warp);
      const element = h('div', { class: 'tool-options' }, ...head, style, orientation, bend.element, hd.element, vd.element, ...tail);
      return { element, dispose: () => (this.warpFields = null) };
    }
    const size = () => this.session?.sourceSize ?? { width: 1, height: 1 };
    const field = (label: string, unit: string, apply: (v: number, t: Transform) => Transform) =>
      this.numberField(label, unit, (v) => {
        const cur = this.transform;
        if (cur) this.update(apply(v, cur));
      });
    const center = (cur: Transform) => ({ x: cur.cx, y: cur.cy });
    const x = field('X:', 'px', (v, cur) => moveTransform(cur, v - cur.cx, 0));
    const y = field('Y:', 'px', (v, cur) => moveTransform(cur, 0, v - cur.cy));
    const w = field('Š:', '%', (v, cur) => scaleTransform(cur, center(cur), Math.max(1, (size().width * v) / 100) / cur.w, 1));
    const hh = field('V:', '%', (v, cur) => scaleTransform(cur, center(cur), 1, Math.max(1, (size().height * v) / 100) / cur.h));
    const angle = field('Úhel:', '°', (v, cur) => rotateTransformTo(cur, (v * Math.PI) / 180));
    this.fields = { x: x.input, y: y.input, w: w.input, h: hh.input, angle: angle.input };
    if (t) this.syncFields(t);
    const element = h('div', { class: 'tool-options' }, ...head, this.referenceGrid(), x.element, y.element, w.element, hh.element, angle.element, ...tail);
    return {
      element,
      dispose: () => {
        this.fields = null;
        this.markReference = null;
      },
    };
  }
}
