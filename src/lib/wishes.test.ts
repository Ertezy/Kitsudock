import { beforeEach, describe, expect, it } from "vitest";
import { asWishes, markWish, nextWish, setWishesAll, wishKey, wishesNow } from "./wishes";
import type { Banner, GameView, HubData } from "../types";

const DAY = 86400;
const NOW = 1_800_000_000;
const banner = (gameId: string, who: string, from: number, to: number): Banner => ({
  gameId, title: `${who} banner`, featured: [who], rarity: 5, image: null, startsAt: NOW + from * DAY, endsAt: NOW + to * DAY, url: null,
});
const games = [{ id: "g", contentId: "genshin" }, { id: "h", contentId: "hsr" }] as GameView[];
const hub = (banners: Banner[], updatedAt = NOW) => ({ updatedAt, banners }) as unknown as HubData;

beforeEach(() => setWishesAll([]));

describe("ожидаемые персонажи", () => {
  const list = [banner("genshin", "Varka", 4, 25), banner("genshin", "Danica", -10, 4), banner("hsr", "Ellen", -5, 2), banner("hsr", "Far", 12, 30), banner("zzz", "Foreign", -1, 1)];
  const all = new Set(list.map(wishKey));
  const who = (wishes: ReadonlySet<string>) => nextWish(hub(list), games, wishes, NOW)?.featured[0] ?? null;

  it("сначала идущий, который кончится раньше, потом ближайший будущий в пределах недели", () => {
    expect(who(all)).toBe("Ellen");
    expect(who(new Set(["genshin:Danica", "genshin:Varka"]))).toBe("Danica");
    expect(who(new Set(["genshin:Varka", "hsr:Far"]))).toBe("Varka");
    expect(who(new Set(["hsr:Far"]))).toBeNull();
    expect(who(new Set(["zzz:Foreign"]))).toBeNull();
    expect(who(new Set())).toBeNull();
  });

  it("протухшие данные не напоминают", () => {
    expect(nextWish(hub(list, NOW - 8 * DAY), games, all, NOW)).toBeNull();
    expect(nextWish(null, games, all, NOW)).toBeNull();
  });

  it("ключ — персонаж, а без него название баннера", () => {
    expect(wishKey({ gameId: "hsr", featured: ["A", "B"], title: "T" })).toBe("hsr:A+B");
    expect(wishKey({ gameId: "hsr", featured: [], title: "T" })).toBe("hsr:T");
  });

  it("не сохранилось — звёздочка возвращается, как была", async () => {
    await markWish("hsr:Ellen", true, () => Promise.resolve());
    await markWish("hsr:Ellen", false, () => Promise.reject(new Error("диск полон")));
    expect([...wishesNow()]).toEqual(["hsr:Ellen"]);
    for (const raw of [null, 7, {}]) expect(asWishes(raw)).toEqual([]);
    expect(asWishes(["a", 1])).toEqual(["a"]);
  });
});
