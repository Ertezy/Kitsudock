import { Fragment, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import EmptyState from "../components/EmptyState";
import { calendarOf } from "../lib/calendar";
import { bannersToSave, icsOf } from "../lib/ics";
import { tintOf } from "../lib/gradient";
import { settingsAction } from "../lib/keys";
import { useNow } from "../lib/now";
import { hubTooOld, plainSpaces } from "../lib/panel";
import { missingToPity, pityOf, pullCost, pullsAt, useSavings } from "../lib/savings";
import { markWish, useWishes, wishKey } from "../lib/wishes";
import { api } from "../lib/api";
import { useLang, useT } from "../i18n";
import { errorText } from "../i18n/errors";
import { dayMonth } from "../i18n/format";
import type { GameView, HubData } from "../types";
import SavingForm from "./SavingForm";

interface Props {
  hub: HubData | null;
  games: GameView[];
  onClose: () => void;
  /** Выбрать игру и вернуться на главный экран. */
  onPick: (id: string) => void;
}

/** Доля шкалы, меньше которой на полоске нет места и имени, и звёздочке. */
const SHORT = 0.12;

/**
 * Баннеры всех игр дока на одной шкале дней (`lib/calendar.ts`): что идёт, что
 * кончается и что начнётся. Щелчок по полоске ведёт к своей игре. Под названием
 * игры — сколько в ней накоплено круток; вписано — полоски говорят, сколько их
 * будет к началу баннера, а у идущего — к концу.
 */
export default function Calendar({ hub, games, onClose, onPick }: Props) {
  const lang = useLang();
  const t = useT();
  const nowSec = useNow();
  const back = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const savings = useSavings();
  const wishes = useWishes();
  /** Чьё накопленное сейчас вписывают. */
  const [editing, setEditing] = useState<string | null>(null);
  const { rows, ticks, now } = calendarOf(hub, games, nowSec);
  const stale = hub !== null && hubTooOld(hub, nowSec);
  const picked = bannersToSave(rows, wishes);
  /** Чем кончилось сохранение файла календаря. */
  const [saved, setSaved] = useState("");
  const saveFile = async () => {
    setSaved("");
    try {
      const path = await api.pickCalendarTarget();
      if (path === null) return;
      await api.saveCalendar(path, icsOf(picked, t.calendar, nowSec));
      setSaved(t.calendar.saved);
    } catch (e) {
      setSaved(errorText(t, e));
    }
  };

  // Форма закрылась — фокус возвращается на кнопку, которой её открыли.
  const closeForm = (gameId: string) => {
    setEditing(null);
    grid.current?.querySelector<HTMLElement>(`[data-saving="${CSS.escape(gameId)}"]`)?.focus();
  };

  // Кнопка, которой открыли календарь, пропала вместе с главным экраном.
  useEffect(() => back.current?.focus({ preventScroll: true }), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (settingsAction(e, false) === null) return;
      e.preventDefault();
      if (editing !== null) closeForm(editing);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, editing]);

  return (
    <div className="calendar">
      <header className="calendar-top">
        <button type="button" className="settings-back" ref={back} onClick={onClose}>
          {t.settings.back}
        </button>
        <h1 className="calendar-title">{t.calendar.title}</h1>
        {rows.length > 0 && (
          <div className="calendar-save">
            <span className="calendar-saved" role="status">{saved}</span>
            <button
              type="button"
              className="button"
              title={picked.length < rows.flatMap((r) => r.bars).length ? t.calendar.saveStarred : t.calendar.saveAll}
              onClick={() => void saveFile()}
            >
              {t.calendar.saveFile}
            </button>
          </div>
        )}
      </header>

      {rows.length === 0 ? (
        <EmptyState
          className="calendar-empty"
          title={t.calendar.emptyTitle}
          hint={stale ? t.panel.emptyStaleHint : t.calendar.emptyHint}
        />
      ) : (
        <div className="calendar-scroll">
          <div className="calendar-grid" ref={grid} style={{ "--now": now } as React.CSSProperties}>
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
            {rows.map(({ game, lanes, bars }) => {
              const cost = pullCost(game.contentId);
              const saving = savings[game.id];
              const pulls = (at: number) => (cost !== null && saving ? t.calendar.pulls(pullsAt(saving, cost, at)) : null);
              const guarantee = pityOf(game.contentId);
              // Хватит ли к этому дню до гаранта.
              const toPity = (at: number) => {
                if (cost === null || !saving || !guarantee) return null;
                const missing = missingToPity(pullsAt(saving, cost, at), saving.pity, guarantee.pulls);
                return missing === 0 ? t.calendar.pityReached : t.calendar.pityMissing(missing);
              };
              return (
                <section className="calendar-row" key={game.id} aria-label={game.title}>
                  <div className="calendar-game">
                    {game.iconPath ? (
                      <img className="soon-icon" src={convertFileSrc(game.iconPath)} alt="" />
                    ) : (
                      <span className="soon-icon soon-letter" style={{ background: tintOf(game.title) }} aria-hidden="true">
                        {game.title.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="calendar-about">
                      <span className="calendar-name" title={game.title}>{game.title}</span>
                      {cost !== null && (
                        <button
                          type="button"
                          className="link-button calendar-pulls"
                          data-saving={game.id}
                          aria-expanded={editing === game.id}
                          onClick={() => setEditing(editing === game.id ? null : game.id)}
                        >
                          {pulls(nowSec) ?? t.calendar.countPulls}
                        </button>
                      )}
                    </span>
                  </div>
                  <div className="calendar-track" style={{ "--lanes": lanes } as React.CSSProperties}>
                    {ticks.map((tick) => (
                      <span key={tick.at} className="calendar-line" style={{ "--at": tick.pos } as React.CSSProperties} aria-hidden="true" />
                    ))}
                    {bars.map(({ key, banner, from, to, lane, state, cutStart, cutEnd }) => {
                      const name = plainSpaces(banner.featured.join(" · ") || banner.title);
                      const upcoming = state === "upcoming";
                      const when = upcoming ? banner.startsAt : banner.endsAt;
                      const have = pulls(when);
                      const pity = toPity(when);
                      const dates = `${dayMonth(lang, banner.startsAt)} – ${dayMonth(lang, banner.endsAt)}`;
                      const wish = wishKey(banner);
                      const wished = wishes.has(wish);
                      // На короткой полоске звёздочка закрыла бы имя: она появляется по наведению.
                      const short = to - from < SHORT ? " is-short" : "";
                      const place = { "--at": from, "--span": to - from, "--lane": lane } as React.CSSProperties;
                      return (
                        <Fragment key={key}>
                          <button
                            type="button"
                            className={`calendar-bar is-${state}${cutStart ? " cut-start" : ""}${cutEnd ? " cut-end" : ""}${short}`}
                            style={place}
                            title={[name, plainSpaces(banner.title), dates, have && (upcoming ? t.calendar.pullsByStart(have) : t.calendar.pullsByEnd(have)), pity].filter(Boolean).join("\n")}
                            aria-label={[name, dates, have, pity].filter(Boolean).join(", ")}
                            onClick={() => onPick(game.id)}
                          >
                            <span className="calendar-who">{name}</span>
                            <span className="calendar-when">
                              {upcoming ? t.calendar.from(dayMonth(lang, banner.startsAt)) : t.calendar.until(dayMonth(lang, banner.endsAt))}
                              {have && ` · ${have}`}
                              {pity && ` · ${pity}`}
                            </span>
                          </button>
                          {/* Соседом, а не внутри: кнопка в кнопке недоступна с клавиатуры. */}
                          <button
                            type="button"
                            className={`calendar-wish${short}`}
                            style={place}
                            aria-pressed={wished}
                            aria-label={t.calendar.wish(name)}
                            title={t.calendar.wish(name)}
                            onClick={() => void markWish(wish, !wished, api.setWish)}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M12 3.5l2.6 5.3 5.9.85-4.25 4.15 1 5.85L12 16.9l-5.25 2.75 1-5.85L3.5 9.65l5.9-.85z" />
                            </svg>
                          </button>
                        </Fragment>
                      );
                    })}
                    <span className="calendar-now" aria-hidden="true" />
                  </div>
                  {editing === game.id && cost !== null && (
                    <SavingForm game={game} cost={cost} saved={saving} onDone={() => closeForm(game.id)} />
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
