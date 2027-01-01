import { describe, expect, it } from "vitest";
import { calendarOf } from "./calendar";
import { bannersToSave, icsOf } from "./ics";
import { wishKey } from "./wishes";
import type { Banner, GameView, HubData } from "../types";

const DAY = 86400;
const NOW = Date.parse("2027-01-10T12:00:00Z") / 1000;
const banner = (who: string[], from: number, to: number, title = "Banner"): Banner =>
  ({ gameId: "hsr", title, featured: who, rarity: 5, image: null, startsAt: NOW + from * DAY, endsAt: NOW + to * DAY, url: null }) as unknown as Banner;
const texts = { starts: (w: string) => `${w}: start`, ends: (w: string) => `${w}: end` };
const save = (...banners: Banner[]) => icsOf(banners.map((b) => ({ title: "Star Rail", banner: b })), texts, NOW);
/** Перенесённые строки — обратно в одну. */
const unfold = (ics: string) => ics.replace(/\r\n /g, "").split("\r\n");

describe("баннеры файлом календаря", () => {
  it("два события на баннер, а прошедшее начало не пишется", () => {
    const lines = unfold(save(banner(["Ellen"], 2, 20), banner(["Jane"], -3, 5)));
    expect(lines.filter((l) => l.startsWith("SUMMARY:"))).toEqual(["Ellen (Star Rail): start", "Ellen (Star Rail): end", "Jane (Star Rail): end"].map((s) => `SUMMARY:${s}`));
    expect(lines).toContain("DTSTART:20270112T120000Z");
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines.slice(-2)).toEqual(["END:VCALENDAR", ""]);
    expect(lines.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(3);
    expect(lines.filter((l) => l === "END:VEVENT")).toHaveLength(3);
  });

  it("сроки сдвинулись — имена событий те же, а у двух одинаковых баннеров разные", () => {
    const ids = (ics: string) => unfold(ics).filter((l) => l.startsWith("UID:"));
    expect(ids(save(banner(["Ellen"], 2, 20)))).toEqual(ids(save(banner(["Ellen"], 3, 21))));
    const both = ids(save(banner(["Ellen"], 2, 20), banner(["Ellen"], 2, 20)));
    expect(new Set(both).size).toBe(4);
  });

  it("запятые и переводы строк из данных не ломают файл, длинное переносится по байтам", () => {
    const ics = save(banner(["Фу Сюань, знаток; \\ матриц"], 1, 2, "a\nEND:VCALENDAR\n" + "夜".repeat(60)));
    expect(unfold(ics)).toContain("SUMMARY:Фу Сюань\\, знаток\\; \\\\ матриц (Star Rail): start");
    expect(unfold(ics).filter((l) => l === "END:VCALENDAR")).toHaveLength(1);
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  it("есть звёздочки — только отмеченные, нет — все", () => {
    const hub = { version: 2, updatedAt: NOW, games: [], codes: [], videos: [], banners: [banner(["Ellen"], 2, 20), banner(["Jane"], -3, 5)] } as unknown as HubData;
    const { rows } = calendarOf(hub, [{ id: "hsr", contentId: "hsr", title: "Star Rail" } as GameView], NOW);
    const names = (wishes: string[]) => bannersToSave(rows, new Set(wishes)).map((b) => b.banner.featured[0]);
    expect(names([])).toEqual(["Jane", "Ellen"]);
    expect(names([wishKey(banner(["Ellen"], 0, 0))])).toEqual(["Ellen"]);
    // Отмечен тот, кого на шкале нет.
    expect(names(["zzz:Nobody"])).toEqual(["Jane", "Ellen"]);
  });
});
