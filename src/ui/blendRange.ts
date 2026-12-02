import type { BlendRange } from '../core/blend';
import { h } from './dom';

/** Barva konce přechodu podle kanálu (šedá, R, G, B). */
const CHANNEL_END = ['#ffffff', '#ff0000', '#00ff00', '#0000ff'];

/**
 * Jezdec „Prolnout, pokud“: přechod od černé k bílé (barvě kanálu) se dvěma jezdci – černým a bílým. Každý jezdec
 * má dvě poloviny; tažení s Alt je rozdělí (mezi polovinami se vrstva prolíná postupně), rozdělené poloviny se
 * pak táhnou samostatně. Pořadí hodnot zůstává černá ≤ černá ≤ bílá ≤ bílá.
 */
export class BlendRangeSlider {
  readonly element: HTMLElement;
  private value: BlendRange = [0, 0, 255, 255];
  private readonly track: HTMLElement;
  private readonly handles: HTMLElement[];
  private readonly readout: HTMLElement;

  constructor(
    label: string,
    private readonly onChange: (value: BlendRange) => void,
  ) {
    this.handles = [0, 1, 2, 3].map((i) => h('span', { class: `blend-range-handle ${i < 2 ? 'dark' : 'light'} ${i % 2 ? 'right' : 'left'}`, 'data-index': i }));
    this.track = h('div', { class: 'blend-range-track' }, h('div', { class: 'blend-range-bar' }), ...this.handles);
    this.readout = h('span', { class: 'blend-range-values' });
    this.element = h('div', { class: 'blend-range' }, h('div', { class: 'blend-range-head' }, h('span', {}, label), this.readout), this.track);
    this.track.addEventListener('pointerdown', (e) => this.startDrag(e));
    this.track.addEventListener('dblclick', () => {
      this.set([0, 0, 255, 255]);
      this.onChange(this.get());
    });
    this.render();
  }

  get(): BlendRange {
    return [...this.value];
  }

  set(value: BlendRange): void {
    this.value = [...value];
    this.render();
  }

  /** Kanál, podle kterého se barví přechod (0 = šedá, 1–3 = R, G, B). */
  setChannel(channel: number): void {
    (this.track.firstElementChild as HTMLElement).style.background = `linear-gradient(to right, #000, ${CHANNEL_END[channel] ?? '#fff'})`;
  }

  private valueAt(clientX: number): number {
    const r = this.track.getBoundingClientRect();
    return Math.max(0, Math.min(255, Math.round(((clientX - r.left) / Math.max(1, r.width)) * 255)));
  }

  /**
   * Stisk: vybere bližší jezdec (černý / bílý). Spojený jezdec se táhne celý; s Alt (nebo už rozdělený) jen
   * polovina – u spojeného podle směru prvního pohybu (doleva levá, doprava pravá).
   */
  private startDrag(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = this.valueAt(e.clientX);
    const v = this.value;
    const pair = Math.abs(start - (v[0] + v[1]) / 2) <= Math.abs(start - (v[2] + v[3]) / 2) ? 0 : 2;
    // Při shodě (oba jezdce na jednom místě) rozhodne strana: vlevo od nich černý, vpravo bílý.
    const pairIndex = v[1] === v[2] && start !== v[1] ? (start < v[1] ? 0 : 2) : pair;
    const joined = v[pairIndex] === v[pairIndex + 1];
    let index: number | null = null;
    if (!joined) index = Math.abs(start - v[pairIndex]) <= Math.abs(start - v[pairIndex + 1]) ? pairIndex : pairIndex + 1;
    const split = e.altKey || !joined;
    this.track.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const x = this.valueAt(ev.clientX);
      if (split && index === null) {
        if (x === start) return;
        index = x < start ? pairIndex : pairIndex + 1;
      }
      this.moveTo(split ? index! : null, pairIndex, x);
    };
    const up = () => {
      this.track.removeEventListener('pointermove', move);
      this.track.removeEventListener('pointerup', up);
      this.track.removeEventListener('pointercancel', up);
    };
    this.track.addEventListener('pointermove', move);
    this.track.addEventListener('pointerup', up);
    this.track.addEventListener('pointercancel', up);
    if (!split) this.moveTo(null, pairIndex, start);
  }

  /** Posune polovinu `index` (nebo celý jezdec `pair`, když index = null) na x – v mezích sousedů. */
  private moveTo(index: number | null, pair: number, x: number): void {
    const v = this.value;
    if (index === null) {
      if (pair === 0) v[0] = v[1] = Math.min(x, v[2]);
      else v[2] = v[3] = Math.max(x, v[1]);
    } else {
      const lo = index === 0 ? 0 : v[index - 1];
      const hi = index === 3 ? 255 : v[index + 1];
      v[index] = Math.max(lo, Math.min(hi, x));
    }
    this.render();
    this.onChange(this.get());
  }

  private render(): void {
    const v = this.value;
    this.handles.forEach((el, i) => (el.style.left = `${(v[i] / 255) * 100}%`));
    const pair = (a: number, b: number) => (a === b ? `${a}` : `${a}/${b}`);
    this.readout.textContent = `${pair(v[0], v[1])}   ${pair(v[2], v[3])}`;
  }
}
