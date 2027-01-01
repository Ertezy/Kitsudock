import { beforeEach, describe, expect, it } from "vitest";
import { NO_DAILIES, dailiesNow, setDailiesAll } from "./dailies";
import { asEnergy, energyAt, energyOf, fullAt, isFull, saveEnergy } from "./energy";

const AT = 1_800_000_000;
const resin = { value: 150, cap: 200, at: AT };

beforeEach(() => setDailiesAll(NO_DAILIES));

describe("энергия", () => {
  it("копится по единице и останавливается на пределе", () => {
    expect(energyAt(resin, 480, AT)).toBe(150);
    expect(energyAt(resin, 480, AT + 479)).toBe(150);
    expect(energyAt(resin, 480, AT + 480)).toBe(151);
    expect(energyAt(resin, 480, AT + 50 * 480)).toBe(200);
    expect(energyAt(resin, 480, AT + 900 * 480)).toBe(200);
    expect(fullAt(resin, 480)).toBe(AT + 50 * 480);
  });

  it("набранное сверх предела не пропадает и не растёт", () => {
    const over = { value: 260, cap: 200, at: AT };
    expect(energyAt(over, 480, AT + 99_999)).toBe(260);
    expect(fullAt(over, 480)).toBe(AT);
  });

  it("вписанная полной — полная сразу, даже если «сейчас» на панели чуть отстаёт", () => {
    expect(isFull({ value: 200, cap: 200, at: AT }, 480, AT - 20)).toBe(true);
    expect(isFull(resin, 480, AT + 50 * 480 - 1)).toBe(false);
    expect(isFull(resin, 480, AT + 50 * 480)).toBe(true);
  });

  it("часы ушли назад — энергии не становится меньше", () => {
    expect(energyAt(resin, 480, AT - 5000)).toBe(150);
  });

  it("скорость известна только у игр с данными", () => {
    expect(energyOf("genshin")).toEqual({ rate: 480, cap: 200 });
    expect([energyOf("dota"), energyOf(null)]).toEqual([null, null]);
  });

  it("чужой ответ моста пропускается поштучно", () => {
    for (const raw of [null, 7, [], "x"]) expect(asEnergy(raw)).toEqual({});
    expect(asEnergy({ hsr: resin, zzz: null, genshin: { value: "x", cap: 1, at: 1 } })).toEqual({ hsr: resin });
  });

  it("не записалось — на экране прежнее, а ошибка уходит форме", async () => {
    await saveEnergy("hsr", resin, () => Promise.resolve());
    await expect(saveEnergy("hsr", null, () => Promise.reject(new Error("диск полон")))).rejects.toThrow("диск полон");
    expect(dailiesNow().energy).toEqual({ hsr: resin });
    await saveEnergy("hsr", null, () => Promise.resolve());
    expect(dailiesNow().energy).toEqual({});
  });
});
