// Числа и даты на выбранном языке — встроенным Intl, без библиотек.

import type { Lang } from "./native";

export const LOCALES: Record<Lang, string> = { en: "en-US", ru: "ru-RU", zh: "zh-CN", ja: "ja-JP", ko: "ko-KR" };

/** Формы слова по правилам языка: английскому хватает one/other, русскому
 *  нужны one/few/many (other — для дробей). */
export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };

const rulesCache = new Map<Lang, Intl.PluralRules>();

/** Форма слова по числу: «1 day / 2 days», «1 день / 2 дня / 5 дней». */
export function plural(lang: Lang, n: number, forms: PluralForms): string {
  let rules = rulesCache.get(lang);
  if (!rules) {
    rules = new Intl.PluralRules(LOCALES[lang]);
    rulesCache.set(lang, rules);
  }
  return forms[rules.select(n)] ?? forms.other;
}

/** «today», «yesterday», «4 days ago», «in 2 days» — и то же по-русски.
 *  `days` — со знаком: прошлое отрицательное, будущее положительное.
 *  `numeric: "auto"` включает идиомы «сегодня/вчера» лишь для ±1 дня — при
 *  ±2 CLDR для русского уже подставляет «послезавтра»/«позавчера», которых
 *  старая панель не знала, поэтому вне ±1 дня формат всегда числовой. */
export function relativeDays(lang: Lang, days: number): string {
  const numeric = Math.abs(days) <= 1 ? "auto" : "always";
  return new Intl.RelativeTimeFormat(LOCALES[lang], { numeric }).format(days, "day");
}

// Создать форматтер дороже, чем отформатировать, а сводка для трея считается
// сотни раз подряд (`lib/trayStatus.ts`, `trayPlan`).
const clockFormats = new Map<Lang, Intl.DateTimeFormat>();
const dayFormats = new Map<Lang, Intl.DateTimeFormat>();

/** Вместо даты, которую нечем показать. */
const NO_DATE = "—";

/** «Aug 28» / «28 августа» / «8月28日» — в часовом поясе пользователя. Время приходит из
 *  файла хаба, и дата вне диапазона `Date` (±8.64e12 с) — не повод ронять
 *  отрисовку: `Intl` бросает на ней RangeError, и окно остаётся пустым.
 *  Такая дата — прочерк. */
export function dayMonth(lang: Lang, sec: number): string {
  const date = new Date(sec * 1000);
  if (Number.isNaN(date.getTime())) return NO_DATE;
  let format = dayFormats.get(lang);
  if (!format) {
    format = new Intl.DateTimeFormat(LOCALES[lang], { day: "numeric", month: lang === "en" ? "short" : "long" });
    dayFormats.set(lang, format);
  }
  return format.format(date);
}

/** «08:00» / «8:00 AM» — время суток в часовом поясе пользователя. */
export function clockTime(lang: Lang, sec: number): string {
  let format = clockFormats.get(lang);
  if (!format) {
    format = new Intl.DateTimeFormat(LOCALES[lang], { hour: "numeric", minute: "2-digit" });
    clockFormats.set(lang, format);
  }
  return format.format(new Date(sec * 1000));
}
