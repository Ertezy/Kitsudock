import { useEffect, useState } from "react";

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
 */
export function useNow(): number {
  const [now, setNow] = useState(nowInSeconds);
  useEffect(() => {
    const id = window.setInterval(() => setNow(nowInSeconds()), TICK_MS);
    return () => window.clearInterval(id);
  }, []);
  return now;
}
