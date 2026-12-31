import { describe, expect, it } from "vitest";
import { calendarOf } from "./calendar";
import type { Banner, GameView, HubData } from "../types";

const DAY = 86400;
const NOW = new Date(2027, 0, 10, 15, 0).getTime() / 1000;
const day = (n: number) => new Date(2027, 0, 10 + n).getTime() / 1000;

const banner = (gameId: string, title: string, startsAt: number, endsAt: number): Banner => ({
  gameId, title, featured: [title], rarity: 5, image: null, startsAt, endsAt, url: null,
});
const game = (id: string, contentId: string | null = id) => ({ id, contentId, title: id }) as GameView;
const hub = (banners: Banner[], updatedAt = NOW) => ({ version: 2, updatedAt, games: [], codes: [], banners, videos: [] }) as unknown as HubData;

describe("календарь баннеров", () => {
  it("игры — в порядке дока; без баннеров, без данных и повторные строк не получают", () => {
    const data = hub([banner("a", "x", day(-1), day(5)), banner("b", "y", day(-1), day(5)), banner("foreign", "z", day(-1), day(5))]);
    const { rows } = calendarOf(data, [game("b"), game("empty"), game("own", null), game("a"), game("a-epic", "a")], NOW);
    expect(rows.map((r) => r.game.id)).toEqual(["b", "a"]);
  });

  it("одновременные баннеры стоят друг под другом, следующий занимает освободившееся место", () => {
    const data = hub([
      banner("a", "one", day(-3), day(4)),
      banner("a", "two", day(-3), day(9)),
      banner("a", "next", day(4), day(12)),
    ]);
    const [row] = calendarOf(data, [game("a")], NOW).rows;
    expect(row!.lanes).toBe(2);
    expect(row!.bars.map((b) => [b.banner.title, b.lane])).toEqual([["one", 0], ["two", 1], ["next", 0]]);
  });

  it("полоска не выходит за шкалу, а кончившегося и слишком далёкого баннера нет", () => {
    const data = hub([
      banner("a", "past", day(-9), NOW - 1),
      banner("a", "long", day(-90), day(400)),
      banner("a", "far", day(60), day(80)),
    ]);
    const [row] = calendarOf(data, [game("a")], NOW).rows;
    expect(row!.bars.map((b) => b.banner.title)).toEqual(["long"]);
    expect(row!.bars[0]).toMatchObject({ from: 0, to: 1, cutStart: true, cutEnd: true, state: "running" });
  });

  it("идёт, кончается в ближайшие сутки и ещё не начался — три разных вида", () => {
    const data = hub([
      banner("a", "running", day(-3), day(6)),
      banner("a", "hot", day(-3), NOW + DAY / 2),
      banner("a", "upcoming", day(6), day(20)),
    ]);
    const [row] = calendarOf(data, [game("a")], NOW).rows;
    expect(Object.fromEntries(row!.bars.map((b) => [b.banner.title, b.state]))).toEqual({ running: "running", hot: "hot", upcoming: "upcoming" });
  });

  it("шкала начинается за два дня до сегодня, а даты считаются от сегодня", () => {
    const short = calendarOf(hub([banner("a", "x", day(-1), day(3))]), [game("a")], NOW);
    expect(short.ticks[0]).toEqual({ at: day(0), pos: 2 / 16, today: true });
    expect(short.now).toBeCloseTo((2 + 15 / 24) / 16);
    expect(short.ticks.every((t) => t.pos < 1)).toBe(true);
    // Длиннее срок — длиннее шкала, но подписей больше семи не становится.
    const long = calendarOf(hub([banner("a", "x", day(-1), day(200))]), [game("a")], NOW);
    expect(long.ticks.length).toBeLessThanOrEqual(7);
    expect(long.ticks[1]!.at).toBe(day(7));
  });

  it("данных нет или они протухли — строк нет", () => {
    const old = hub([banner("a", "x", day(-1), day(5))], NOW - 8 * DAY);
    for (const data of [null, old]) expect(calendarOf(data, [game("a")], NOW).rows).toEqual([]);
  });
});
