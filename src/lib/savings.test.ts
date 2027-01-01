import { beforeEach, describe, expect, it, vi } from "vitest";
import { asSavings, currencyAt, digits, forField, missingToPity, pityOf, pullCost, pullsAt, saveSaving, savingsNow, setSavingsAll, type Saving } from "./savings";

const DAY = 86400;
const saving = (over: Partial<Saving> = {}): Saving => ({ currency: 1600, tickets: 5, perDay: 60, pity: 0, at: 1000, ...over });

beforeEach(() => setSavingsAll({}));

describe("прогноз круток", () => {
  it("билеты и целые крутки из валюты, доход — за полные дни", () => {
    expect(pullsAt(saving(), 160, 1000)).toBe(15);
    expect(pullsAt(saving(), 160, 1000 + 2 * DAY)).toBe(15);
    // 1600 + 60 × 8 = 2080 — ровно 13 круток и 5 билетов.
    expect(pullsAt(saving(), 160, 1000 + 8 * DAY)).toBe(18);
    expect(pullsAt(saving(), 160, 1000 + 8 * DAY - 1)).toBe(17);
  });

  it("часы ушли назад — накопленное не убывает", () => {
    expect(currencyAt(saving(), 0)).toBe(1600);
  });

  it("цена известна только у игр с данными", () => {
    expect([pullCost("genshin"), pullCost("endfield"), pullCost("dota"), pullCost(null)]).toEqual([160, 500, null, null]);
  });

  it("в поле остаются только цифры, и не больше семи", () => {
    expect(digits("12 800")).toBe("12800");
    expect(digits("-1e9")).toBe("19");
    expect(digits("123456789")).toBe("1234567");
  });

  it("цифры во всю ширину из японской раскладки — те же цифры", () => {
    expect(digits("１２８００")).toBe("12800");
  });

  it("накопленное больше поля не превращается в вдесятеро меньшее", () => {
    expect(forField(10_000_050)).toBe("9999999");
    expect(forField(1600)).toBe("1600");
  });

  it("до гаранта: счёт вычитается, хватает — ноль, просроченный счёт — ещё одна крутка", () => {
    expect(missingToPity(20, 30, 90)).toBe(40);
    expect(missingToPity(60, 30, 90)).toBe(0);
    expect(missingToPity(0, 95, 90)).toBe(1);
    expect(missingToPity(1, 95, 90)).toBe(0);
  });

  it("гарант известен у тех же игр, что и цена крутки", () => {
    for (const id of ["genshin", "hsr", "zzz", "wuthering", "endfield", "dota", null]) expect(pityOf(id) === null, String(id)).toBe(pullCost(id) === null);
  });

  it("у записи прежней версии счёта гаранта нет — он ноль", () => {
    const { pity: _none, ...old } = saving();
    expect(asSavings({ hsr: old })).toEqual({ hsr: saving() });
  });

  it("чужой ответ моста не роняет страницу", () => {
    for (const raw of [null, 7, [], "x"]) expect(asSavings(raw)).toEqual({});
    const good = saving();
    expect(asSavings({ hsr: good, zzz: null, genshin: { ...good, currency: "много" }, wuthering: { ...good, tickets: -1 } })).toEqual({ hsr: good });
  });

  it("не записалось — на экране прежнее, а ошибка уходит форме", async () => {
    setSavingsAll({ hsr: saving() });
    const refuse = vi.fn(() => Promise.reject(new Error("диск полон")));
    await expect(saveSaving("hsr", null, refuse)).rejects.toThrow("диск полон");
    expect(savingsNow()).toEqual({ hsr: saving() });
    await saveSaving("hsr", null, () => Promise.resolve());
    expect(savingsNow()).toEqual({});
  });
});
