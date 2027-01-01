// Прогноз круток: сколько их будет к началу баннера. Накопленное вписывает сам
// человек — в игровой аккаунт приложение не входит. Дальше прогноз растёт
// сам: к вписанному прибавляется доход за прошедшие дни.

import { useSyncExternalStore } from "react";

const DAY = 86400;

/** Сколько валюты стоит крутка баннера персонажей. */
const COST: Record<string, number> = { genshin: 160, hsr: 160, zzz: 160, wuthering: 160, endfield: 500 };

/** Награда за ежедневные задания — с неё начинается поле «в день». Сколько
 *  дают в Endfield, надёжно не известно, и число там вписывает сам человек. */
const DAILY_REWARD: Record<string, number> = { genshin: 60, hsr: 60, zzz: 60, wuthering: 60 };

/** Через сколько круток подряд без самой редкой награды она выпадет наверняка, и
 *  как её ранг зовут в игре. Персонажа баннера это не обещает. */
const PITY: Record<string, { pulls: number; rank: string }> = {
  genshin: { pulls: 90, rank: "5★" },
  hsr: { pulls: 90, rank: "5★" },
  zzz: { pulls: 90, rank: "S" },
  wuthering: { pulls: 80, rank: "5★" },
  endfield: { pulls: 80, rank: "6★" },
};

/** Больше в поле не ввести: семь цифр хватает с запасом. */
export const MAX_DIGITS = 7;

/** Имена — как в Rust (`config::Saving`). */
export interface Saving {
  currency: number;
  tickets: number;
  perDay: number;
  /** Круток с последнего выпавшего гаранта. */
  pity: number;
  /** Когда вписано, unix-секунды. */
  at: number;
}

export type Savings = Readonly<Record<string, Saving>>;

/** Цена крутки; `null` — у этой игры она не известна, и прогноза нет. */
export function pullCost(contentId: string | null): number | null {
  return contentId === null ? null : (COST[contentId] ?? null);
}

export function pityOf(contentId: string | null): { pulls: number; rank: string } | null {
  return contentId === null ? null : (PITY[contentId] ?? null);
}

/** Сколько круток не хватает до гаранта; 0 — накопленного достаточно. Гарант
 *  уже должен был выпасть, а счёт не сброшен — значит, осталась одна. */
export function missingToPity(pulls: number, pity: number, hard: number): number {
  return Math.max(0, Math.max(1, hard - pity) - pulls);
}

export function dailyReward(contentId: string | null): number {
  return contentId === null ? 0 : (DAILY_REWARD[contentId] ?? 0);
}

/** Ответ моста: чужое пропускается поштучно, страница из-за него не падает. */
export function asSavings(raw: unknown): Savings {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const whole = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  return Object.fromEntries(
    Object.entries(raw)
      .filter((e): e is [string, Saving] => {
        const s = (e[1] ?? {}) as Partial<Saving>;
        return whole(s.currency) && whole(s.tickets) && whole(s.perDay) && whole(s.at);
      })
      .map(([id, s]) => [id, { ...s, pity: whole(s.pity) ? s.pity : 0 }]),
  );
}

/** Валюта к этому времени: вписанное и доход за полные дни после. */
export function currencyAt(s: Saving, atSec: number): number {
  return s.currency + s.perDay * Math.max(0, Math.floor((atSec - s.at) / DAY));
}

export function pullsAt(s: Saving, cost: number, atSec: number): number {
  return s.tickets + Math.floor(currencyAt(s, atSec) / cost);
}

/** Введённое в поле: остаются только цифры. Японская и китайская раскладки
 *  набирают цифры во всю ширину («１２») — они становятся обычными. */
export function digits(text: string): string {
  return text.normalize("NFKC").replace(/\D/g, "").slice(0, MAX_DIGITS);
}

/** Число для поля: не помещается — наибольшее, а не обрезанное до чужого. */
export function forField(n: number): string {
  return String(Math.min(n, 10 ** MAX_DIGITS - 1));
}

let current: Savings = {};
const listeners = new Set<() => void>();

export function setSavingsAll(next: Savings): void {
  current = next;
  for (const l of listeners) l();
}

export function savingsNow(): Savings {
  return current;
}

export function useSavings(): Savings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** Записывает накопленное (`null` — забыть). На экране — только после записи:
 *  ошибку показывает форма, и введённое в ней остаётся. */
export async function saveSaving(
  gameId: string,
  saving: Saving | null,
  save: (gameId: string, saving: Saving | null) => Promise<void>,
): Promise<void> {
  await save(gameId, saving);
  const { [gameId]: _old, ...rest } = current;
  setSavingsAll(saving === null ? rest : { ...rest, [gameId]: saving });
}
