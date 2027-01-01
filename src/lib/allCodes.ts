// Действующие промокоды всех игр дока — для экрана, где их забирают подряд, не
// переключая игры.

import type { Code, GameView, HubData } from "../types";
import { activeCodes, codesFor, hubTooOld } from "./panel";

export interface GameCodes {
  game: GameView;
  codes: Code[];
}

/**
 * Игры — в порядке дока, по одной записи на игру данных: вторая запись той же
 * игры, из другого магазина, повторила бы те же коды. Игры без действующих
 * кодов не показываются, протухшие данные — тоже, как и на панели.
 */
export function codesByGame(hub: HubData | null, games: GameView[], nowSec: number): GameCodes[] {
  if (!hub || hubTooOld(hub, nowSec)) return [];
  const list: GameCodes[] = [];
  const seen = new Set<string>();
  for (const game of games) {
    const id = game.contentId;
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    const codes = activeCodes(codesFor(hub.codes, id), nowSec);
    if (codes.length > 0) list.push({ game, codes });
  }
  return list;
}
