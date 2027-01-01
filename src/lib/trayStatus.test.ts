import { describe, expect, it } from "vitest";
import { trayStatus } from "./trayStatus";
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
    const line = (redeemed: ReadonlySet<string>) => trayStatus({ games, hub: hub(codes), redeemed, seen: {}, dailies: dailies({ shown: false }) }, NOW, "ru");
    expect(line(none)).toBe("Коды: 2, сгорят за сутки: 1");
    expect(line(new Set([codeKey(codes[0]!)]))).toBe("Коды: 1");
    expect(line(new Set(codes.map(codeKey)))).toBe("");
  });

  it("ежедневки: сколько игр ждёт и когда сброс; сделано всё — так и сказано", () => {
    const line = (d: Dailies) => trayStatus({ games, hub: null, redeemed: none, seen: {}, dailies: d }, NOW, "en");
    expect(line(dailies())).toMatch(/^Dailies left: 2, reset at /);
    expect(line(dailies({ done: { hsr: NOW - HOUR } }))).toMatch(/^Dailies left: 1, reset at /);
    expect(line(dailies({ done: { hsr: NOW - HOUR, zzz: NOW - HOUR } }))).toMatch(/^Dailies done, reset at /);
    expect(line(dailies({ servers: { hsr: "off", zzz: "off" } }))).toBe("");
  });

  it("новые коды — отдельной строкой, забранный новым уже не считается", () => {
    const seen = { [codeKey(codes[0]!)]: NOW, [codeKey(codes[1]!)]: 0, [codeKey(codes[3]!)]: NOW };
    const line = (redeemed: ReadonlySet<string>) => trayStatus({ games, hub: hub(codes), redeemed, seen, dailies: dailies({ shown: false }) }, NOW, "ru");
    expect(line(none)).toBe("Новые коды: 1\nКоды: 2, сгорят за сутки: 1");
    expect(line(new Set([codeKey(codes[0]!)]))).toBe("Коды: 1");
  });

  it("полная энергия — отдельной строкой, и только когда её просили показывать", () => {
    const energy = { hsr: { value: 290, cap: 300, at: NOW - 3600 }, zzz: { value: 0, cap: 240, at: NOW } };
    const line = (d: Dailies) => trayStatus({ games, hub: null, redeemed: none, seen: {}, dailies: d }, NOW, "ru").split("\n").pop();
    expect(line(dailies({ energyShown: true, energy }))).toBe("Энергия полная: 1");
    expect(line(dailies({ energy }))).toMatch(/^Ежедневки/);
  });

  it("протухшие данные о кодах не говорят ничего", () => {
    const old = hub(codes, NOW - 8 * 24 * HOUR);
    expect(trayStatus({ games, hub: old, redeemed: none, seen: {}, dailies: dailies({ shown: false }) }, NOW, "ru")).toBe("");
  });

  it("на любом языке помещается в подсказку Windows", () => {
    const many = Array.from({ length: 120 }, (_, i) => code("hsr", `C${i}`, NOW + HOUR));
    for (const lang of LANGS) {
      const seen = Object.fromEntries(many.map((c) => [codeKey(c), NOW]));
      const text = `Kitsudock\n${trayStatus({ games, hub: hub(many), redeemed: none, seen, dailies: dailies() }, NOW, lang)}`;
      expect(text.split("\n"), lang).toHaveLength(4);
      expect(text.length, lang).toBeLessThan(128);
    }
  });
});
