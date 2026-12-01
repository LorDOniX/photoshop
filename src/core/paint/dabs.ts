/*
 * Otisky štětce (dabs) – rozmístění podél tahu s pevným krokem; tlak se mezi body tahu interpoluje.
 */

export interface StrokePoint {
  x: number;
  y: number;
  /** Tlak pera 0..1 (myš = 1). */
  pressure: number;
}

/**
 * Otisky na úsečce a → b s krokem `spacing` px. První otisk leží ve vzdálenosti `offset` od a (zbytek kroku
 * z předchozí úsečky). Vrací otisky a vzdálenost od b do dalšího otisku – tah tak má stejné rozestupy bez ohledu
 * na to, jak hustě chodí události ukazatele.
 */
export function placeDabs(a: StrokePoint, b: StrokePoint, spacing: number, offset: number): { dabs: StrokePoint[]; next: number } {
  const step = Math.max(0.25, spacing);
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const dabs: StrokePoint[] = [];
  let d = offset;
  for (; d <= len + 1e-9; d += step) {
    const t = len > 0 ? d / len : 0;
    dabs.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, pressure: a.pressure + (b.pressure - a.pressure) * t });
    if (len === 0) return { dabs, next: step };
  }
  return { dabs, next: d - len };
}

/** Vyhlazení tahu: bod se k cíli přibližuje jen zčásti (0 = hned, 1 = skoro vůbec) – kurzor se „táhne“ za myší. */
export function smoothTowards(from: StrokePoint, to: StrokePoint, smoothing: number): StrokePoint {
  const k = 1 - Math.max(0, Math.min(1, smoothing)) * 0.9;
  return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, pressure: from.pressure + (to.pressure - from.pressure) * k };
}
