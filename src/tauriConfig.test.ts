import { describe, expect, it } from "vitest";
import rawConf from "../src-tauri/tauri.conf.json?raw";

// Файл читается средствами Vite (`?raw`), как в остальных сторожах: типов Node
// в проекте нет.

interface WindowConf {
  label?: string;
  dragDropEnabled?: boolean;
  visible?: boolean;
  focus?: boolean;
  additionalBrowserArgs?: string;
}

interface UpdaterConf {
  pubkey?: string;
  endpoints?: string[];
  windows?: { installMode?: string };
}

const conf = JSON.parse(rawConf) as {
  app: { windows: WindowConf[] };
  bundle: { createUpdaterArtifacts?: unknown };
  plugins?: { updater?: UpdaterConf };
};

describe("tauri.conf.json", () => {
  it("leaves dragging inside the main window to the page", () => {
    // На Windows окно Tauri по умолчанию само перехватывает перетаскивание
    // (чтобы ловить брошенные файлы), и тогда HTML5 drag-and-drop страницы не
    // срабатывает: строки игр в настройках не переставить. Брошенные файлы
    // приложение не принимает, так что перехват ему не нужен.
    const main = conf.app.windows.find((w) => (w.label ?? "main") === "main");
    expect(main).toBeDefined();
    expect(main?.dragDropEnabled).toBe(false);
  });

  it("does not take the keyboard while the window is still hidden", () => {
    // Окно создаётся спрятанным, а при запуске вместе с Windows таким и остаётся.
    // С фокусом по умолчанию клавиши уходили бы в невидимое окно. Показанное
    // получает фокус само (`tray::restore`).
    const main = conf.app.windows.find((w) => (w.label ?? "main") === "main");
    expect(main).toMatchObject({ visible: false, focus: false });
  });

  it("keeps the built-in browser from downloading parts the launcher never uses", () => {
    // Сам по себе браузер докачивает защиту платного видео, фильтр рекламы,
    // распознавание речи — десятки мегабайт. Странице они не нужны: она своя,
    // в сеть не ходит, а видео фона — обычные mp4 и webm.
    const args = conf.app.windows.find((w) => (w.label ?? "main") === "main")?.additionalBrowserArgs?.split(" ");
    expect(args).toContain("--disable-component-update");
    // Своя строка заменяет обычную строку Tauri целиком, поэтому повторяет её:
    // без второго флага видео фона не запускалось бы само.
    expect(args).toContain("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection");
    expect(args).toContain("--autoplay-policy=no-user-gesture-required");
  });

  it("takes updates only from the releases of this repository, signed and installed in passive mode", () => {
    // Кнопка «Обновить» спрашивает о новой версии ровно этот адрес: файл
    // latest.json последнего опубликованного релиза. Чужой адрес или http
    // отдали бы выбор версии тому, кто его держит.
    const updater = conf.plugins?.updater;
    expect(updater?.endpoints).toEqual(["https://github.com/Ertezy/Kitsudock/releases/latest/download/latest.json"]);
    // Установщик ставится, только если его подпись сходится с этим открытым
    // ключом; без ключа плагин не запустится вовсе.
    expect(updater?.pubkey?.trim()).toBeTruthy();
    // Без этого сборка не подписывает установщик, и в релизе нечем
    // подтвердить, что файл наш.
    expect(conf.bundle.createUpdaterArtifacts).toBe(true);
    // passive: установщик показывает только полосу хода, сам закрывает и
    // снова запускает приложение — человек ничего не нажимает.
    expect(updater?.windows?.installMode).toBe("passive");
  });
});
