import { beforeEach, describe, expect, it, vi } from "vitest";
import { asNotes, notesNow, saveNote, setNotesAll } from "./notes";

beforeEach(() => setNotesAll({}));

describe("заметки к играм", () => {
  it("записывается без хвостовых пробелов, пустая — убирается, та же — не пишется", async () => {
    const save = vi.fn(() => Promise.resolve());
    await saveNote("hsr", "копить на Эллен\n\n", save);
    expect(notesNow()).toEqual({ hsr: "копить на Эллен" });
    await saveNote("hsr", "копить на Эллен  ", save);
    expect(save).toHaveBeenCalledTimes(1);
    await saveNote("hsr", " \n ", save);
    expect(save).toHaveBeenLastCalledWith("hsr", "");
    expect(notesNow()).toEqual({});
  });

  it("не записалось — прежняя остаётся, ошибка уходит полю", async () => {
    setNotesAll({ hsr: "старая" });
    await expect(saveNote("hsr", "новая", () => Promise.reject(new Error("диск полон")))).rejects.toThrow("диск полон");
    expect(notesNow()).toEqual({ hsr: "старая" });
  });

  it("чужой ответ моста пропускается поштучно", () => {
    for (const raw of [null, 7, [], "x"]) expect(asNotes(raw)).toEqual({});
    expect(asNotes({ a: "да", b: 5 })).toEqual({ a: "да" });
  });
});
