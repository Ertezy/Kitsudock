// Энергия (смола, сила освоения, заряд батареи…): человек вписывает, сколько её
// сейчас, дальше она копится сама — приложение считает, когда заполнится.

import { dailiesNow, setDailiesAll } from "./dailies";

/** Вписанное; имена — как в Rust (`config::Energy`). */
export interface Energy {
  value: number;
  cap: number;
  /** Когда вписано, unix-секунды. */
  at: number;
}

/** Секунд на единицу и обычный предел. Предел можно поправить в форме: игры его
 *  иногда поднимают, а в Endfield он растёт с уровнем. */
const GAMES: Record<string, { rate: number; cap: number }> = {
  genshin: { rate: 480, cap: 200 },
  hsr: { rate: 360, cap: 300 },
  zzz: { rate: 360, cap: 240 },
  wuthering: { rate: 360, cap: 240 },
  endfield: { rate: 432, cap: 135 },
};

export function energyOf(contentId: string | null): { rate: number; cap: number } | null {
  return contentId === null ? null : (GAMES[contentId] ?? null);
}

/** Сколько сейчас. Выше предела сама не растёт, но и набранное сверх него
 *  (предметами) не пропадает. */
export function energyAt(e: Energy, rate: number, nowSec: number): number {
  if (e.value >= e.cap) return e.value;
  return Math.min(e.cap, e.value + Math.max(0, Math.floor((nowSec - e.at) / rate)));
}

/** Когда заполнится, unix-секунды. */
export function fullAt(e: Energy, rate: number): number {
  return e.at + Math.max(0, e.cap - e.value) * rate;
}

/** Заполнилась ли. По количеству, а не по `fullAt`: «сейчас» на панели идёт с
 *  шагом в полминуты, и только что вписанная полная казалась бы ещё неполной. */
export function isFull(e: Energy, rate: number, nowSec: number): boolean {
  return energyAt(e, rate, nowSec) >= e.cap;
}

/** Ответ моста: чужое пропускается поштучно. */
export function asEnergy(raw: unknown): Record<string, Energy> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const whole = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;
  return Object.fromEntries(
    Object.entries(raw).filter((e): e is [string, Energy] => {
      const { value, cap, at } = (e[1] ?? {}) as Partial<Energy>;
      return whole(value) && whole(cap) && whole(at);
    }),
  );
}

/** Записывает энергию игры (`null` — забыть). На экране — только после записи:
 *  ошибку показывает форма, и введённое в ней остаётся. */
export async function saveEnergy(
  gameId: string,
  energy: Energy | null,
  save: (gameId: string, energy: Energy | null) => Promise<void>,
): Promise<void> {
  await save(gameId, energy);
  const now = dailiesNow();
  const { [gameId]: _old, ...rest } = now.energy;
  setDailiesAll({ ...now, energy: energy === null ? rest : { ...rest, [gameId]: energy } });
}
