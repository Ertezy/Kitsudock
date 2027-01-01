// Ежедневки: что на сегодня уже сделано. Отмечает человек — в игровой аккаунт
// приложение не входит. Отметка — это время, когда её поставили: наступил
// новый игровой день — она сама перестаёт действовать, сбрасывать нечего.

import { useSyncExternalStore } from "react";
import { asEnergy, type Energy } from "./energy";

const HOUR = 3600;
const DAY = 86400;

/** Имена — как в Rust (`config::Server`). */
export type Server = "europe" | "america" | "asia";
export const SERVERS: readonly Server[] = ["europe", "america", "asia"];

/** Выбор в настройках: сервер или «не следить». */
export type Tracking = Server | "off";
export const TRACKINGS: readonly Tracking[] = ["off", ...SERVERS];

/** Сдвиг часов сервера от UTC. Летнего времени у серверов нет. */
const UTC_OFFSET: Record<Server, number> = { europe: 1, america: -5, asia: 8 };

/** У Endfield серверов два: Азия и общий для Америки и Европы — по часам
 *  Америки (так их сроки записаны на endfield.wiki.gg: «AM / EU, UTC−5»). */
const OWN_OFFSET: Record<string, Partial<Record<Server, number>>> = { endfield: { europe: -5 } };

/** Новый игровой день начинается в четыре утра по часам сервера. */
const RESET_HOUR = 4;

/** Что нужно знать об игре дока. */
export interface DailyGame {
  id: string;
  contentId: string | null;
}

export interface Dailies {
  /** Показывать ли раздел на панели. */
  shown: boolean;
  /** Когда отмечено, unix-секунды; ключ — игра дока. */
  done: Record<string, number>;
  /** Показывать ли под ежедневками ещё и недельные задания. */
  weeklyShown: boolean;
  /** Когда отмечены недельные — как `done`. */
  weekly: Record<string, number>;
  /** Показывать ли энергию (`lib/energy.ts`). */
  energyShown: boolean;
  energy: Record<string, Energy>;
  /** Что выбрано для игры; нет записи — решает `trackingOf`. */
  servers: Record<string, Tracking>;
}

export const NO_DAILIES: Dailies = { shown: true, done: {}, weeklyShown: false, weekly: {}, energyShown: false, energy: {}, servers: {} };

function entriesOf(raw: unknown): [string, unknown][] {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? Object.entries(raw) : [];
}

const marks = (raw: unknown): Record<string, number> =>
  Object.fromEntries(entriesOf(raw).filter((e): e is [string, number] => typeof e[1] === "number"));

/** Ответ моста: чужое пропускается поштучно, страница из-за него не падает. */
export function asDailies(raw: unknown): Dailies {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    shown: r.shown !== false,
    done: marks(r.done),
    weeklyShown: r.weeklyShown === true,
    weekly: marks(r.weekly),
    energyShown: r.energyShown === true,
    energy: asEnergy(r.energy),
    servers: Object.fromEntries(entriesOf(r.servers).filter((e): e is [string, Tracking] => TRACKINGS.includes(e[1] as Tracking))),
  };
}

/** Начало текущего игрового дня, unix-секунды. `contentId` — чья игра: у одной
 *  из них серверы свои. */
export function lastReset(nowSec: number, server: Server, contentId: string | null = null): number {
  const offset = OWN_OFFSET[contentId ?? ""]?.[server] ?? UTC_OFFSET[server];
  const shift = (RESET_HOUR - offset) * HOUR;
  return Math.floor((nowSec - shift) / DAY) * DAY + shift;
}

export function nextReset(nowSec: number, server: Server, contentId: string | null = null): number {
  return lastReset(nowSec, server, contentId) + DAY;
}

/** Начало текущей игровой недели: понедельник, тот же час, что и у игрового дня. */
export function lastWeeklyReset(nowSec: number, server: Server, contentId: string | null = null): number {
  const day = lastReset(nowSec, server, contentId);
  const offset = OWN_OFFSET[contentId ?? ""]?.[server] ?? UTC_OFFSET[server];
  // Сколько дней прошло с понедельника по часам сервера; 1 января 1970-го — четверг.
  const sinceMonday = (Math.floor((day + offset * HOUR) / DAY) + 3) % 7;
  return day - sinceMonday * DAY;
}

export function nextWeeklyReset(nowSec: number, server: Server, contentId: string | null = null): number {
  return lastWeeklyReset(nowSec, server, contentId) + 7 * DAY;
}

/**
 * Сервер по часовому поясу компьютера (`east` — часов к востоку от UTC).
 * Граница Европы проведена за Уралом и Казахстаном: там чаще играют на
 * европейском. Промах поправим выбором в настройках.
 */
export function guessServer(east: number): Server {
  if (east < -2) return "america";
  return east < 6 ? "europe" : "asia";
}

/**
 * Следить ли за игрой и по часам какого сервера. Пока человек не выбрал: за
 * играми, по которым есть данные, — да; остальное (`contentId` пуст) чаще всего
 * обычные игры без ежедневок, и звать их делать незачем.
 */
export function trackingOf(d: Dailies, game: DailyGame): Tracking {
  return d.servers[game.id] ?? (game.contentId === null ? "off" : guessServer(-new Date().getTimezoneOffset() / 60));
}

/** Сервер игры, за которой следят. */
export function serverOf(d: Dailies, gameId: string): Server {
  const chosen = d.servers[gameId];
  return chosen === undefined || chosen === "off" ? guessServer(-new Date().getTimezoneOffset() / 60) : chosen;
}

/** Отметка годна только внутри текущего игрового дня. Время из будущего — след
 *  сбитых часов: без верхней границы такая игра числилась бы сделанной, пока
 *  это будущее не наступит. */
export function isDone(d: Dailies, game: DailyGame, nowSec: number): boolean {
  const at = d.done[game.id];
  const from = lastReset(nowSec, serverOf(d, game.id), game.contentId);
  return at !== undefined && at >= from && at < from + DAY;
}

/** Недельные задания этой недели отмечены. Время из будущего — как у `isDone`. */
export function isWeeklyDone(d: Dailies, game: DailyGame, nowSec: number): boolean {
  const at = d.weekly[game.id];
  const from = lastWeeklyReset(nowSec, serverOf(d, game.id), game.contentId);
  return at !== undefined && at >= from && at < from + 7 * DAY;
}

let current: Dailies = NO_DAILIES;
const listeners = new Set<() => void>();

export function setDailiesAll(next: Dailies): void {
  current = next;
  for (const l of listeners) l();
}

export function dailiesNow(): Dailies {
  return current;
}

function without<T>(map: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = map;
  return rest;
}

/**
 * Отметить игру (`at` — сейчас) или снять отметку (`null`) и сохранить (`save` —
 * мост). Не сохранилось — возвращается прежнее: отметка, пропавшая после
 * перезапуска, обманула бы. `kind` — что отмечают: ежедневные или недельные.
 */
export async function markDone(
  kind: "done" | "weekly",
  gameId: string,
  at: number | null,
  save: (gameId: string, at: number | null) => Promise<void>,
): Promise<void> {
  const before = current[kind][gameId];
  const put = (value: number | null | undefined) =>
    setDailiesAll({ ...current, [kind]: value == null ? without(current[kind], gameId) : { ...current[kind], [gameId]: value } });
  put(at);
  try {
    await save(gameId, at);
  } catch {
    put(before);
  }
}

export function useDailies(): Dailies {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
