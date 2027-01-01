// Баннеры файлом `.ics`: его открывают календари телефона, Google и Outlook, и
// напоминают они сами — лаунчер для этого держать открытым не нужно.

import type { Banner } from "../types";
import type { CalendarRow } from "./calendar";
import { plainSpaces } from "./panel";
import { wishKey } from "./wishes";

/** Слова события; берутся из словаря (`t.calendar`). */
export interface IcsTexts {
  starts: (who: string) => string;
  ends: (who: string) => string;
}

/** За сколько до события напомнить — для календарей, которые читают это из файла. */
const ALARM = "-P1D";

/** Что сохранять: отмеченные звёздочкой, а если таких на шкале нет — все. */
export function bannersToSave(rows: CalendarRow[], wishes: ReadonlySet<string>): { title: string; banner: Banner }[] {
  const all = rows.flatMap(({ game, bars }) => bars.map(({ banner }) => ({ title: game.title, banner })));
  const wished = all.filter(({ banner }) => wishes.has(wishKey(banner)));
  return wished.length > 0 ? wished : all;
}

const two = (n: number) => String(n).padStart(2, "0");

/** Время по Гринвичу: календарь сам переведёт его на часы человека. */
function utc(sec: number): string {
  const d = new Date(sec * 1000);
  return `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}T${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z`;
}

const escape = (text: string) => text.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");

/** Строка длиннее 75 байт по правилам формата переносится, продолжение — с пробела. */
function fold(line: string): string {
  const bytes = new TextEncoder();
  let out = "";
  let used = 0;
  for (const char of line) {
    const size = bytes.encode(char).length;
    if (used + size > 75) {
      out += "\r\n ";
      used = 1;
    }
    out += char;
    used += size;
  }
  return out;
}

/**
 * Два коротких события на баннер: начало и конец. Полоса во все три недели
 * загородила бы в календаре остальное. Прошедшее не пишется.
 *
 * Имя события (`UID`) не содержит даты: сроки сдвинулись — повторная загрузка
 * подвинет событие, а не добавит второе.
 */
export function icsOf(picked: { title: string; banner: Banner }[], texts: IcsTexts, nowSec: number): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Kitsudock//Banners//EN", "CALSCALE:GREGORIAN"];
  const seen = new Map<string, number>();
  for (const { title, banner } of picked) {
    // С игрой: персонажи с одним именем бывают в разных играх.
    const who = `${plainSpaces(banner.featured.join(" · ") || banner.title)} (${title})`;
    const key = wishKey(banner);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    const id = `${encodeURIComponent(key)}${n > 1 ? `-${n}` : ""}`;
    for (const [kind, at, summary] of [
      ["start", banner.startsAt, texts.starts(who)],
      ["end", banner.endsAt, texts.ends(who)],
    ] as const) {
      if (at <= nowSec) continue;
      lines.push(
        "BEGIN:VEVENT",
        `UID:${id}-${kind}@kitsudock`,
        `DTSTAMP:${utc(nowSec)}`,
        `DTSTART:${utc(at)}`,
        "DURATION:PT30M",
        `SUMMARY:${escape(summary)}`,
        `DESCRIPTION:${escape(plainSpaces(banner.title))}`,
        "TRANSP:TRANSPARENT",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `DESCRIPTION:${escape(summary)}`,
        `TRIGGER:${ALARM}`,
        "END:VALARM",
        "END:VEVENT",
      );
    }
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
