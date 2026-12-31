import { beforeEach, describe, expect, it, vi } from "vitest";
import { NO_DAILIES, trackingOf, asDailies, dailiesNow, guessServer, isDone, lastReset, markDaily, nextReset, setDailiesAll, type Dailies } from "./dailies";

const at = (iso: string) => Date.parse(iso) / 1000;
const on = (server: "europe" | "america" | "asia", done: Record<string, number> = {}): Dailies => ({ shown: true, done, servers: { hsr: server } });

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
    const d: Dailies = { shown: true, done: { e: at("2027-01-10T04:00:00Z") }, servers: { e: "europe" } };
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
    expect(asDailies({ shown: false, done: { a: 1, b: "x" }, servers: { a: "asia", b: "mars" } })).toEqual({
      shown: false,
      done: { a: 1 },
      servers: { a: "asia" },
    });
  });

  it("ставится, снимается и сохраняется", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    await markDaily("hsr", 100, save);
    expect(dailiesNow().done).toEqual({ hsr: 100 });
    await markDaily("hsr", null, save);
    expect(dailiesNow().done).toEqual({});
    expect(save.mock.calls).toEqual([["hsr", 100], ["hsr", null]]);
  });

  it("не сохранилось — возвращается прежнее, соседние целы", async () => {
    setDailiesAll({ ...NO_DAILIES, done: { hsr: 5, zzz: 6 } });
    await markDaily("hsr", 100, () => Promise.reject(new Error("disk")));
    expect(dailiesNow().done).toEqual({ hsr: 5, zzz: 6 });
  });
});
