import { beforeEach, describe, expect, it, vi } from "vitest";
import { NO_DAILIES, trackingOf, asDailies, dailiesNow, grownStreak, guessServer, isDone, isWeeklyDone, lastReset, lastWeeklyReset, markDone, nextReset, nextWeeklyReset, setDailiesAll, shrunkStreak, streakOf, type Dailies } from "./dailies";

const at = (iso: string) => Date.parse(iso) / 1000;
const on = (server: "europe" | "america" | "asia", done: Record<string, number> = {}): Dailies => ({ ...NO_DAILIES, done, servers: { hsr: server } });

const HSR = { id: "hsr", contentId: "hsr" };

beforeEach(() => setDailiesAll(NO_DAILIES));

describe("сброс ежедневок", () => {
  it("четыре утра по часам сервера", () => {
    const now = at("2027-01-10T12:00:00Z");
    expect(lastReset(now, "europe")).toBe(at("2027-01-10T03:00:00Z"));
    expect(lastReset(now, "america")).toBe(at("2027-01-10T09:00:00Z"));
    // В Азии новый день начинается ещё накануне по UTC.
    expect(lastReset(now, "asia")).toBe(at("2027-01-09T20:00:00Z"));
    expect(nextReset(now, "asia")).toBe(at("2027-01-10T20:00:00Z"));
  });

  it("у Endfield Европа живёт по часам Америки, Азия — по своим", () => {
    const now = at("2027-01-10T12:00:00Z");
    expect(lastReset(now, "europe", "endfield")).toBe(at("2027-01-10T09:00:00Z"));
    expect(lastReset(now, "america", "endfield")).toBe(at("2027-01-10T09:00:00Z"));
    expect(lastReset(now, "asia", "endfield")).toBe(lastReset(now, "asia"));
    const d: Dailies = { ...NO_DAILIES, done: { e: at("2027-01-10T04:00:00Z") }, servers: { e: "europe" } };
    expect(isDone(d, { id: "e", contentId: "endfield" }, at("2027-01-10T08:59:00Z"))).toBe(true);
    expect(isDone(d, { id: "e", contentId: "endfield" }, now)).toBe(false);
  });

  it("в саму секунду сброса день уже новый", () => {
    const reset = at("2027-01-10T03:00:00Z");
    expect(lastReset(reset, "europe")).toBe(reset);
    expect(lastReset(reset - 1, "europe")).toBe(reset - 86400);
  });

  it("отметка действует до сброса и сама перестаёт", () => {
    const d = on("europe", { hsr: at("2027-01-10T02:59:00Z") });
    expect(isDone(d, HSR, at("2027-01-10T02:59:30Z"))).toBe(true);
    expect(isDone(d, HSR, at("2027-01-10T03:00:00Z"))).toBe(false);
    expect(isDone(d, { id: "zzz", contentId: "zzz" }, at("2027-01-10T02:59:30Z"))).toBe(false);
  });

  it("отметка из будущего (часы были сбиты) не действует", () => {
    const now = at("2027-01-10T12:00:00Z");
    expect(isDone(on("europe", { hsr: at("2027-02-10T12:00:00Z") }), HSR, now)).toBe(false);
    // Часы чуть спешат — отметка в пределах того же дня остаётся.
    expect(isDone(on("europe", { hsr: now + 300 }), HSR, now)).toBe(true);
  });

  it("одно и то же время — разные дни на разных серверах", () => {
    const done = { hsr: at("2027-01-10T04:00:00Z") };
    const now = at("2027-01-10T10:00:00Z");
    expect(isDone(on("europe", done), HSR, now)).toBe(true);
    expect(isDone(on("america", done), HSR, now)).toBe(false);
  });
});

describe("серия дней", () => {
  const D = 86400;
  const day = at("2027-01-10T03:00:00Z");

  it("растёт день за днём, повторная отметка того же дня её не меняет, пропуск начинает заново", () => {
    const one = grownStreak(undefined, day);
    const two = grownStreak(one, day + D);
    expect([one.count, two.count, grownStreak(two, day + D).count]).toEqual([1, 2, 2]);
    expect(grownStreak(two, day + 3 * D)).toEqual({ count: 1, day: day + 3 * D });
  });

  it("снятая отметка забирает только сегодняшний день", () => {
    expect(shrunkStreak({ count: 5, day }, day)).toEqual({ count: 4, day: day - D });
    expect(shrunkStreak({ count: 1, day }, day)).toBeNull();
    expect(shrunkStreak({ count: 5, day: day - D }, day)).toEqual({ count: 5, day: day - D });
  });

  it("сменили сервер — серия не рвётся", () => {
    const asia = day - 7 * 3600;
    expect(grownStreak({ count: 3, day }, asia + D).count).toBe(4);
  });

  it("жива, пока не пропущен целый день", () => {
    const d: Dailies = { ...NO_DAILIES, streaks: { hsr: { count: 7, day } }, servers: { hsr: "europe" } };
    expect(streakOf(d, HSR, day + 3600)).toBe(7);
    expect(streakOf(d, HSR, day + D + 3600)).toBe(7);
    expect(streakOf(d, HSR, day + 2 * D + 3600)).toBe(0);
  });

  it("не сохранилось — возвращаются и отметка, и серия", async () => {
    setDailiesAll({ ...NO_DAILIES, done: { hsr: 5 }, streaks: { hsr: { count: 2, day } } });
    await markDone("done", "hsr", null, () => Promise.reject(new Error("диск полон")), { count: 1, day: day - D });
    expect(dailiesNow()).toMatchObject({ done: { hsr: 5 }, streaks: { hsr: { count: 2, day } } });
  });
});

describe("недельные задания", () => {
  it("неделя начинается в понедельник в четыре утра по часам сервера", () => {
    // 11 января 2027-го — понедельник.
    const now = at("2027-01-14T12:00:00Z");
    expect(lastWeeklyReset(now, "europe")).toBe(at("2027-01-11T03:00:00Z"));
    expect(lastWeeklyReset(now, "america")).toBe(at("2027-01-11T09:00:00Z"));
    expect(lastWeeklyReset(now, "asia")).toBe(at("2027-01-10T20:00:00Z"));
    expect(nextWeeklyReset(now, "europe", "endfield")).toBe(at("2027-01-18T09:00:00Z"));
  });

  it("граница — в саму секунду, и воскресная ночь ещё прежняя неделя", () => {
    const monday = at("2027-01-11T03:00:00Z");
    expect(lastWeeklyReset(monday, "europe")).toBe(monday);
    expect(lastWeeklyReset(monday - 1, "europe")).toBe(monday - 7 * 86400);
  });

  it("отметка держится всю неделю и не связана с ежедневной", () => {
    const d: Dailies = { ...NO_DAILIES, weekly: { hsr: at("2027-01-11T04:00:00Z") }, servers: { hsr: "europe" } };
    expect(isWeeklyDone(d, HSR, at("2027-01-17T23:00:00Z"))).toBe(true);
    expect(isWeeklyDone(d, HSR, at("2027-01-18T03:00:00Z"))).toBe(false);
    expect(isDone(d, HSR, at("2027-01-11T05:00:00Z"))).toBe(false);
  });

  it("недельная отметка пишется отдельно и возвращается, если не сохранилась", async () => {
    setDailiesAll({ ...NO_DAILIES, done: { hsr: 5 } });
    await markDone("weekly", "hsr", 7, () => Promise.resolve());
    expect(dailiesNow()).toMatchObject({ done: { hsr: 5 }, weekly: { hsr: 7 } });
    await markDone("weekly", "hsr", null, () => Promise.reject(new Error("диск полон")));
    expect(dailiesNow().weekly).toEqual({ hsr: 7 });
  });
});

describe("сервер по часовому поясу", () => {
  it("Америка, Европа с Казахстаном, Азия", () => {
    expect([-8, -5, -3].map(guessServer)).toEqual(["america", "america", "america"]);
    expect([0, 1, 3, 5].map(guessServer)).toEqual(["europe", "europe", "europe", "europe"]);
    expect([7, 8, 9].map(guessServer)).toEqual(["asia", "asia", "asia"]);
  });
});

describe("за какими играми следить", () => {
  it("за играми с данными — сразу, за остальными — только если попросили", () => {
    const hsr = { id: "hsr", contentId: "hsr" };
    const dota = { id: "dota2", contentId: null };
    expect(trackingOf(NO_DAILIES, hsr)).not.toBe("off");
    expect(trackingOf(NO_DAILIES, dota)).toBe("off");
    const chosen: Dailies = { ...NO_DAILIES, servers: { hsr: "off", dota2: "asia" } };
    expect([trackingOf(chosen, hsr), trackingOf(chosen, dota)]).toEqual(["off", "asia"]);
  });
});

describe("отметки", () => {
  it("чужой ответ моста не роняет страницу", () => {
    for (const raw of [null, 7, "x", [], {}]) expect(asDailies(raw)).toEqual(NO_DAILIES);
    const odd = { shown: false, done: { a: 1, b: "x" }, streaks: { a: { count: 2, day: 5 }, b: { count: 0, day: 5 } }, weeklyShown: true, weekly: { a: null, b: 2 }, energyShown: 1, energy: { a: 5 }, servers: { a: "asia", b: "mars" } };
    expect(asDailies(odd)).toEqual({
      shown: false,
      done: { a: 1 },
      streaks: { a: { count: 2, day: 5 } },
      weeklyShown: true,
      weekly: { b: 2 },
      energyShown: false,
      energy: {},
      servers: { a: "asia" },
    });
  });

  it("ставится, снимается и сохраняется", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    await markDone("done", "hsr", 100, save);
    expect(dailiesNow().done).toEqual({ hsr: 100 });
    await markDone("done", "hsr", null, save);
    expect(dailiesNow().done).toEqual({});
    expect(save.mock.calls).toEqual([["hsr", 100], ["hsr", null]]);
  });

  it("не сохранилось — возвращается прежнее, соседние целы", async () => {
    setDailiesAll({ ...NO_DAILIES, done: { hsr: 5, zzz: 6 } });
    await markDone("done", "hsr", 100, () => Promise.reject(new Error("disk")));
    expect(dailiesNow().done).toEqual({ hsr: 5, zzz: 6 });
  });
});
