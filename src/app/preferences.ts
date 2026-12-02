/*
 * Uživatelské předvolby uložené v prohlížeči (localStorage). Nedostupné úložiště (soukromý režim,
 * zakázané cookies) se tiše ignoruje – použijí se výchozí hodnoty.
 */

import type { ChannelOptions } from '../core/channels';
import type { ViewOptions } from '../core/Editor';
import type { GridSettings } from '../core/guides';
import type { BrushTip } from '../core/paint/brushTip';
import type { LayersPanelPrefs } from '../ui/LayersPanel';

const KEY = 'photoshop-ts:preferences';

export interface Preferences {
  /** Limit paměti historie na dokument (bajty). */
  historyMemoryLimit?: number;
  /** Pomocné prvky, vodítka a přichytávání (menu Zobrazení). */
  viewOptions?: Partial<ViewOptions>;
  /** Krok a vzhled mřížky. */
  grid?: Partial<GridSettings>;
  /** Tvar a dynamika štětce (panel Štětec). */
  brushTip?: Partial<BrushTip>;
  /** Panel Vrstvy: velikost náhledů a náhledy podle vrstvy. */
  layersPanel?: Partial<LayersPanelPrefs>;
  /** Možnosti rychlé masky (barva a krytí překryvu, co barva označuje). */
  quickMask?: Partial<ChannelOptions>;
}

export function loadPreferences(): Preferences {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Preferences) : {};
  } catch {
    return {};
  }
}

export function savePreferences(patch: Preferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...loadPreferences(), ...patch }));
  } catch {
    // Bez úložiště předvolby platí jen do zavření stránky.
  }
}
