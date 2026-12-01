import { Camera, X } from 'lucide';
import type { Editor } from '../core/Editor';
import { h, rafThrottle } from './dom';
import { icon } from './icons';

/** Paměť v MB pro zobrazení. */
const mb = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

export class HistoryPanel {
  readonly element: HTMLElement;
  private readonly list: HTMLElement;
  /** Paměť, kterou historie drží, a limit (Úpravy → Předvolby). */
  private readonly footer: HTMLElement;

  constructor(private readonly editor: Editor) {
    this.list = h('div', { class: 'history-list' });
    this.footer = h('div', { class: 'history-footer', title: 'Kroky historie drží kopie pixelů. Nad limitem se zahazují nejstarší (Úpravy → Předvolby).' });
    this.element = h('div', { class: 'history-panel' }, this.list, this.footer);
    const render = rafThrottle(() => this.render());
    editor.on('history', render);
    this.render();
  }

  private render(): void {
    const { history } = this.editor;
    const n = history.dropped;
    const dropped = n === 1 ? '1 starší krok zahozen' : n < 5 ? `${n} starší kroky zahozeny` : `${n} starších kroků zahozeno`;
    const first = n ? `Nejstarší uložený stav (${dropped})` : 'Výchozí stav';
    const labels = [first, ...history.entries.map((c) => c.label)];
    const limit = Number.isFinite(history.memoryLimit) ? ` z ${mb(history.memoryLimit)}` : '';
    this.footer.textContent = `Paměť historie: ${mb(history.memory)}${limit}`;
    // Snímky nad seznamem kroků: klik = obnovit (krok historie), × = smazat, dvojklik = přejmenovat.
    const snaps = this.editor.session.snapshots.map((snap) => {
      const name = h('span', { class: 'history-snap-name' }, snap.name);
      const row = h(
        'div',
        { class: 'history-row history-snap', title: 'Klik = obnovit snímek, dvojklik = přejmenovat', onClick: () => this.editor.restoreSnapshot(snap.id) },
        icon(Camera, 14),
        name,
        h(
          'button',
          {
            class: 'history-snap-remove',
            type: 'button',
            title: 'Smazat snímek',
            onClick: (e: MouseEvent) => {
              e.stopPropagation();
              this.editor.deleteSnapshot(snap.id);
            },
          },
          icon(X, 12),
        ),
      );
      row.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        const input = h('input', { class: 'rename', value: snap.name });
        const done = () => {
          const v = input.value.trim();
          if (v) snap.name = v;
          this.render();
        };
        input.addEventListener('keydown', (ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter') input.blur();
          if (ev.key === 'Escape') {
            input.value = snap.name;
            input.blur();
          }
        });
        input.addEventListener('blur', done);
        input.addEventListener('click', (ev) => ev.stopPropagation());
        name.replaceWith(input);
        input.focus();
        input.select();
      });
      return row;
    });
    const rows = labels.map((label, i) =>
      h(
        'div',
        {
          class: `history-row${i === history.position ? ' current' : ''}${i > history.position ? ' future' : ''}`,
          onClick: () => history.goTo(i),
        },
        label,
      ),
    );
    this.list.replaceChildren(...snaps, ...rows);
    rows[history.position]?.scrollIntoView({ block: 'nearest' });
  }
}
