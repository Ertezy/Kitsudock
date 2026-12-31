import { describe, expect, it } from "vitest";
import type { Banner, Code, GameView, HubData } from "../types";
import { MAX_SOON, SOON_SEC, endingSoon } from "./soon";

const NOW = 1_800_000_000;
const HOUR = 3600;
const game = (id: string, contentId: string | null = id) => ({ id, title: id, contentId }) as GameView;
const code = (gameId: string, name: string, expiresAt: number | null): Code => ({ gameId, code: name, rewards: "", expiresAt, region: "all", source: null });
const banner = (gameId: string, title: string, endsAt: number, featured: string[] = [], startsAt = NOW - HOUR) =>
  ({ gameId, title, featured, startsAt, endsAt }) as unknown as Banner;
const hub = (codes: Code[], banners: Banner[] = [], updatedAt = NOW) => ({ updatedAt, codes, banners, videos: [], games: [] }) as unknown as HubData;

const lines = (h: HubData | null, games: GameView[], selected: string | null = null, redeemed: string[] = []) =>
  endingSoon(h, games, selected, new Set(redeemed), NOW).map((i) => `${i.game.id}:${i.kind}:${i.label}`);

describe("скоро в других играх", () => {
  it("ближайшие сроки первыми, выбранная игра не в счёт", () => {
    const h = hub(
      [code("hsr", "LATE", NOW + 40 * HOUR), code("zzz", "FIRST", NOW + HOUR), code("genshin", "OWN", NOW + HOUR)],
      [banner("hsr", "Warp", NOW + 5 * HOUR, ["Acheron"])],
    );
    expect(lines(h, [game("genshin"), game("hsr"), game("zzz")], "genshin")).toEqual(["zzz:codes:FIRST", "hsr:banner:Acheron", "hsr:codes:LATE"]);
  });

  it("горящие коды одной игры — одна строка с ближайшим сроком", () => {
    const h = hub([code("hsr", "B", NOW + 9 * HOUR), { ...code("hsr", "A", NOW + HOUR), expiresDayOnly: true }, code("hsr", "FAR", NOW + SOON_SEC + 1)]);
    const [item, ...rest] = endingSoon(h, [game("hsr")], null, new Set(), NOW);
    expect(rest).toEqual([]);
    expect([item.label, item.endsAt, item.dayOnly]).toEqual(["A, B", NOW + HOUR, true]);
  });

  it("забранные, бессрочные, сгоревшие и ещё не начавшиеся не напоминают", () => {
    const h = hub(
      [code("hsr", "DONE", NOW + HOUR), code("hsr", "EVER", null), code("hsr", "OLD", NOW - 1)],
      [banner("hsr", "Next", NOW + 9 * HOUR, [], NOW + HOUR)],
    );
    expect(lines(h, [game("hsr")], null, ["hsr:DONE"])).toEqual([]);
  });

  it("у оружейного баннера — его название; при равном сроке важнее персонаж", () => {
    expect(lines(hub([], [banner("hsr", "Cones", NOW + HOUR)]), [game("hsr")])).toEqual(["hsr:banner:Cones"]);
    expect(lines(hub([], [banner("hsr", "Cones", NOW + HOUR), banner("hsr", "Warp", NOW + HOUR, ["Jade"])]), [game("hsr")])).toEqual(["hsr:banner:Jade"]);
  });

  it("одна игра из двух магазинов напоминает один раз, непривязанная — никогда", () => {
    const h = hub([code("hsr", "A", NOW + HOUR)]);
    expect(lines(h, [game("steam", "hsr"), game("epic", "hsr"), game("own", null)])).toEqual(["steam:codes:A"]);
  });

  it("строк не больше предела, а протухшие данные не показываются", () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    const h = hub(ids.map((id, i) => code(id, id.toUpperCase(), NOW + (i + 1) * HOUR)));
    expect(lines(h, ids.map((id) => game(id)))).toHaveLength(MAX_SOON);
    expect(lines({ ...h, updatedAt: NOW - 8 * 24 * HOUR }, ids.map((id) => game(id)))).toEqual([]);
    expect(lines(null, [game("a")])).toEqual([]);
  });
});
