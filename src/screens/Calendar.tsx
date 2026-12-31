import { useEffect, useRef } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import EmptyState from "../components/EmptyState";
import { calendarOf } from "../lib/calendar";
import { tintOf } from "../lib/gradient";
import { settingsAction } from "../lib/keys";
import { useNow } from "../lib/now";
import { hubTooOld, plainSpaces } from "../lib/panel";
import { useLang, useT } from "../i18n";
import { dayMonth } from "../i18n/format";
import type { GameView, HubData } from "../types";

interface Props {
  hub: HubData | null;
  games: GameView[];
  onClose: () => void;
  /** Выбрать игру и вернуться на главный экран. */
  onPick: (id: string) => void;
}

/**
 * Баннеры всех игр дока на одной шкале дней (`lib/calendar.ts`): что идёт, что
 * кончается и что начнётся. Щелчок по полоске ведёт к своей игре.
 */
export default function Calendar({ hub, games, onClose, onPick }: Props) {
  const lang = useLang();
  const t = useT();
  const nowSec = useNow();
  const back = useRef<HTMLButtonElement>(null);
  const { rows, ticks, now } = calendarOf(hub, games, nowSec);
  const stale = hub !== null && hubTooOld(hub, nowSec);

  // Кнопка, которой открыли календарь, пропала вместе с главным экраном.
  useEffect(() => back.current?.focus({ preventScroll: true }), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (settingsAction(e, false) === null) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="calendar">
      <header className="calendar-top">
        <button type="button" className="settings-back" ref={back} onClick={onClose}>
          {t.settings.back}
        </button>
        <h1 className="calendar-title">{t.calendar.title}</h1>
      </header>

      {rows.length === 0 ? (
        <EmptyState
          className="calendar-empty"
          title={t.calendar.emptyTitle}
          hint={stale ? t.panel.emptyStaleHint : t.calendar.emptyHint}
        />
      ) : (
        <div className="calendar-scroll">
          <div className="calendar-grid" style={{ "--now": now } as React.CSSProperties}>
            <div className="calendar-dates" aria-hidden="true">
              {ticks.map((tick) => (
                <span
                  key={tick.at}
                  className={tick.today ? "calendar-date is-today" : "calendar-date"}
                  style={{ "--at": tick.pos } as React.CSSProperties}
                >
                  {tick.today ? t.calendar.today : dayMonth(lang, tick.at)}
                </span>
              ))}
            </div>
            {rows.map(({ game, lanes, bars }) => (
              <section className="calendar-row" key={game.id} aria-label={game.title}>
                <div className="calendar-game">
                  {game.iconPath ? (
                    <img className="soon-icon" src={convertFileSrc(game.iconPath)} alt="" />
                  ) : (
                    <span className="soon-icon soon-letter" style={{ background: tintOf(game.title) }} aria-hidden="true">
                      {game.title.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="calendar-name">{game.title}</span>
                </div>
                <div className="calendar-track" style={{ "--lanes": lanes } as React.CSSProperties}>
                  {ticks.map((tick) => (
                    <span key={tick.at} className="calendar-line" style={{ "--at": tick.pos } as React.CSSProperties} aria-hidden="true" />
                  ))}
                  {bars.map(({ key, banner, from, to, lane, state, cutStart, cutEnd }) => {
                    const name = plainSpaces(banner.featured.join(" · ") || banner.title);
                    const dates = `${dayMonth(lang, banner.startsAt)} – ${dayMonth(lang, banner.endsAt)}`;
                    return (
                      <button
                        key={key}
                        type="button"
                        className={`calendar-bar is-${state}${cutStart ? " cut-start" : ""}${cutEnd ? " cut-end" : ""}`}
                        style={{ "--at": from, "--span": to - from, "--lane": lane } as React.CSSProperties}
                        title={`${name}\n${plainSpaces(banner.title)}\n${dates}`}
                        aria-label={`${name}, ${dates}`}
                        onClick={() => onPick(game.id)}
                      >
                        <span className="calendar-who">{name}</span>
                        <span className="calendar-when">
                          {state === "upcoming"
                            ? t.calendar.from(dayMonth(lang, banner.startsAt))
                            : t.calendar.until(dayMonth(lang, banner.endsAt))}
                        </span>
                      </button>
                    );
                  })}
                  <span className="calendar-now" aria-hidden="true" />
                </div>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
