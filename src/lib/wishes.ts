// Чьих баннеров человек ждёт: звёздочка в календаре. Помнится персонаж, а не
// баннер: сроки в данных сдвигаются, а повтор через полгода — тот же персонаж.

import { useSyncExternalStore } from "react";
import type { Banner, GameView, HubData } from "../types";
import { hubTooOld, shownBanners } from "./panel";

/** За сколько до начала напоминать: успеть докопить. */
const AHEAD = 7 * 86400;

export function wishKey(b: Pick<Banner, "gameId" | "featured" | "title">): string {
  return `${b.gameId}:${b.featured.join("+") || b.title}`;
}

/** Ответ моста: чужое — ничего не отмечено, страница из-за него не падает. */
export function asWishes(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : [];
}

let current: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

export function setWishesAll(keys: readonly string[]): void {
  current = new Set(keys);
  for (const l of listeners) l();
}

export function wishesNow(): ReadonlySet<string> {
  return current;
}

export function useWishes(): ReadonlySet<string> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** Поставить или снять звёздочку и сохранить (`save` — мост). Не сохранилось —
 *  она возвращается, как была. */
export async function markWish(key: string, on: boolean, save: (key: string, on: boolean) => Promise<void>): Promise<void> {
  if (current.has(key) === on) return;
  const put = (value: boolean) => {
    const next = new Set(current);
    if (value) next.add(key);
    else next.delete(key);
    setWishesAll([...next]);
  };
  put(on);
  try {
    await save(key, on);
  } catch {
    put(!on);
  }
}

/** О каком из ожидаемых напомнить: об идущем, который кончится раньше других, а
 *  если таких нет — о ближайшем из тех, что начнутся в течение недели. */
export function nextWish(hub: HubData | null, games: GameView[], wishes: ReadonlySet<string>, nowSec: number): Banner | null {
  if (!hub || hubTooOld(hub, nowSec) || wishes.size === 0) return null;
  const mine = new Set(games.map((g) => g.contentId));
  const wanted = shownBanners(hub.banners.filter((b) => mine.has(b.gameId) && wishes.has(wishKey(b))), nowSec);
  const running = wanted.filter((b) => b.startsAt <= nowSec).sort((a, b) => a.endsAt - b.endsAt);
  const ahead = wanted.filter((b) => b.startsAt > nowSec && b.startsAt - nowSec <= AHEAD).sort((a, b) => a.startsAt - b.startsAt);
  return running[0] ?? ahead[0] ?? null;
}
