import { convertFileSrc } from "@tauri-apps/api/core";
import { api } from "../../lib/api";
import { grownStreak, isDone, isWeeklyDone, lastReset, markDone, nextReset, nextWeeklyReset, serverOf, shrunkStreak, streakOf, trackingOf, useDailies } from "../../lib/dailies";
import { tintOf } from "../../lib/gradient";
import { timeLeft } from "../../lib/time";
import { useLang, useT } from "../../i18n";
import type { GameView } from "../../types";
import EnergyRow from "./EnergyRow";
import PanelSection from "./PanelSection";

interface Props {
  games: GameView[];
  nowSec: number;
}

/**
 * Ежедневки игр, за которыми следят (`trackingOf`), одной строкой: щелчок по значку — «на сегодня сделано».
 * Отметки снимаются сами, когда на сервере игры начинается новый день
 * (`lib/dailies.ts`). Под значками — ближайший сброс среди этих игр. Второй
 * строкой, если её включили в настройках, — недельные задания тех же игр, а
 * третьей — энергия (`EnergyRow`). Сколько дней подряд закрыто, видно в подсказке
 * значка, а когда на сегодня всё — и под значками.
 */
export default function DailiesRow({ games: all, nowSec }: Props) {
  const lang = useLang();
  const t = useT();
  const dailies = useDailies();
  const games = all.filter((g) => trackingOf(dailies, g) !== "off");
  if (!dailies.shown || games.length === 0) return null;

  const left = games.filter((g) => !isDone(dailies, g, nowSec)).length;
  const reset = Math.min(...games.map((g) => nextReset(nowSec, serverOf(dailies, g.id), g.contentId)));
  const weeklyReset = Math.min(...games.map((g) => nextWeeklyReset(nowSec, serverOf(dailies, g.id), g.contentId)));

  // Короче двух дней — ещё не серия. Пробелы неразрывные: в узкой панели серия
  // переносится на новую строку целиком.
  const inARow = (days: number) => (days >= 2 ? ` · ${t.panel.streak(t.time.days(days)).replace(/ /g, "\u00a0")}` : "");
  // Общая серия — самая короткая: «все подряд» не длиннее отстающей игры.
  const together = Math.min(...games.map((g) => streakOf(dailies, g, nowSec)));
  const toggle = (g: GameView, kind: "done" | "weekly", done: boolean) => {
    const now = Math.floor(Date.now() / 1000);
    const at = done ? null : now;
    if (kind === "weekly") return void markDone("weekly", g.id, at, api.setWeekly);
    const day = lastReset(now, serverOf(dailies, g.id), g.contentId);
    const streak = (done ? shrunkStreak : grownStreak)(dailies.streaks[g.id], day);
    void markDone("done", g.id, at, (id, when) => api.setDaily(id, when, streak), streak);
  };

  const icons = (kind: "done" | "weekly") => (
    <div className="dailies">
      {games.map((g) => {
        const done = kind === "done" ? isDone(dailies, g, nowSec) : isWeeklyDone(dailies, g, nowSec);
        const label = kind === "done" ? t.panel.dailyDone(g.title) + inARow(streakOf(dailies, g, nowSec)) : t.panel.weeklyDone(g.title);
        return (
          <button
            key={g.id}
            type="button"
            className="daily"
            aria-pressed={done}
            aria-label={label}
            title={label}
            onClick={() => toggle(g, kind, done)}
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
  );

  return (
    <PanelSection part="dailies" title={t.panel.dailies} count={left}>
      {icons("done")}
      <div className="dailies-reset">
        {left === 0 ? t.panel.dailiesAllDone(timeLeft(reset, nowSec, lang)) + inARow(together) : t.panel.dailiesReset(timeLeft(reset, nowSec, lang))}
      </div>
      {dailies.weeklyShown && (
        <div className="weekly">
          {icons("weekly")}
          <div className="dailies-reset">{t.panel.weeklyReset(timeLeft(weeklyReset, nowSec, lang))}</div>
        </div>
      )}
      {dailies.energyShown && <EnergyRow games={games} nowSec={nowSec} />}
    </PanelSection>
  );
}
