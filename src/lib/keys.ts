// Клавиши главного экрана и настроек. Отдельно от окна, чтобы правило
// проверялось тестами: что нажали и где стоит фокус → что сделать.

/** Где стоит фокус: нигде, на иконке выбранной игры, на другой иконке дока или на чём-то ещё. */
export type FocusSpot = "none" | "current" | "dock" | "other";

export type KeyPress = Pick<
  KeyboardEvent,
  "code" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey" | "repeat" | "defaultPrevented"
>;

export type MainAction = { kind: "pick"; index: number } | { kind: "launch" } | { kind: "settings" };

const plain = (e: KeyPress) => !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;

/**
 * Главный экран: цифра — игра с этим номером в доке, стрелки — соседняя,
 * Enter — запуск, Ctrl+запятая — настройки. `null` — не наша клавиша, она
 * остаётся окну.
 *
 * Смотрим на место клавиши (`code`), а не на букву: в русской раскладке запятая
 * стоит на другой клавише. Enter запускает, только когда фокус ничей или на
 * иконке уже выбранной игры: на любой другой кнопке он нажимает её саму.
 * Удержанный Enter не считается — игра не должна запускаться сама собой.
 */
export function mainAction(e: KeyPress, focus: FocusSpot, count: number, selected: number): MainAction | null {
  if (e.defaultPrevented) return null;
  if (e.code === "Comma" && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) return { kind: "settings" };
  if (!plain(e) || count === 0) return null;
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
  if (digit) {
    const index = Number(digit[1]) - 1;
    return index < count ? { kind: "pick", index } : null;
  }
  if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
    if (count < 2) return null;
    const step = e.code === "ArrowRight" ? 1 : -1;
    return { kind: "pick", index: (Math.max(selected, 0) + step + count) % count };
  }
  if ((e.code === "Enter" || e.code === "NumpadEnter") && !e.repeat && (focus === "none" || focus === "current")) {
    return { kind: "launch" };
  }
  return null;
}

/**
 * Esc в настройках закрывает их. В поле ввода и в открытом списке он сначала
 * только выходит из поля: иначе одно нажатие, которым закрывают список или
 * передумывают печатать, уносило бы весь экран.
 */
export function settingsAction(e: KeyPress, inField: boolean): "close" | "leaveField" | null {
  if (e.defaultPrevented || e.repeat || e.code !== "Escape" || !plain(e)) return null;
  return inField ? "leaveField" : "close";
}
