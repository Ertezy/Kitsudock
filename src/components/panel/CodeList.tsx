import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { copyAnnouncement, copyFeedbackOver, feedbackMs, isCopied, isCopyFailed, type Copied } from "../../lib/copyFeedback";
import { isNewCode, useCodesSeen } from "../../lib/newCodes";
import { activeCodes, codeHasClock, plainSpaces } from "../../lib/panel";
import { SETTLE_MS, codeKey, markRedeemed, splitCodes, useRedeemed } from "../../lib/redeemed";
import { burnsToday, codeShareLeft, codeTimer } from "../../lib/time";
import DeadlineClock from "./DeadlineClock";
import { useLang, useT } from "../../i18n";
import type { Code, HubGame } from "../../types";

interface Props {
  codes: Code[];
  games: HubGame[];
  nowSec: number;
}

/**
 * Промокоды одной игры, отсортированные по сгоранию: в боковой панели
 * (`PromoCodes.tsx`) и на экране всех кодов (`screens/AllCodes.tsx`).
 *
 * Отбор по игре делает тот, кто рисует список, поэтому на карточке нет значка
 * игры. Список игр нужен только для ссылки «забрать»: шаблон адреса лежит в
 * записи игры.
 *
 * Кружок у кода — «уже забрал» (`lib/redeemed.ts`): отмеченный немного стоит на
 * месте и уходит под список, в строку «Забранные», которая раскрывается.
 */
export default function CodeList({ codes, games, nowSec }: Props) {
  const [copied, setCopied] = useState<Copied | null>(null);
  // Номер копирования: у каждого свой срок галочки (`lib/copyFeedback.ts`).
  const copies = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  // Копирование ждёт буфер обмена, а секция за это время может исчезнуть
  // (сменили игру). Тогда ни галочки, ни срока: уборка их уже не снимет.
  // Флаг ставится в самом эффекте, а не при объявлении: строгий режим
  // разработки разбирает и собирает эффекты заново.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);
  const redeemed = useRedeemed();
  const seen = useCodesSeen();
  const [settling, setSettling] = useState<ReadonlySet<string>>(new Set());
  const settleTimers = useRef(new Map<string, number>());
  useEffect(() => {
    const timers = settleTimers.current;
    return () => {
      for (const id of timers.values()) window.clearTimeout(id);
      timers.clear();
    };
  }, []);
  // Отмеченная карточка уходит в другой список, и фокус с её кружка пропал бы:
  // следующий Enter достался бы кнопке «Играть». С клавиатуры он переходит к
  // следующему незабранному коду, а снятая отметка ведёт за своей карточкой.
  const boxRef = useRef<HTMLDivElement>(null);
  const refocus = useRef<{ key: string; on: boolean } | null>(null);
  useEffect(() => {
    const moved = refocus.current;
    if (moved === null || settling.has(moved.key)) return;
    refocus.current = null;
    // Человек уже ушёл дальше сам.
    if (document.activeElement && document.activeElement !== document.body) return;
    const circles = [...(boxRef.current?.querySelectorAll<HTMLElement>(".code-done") ?? [])];
    const next = moved.on
      ? circles.find((c) => c.getAttribute("aria-pressed") === "false")
      : circles.find((c) => c.dataset.key === moved.key);
    (next ?? boxRef.current?.querySelector<HTMLElement>(".codes-more"))?.focus();
  }, [redeemed, settling]);

  const [showDone, setShowDone] = useState(false);
  const lang = useLang();
  const t = useT();

  const active = activeCodes(codes, nowSec);

  if (active.length === 0) return null;

  const gameOf = (id: string) => games.find((g) => g.id === id) ?? null;

  // Буфер обмена может не принять код (его держит другая программа): тогда
  // вместо галочки карточка на время принимает вид ошибки, и строка состояния
  // говорит об этом экранному диктору.
  const copy = async (code: string) => {
    let failed = false;
    try {
      await api.copyText(code);
    } catch {
      failed = true;
    }
    if (!mounted.current) return;
    const id = ++copies.current;
    const next: Copied = failed ? { code, id, failed } : { code, id };
    setCopied(next);
    // Срок прежнего копирования больше не нужен: отклик держит новое.
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied((c) => copyFeedbackOver(c, id)), feedbackMs(next));
  };

  const redeem = async (code: Code) => {
    const template = gameOf(code.gameId)?.redeemUrl;
    if (!template) return;
    // Код приходит из недоверенного файла: символ & или # в нём поменял бы
    // смысл ссылки. Подставляем через процентное кодирование.
    await api.openSafeUrl(template.replace("{code}", encodeURIComponent(code.code)));
  };

  const settle = (key: string, on: boolean) =>
    setSettling((was) => {
      const next = new Set(was);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const toggle = (key: string, on: boolean) => {
    window.clearTimeout(settleTimers.current.get(key));
    settle(key, on);
    if (on) settleTimers.current.set(key, window.setTimeout(() => settle(key, false), SETTLE_MS));
    void markRedeemed(key, on, api.setRedeemed);
  };

  const { open, done } = splitCodes(active, redeemed, settling);

  const card = (c: Code) => {
    const key = codeKey(c);
    const taken = redeemed.has(key);
    const game = gameOf(c.gameId);
    const soon = !taken && c.expiresAt !== null && burnsToday(c.expiresAt, nowSec);
    const failed = isCopyFailed(copied, c.code);
    // Где у кода часики, решает `codeHasClock` (`lib/panel.ts`).
    const clockShare = !taken && codeHasClock(c, nowSec, failed) ? codeShareLeft(c.expiresAt, nowSec) : null;
    return (
      <div
        key={key}
        // Повторная неудача с тем же кодом должна вздрогнуть снова: у
        // соседних копирований разные классы, и анимация начинается заново.
        className={["code-card", taken && "is-done", soon && "burning", failed && "copy-failed", failed && (copied?.id ?? 0) % 2 === 0 && "is-again"]
          .filter(Boolean)
          .join(" ")}
        onClick={() => void copy(c.code)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          // Отсекаем события, всплывшие от вложенных кнопок.
          //
          // Без этой строки Enter на кнопке «забрать» молча копирует код
          // вместо перехода на сайт: событие всплывает сюда, наш
          // preventDefault подавляет синтез нажатия самой кнопки, и
          // выполняется действие карточки. Кнопка становится
          // недоступной с клавиатуры, а человек не понимает почему.
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            void copy(c.code);
          }
        }}
      >
        <div className="code-main">
          <div className="code-head">
            <button
              type="button"
              className="code-done"
              data-key={key}
              aria-pressed={taken}
              aria-label={t.panel.markRedeemed(c.code)}
              title={t.panel.markRedeemed(c.code)}
              onClick={(e) => {
                e.stopPropagation();
                refocus.current = e.currentTarget.matches(":focus-visible") ? { key, on: !taken } : null;
                toggle(key, !taken);
              }}
            >
              <span className="code-tick" aria-hidden="true" />
            </button>
            <code>{c.code}</code>
          </div>
          {/* Не скопировалось — строка срока на время говорит об этом:
              та же строка, поэтому карточка не меняет высоту. */}
          <div className={failed ? "code-timer is-failed" : soon ? "code-timer soon" : "code-timer"}>
            {!failed && !taken && isNewCode(seen, c, nowSec) && <span className="code-new">{t.panel.newCode}</span>}
            {clockShare !== null && <DeadlineClock share={clockShare} hot={soon} />}
            {failed ? t.panel.copyFailed : codeTimer(c, nowSec, lang)}
          </div>
          {c.rewards && <div className="code-meta">{plainSpaces(c.rewards)}</div>}
          {c.region !== "all" && (
            <div className="code-region">{t.panel.regionOnly(c.region)}</div>
          )}
        </div>

        <div className="code-side">
          <div className="code-buttons">
            {/* Значок копирования на время становится галочкой: оба
                лежат в кнопке друг на друге и меняются растяжением и
                прозрачностью. Экранному диктору значки не нужны — ему
                строка состояния ниже. */}
            <button
              type="button"
              className={isCopied(copied, c.code) ? "code-copy is-copied" : "code-copy"}
              aria-label={t.panel.copyCode}
              onClick={(e) => {
                e.stopPropagation();
                void copy(c.code);
              }}
            >
              <span className="code-copy-icon is-copy" aria-hidden="true">
                ⧉
              </span>
              <span className="code-copy-icon is-check" aria-hidden="true">
                ✓
              </span>
            </button>
            {game?.redeemUrl && (
              <button
                type="button"
                className="primary"
                aria-label={t.panel.redeem}
                onClick={(e) => {
                  e.stopPropagation();
                  void redeem(c);
                }}
              >
                ↗
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="codes-box" ref={boxRef}>
        {open.length === 0 && <div className="codes-all-done">{t.panel.codesAllDone}</div>}
        {open.map(card)}
        {done.length > 0 && (
          <button type="button" className="codes-more" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            <span>{t.panel.codesDone(done.length)}</span>
            <span className={showDone ? "panel-chevron" : "panel-chevron is-closed"} aria-hidden="true" />
          </button>
        )}
        {showDone && done.map(card)}
      </div>

      {/* Что код скопирован — или что не удалось, — экранный диктор слышит
          словами: строка состояния вежливо объявляет каждое копирование, и
          повторное того же кода тоже (`copyAnnouncement`). */}
      <span className="sr-only" role="status">
        {copied
          ? copyAnnouncement(copied.failed ? t.panel.codeCopyFailed(copied.code) : t.panel.codeCopied(copied.code), copied.id)
          : ""}
      </span>
    </>
  );
}
