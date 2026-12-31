// Что вот-вот закончится в играх, которые сейчас не выбраны. Панель показывает
// коды и баннеры только выбранной игры, и горящий код в соседней легко
// пропустить, если к ней не зайти.

import type { GameView, HubData } from "../types";
import { activeCodes, hubTooOld, runningBanners } from "./panel";
import { codeKey } from "./redeemed";

/** За сколько до конца предупреждать: трое суток — успеть зайти в игру. */
export const SOON_SEC = 3 * 86400;

/** Больше строк не показываем: раздел — напоминание, а не вторая панель. */
export const MAX_SOON = 4;

export interface SoonItem {
  /** Игра в доке, к которой ведёт строка. */
  game: GameView;
  kind: "codes" | "banner";
  /** Сами коды через запятую или кто на баннере. */
  label: string;
  /** Ближайший срок из названного в строке. */
  endsAt: number;
  /** У источника была только дата: часов никто не знает. */
  dayOnly: boolean;
}

/**
 * Строки по возрастанию срока. У игры не больше двух: все её горящие коды — одна
 * строка, ближайший к концу баннер — другая; иначе десяток кодов одной игры
 * вытеснил бы остальные. Забранные коды и выбранная игра не в счёт, протухшие
 * данные — тоже: сроки в них уже неправда.
 */
export function endingSoon(
  hub: HubData | null,
  games: GameView[],
  selectedContentId: string | null,
  redeemed: ReadonlySet<string>,
  nowSec: number,
): SoonItem[] {
  if (!hub || hubTooOld(hub, nowSec)) return [];
  const items: SoonItem[] = [];
  const seen = new Set<string | null>([null, selectedContentId]);
  const soon = (at: number | null): at is number => at !== null && at - nowSec <= SOON_SEC;

  for (const game of games) {
    const id = game.contentId;
    // Две записи одной игры в доке (из двух магазинов) — одно напоминание.
    if (seen.has(id)) continue;
    seen.add(id);

    const codes = activeCodes(hub.codes, nowSec).filter((c) => c.gameId === id && soon(c.expiresAt) && !redeemed.has(codeKey(c)));
    if (codes.length > 0) {
      items.push({
        game,
        kind: "codes",
        label: codes.map((c) => c.code).join(", "),
        endsAt: codes[0].expiresAt ?? 0,
        dayOnly: codes[0].expiresDayOnly === true,
      });
    }

    const banner = runningBanners(hub.banners, nowSec)
      .filter((b) => b.gameId === id && soon(b.endsAt))
      .sort((a, b) => a.endsAt - b.endsAt || b.featured.length - a.featured.length)[0];
    if (banner) {
      items.push({ game, kind: "banner", label: banner.featured.join(" · ") || banner.title, endsAt: banner.endsAt, dayOnly: false });
    }
  }
  return items.sort((a, b) => a.endsAt - b.endsAt).slice(0, MAX_SOON);
}
