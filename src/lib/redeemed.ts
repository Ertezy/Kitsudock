// Какие промокоды человек уже забрал. Отметку ставит он сам: приложение не
// входит в игровой аккаунт и узнать об этом не может. Тот же приём, что у
// свёрнутых разделов (`collapse.ts`): одно значение на всё приложение,
// читается из конфига до первой отрисовки (main.tsx).

import { useSyncExternalStore } from "react";
import type { Code, HubData } from "../types";
import { activeCodes, hubTooOld } from "./panel";
import { burnsToday } from "./time";

/** Сколько отмеченный код ещё стоит на своём месте, прежде чем уйти к
 *  забранным: промах видно и можно тут же снять, а карточка не выдёргивается
 *  из-под курсора. */
export const SETTLE_MS = 900;

/** Имя кода в списке: один и тот же код бывает у двух игр. */
export function codeKey(code: Pick<Code, "gameId" | "code">): string {
  return `${code.gameId}:${code.code}`;
}

let current: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

/** Ответ моста: чужое — ничего не отмечено, страница из-за него не падает. */
export function asRedeemed(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : [];
}

/** Всё сразу — при запуске, из конфига. */
export function setRedeemedAll(keys: readonly string[]): void {
  current = new Set(keys);
  for (const l of listeners) l();
}

export function redeemedNow(): ReadonlySet<string> {
  return current;
}

/**
 * Отметить код или снять отметку и сохранить именно её (`save` — мост). Не
 * сохранилось — отметка возвращается как была: пропавшая после перезапуска
 * обманула бы, код пришлось бы проверять заново.
 */
export async function markRedeemed(key: string, on: boolean, save: (key: string, on: boolean) => Promise<void>): Promise<void> {
  if (current.has(key) === on) return;
  const put = (value: boolean) => {
    const next = new Set(current);
    if (value) next.add(key);
    else next.delete(key);
    setRedeemedAll([...next]);
  };
  put(on);
  try {
    await save(key, on);
  } catch {
    put(!on);
  }
}

export function useRedeemed(): ReadonlySet<string> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/**
 * Коды двумя списками, порядок в каждом прежний: те, что ещё не забраны, и
 * забранные. Только что отмеченные (`settling`) пока остаются в первом. Счёт
 * `left` — сколько ещё забирать; только что отмеченные в него уже не входят.
 */
export function splitCodes(
  codes: Code[],
  redeemed: ReadonlySet<string>,
  settling: ReadonlySet<string>,
): { open: Code[]; done: Code[]; left: number } {
  const open: Code[] = [];
  const done: Code[] = [];
  let left = 0;
  for (const c of codes) {
    const key = codeKey(c);
    const taken = redeemed.has(key);
    if (!taken) left += 1;
    (taken && !settling.has(key) ? done : open).push(c);
  }
  return { open, done, left };
}

/** Отметка у игры в доке: сколько кодов осталось забрать и сгорает ли какой-то из них в ближайшие сутки. */
export interface CodeBadge {
  left: number;
  hot: boolean;
}

/**
 * Отметки по играм (ключ — игра данных, `contentId`). Нечего забирать — игры в
 * списке нет. Протухшие данные отметок не дают: панель коды тоже прячет.
 */
export function codeBadges(hub: HubData | null, redeemed: ReadonlySet<string>, nowSec: number): Map<string, CodeBadge> {
  const badges = new Map<string, CodeBadge>();
  if (!hub || hubTooOld(hub, nowSec)) return badges;
  for (const c of activeCodes(hub.codes, nowSec)) {
    if (redeemed.has(codeKey(c))) continue;
    const badge = badges.get(c.gameId) ?? { left: 0, hot: false };
    badge.left += 1;
    badge.hot ||= c.expiresAt !== null && burnsToday(c.expiresAt, nowSec);
    badges.set(c.gameId, badge);
  }
  return badges;
}

let badgesOn = true;

/** Показывать ли отметки в доке: тумблер на вкладке «Вид». */
export function setDockCodes(on: boolean): void {
  badgesOn = on;
  for (const l of listeners) l();
}

export function useDockCodes(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => badgesOn,
  );
}
