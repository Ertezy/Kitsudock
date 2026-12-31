// Календарь баннеров: все игры дока на одной шкале дней. Панель показывает
// баннеры одной игры, а решают «куда копить» по всем сразу.

import type { Banner, GameView, HubData } from "../types";
import { bannerKeys, hubTooOld, shownBanners } from "./panel";
import { burnsToday } from "./time";

/** Сколько прошедших дней видно слева: сегодня не должно липнуть к краю. */
const DAYS_BEFORE = 2;
/** Короче двух недель шкала не бывает, длиннее шести — тоже: дальше сроки
 *  гадательные, а полоски сжались бы до нечитаемых. */
const MIN_AHEAD = 14;
const MAX_AHEAD = 42;
/** Больше подписей дат в ряд не помещается. */
const MAX_TICKS = 7;

export interface CalendarBar {
  key: string;
  banner: Banner;
  /** Место на шкале, 0..1. */
  from: number;
  to: number;
  /** Строка внутри игры: одновременные баннеры стоят друг под другом. */
  lane: number;
  state: "running" | "hot" | "upcoming";
  /** Срок выходит за край шкалы: полоска на этом краю обрезана. */
  cutStart: boolean;
  cutEnd: boolean;
}

export interface CalendarRow {
  game: GameView;
  lanes: number;
  bars: CalendarBar[];
}

export interface CalendarTick {
  /** Полночь этого дня, unix-секунды. */
  at: number;
  pos: number;
  today: boolean;
}

export interface CalendarView {
  rows: CalendarRow[];
  ticks: CalendarTick[];
  /** Где на шкале «сейчас», 0..1. */
  now: number;
}

/** Полночь по местным часам через `days` дней от сегодняшней. По календарю, а не
 *  прибавлением суток: в день перевода часов в них не 24 часа. */
function midnight(nowSec: number, days: number): number {
  const d = new Date(nowSec * 1000);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime() / 1000;
}

/** Раскладывает баннеры по строкам: в первую, где к началу уже свободно. */
function lanesOf(banners: Banner[]): number[] {
  const freeAt: number[] = [];
  return banners.map((b) => {
    const found = freeAt.findIndex((end) => end <= b.startsAt);
    const lane = found === -1 ? freeAt.length : found;
    freeAt[lane] = b.endsAt;
    return lane;
  });
}

/**
 * Игры — в порядке дока, по одной строке на игру данных: запись из второго
 * магазина повторила бы то же самое. Игры без баннеров строки не получают,
 * протухшие данные не показываются вовсе — как и на панели.
 */
export function calendarOf(hub: HubData | null, games: GameView[], nowSec: number): CalendarView {
  const known: { game: GameView; banners: Banner[] }[] = [];
  const seen = new Set<string>();
  const last = midnight(nowSec, MAX_AHEAD);
  if (hub && !hubTooOld(hub, nowSec)) {
    for (const game of games) {
      const id = game.contentId;
      if (id === null || seen.has(id)) continue;
      seen.add(id);
      const banners = shownBanners(hub.banners.filter((b) => b.gameId === id), nowSec)
        .filter((b) => b.startsAt < last)
        .sort((a, b) => a.startsAt - b.startsAt || a.endsAt - b.endsAt);
      if (banners.length > 0) known.push({ game, banners });
    }
  }

  const furthest = Math.max(nowSec, ...known.flatMap((k) => k.banners.map((b) => b.endsAt)));
  let ahead = MIN_AHEAD;
  while (ahead < MAX_AHEAD && midnight(nowSec, ahead) < furthest) ahead++;

  const start = midnight(nowSec, -DAYS_BEFORE);
  const end = midnight(nowSec, ahead);
  const pos = (at: number) => Math.min(1, Math.max(0, (at - start) / (end - start)));

  const step = [1, 2, 3, 7].find((s) => ahead / s <= MAX_TICKS) ?? 7;
  const ticks: CalendarTick[] = [];
  // У самого правого края подписи нет места.
  for (let day = 0; day + step / 2 < ahead; day += step) {
    const at = midnight(nowSec, day);
    ticks.push({ at, pos: pos(at), today: day === 0 });
  }

  const rows = known.map(({ game, banners }) => {
    const lanes = lanesOf(banners);
    const keys = bannerKeys(banners);
    return {
      game,
      lanes: Math.max(...lanes) + 1,
      bars: banners.map((banner, i): CalendarBar => ({
        key: keys[i]!,
        banner,
        from: pos(banner.startsAt),
        to: pos(banner.endsAt),
        lane: lanes[i]!,
        state: banner.startsAt > nowSec ? "upcoming" : burnsToday(banner.endsAt, nowSec) ? "hot" : "running",
        cutStart: banner.startsAt < start,
        cutEnd: banner.endsAt > end,
      })),
    };
  });
  return { rows, ticks, now: pos(nowSec) };
}
