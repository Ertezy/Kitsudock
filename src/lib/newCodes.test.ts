import { beforeEach, describe, expect, it, vi } from "vitest";
import { asCodesSeen, codesSeenNow, isNewCode, noteCodes, setCodesSeen } from "./newCodes";
import type { HubData } from "../types";

const DAY = 86400;
const NOW = 1_800_000_000;
const fox = { gameId: "hsr", code: "FOX" };
const hub = (source: string, codes = [fox]) => ({ _source: source, codes }) as unknown as HubData;

beforeEach(() => setCodesSeen({}));

describe("новые коды", () => {
  it("новым код считается сутки, а незнакомый и из первого списка — нет", () => {
    expect(isNewCode({ "hsr:FOX": NOW }, fox, NOW)).toBe(true);
    expect(isNewCode({ "hsr:FOX": NOW }, fox, NOW + DAY - 1)).toBe(true);
    expect(isNewCode({ "hsr:FOX": NOW }, fox, NOW + DAY)).toBe(false);
    expect(isNewCode({ "hsr:FOX": 0 }, fox, NOW)).toBe(false);
    expect(isNewCode({}, fox, NOW)).toBe(false);
  });

  it("часы были сбиты вперёд — код из будущего новым не висит", () => {
    expect(isNewCode({ "hsr:FOX": NOW + 30 * DAY }, fox, NOW)).toBe(false);
  });

  it("запоминаются только данные с сервера, и только когда есть что", async () => {
    const save = vi.fn(() => Promise.resolve({ "hsr:FOX": 0 }));
    for (const source of ["bundled", "cache"]) await noteCodes(hub(source), NOW, save);
    expect(save).not.toHaveBeenCalled();
    await noteCodes(hub("remote"), NOW, save);
    expect(save).toHaveBeenCalledWith(["hsr:FOX"], NOW);
    expect(codesSeenNow()).toEqual({ "hsr:FOX": 0 });
    await noteCodes(hub("remote"), NOW, save);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("не записалось — прежнее остаётся, ошибка наружу не идёт", async () => {
    await expect(noteCodes(hub("remote"), NOW, () => Promise.reject(new Error("диск полон")))).resolves.toBeUndefined();
    expect(codesSeenNow()).toEqual({});
  });

  it("чужой ответ моста не роняет страницу", () => {
    for (const raw of [null, 7, [], "x"]) expect(asCodesSeen(raw)).toEqual({});
    expect(asCodesSeen({ a: 1, b: "x" })).toEqual({ a: 1 });
  });
});
