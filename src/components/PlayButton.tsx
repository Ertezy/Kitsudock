import { useEffect, useReducer, useState, type CSSProperties } from "react";
import { api } from "../lib/api";
import { useT } from "../i18n";
import { errorText } from "../i18n/errors";
import { useMotionOn } from "../lib/motion";
import { ART_WAIT_MS, playAreaWaiting } from "../lib/playArea";
import { LAUNCH_HOLD_MS, launchHeld } from "../lib/launchHold";
import { useWindowActive, windowActive } from "../lib/windowActive";
import type { WayChoice } from "../lib/launch";
import type { LaunchResult, LaunchWay } from "../types";
import LaunchWays from "./LaunchWays";

interface Props {
  gameId: string;
  /** Подпись над кнопкой: откуда запустится игра (`launchNote`). */
  note: string;
  onLaunch: () => Promise<LaunchResult>;
  /** Путь починили — родителю нужно перечитать список игр, чтобы ошибка
   *  и значок пропажи исчезли. */
  onFixed: () => void;
  disabled?: boolean;
  /** Ошибка запуска из меню трея — показывается так же, как ошибка кнопки.
   *  `id` растёт с каждым новым провалом трея: без него повторный провал
   *  того же текста не отличался бы от предыдущего и эффект ниже не сработал
   *  бы повторно. */
  externalFailure?: { id: number; text: string } | null;
  /** Фон игры начал проявляться. С анимацией до этого подпись и кнопка ждут
   *  невидимыми (недолго) и поднимаются вслед за фоном, а не раньше него. */
  artShown: boolean;
  /** Способы запуска на выбор (`wayChoices`); пусто — переключателя нет. */
  choices: WayChoice[];
  /** Запомнить выбранный способ. Ответ — текст ошибки или `null`. */
  onChooseWay: (way: LaunchWay) => Promise<string | null>;
  /** Есть ли у игры своя папка снимков: про остальные игры это неизвестно. */
  screenshots: boolean;
  /** Отказ действия из меню игры: папка не открылась. */
  menuFailure: string | null;
}

export default function PlayButton({ gameId, note, onLaunch, onFixed, disabled, externalFailure, artShown, choices, onChooseWay, screenshots, menuFailure }: Props) {
  const [busy, setBusy] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [waitedEnough, setWaitedEnough] = useState(false);
  // Открытая панель способов поднимает ошибку над подписью на свою высоту.
  const [waysShift, setWaysShift] = useState<number | null>(null);
  const [wayFailure, setWayFailure] = useState<string | null>(null);
  const motion = useMotionOn();
  const t = useT();

  // Главное действие надолго не прячется (`lib/playArea.ts`): фон ждут не
  // дольше `ART_WAIT_MS`, а без анимации не ждут вовсе.
  useEffect(() => {
    if (artShown || !motion) return;
    const timer = window.setTimeout(() => setWaitedEnough(true), ART_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [artShown, motion]);
  const waiting = playAreaWaiting(motion, artShown, waitedEnough);

  useEffect(() => {
    if (externalFailure) setFailure(externalFailure.text);
    // Зависимость только от `id`: тот же провал трея не должен переигрывать
    // эффект при каждой перерисовке родителя, а новый — обязан, даже если
    // текст ошибки совпал с прошлым разом.
  }, [externalFailure?.id]);

  // После удачного запуска «Запускаю…» держится, пока фокус не заберёт игра
  // или окно не уйдёт в трей, но не дольше потолка (`lib/launchHold.ts`):
  // иначе надпись мелькала бы, а игру запускали бы дважды.
  const active = useWindowActive();
  const [held, dispatch] = useReducer(launchHeld, false);
  useEffect(() => dispatch({ kind: "windowActive", active }), [active]);
  useEffect(() => {
    if (!held) return;
    const timer = window.setTimeout(() => dispatch({ kind: "capped" }), LAUNCH_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [held]);
  const launching = busy || held;

  const click = async () => {
    setBusy(true);
    setFailure(null);
    const result = await onLaunch();
    if (!result.ok) setFailure(result.msg);
    // Активность — сейчас, а не из отрисовки, где нажали: за время запроса
    // фокус могла забрать игра, а окно — уйти в трей.
    dispatch({ kind: "answered", ok: result.ok, windowActive: windowActive() });
    setBusy(false);
  };

  // Оба способа починки — те же, что уже есть в правке игры в настройках
  // (GameEditor): при успехе список должен перечитаться, чтобы ошибка и
  // значок пропажи исчезли; при провале — показать, что пошло не так.
  const runFix = async (fn: () => Promise<void>) => {
    setFixing(true);
    try {
      await fn();
      setFailure(null);
      onFixed();
    } catch (e) {
      setFailure(errorText(t, e));
    } finally {
      setFixing(false);
    }
  };

  const relocate = () => runFix(() => api.relocateGame(gameId));

  const chooseWay = async (way: LaunchWay) => {
    setWayFailure(null);
    setWayFailure(await onChooseWay(way));
  };

  const [shotsFailure, setShotsFailure] = useState<string | null>(null);
  const openScreenshots = async () => {
    setShotsFailure(null);
    try {
      await api.openScreenshots(gameId);
    } catch (e) {
      setShotsFailure(errorText(t, e));
    }
  };

  const pickManually = () =>
    runFix(async () => {
      const exe = await api.pickExe();
      if (exe) await api.updateGame({ gameId, exe });
    });

  return (
    <div
      className={["play-area", waiting && "is-waiting", waysShift !== null && "ways-open"].filter(Boolean).join(" ")}
      style={waysShift !== null ? ({ "--ways-shift": `${waysShift}px` } as CSSProperties) : undefined}
    >
      {failure && (
        <>
          <div className="play-error">{failure}</div>
          <div className="play-fix">
            <button type="button" disabled={fixing} onClick={() => void relocate()}>
              {t.main.relocate}
            </button>
            <button type="button" disabled={fixing} onClick={() => void pickManually()}>
              {t.main.pickManually}
            </button>
          </div>
        </>
      )}
      {/* Выбор способа не сохранился — без выходов «найти заново»: файл тут ни при чём. */}
      {wayFailure && <div className="play-error">{wayFailure}</div>}
      {(shotsFailure ?? menuFailure) && <div className="play-error">{shotsFailure ?? menuFailure}</div>}
      {/* Подпись и кнопка — колонка шириной с кнопку: подпись своей ширины в
          неё не вносит, а панель способов над подписью встаёт ровно по кнопке.
          Есть из чего выбирать — подпись сама переключатель; кнопка у всех игр
          стоит на одном месте. */}
      <div className="play-core">
        {screenshots && (
          <button
            type="button"
            className="play-shots"
            aria-label={t.main.screenshots}
            title={t.main.screenshots}
            onClick={() => void openScreenshots()}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 7.5h3.2L9 5h6l1.8 2.5H20a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 17.5V9A1.5 1.5 0 0 1 4 7.5z" />
              <circle cx="12" cy="13" r="3.4" />
            </svg>
          </button>
        )}
        <div className="play-note-row">
          {choices.length > 1 ? (
            <LaunchWays choices={choices} note={note} onChoose={(way) => void chooseWay(way)} onShift={setWaysShift} />
          ) : (
            <div className="play-note">{note}</div>
          )}
        </div>
        <button
          className={launching ? "play launching" : "play"}
          disabled={launching || fixing || disabled}
          aria-busy={launching || undefined}
          onClick={() => void click()}
        >
          {/* Блик «запускается…» — только пока идёт запуск: появляется вместе с
              состоянием и начинает проход с начала, а не с середины. */}
          {launching && <span className="play-sheen" aria-hidden="true" />}
          {/* Обе надписи всегда в разметке, видна одна: кнопка шириной с
              длинную и не прыгает, когда «Играть» сменяется на «Запускаю…».
              Спрятанную стили убирают и от экранного диктора. */}
          <span className="play-label">
            <span className={launching ? "is-off" : undefined}>{t.main.play}</span>
            <span className={launching ? undefined : "is-off"}>{t.main.launching}</span>
          </span>
        </button>
      </div>
    </div>
  );
}
