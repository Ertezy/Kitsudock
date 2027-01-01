// Сводка в подсказке значка в трее: сколько кодов не забрано и где ещё ждут
// ежедневки. Лаунчер чаще всего спрятан, и ради этих двух чисел окно
// открывать незачем.

import { useEffect, useRef } from "react";
import type { GameView, HubData } from "../types";
import { dictionary, useLang, type Lang } from "../i18n";
import { clockTime, dayMonth } from "../i18n/format";
import { api } from "./api";
import { isDone, nextReset, serverOf, trackingOf, useDailies, type Dailies } from "./dailies";
import { energyOf, isFull } from "./energy";
import { isNewCode, useCodesSeen, type CodesSeen } from "./newCodes";
import { activeCodes, hubTooOld, plainSpaces } from "./panel";
import { codeKey, useRedeemed } from "./redeemed";
import { burnsToday } from "./time";
import { nextWish, useWishes } from "./wishes";

/** Раз в минуту: сгоревший код и начавшийся игровой день меняют сводку сами. */
const TICK_MS = 60_000;
/** Раз в час план уходит и без перемен: его дальний край подтягивается. */
const RESEND_TICKS = 60;

/** Длинный список персонажей занял бы всю подсказку. */
const MAX_NAME = 24;
const brief = (name: string) => (name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1).trimEnd()}…` : name);

interface Source {
  games: GameView[];
  hub: HubData | null;
  redeemed: ReadonlySet<string>;
  dailies: Dailies;
  seen: CodesSeen;
  wishes: ReadonlySet<string>;
}

/**
 * Строки сводки, каждая — только когда ей есть что сказать. Считаются игры
 * дока: коды игры, которой у человека нет, ему ни к чему. Сброс назван
 * временем, а не остатком: остаток пришлось бы обновлять каждую минуту.
 */
export function trayStatus({ games, hub, redeemed, dailies, seen, wishes }: Source, nowSec: number, lang: Lang): string {
  const t = dictionary(lang).tray;
  const lines: string[] = [];

  if (hub && !hubTooOld(hub, nowSec)) {
    const mine = new Set(games.map((g) => g.contentId));
    const open = activeCodes(hub.codes, nowSec).filter((c) => mine.has(c.gameId) && !redeemed.has(codeKey(c)));
    const burning = open.filter((c) => c.expiresAt !== null && burnsToday(c.expiresAt, nowSec)).length;
    const fresh = open.filter((c) => isNewCode(seen, c, nowSec)).length;
    if (fresh > 0) lines.push(t.codesNew(fresh));
    if (open.length > 0) lines.push(burning > 0 ? t.codesBurning(open.length, burning) : t.codes(open.length));
  }

  const tracked = dailies.shown ? games.filter((g) => trackingOf(dailies, g) !== "off") : [];
  if (tracked.length > 0) {
    const waiting = tracked.filter((g) => !isDone(dailies, g, nowSec));
    // Ждут — важен ближайший сброс среди них; всё сделано — когда начнётся новое.
    const reset = Math.min(...(waiting.length > 0 ? waiting : tracked).map((g) => nextReset(nowSec, serverOf(dailies, g.id), g.contentId)));
    const at = clockTime(lang, reset);
    lines.push(waiting.length > 0 ? t.dailies(waiting.length, at) : t.dailiesDone(at));
  }
  if (dailies.energyShown) {
    const full = tracked.filter((g) => {
      const rules = energyOf(g.contentId);
      const saved = dailies.energy[g.id];
      return rules !== null && saved !== undefined && isFull(saved, rules.rate, nowSec);
    }).length;
    if (full > 0) lines.push(t.energyFull(full));
  }
  // Последней: не поместится всё — в подсказке пропадёт она, а не то, что горит
  // сегодня. Дата баннера есть и в календаре.
  const wish = nextWish(hub, games, wishes, nowSec);
  if (wish) {
    const name = brief(plainSpaces(wish.featured.join(" · ") || wish.title));
    lines.push(wish.startsAt > nowSec ? t.wishSoon(name, dayMonth(lang, wish.startsAt)) : t.wishNow(name, dayMonth(lang, wish.endsAt)));
  }
  return lines.join("\n");
}

/** На сколько вперёд и с каким шагом считать: окно в трее закрывается, и дальше
 *  текст меняет Rust. Раз в три часа он создаёт окно снова — сутки с запасом. */
const PLAN_SEC = 86_400;
const PLAN_STEP = 300;

/** Сводка наперёд: [с какого времени, текст]. Повторы не пишутся. */
export function trayPlan(source: Source, nowSec: number, lang: Lang): [number, string][] {
  const plan: [number, string][] = [];
  for (let at = nowSec; at <= nowSec + PLAN_SEC; at += PLAN_STEP) {
    const text = trayStatus(source, at, lang);
    if (plan.length === 0 || plan[plan.length - 1]![1] !== text) plan.push([at, text]);
  }
  return plan;
}

/** Держит подсказку значка в согласии с данными и отметками, в том числе пока
 *  окно спрятано. В Rust уходит только изменившийся текст. */
export function useTrayStatus(games: GameView[], hub: HubData | null): void {
  const lang = useLang();
  const redeemed = useRedeemed();
  const dailies = useDailies();
  const seen = useCodesSeen();
  const wishes = useWishes();
  const sent = useRef<string | null>(null);
  const quiet = useRef(0);

  useEffect(() => {
    const send = () => {
      const plan = trayPlan({ games, hub, redeemed, dailies, seen, wishes }, Math.floor(Date.now() / 1000), lang);
      // Начало сдвигается каждую минуту — сравниваются тексты и времена смен.
      const key = JSON.stringify([plan[0]![1], plan.slice(1)]);
      if (key === sent.current && ++quiet.current < RESEND_TICKS) return;
      sent.current = key;
      quiet.current = 0;
      // Не дошло — следующая минута попробует снова.
      api.setTrayStatus(plan).catch(() => {
        if (sent.current === key) sent.current = null;
      });
    };
    send();
    const id = window.setInterval(send, TICK_MS);
    return () => window.clearInterval(id);
  }, [games, hub, redeemed, dailies, seen, wishes, lang]);
}
