import { describe, expect, it } from "vitest";
import { codesByGame, nextCode, redeemLink } from "./allCodes";
import { codeKey } from "./redeemed";
import type { Code, GameView, HubData } from "../types";

const NOW = 1_800_000_000;
const code = (gameId: string, name: string, expiresAt: number | null): Code => ({ gameId, code: name, rewards: "", expiresAt, region: "all", source: null });
const game = (id: string, contentId: string | null = id) => ({ id, contentId, title: id }) as GameView;
const hub = (codes: Code[], updatedAt = NOW) => ({ version: 2, updatedAt, games: [], codes, banners: [], videos: [] }) as unknown as HubData;

describe("коды всех игр", () => {
  const data = hub([
    code("hsr", "FOREVER", null),
    code("hsr", "SOON", NOW + 60),
    code("zzz", "ONLY", NOW + 900),
    code("wuthering", "GONE", NOW - 1),
    code("foreign", "NOT_MINE", null),
  ]);

  it("игры — в порядке дока и без повторов, коды — ближайшие к сгоранию первыми", () => {
    const list = codesByGame(data, [game("zzz"), game("own", null), game("hsr"), game("hsr-epic", "hsr")], NOW);
    expect(list.map((g) => [g.game.id, g.codes.map((c) => c.code)])).toEqual([
      ["zzz", ["ONLY"]],
      ["hsr", ["SOON", "FOREVER"]],
    ]);
  });

  it("игры без действующих кодов и протухшие данные не показываются", () => {
    expect(codesByGame(data, [game("wuthering"), game("endfield")], NOW)).toEqual([]);
    expect(codesByGame(hub(data.codes, NOW - 8 * 86400), [game("hsr")], NOW)).toEqual([]);
    expect(codesByGame(null, [game("hsr")], NOW)).toEqual([]);
  });

  it("очередь: следующий — первый незабранный, кроме открытого сейчас", () => {
    const [a, b, c] = ["A", "B", "C"].map((name) => code("hsr", name, null));
    const done = (...codes: Code[]) => new Set(codes.map(codeKey));
    expect(nextCode([a, b, c], done(), null)).toBe(a);
    expect(nextCode([a, b, c], done(), codeKey(a))).toBe(b);
    // Средний отметили кружком сами — очередь его пропускает.
    expect(nextCode([a, b, c], done(b), codeKey(a))).toBe(c);
    expect(nextCode([a, b, c], done(a, b), codeKey(c))).toBeNull();
  });

  it("код в ссылке не может поменять её смысл", () => {
    expect(redeemLink("https://x.test/gift?code={code}", "A&B#C")).toBe("https://x.test/gift?code=A%26B%23C");
    expect(redeemLink("https://x.test/gift?code={code}", "$&")).toBe("https://x.test/gift?code=%24%26");
  });
});
