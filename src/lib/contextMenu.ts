// Правая кнопка мыши. Окно — встроенный браузер, и без этого на ней висело бы
// его меню: «Обновить», «Печать», «Сохранить как».

/** Поля, где меню браузера полезно: в нём «Вставить» и «Копировать». */
const TEXT_FIELDS = "textarea, input:not([type=checkbox]):not([type=radio]):not([type=color]):not([type=range])";

/** Оставить ли на этом месте меню браузера. */
export function keepsBrowserMenu(target: EventTarget | null): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null;
  return typeof element?.closest === "function" && element.closest(TEXT_FIELDS) !== null;
}

/** Убирает меню браузера везде, кроме полей ввода. Своё меню ставит себя само. */
export function hideBrowserMenu(target: Pick<Document, "addEventListener">): void {
  target.addEventListener("contextmenu", (e) => {
    if (!keepsBrowserMenu(e.target)) e.preventDefault();
  });
}

/** Отступ меню от краёв окна. */
const EDGE = 8;

/** Левый край меню: по центру иконки, но целиком в окне. */
export function menuLeft(centre: number, width: number, windowWidth: number): number {
  return Math.max(EDGE, Math.min(centre - width / 2, windowWidth - width - EDGE));
}

/** Какой пункт получит фокус по клавише; `null` — клавиша не для движения. */
export function menuMove(key: string, index: number, count: number): number | null {
  if (key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowUp") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
