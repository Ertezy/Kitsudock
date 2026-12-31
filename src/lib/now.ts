import { useEffect, useState } from "react";
import { subscribeWindowActive } from "./windowActive";

/** Как часто пересчитывается «сейчас». */
const TICK_MS = 30_000;

const nowInSeconds = () => Math.floor(Date.now() / 1000);

/**
 * «Сейчас» в unix-секундах, живое.
 *
 * Держится в состоянии, а не вычисляется при отрисовке. Иначе таймеры
 * замерзают: «сгорит через 3 ч 52 мин» висит неизменным, пока человек не
 * кликнет что-нибудь ещё, и код, сгоревший час назад, продолжает предлагать
 * себя. Полминуты достаточно: самая мелкая величина, которую мы показываем, —
 * минуты.
 *
 * Вернулись в окно — время пересчитывается сразу. Спрятанному окну браузер
 * растягивает таймеры, и утром панель ещё до минуты показывала бы вчерашний
 * день: ежедневки сделанными, а сгоревшие коды живыми.
 */
export function useNow(): number {
  const [now, setNow] = useState(nowInSeconds);
  useEffect(() => {
    const tick = () => setNow(nowInSeconds());
    const id = window.setInterval(tick, TICK_MS);
    const stop = subscribeWindowActive((active) => {
      if (active) tick();
    });
    return () => {
      window.clearInterval(id);
      stop();
    };
  }, []);
  return now;
}
