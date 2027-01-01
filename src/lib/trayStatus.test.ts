import { describe, expect, it } from "vitest";
import { trayMark, trayPlan, trayStatus } from "./trayStatus";
import { LANGS } from "../i18n/native";
import { codeKey } from "./redeemed";
import { NO_DAILIES, type Dailies } from "./dailies";
import type { Code, GameView, HubData } from "../types";

const HOUR = 3600;
const NOW = Date.parse("2027-01-10T12:00:00Z") / 1000;
const code = (gameId: string, name: string, expiresAt: number | null): Code => ({ gameId, code: name, rewards: "", expiresAt }) as Code;
const game = (id: string, contentId: string | null = id) => ({ id, contentId, title: id }) as GameView;
const hub = (codes: Code[], updatedAt = NOW) => ({ version: 2, updatedAt, games: [], codes, banners: [], videos: [] }) as unknown as HubData;
const dailies = (over: Partial<Dailies> = {}): Dailies => ({ ...NO_DAILIES, servers: { hsr: "europe", zzz: "asia" }, ...over });
const none = new Set<string>();

describe("сводка в подсказке значка", () => {
  const games = [game("hsr"), game("zzz"), game("dota", null)];
  const codes = [code("hsr", "FOX", NOW + 5 * HOUR), code("hsr", "CAT", null), code("zzz", "OLD", NOW - 1), code("genshin", "NOT_MINE", null)];

  it("считает незабранные коды игр дока и отдельно — горящие", () => {
    const line = (redeemed: ReadonlySet<string>) => trayStatus({ games, hub: hub(codes), redeemed, seen: {}, wishes: none, dailies: dailies({ shown: false }) }, NOW, "ru");
    expect(line(none)).toBe("Коды: 2, сгорят за сутки: 1");
    expect(line(new Set([codeKey(codes[0]!)]))).toBe("Коды: 1");
    expect(line(new Set(codes.map(codeKey)))).toBe("");
  });

  it("ежедневки: сколько игр ждёт и когда сброс; сделано всё — так и сказано", () => {
    const line = (d: Dailies) => trayStatus({ games, hub: null, redeemed: none, seen: {}, wishes: none, dailies: d }, NOW, "en");
    expect(line(dailies())).toMatch(/^Dailies left: 2, reset at /);
    expect(line(dailies({ done: { hsr: NOW - HOUR } }))).toMatch(/^Dailies left: 1, reset at /);
    expect(line(dailies({ done: { hsr: NOW - HOUR, zzz: NOW - HOUR } }))).toMatch(/^Dailies done, reset at /);
    expect(line(dailies({ servers: { hsr: "off", zzz: "off" } }))).toBe("");
  });

  it("новые коды — отдельной строкой, забранный новым уже не считается", () => {
    const seen = { [codeKey(codes[0]!)]: NOW, [codeKey(codes[1]!)]: 0, [codeKey(codes[3]!)]: NOW };
    const line = (redeemed: ReadonlySet<string>) => trayStatus({ games, hub: hub(codes), redeemed, seen, wishes: none, dailies: dailies({ shown: false }) }, NOW, "ru");
    expect(line(none)).toBe("Новые коды: 1\nКоды: 2, сгорят за сутки: 1");
    expect(line(new Set([codeKey(codes[0]!)]))).toBe("Коды: 1");
  });

  it("полная энергия — отдельной строкой, и только когда её просили показывать", () => {
    const energy = { hsr: { value: 290, cap: 300, at: NOW - 3600 }, zzz: { value: 0, cap: 240, at: NOW } };
    const line = (d: Dailies) => trayStatus({ games, hub: null, redeemed: none, seen: {}, wishes: none, dailies: d }, NOW, "ru").split("\n").pop();
    expect(line(dailies({ energyShown: true, energy }))).toBe("Энергия полная: 1");
    expect(line(dailies({ energy }))).toMatch(/^Ежедневки/);
  });

  it("ожидаемый персонаж — последней строкой: скоро начнётся или уже идёт", () => {
    const last = (from: number, to: number, who = "Ellen") => {
      const banner = { gameId: "hsr", title: "T", featured: [who], rarity: 5, image: null, startsAt: NOW + from * 24 * HOUR, endsAt: NOW + to * 24 * HOUR, url: null };
      const data = { ...hub(codes), banners: [banner] } as HubData;
      return trayStatus({ games, hub: data, redeemed: none, seen: {}, wishes: new Set([`hsr:${who}`]), dailies: dailies() }, NOW, "ru").split("\n").pop();
    };
    expect(last(2, 20)).toBe("Ellen: с 12 января");
    expect(last(-2, 3)).toBe("Ellen: до 13 января");
    expect(last(9, 20)).toMatch(/^Ежедневки/);
    expect(last(-2, 3, "Mirabel · Toren · Sela · Kasumi Vale")).toBe("Mirabel · Toren · Sela…: до 13 января");
  });

  it("протухшие данные о кодах не говорят ничего", () => {
    const old = hub(codes, NOW - 8 * 24 * HOUR);
    expect(trayStatus({ games, hub: old, redeemed: none, seen: {}, wishes: none, dailies: dailies({ shown: false }) }, NOW, "ru")).toBe("");
  });

  it("план на сутки: код сгорит, день начнётся заново — и всё это записано заранее", () => {
    const source = { games, hub: hub([code("hsr", "FOX", NOW + 5 * HOUR)]), redeemed: none, seen: {}, wishes: none, dailies: dailies({ done: { hsr: NOW, zzz: NOW }, servers: { hsr: "asia", zzz: "asia" } }) };
    const plan = trayPlan(source, NOW, "ru");
    expect(plan[0]).toEqual([NOW, trayStatus(source, NOW, "ru"), false]);
    const at = (sec: number) => plan.filter(([from]) => from <= sec).pop()![1];
    expect(at(NOW + 4 * HOUR)).toContain("Коды: 1");
    expect(at(NOW + 6 * HOUR)).not.toContain("Коды");
    // Азиатский сброс — в 20:00 UTC, через восемь часов.
    expect(at(NOW + 7 * HOUR)).toContain("Ежедневки сделаны");
    expect(at(NOW + 9 * HOUR)).toContain("Ежедневки: 2");
    expect(plan.length).toBeLessThan(8);
    // Код сгорает через пять часов: точка горит последние три из них.
    const marked = (sec: number) => plan.filter(([from]) => from <= sec).pop()![2];
    expect([1, 3, 4.9, 5.1].map((h) => marked(NOW + h * HOUR))).toEqual([false, true, true, false]);
  });

  it("точка — когда до сброса или сгорания меньше трёх часов либо энергия полная", () => {
    const mark = (d: Dailies, at = NOW, data: HubData | null = null, redeemed: ReadonlySet<string> = none) =>
      trayMark({ games, hub: data, redeemed, seen: {}, wishes: none, dailies: d }, at);
    const asia = { servers: { hsr: "asia", zzz: "asia" } } as Partial<Dailies>;
    // Азиатский сброс — в 20:00 UTC.
    expect(mark(dailies(asia))).toBe(false);
    expect(mark(dailies(asia), NOW + 6 * HOUR)).toBe(true);
    expect(mark(dailies({ ...asia, done: { hsr: NOW, zzz: NOW } }), NOW + 6 * HOUR)).toBe(false);
    expect(mark(dailies({ ...asia, shown: false }), NOW + 6 * HOUR)).toBe(false);

    const off = dailies({ shown: false });
    const data = hub([code("hsr", "FOX", NOW + 2 * HOUR), code("genshin", "NOT_MINE", NOW + HOUR)]);
    expect(mark(off, NOW, data)).toBe(true);
    expect(mark(off, NOW, data, new Set([codeKey(data.codes[0]!)]))).toBe(false);
    // Просто незабранный код точку не зажигает.
    expect(mark(off, NOW, hub(codes))).toBe(false);

    const energy = { hsr: { value: 300, cap: 300, at: NOW } };
    expect(mark(dailies({ ...asia, energyShown: true, energy }))).toBe(true);
    expect(mark(dailies({ ...asia, energy }))).toBe(false);
    // Вписали и забыли: через сутки после заполнения точка гаснет, строка остаётся.
    const done = { hsr: NOW + 30 * HOUR, zzz: NOW + 30 * HOUR };
    const forgotten = dailies({ ...asia, done, energyShown: true, energy: { hsr: { value: 290, cap: 300, at: NOW } } });
    expect([0.5, 2, 24, 26].map((h) => mark(forgotten, NOW + h * HOUR))).toEqual([false, true, true, false]);
    expect(trayStatus({ games, hub: null, redeemed: none, seen: {}, wishes: none, dailies: forgotten }, NOW + 26 * HOUR, "ru")).toContain("Энергия полная: 1");
  });

  it("на любом языке помещается в подсказку Windows", () => {
    const many = Array.from({ length: 120 }, (_, i) => code("hsr", `C${i}`, NOW + HOUR));
    for (const lang of LANGS) {
      const seen = Object.fromEntries(many.map((c) => [codeKey(c), NOW]));
      const text = `Kitsudock\n${trayStatus({ games, hub: hub(many), redeemed: none, seen, wishes: none, dailies: dailies() }, NOW, lang)}`;
      expect(text.split("\n"), lang).toHaveLength(4);
      expect(text.length, lang).toBeLessThan(128);
    }
  });
});
