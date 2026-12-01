/*
 * Měření pravítkem – čisté funkce (tools/RulerTool.ts).
 */

export interface RulerLine {
  a: { x: number; y: number };
  b: { x: number; y: number };
}

/** Měření úsečky: úhel ve stupních (proti směru hodinových ručiček, −180..180) a délka. */
export function measure(l: RulerLine): { dx: number; dy: number; angle: number; length: number } {
  const dx = l.b.x - l.a.x;
  const dy = l.b.y - l.a.y;
  const angle = dx || dy ? (Math.atan2(-dy, dx) * 180) / Math.PI : 0;
  return { dx, dy, angle: angle === -180 ? 180 : angle, length: Math.hypot(dx, dy) };
}

/** Otočení (radiány, po směru hodinových ručiček jako u transformace), které úsečku srovná k nejbližší ose. */
export function straightenAngle(l: RulerLine): number {
  const t = Math.atan2(l.b.y - l.a.y, l.b.x - l.a.x);
  const q = Math.PI / 2;
  return -(t - Math.round(t / q) * q);
}

/**
 * Ořez po narovnání: největší osově zarovnaný obdélník se stejným poměrem stran a středem, který se celý vejde
 * do obdélníku w × h otočeného o `angle` (bez průhledných rohů). Celé px, 1 px rezerva na vyhlazený okraj.
 */
export function straightenCropSize(w: number, h: number, angle: number): { width: number; height: number } {
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  // Roh (k·w/2, k·h/2) promítnutý na osy otočeného obdélníku nesmí přesáhnout jeho poloviční rozměry.
  const k = Math.min(1, w / (w * c + h * s), h / (w * s + h * c));
  const margin = k < 1 - 1e-9 ? 2 : 0;
  return { width: Math.max(1, Math.floor(k * w + 1e-9) - margin), height: Math.max(1, Math.floor(k * h + 1e-9) - margin) };
}
