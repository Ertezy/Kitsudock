import { beforeEach, describe, expect, it } from "vitest";
import { asHiddenParts, hiddenPartsNow, hidePart, setHiddenParts } from "./panelParts";

beforeEach(() => setHiddenParts([]));

describe("разделы панели", () => {
  it("раздел убирается и возвращается, остальные не трогаются", async () => {
    await hidePart("videos", true, () => Promise.resolve());
    await hidePart("note", true, () => Promise.resolve());
    await hidePart("videos", false, () => Promise.resolve());
    expect([...hiddenPartsNow()]).toEqual(["note"]);
  });

  it("не сохранилось — раздел остаётся, как был, ошибка уходит настройкам", async () => {
    await expect(hidePart("codes", true, () => Promise.reject(new Error("диск полон")))).rejects.toThrow("диск полон");
    expect([...hiddenPartsNow()]).toEqual([]);
  });

  it("чужой ответ моста ничего не прячет", () => {
    for (const raw of [null, {}, "codes", [5, "weather"]]) expect(asHiddenParts(raw)).toEqual([]);
    expect(asHiddenParts(["videos", "x", "codes"])).toEqual(["codes", "videos"]);
  });
});
