import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Code } from "../types";
import { asRedeemed, codeKey, markRedeemed, redeemedNow, setRedeemedAll, splitCodes } from "./redeemed";

const code = (gameId: string, name: string): Code => ({ gameId, code: name, rewards: "", expiresAt: null, region: "all", source: null });

beforeEach(() => setRedeemedAll([]));

describe("забранные коды", () => {
  it("чужой ответ моста — ничего не отмечено", () => {
    for (const raw of [null, "hsr:A", { a: 1 }]) expect(asRedeemed(raw)).toEqual([]);
    expect(asRedeemed(["hsr:A", 7, null])).toEqual(["hsr:A"]);
  });

  it("одинаковый код двух игр — разные отметки", () => {
    expect(codeKey(code("hsr", "FOX"))).not.toBe(codeKey(code("zzz", "FOX")));
  });

  it("отметка ставится, снимается и каждый раз сохраняется", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    await markRedeemed("hsr:A", true, save);
    expect([...redeemedNow()]).toEqual(["hsr:A"]);
    await markRedeemed("hsr:A", true, save);
    expect(save).toHaveBeenCalledTimes(1);
    await markRedeemed("hsr:A", false, save);
    expect(redeemedNow().size).toBe(0);
    expect(save).toHaveBeenLastCalledWith("hsr:A", false);
  });

  it("не сохранилось — отметка возвращается, а соседние не задеты", async () => {
    setRedeemedAll(["hsr:B"]);
    await markRedeemed("hsr:A", true, () => Promise.reject(new Error("disk")));
    expect([...redeemedNow()]).toEqual(["hsr:B"]);
  });

  it("забранные отдельно, порядок в обоих списках прежний", () => {
    const list = ["A", "B", "C", "D"].map((n) => code("hsr", n));
    const { open, done, left } = splitCodes(list, new Set(["hsr:B", "hsr:D"]), new Set());
    expect([open.map((c) => c.code), done.map((c) => c.code), left]).toEqual([["A", "C"], ["B", "D"], 2]);
  });

  it("только что отмеченный стоит на месте, но забирать его уже не надо", () => {
    const list = ["A", "B"].map((n) => code("hsr", n));
    const { open, done, left } = splitCodes(list, new Set(["hsr:A"]), new Set(["hsr:A"]));
    expect([open.map((c) => c.code), done, left]).toEqual([["A", "B"], [], 1]);
  });
});
