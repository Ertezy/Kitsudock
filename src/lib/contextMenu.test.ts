import { describe, expect, it } from "vitest";
import { hideBrowserMenu, keepsBrowserMenu, menuLeft, menuMove } from "./contextMenu";

const at = (field: boolean) => ({ closest: () => (field ? {} : null) }) as unknown as EventTarget;

describe("правая кнопка мыши", () => {
  it("меню браузера остаётся только в полях ввода", () => {
    let handler: (e: Event) => void = () => {};
    hideBrowserMenu({ addEventListener: (_: string, h: unknown) => (handler = h as typeof handler) } as unknown as Document);
    const prevented = (target: EventTarget | null) => {
      let hit = false;
      handler({ target, preventDefault: () => (hit = true) } as unknown as Event);
      return hit;
    };
    expect(prevented(at(false))).toBe(true);
    expect(prevented(at(true))).toBe(false);
    // Цель бывает и без `closest`: сам документ или ничего.
    expect(prevented(null)).toBe(true);
    expect(keepsBrowserMenu({} as EventTarget)).toBe(false);
  });

  it("меню стоит по центру иконки и не вылезает за окно", () => {
    expect(menuLeft(500, 200, 1000)).toBe(400);
    expect(menuLeft(20, 200, 1000)).toBe(8);
    expect(menuLeft(990, 200, 1000)).toBe(792);
  });

  it("стрелки ходят по кругу, Home и End — к краям", () => {
    expect(["ArrowDown", "ArrowUp", "Home", "End"].map((k) => menuMove(k, 3, 4))).toEqual([0, 2, 0, 3]);
    expect(menuMove("ArrowUp", 0, 4)).toBe(3);
    expect(menuMove("a", 0, 4)).toBeNull();
  });
});
