import { describe, expect, it } from "vitest";
import { mainAction, settingsAction, type KeyPress } from "./keys";

const press = (code: string, more: Partial<KeyPress> = {}): KeyPress => ({
  code,
  // Обычные клавиши: у цифры — сама цифра, у остальных — то же имя.
  key: code.replace(/^(?:Digit|Numpad)(?=\d)/, ""),
  isComposing: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  shiftKey: false,
  repeat: false,
  defaultPrevented: false,
  ...more,
});

describe("клавиши главного экрана", () => {
  it("цифра выбирает игру по номеру, и на цифровом блоке тоже; лишний номер — ничего", () => {
    expect(mainAction(press("Digit1"), "none", 3, 0)).toEqual({ kind: "pick", index: 0 });
    expect(mainAction(press("Numpad3"), "other", 3, 0)).toEqual({ kind: "pick", index: 2 });
    expect(mainAction(press("Digit4"), "none", 3, 0)).toBeNull();
    expect(mainAction(press("Digit0"), "none", 3, 0)).toBeNull();
  });

  it("стрелки ведут к соседней игре и по кругу", () => {
    expect(mainAction(press("ArrowRight"), "none", 3, 2)).toEqual({ kind: "pick", index: 0 });
    expect(mainAction(press("ArrowLeft"), "none", 3, 0)).toEqual({ kind: "pick", index: 2 });
    expect(mainAction(press("ArrowRight"), "none", 1, 0)).toBeNull();
  });

  it("без NumLock цифровой блок — стрелки, а не номера игр", () => {
    expect(mainAction(press("Numpad6", { key: "ArrowRight" }), "none", 6, 0)).toEqual({ kind: "pick", index: 1 });
    expect(mainAction(press("Numpad4", { key: "ArrowLeft" }), "none", 6, 2)).toEqual({ kind: "pick", index: 1 });
    expect(mainAction(press("Numpad8", { key: "ArrowUp" }), "none", 9, 0)).toBeNull();
  });

  it("Enter запускает, только если не нажимает что-то другое и не удержан", () => {
    expect(mainAction(press("Enter"), "none", 3, 0)).toEqual({ kind: "launch" });
    expect(mainAction(press("Enter"), "current", 3, 0)).toEqual({ kind: "launch" });
    expect(mainAction(press("Enter"), "dock", 3, 0)).toBeNull();
    expect(mainAction(press("Enter"), "other", 3, 0)).toBeNull();
    expect(mainAction(press("Enter", { repeat: true }), "none", 3, 0)).toBeNull();
  });

  it("настройки открываются и без единой игры", () => {
    expect(mainAction(press("Comma", { ctrlKey: true }), "none", 0, -1)).toEqual({ kind: "settings" });
    expect(mainAction(press("Enter"), "none", 0, -1)).toBeNull();
  });

  it("с модификаторами и уже обработанные клавиши не трогаем", () => {
    expect(mainAction(press("Digit1", { ctrlKey: true }), "none", 3, 1)).toBeNull();
    expect(mainAction(press("ArrowLeft", { altKey: true }), "none", 3, 1)).toBeNull();
    expect(mainAction(press("Enter", { defaultPrevented: true }), "none", 3, 1)).toBeNull();
  });
});

describe("Esc в настройках", () => {
  it("закрывает, а из поля сначала выходит", () => {
    expect(settingsAction(press("Escape"), false)).toBe("close");
    expect(settingsAction(press("Escape"), true)).toBe("leaveField");
  });

  it("отмена недописанного слова в иероглифическом вводе остаётся ему", () => {
    expect(settingsAction(press("Escape", { isComposing: true }), true)).toBeNull();
    expect(mainAction(press("Enter", { isComposing: true }), "none", 3, 0)).toBeNull();
  });

  it("закрытие открытого выбора экран не закрывает", () => {
    expect(settingsAction(press("Escape", { defaultPrevented: true }), false)).toBeNull();
    expect(settingsAction(press("Enter"), false)).toBeNull();
  });
});
