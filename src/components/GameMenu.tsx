import { useEffect, useLayoutEffect, useRef } from "react";
import { menuLeft, menuMove } from "../lib/contextMenu";

export interface MenuItem {
  key: string;
  label: string;
  run: () => void;
}

interface Props {
  title: string;
  /** Где меню: центр иконки и верх дока, в точках окна. */
  centre: number;
  top: number;
  items: MenuItem[];
  /** `back` — вернуть фокус туда, откуда меню открыли. */
  onClose: (back: boolean) => void;
}

/**
 * Меню игры над доком: правая кнопка или клавиша меню на иконке. Закрывается
 * выбором, Esc, щелчком мимо, уходом из окна и сменой его размера.
 */
export default function GameMenu({ title, centre, top, items, onClose }: Props) {
  const root = useRef<HTMLDivElement>(null);

  // Ширина меню зависит от языка — место считается по настоящей, до первого
  // кадра. Ставится прямо на элемент: спрятать меню до второй отрисовки нельзя —
  // невидимому не дать фокус.
  useLayoutEffect(() => {
    const menu = root.current;
    if (!menu) return;
    menu.style.left = `${menuLeft(centre, menu.offsetWidth, window.innerWidth)}px`;
    menu.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [centre]);

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const away = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) close.current(false);
    };
    const gone = () => close.current(false);
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("blur", gone);
    window.addEventListener("resize", gone);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("blur", gone);
      window.removeEventListener("resize", gone);
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Клавиши главного экрана под открытым меню не работают: стрелка выбирала бы
    // другую игру.
    e.stopPropagation();
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      onClose(true);
      return;
    }
    const buttons = Array.from(root.current?.querySelectorAll<HTMLElement>("button") ?? []);
    const next = menuMove(e.key, buttons.indexOf(document.activeElement as HTMLElement), buttons.length);
    if (next === null) return;
    e.preventDefault();
    buttons[next]?.focus();
  };

  return (
    <div
      className="game-menu"
      ref={root}
      role="menu"
      aria-label={title}
      style={{ bottom: window.innerHeight - top }}
      onKeyDown={onKeyDown}
    >
      <div className="game-menu-title" aria-hidden="true">{title}</div>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="ways-item"
          onClick={() => {
            onClose(false);
            item.run();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
