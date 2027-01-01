import { useRef, useState } from "react";
import { api } from "../lib/api";
import { nextCode, redeemLink } from "../lib/allCodes";
import { codeKey, markRedeemed, useRedeemed } from "../lib/redeemed";
import { useT } from "../i18n";
import type { Code } from "../types";

/** Второе нажатие быстрее этого — двойной щелчок: забрать код за это время нельзя. */
const DOUBLE_CLICK_MS = 600;

interface Props {
  /** Действующие коды игры в том порядке, в каком они на экране. */
  codes: Code[];
  redeemUrl: string;
}

/**
 * Забрать коды игры подряд: каждое нажатие отмечает код, чья страница открыта, и
 * открывает страницу следующего. Меньше двух незабранных — очереди нет, кнопке
 * взяться неоткуда; начатая очередь доходит до конца.
 */
export default function RedeemRun({ codes, redeemUrl }: Props) {
  const t = useT();
  const redeemed = useRedeemed();
  const [current, setCurrent] = useState<Code | null>(null);
  const [failed, setFailed] = useState(false);
  /** Страница открывается: двойной щелчок не должен отметить код, не виденный никем. */
  const busy = useRef(false);
  const key = current && codeKey(current);
  const next = nextCode(codes, redeemed, key);
  const left = codes.filter((c) => !redeemed.has(codeKey(c))).length;
  if (current === null && left < 2) return null;

  const step = async () => {
    if (busy.current) return;
    busy.current = true;
    setFailed(false);
    if (key !== null) void markRedeemed(key, true, api.setRedeemed);
    try {
      if (next !== null) await api.openSafeUrl(redeemLink(redeemUrl, next.code));
      setCurrent(next);
    } catch {
      // Страница не открылась — забирать нечего, и отмечать этот код нельзя.
      setCurrent(null);
      setFailed(true);
    }
    window.setTimeout(() => (busy.current = false), DOUBLE_CLICK_MS);
  };

  return (
    <div className="all-codes-run">
      <button type="button" className={current ? "button accent" : "button"} title={t.allCodes.runHint} onClick={() => void step()}>
        {current === null ? t.allCodes.run : next === null ? t.allCodes.runLast : t.allCodes.runNext}
      </button>
      <span className="all-codes-now" role="status">
        {failed ? t.allCodes.runFailed : current && t.allCodes.runNow(current.code)}
      </span>
    </div>
  );
}
