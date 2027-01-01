import { useEffect, useRef, useState } from "react";
import DailiesRow from "./panel/DailiesRow";
import GameNote from "./panel/GameNote";
import EndingSoon from "./panel/EndingSoon";
import PromoCodes from "./panel/PromoCodes";
import Banners from "./panel/Banners";
import Videos from "./panel/Videos";
import Skeleton from "./panel/Skeleton";
import EmptyState from "./EmptyState";
import { codesFor, emptyArt, emptyReason, hubTooOld, linkable, panelIsEmpty, sourceLabel, videosFor } from "../lib/panel";
import { entryEnded, hubChanged, isEntryAnimation, panelMounted, skeletonShown } from "../lib/panelEntry";
import { useNow } from "../lib/now";
import { useHiddenParts } from "../lib/panelParts";
import { hubFreshness } from "../lib/time";
import { api } from "../lib/api";
import { releaseUrl } from "../lib/report";
import { availableUpdate, startUpdate, updateFailed, updateRow, type UpdateAttempt } from "../lib/update";
import { useLang, useT } from "../i18n";
import { errorText } from "../i18n/errors";
import { useVideoLanguage } from "../lib/videoLanguage";
import type { GameView, HubData } from "../types";

interface Props {
  hub: HubData | null;
  /** Все игры дока — ради сроков в тех, что не выбраны. */
  games: GameView[];
  onSelect: (id: string) => void;
  /** Игра, выбранная в доке. Коды, баннеры и видео — только по ней. */
  selectedContentId: string | null;
  /** Название выбранной игры; null — игр нет вовсе. Нужно пустой панели:
   *  сказать, что игр нет, или что для этой игры данных нет. */
  selectedTitle: string | null;
  /** Игра дока — для заметки; null — игр нет. */
  selectedId: string | null;
  /** Список игр не загрузился (над артом при этом баннер ошибки). Пустая
   *  панель тогда не говорит «игр нет»: игры есть, их просто не прочитали. */
  gamesFailed: boolean;
  /** Открыть экран настроек — вызывается по клику на шестерёнку. */
  onOpenSettings: () => void;
  onOpenCalendar: () => void;
  onOpenCodes: () => void;
  /** Версия работающего приложения; null — ещё не узнали. */
  appVersion: string | null;
}

export default function SidePanel({ hub, games, onSelect, selectedContentId, selectedTitle, selectedId, gamesFailed, onOpenSettings, onOpenCalendar, onOpenCodes, appVersion }: Props) {
  const lang = useLang();
  const t = useT();
  const videoLang = useVideoLanguage();

  const nowSec = useNow();
  const hidden = useHiddenParts();
  const [updateAttempt, setUpdateAttempt] = useState<UpdateAttempt | null>(null);
  const updateAttemptRef = useRef<UpdateAttempt | null>(null);

  // Вход разделов (`lib/panelEntry.ts`): лесенкой — при появлении панели и
  // когда данные пришли впервые, но не от каждого их обновления. Пришли
  // данные — состояние поправляется прямо в отрисовке, а не эффектом: разделы
  // должны появиться в разметке уже с отметкой входа, а не кадром позже.
  const loaded = hub !== null;
  const [entry, setEntry] = useState(() => panelMounted(loaded));
  const nextEntry = hubChanged(entry, loaded);
  if (nextEntry !== entry) setEntry(nextEntry);

  // Вход кончается, когда доиграли его анимации: снятая раньше отметка
  // оборвала бы их на середине, оставленная — подняла бы раздел, появившийся
  // потом при смене игры. Длительность здесь не пишется — её знают только
  // стили (переменные движения), поэтому ждём сами анимации. Без них (тумблер
  // «Анимация» выключен) вход кончается сразу. Смена игры посреди входа
  // собирает их заново: у новой игры могли появиться свои разделы.
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const panel = panelRef.current;
    if (entry.kind === null || !panel) return;
    const run = entry.run;
    let alive = true;
    const running = panel
      .getAnimations({ subtree: true })
      .filter((a) => a instanceof CSSAnimation && isEntryAnimation(a.animationName));
    // Прерванная анимация (тумблер выключили посреди входа) тоже конец.
    void Promise.allSettled(running.map((a) => a.finished)).then(() => {
      if (alive) setEntry((e) => entryEnded(e, run));
    });
    return () => {
      alive = false;
    };
  }, [entry.kind, entry.run, selectedContentId]);

  const tooOld = hub !== null && hubTooOld(hub, nowSec);

  const selected = (gameId: string) => gameId === selectedContentId;

  const codes = !hub || tooOld ? [] : codesFor(hub.codes, selectedContentId);
  const banners = !hub || tooOld ? [] : hub.banners.filter((b) => selected(b.gameId));
  // Видео остаются даже на протухших данных: устаревший список роликов
  // просто устаревший, он никого не обманывает.
  const videos = !hub || selectedContentId === null ? [] : videosFor(hub.videos, selectedContentId, videoLang);
  // Хаб ещё не пришёл (null) — это не то же самое, что «пришёл и пуст»:
  // тихая пауза до первого ответа, а не сообщение «кодов нет», которое
  // тут же сменится настоящими данными и будет выглядеть как ложная тревога.
  const empty = hub !== null && panelIsEmpty(codes, banners, videos, nowSec);
  // Пустая панель говорит, почему пуста и что с этим сделать.
  const reason = emptyReason({
    hasGame: selectedTitle !== null,
    contentId: selectedContentId,
    linkable: linkable(hub, selectedTitle),
    tooOld,
    listFailed: gamesFailed,
  });
  const EMPTY = {
    listFailed: [t.panel.listFailedTitle, t.panel.listFailedHint],
    noGames: [t.panel.noGamesTitle, t.panel.noGamesHint],
    unlinked: [t.panel.unlinkedTitle, t.panel.unlinkedHint],
    uncollected: [t.panel.unlinkedTitle, t.panel.uncollectedHint],
    stale: [t.panel.panelEmpty, t.panel.emptyStaleHint],
    quiet: [t.panel.panelEmpty, t.panel.emptyQuietHint],
  } as const;
  const [emptyTitle, emptyHint] = EMPTY[reason];

  // Источник данных обязан быть виден в интерфейсе.
  // Без него невозможно отличить «сеть отвалилась, показываю прошлогодний
  // комплект» от «всё свежее», а это первое, что спросят при разборе жалобы.
  const origin = sourceLabel(hub?._source, t);
  // Вышла версия новее этой — строка внизу панели: «Обновить», загрузка или
  // отказ (`lib/update.ts`, `updateRow`).
  const update = availableUpdate(hub, appVersion);
  const updateLine = updateRow(update, updateAttempt);
  // Первый запуск после обновления: строка «Что нового» на том же месте. Вышла
  // версия ещё новее — важнее предложение обновиться.
  const [justUpdated, setJustUpdated] = useState(false);
  useEffect(() => {
    api.getJustUpdated().then(setJustUpdated, () => {});
  }, []);
  const openNews = (version: string) => {
    setJustUpdated(false);
    void api.seenUpdate().catch(() => {});
    void api.openSafeUrl(releaseUrl(version)).catch(() => {});
  };
  const installUpdate = () => {
    // Два щелчка подряд успевают раньше перерисовки, поэтому решает
    // попытка из ref, а не из состояния отрисовки.
    const attempt = startUpdate(update, updateAttemptRef.current);
    if (attempt === null) return;
    const settle = (next: UpdateAttempt) => {
      updateAttemptRef.current = next;
      setUpdateAttempt(next);
    };
    settle(attempt);
    // Удачная установка не отвечает: установщик закрывает приложение и сам
    // запускает новую версию. Ответ бывает только отказом.
    api.installUpdate().catch((e: unknown) => settle(updateFailed(attempt, errorText(t, e))));
  };

  return (
    <aside className="panel" ref={panelRef} data-entry={entry.kind ?? undefined}>
      {/* Секции прокручиваются внутри себя, шестерёнка остаётся прибитой
          к низу. Пока данных нет, на месте секций стоят
          заглушки, а область помечена занятой. */}
      <div className="panel-scroll" aria-busy={!loaded}>
        <DailiesRow games={games} nowSec={nowSec} />
        {skeletonShown(loaded, selectedContentId) && <Skeleton />}
        {hub && !hidden.has("soon") && <EndingSoon hub={hub} games={games} selectedContentId={selectedContentId} nowSec={nowSec} onSelect={onSelect} />}
        {hub && !hidden.has("codes") && <PromoCodes codes={codes} games={hub.games} nowSec={nowSec} />}
        {!hidden.has("banners") && <Banners banners={banners} nowSec={nowSec} />}
        {!hidden.has("videos") && <Videos videos={videos} nowSec={nowSec} />}
        {selectedId !== null && !hidden.has("note") && <GameNote key={selectedId} gameId={selectedId} title={selectedTitle ?? ""} />}
        {empty && <EmptyState className="panel-empty" title={emptyTitle} hint={emptyHint} art={emptyArt(reason)} />}
      </div>

      <div className="panel-foot">
        {/* Шестерёнка без подписи: значок узнаётся сам, а название есть во
            всплывающей подсказке и для экранного диктора. Зубцы — пунктир
            толстой обводки круга, без чужих иконок и зависимостей. */}
        <div className="panel-tools">
          <button
            type="button"
            className="panel-gear"
            onClick={onOpenSettings}
            aria-label={t.panel.settingsAndGames}
            title={t.panel.settingsAndGames}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle
                cx="12"
                cy="12"
                r="8.2"
                fill="none"
                stroke="currentColor"
                strokeWidth="3.2"
                strokeDasharray="2.6 3.84"
              />
              <circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" strokeWidth="2" />
              <circle cx="12" cy="12" r="2.3" fill="none" stroke="currentColor" strokeWidth="2" />
            </svg>
          </button>
          <button
            type="button"
            className="panel-gear panel-calendar"
            onClick={onOpenCalendar}
            aria-label={t.calendar.title}
            title={t.calendar.title}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
              <path d="M8 3v4M16 3v4M7.5 11.5h6M10.5 16h6" />
            </svg>
          </button>
          <button
            type="button"
            className="panel-gear panel-all-codes"
            onClick={onOpenCodes}
            aria-label={t.allCodes.title}
            title={t.allCodes.title}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4.5 12v6.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V12M3.5 8h17v4h-17zM12 8v12.5" />
              <path d="M12 8c-5.5 0-5.5-5-2.5-5C11.500 3 12 8 12 8s.5-5 2.500-5c3 0 3 5-2.500 5" />
            </svg>
          </button>
        </div>
        {/* Одна строка во всех трёх видах: смена вида не сдвигает панель.
            Пока идёт загрузка, кнопки нет вовсе — нажать второй раз нечего. */}
        {updateLine && (
          <div className="panel-update" aria-live="polite">
            {updateLine.stage === "offer" && (
              <>
                {t.panel.updateAvailable(updateLine.version)}
                {" · "}
                <button type="button" className="link-button" onClick={installUpdate}>
                  {t.panel.update}
                </button>
              </>
            )}
            {updateLine.stage === "installing" && t.panel.updating}
            {updateLine.stage === "failed" && (
              <>
                <span title={updateLine.reason}>{t.panel.updateFailed}</span>
                {" · "}
                <button type="button" className="link-button" onClick={() => void api.openSafeUrl(updateLine.url)}>
                  {t.panel.download}
                </button>
              </>
            )}
          </div>
        )}
        {!updateLine && justUpdated && appVersion !== null && (
          <div className="panel-update">
            {t.panel.updatedTo(appVersion)}
            {" · "}
            <button type="button" className="link-button" onClick={() => openNews(appVersion)}>
              {t.panel.whatsNew}
            </button>
          </div>
        )}
        {hub && (
          <div className="panel-stale">
            {hubFreshness(hub.updatedAt, nowSec, lang)}
            {origin && ` · ${origin}`}
          </div>
        )}
        {/* Материалы принадлежат издателям игр — так помечают себя все
            фанатские источники, из которых мы берём данные. */}
        <div className="panel-disclaimer">{t.panel.disclaimer}</div>
      </div>
    </aside>
  );
}
