import { convertFileSrc } from "@tauri-apps/api/core";
import { api } from "../../lib/api";
import { isDone, markDaily, nextReset, serverOf, trackingOf, useDailies } from "../../lib/dailies";
import { tintOf } from "../../lib/gradient";
import { timeLeft } from "../../lib/time";
import { useLang, useT } from "../../i18n";
import type { GameView } from "../../types";
import PanelSection from "./PanelSection";

interface Props {
  games: GameView[];
  nowSec: number;
}

/**
 * Ежедневки игр, за которыми следят (`trackingOf`), одной строкой: щелчок по значку — «на сегодня сделано».
 * Отметки снимаются сами, когда на сервере игры начинается новый день
 * (`lib/dailies.ts`). Под значками — ближайший сброс среди этих игр.
 */
export default function DailiesRow({ games: all, nowSec }: Props) {
  const lang = useLang();
  const t = useT();
  const dailies = useDailies();
  const games = all.filter((g) => trackingOf(dailies, g) !== "off");
  if (!dailies.shown || games.length === 0) return null;

  const left = games.filter((g) => !isDone(dailies, g, nowSec)).length;
  const reset = Math.min(...games.map((g) => nextReset(nowSec, serverOf(dailies, g.id), g.contentId)));

  return (
    <PanelSection part="dailies" title={t.panel.dailies} count={left}>
      <div className="dailies">
        {games.map((g) => {
          const done = isDone(dailies, g, nowSec);
          return (
            <button
              key={g.id}
              type="button"
              className="daily"
              aria-pressed={done}
              aria-label={t.panel.dailyDone(g.title)}
              title={t.panel.dailyDone(g.title)}
              onClick={() => void markDaily(g.id, done ? null : Math.floor(Date.now() / 1000), api.setDaily)}
            >
              {g.iconPath ? (
                <img className="daily-icon" src={convertFileSrc(g.iconPath)} alt="" />
              ) : (
                <span className="daily-icon soon-letter" style={{ background: tintOf(g.title) }} aria-hidden="true">
                  {g.title.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="daily-tick" aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <div className="dailies-reset">
        {left === 0 ? t.panel.dailiesAllDone(timeLeft(reset, nowSec, lang)) : t.panel.dailiesReset(timeLeft(reset, nowSec, lang))}
      </div>
    </PanelSection>
  );
}
