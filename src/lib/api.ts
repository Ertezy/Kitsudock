import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { About, AppConfig, Behaviour, FoundGame, GameView, HubData, LaunchWay } from "../types";
import { currentT, type Lang, type VideoLang } from "../i18n";
import type { CollapsePart } from "./collapse";
import type { Streak, Tracking } from "./dailies";
import type { TrayStep } from "./trayStatus";
import type { Energy } from "./energy";
import type { PanelPart } from "./panelParts";
import type { Saving } from "./savings";
import type { Mode, Theme } from "./theme";

/**
 * Типизированные обёртки над мостом Tauri.
 * Вся системная работа — запуск, конфиг, данные хаба — происходит в Rust.
 */
export const api = {
  getGames: () => invoke<GameView[]>("get_games"),
  /** Весь конфиг целиком. Использовать только ради конкретного поля —
   *  показывать его содержимое на экране нельзя. */
  getConfig: () => invoke<AppConfig>("get_config"),
  getHub: () => invoke<HubData>("get_hub"),
  /** Данные с диска, без сети: ими панель заполняется, пока отвечает `getHub`. */
  getLocalHub: () => invoke<HubData>("get_local_hub"),
  getLastPlayed: () => invoke<string | null>("get_last_played"),
  launchGame: (gameId: string) => invoke<string>("launch_game", { gameId }),

  /** Путь к картинке в локальном кеше; Rust качает её, если надо. */
  cacheImage: (url: string) => invoke<string>("cache_image", { url }),

  /** Положить текст в буфер обмена. */
  copyText: (text: string) => writeText(text),

  /**
   * Открыть внешнюю ссылку в браузере пользователя.
   * Только https: данные хаба приходят из сети и не должны иметь возможности
   * дёрнуть file:// или произвольный обработчик протокола.
   */
  openSafeUrl: async (url: string) => {
    if (!url.startsWith("https://")) {
      throw new Error(currentT().main.refuseNonHttps(url));
    }
    await openUrl(url);
  },

  addGame: (title: string, exe: string) => invoke<string>("add_game", { title, exe }),
  updateGame: (args: {
    gameId: string;
    title?: string;
    exe?: string;
    // Пустая строка стирает свой фон; отсутствие поля её не трогает. Та же
    // причина, что и у `contentId` — `null` неотличим от отсутствующего
    // поля при переходе через JSON.
    background?: string;
    // Пустая строка стирает привязку; отсутствие поля её не трогает.
    // `null` здесь не годится — при переходе через JSON он неотличим от
    // отсутствующего поля, и стереть привязку было бы невозможно.
    contentId?: string;
    // Пустая строка стирает свою картинку иконки; отсутствие поля её не
    // трогает. Та же причина, что и у `contentId` — `null` неотличим от
    // отсутствующего поля при переходе через JSON.
    icon?: string;
    // Пустая строка стирает своё видео; отсутствие поля его не трогает.
    video?: string;
    // Заменяет аргументы запуска целиком. Пустая строка здесь не стирание,
    // а обычное значение — «запускать без аргументов».
    args?: string;
  }) => invoke<void>("update_game", args),
  /** Запомнить, как запускать игру. Недоступный сейчас способ не действует,
   *  пока не станет доступен (Rust: `launch::chosen_way`). */
  setLaunchWay: (gameId: string, way: LaunchWay) => invoke<void>("set_launch_way", { gameId, way }),
  removeGame: (gameId: string) => invoke<void>("remove_game", { gameId }),
  reorderGames: (ids: string[]) => invoke<void>("reorder_games", { ids }),
  relocateGame: (gameId: string) => invoke<void>("relocate_game", { gameId }),
  scanInstalled: () => invoke<FoundGame[]>("scan_installed"),
  addGameFromScan: (key: string, title: string) => invoke<string>("add_game_from_scan", { key, title }),

  /** Первый запуск ещё не состоялся — вместо главного экрана нужен экран с галочками. */
  needsFirstRun: () => invoke<boolean>("needs_first_run"),
  /** Пометить, что первый запуск состоялся — не важно, что человек на нём выбрал. */
  markSeeded: () => invoke<void>("mark_seeded"),

  getBehaviour: () => invoke<Behaviour>("get_behaviour"),
  setBehaviour: (b: Behaviour) =>
    invoke<void>("set_behaviour", { closeToTray: b.closeToTray, trayOnLaunch: b.trayOnLaunch, trayMark: b.trayMark }),

  getStoreArt: () => invoke<boolean>("get_store_art"),
  setStoreArt: (enabled: boolean) => invoke<void>("set_store_art", { enabled }),

  /** Размер интерфейса, проценты (`config::SCALES`). */
  getScale: () => invoke<number>("get_scale"),
  setScale: (percent: number) => invoke<void>("set_scale", { percent }),
  getAnimation: () => invoke<boolean>("get_animation"),
  setAnimation: (enabled: boolean) => invoke<void>("set_animation", { enabled }),

  /** Первый ли это запуск после обновления; `seenUpdate` убирает строку о нём. */
  getJustUpdated: () => invoke<boolean>("get_just_updated"),
  seenUpdate: () => invoke<void>("seen_update"),
  /** Сводка в подсказке значка в трее (`lib/trayStatus.ts`). */
  setTrayStatus: (plan: TrayStep[]) => invoke<void>("set_tray_status", { plan }),
  /** Отказ запуска из трея, случившийся, пока окна не было. */
  takeTrayFailure: () => invoke<{ gameId: string; error: unknown } | null>("take_tray_failure"),
  /** Игра, на которой закрыли окно в трее; null — приложение только запущено. */
  getSelected: () => invoke<string | null>("get_selected"),
  rememberSelected: (gameId: string | null) => invoke<void>("remember_selected", { gameId }),
  /** Убранные разделы панели (`lib/panelParts.ts`). */
  getHiddenParts: () => invoke<unknown>("get_hidden_parts"),
  setPartHidden: (part: PanelPart, hidden: boolean) => invoke<void>("set_part_hidden", { part, hidden }),
  /** Заметки к играм (`lib/notes.ts`). */
  getNotes: () => invoke<unknown>("get_notes"),
  setNote: (gameId: string, text: string) => invoke<void>("set_note", { gameId, text }),
  /** Чьих баннеров ждут (`lib/wishes.ts`). */
  getWishes: () => invoke<unknown>("get_wishes"),
  setWish: (key: string, wished: boolean) => invoke<void>("set_wish", { key, wished }),
  /** Когда какой код появился; разбирает `asCodesSeen` (`lib/newCodes.ts`). */
  getCodesSeen: () => invoke<unknown>("get_codes_seen"),
  noteCodes: (keys: string[], now: number) => invoke<unknown>("note_codes", { keys, now }),
  /** Накопленное на крутки; разбирает `asSavings` (`lib/savings.ts`). */
  getSavings: () => invoke<unknown>("get_savings"),
  setSaving: (gameId: string, saving: Saving | null) => invoke<void>("set_saving", { gameId, saving }),
  /** Ежедневки; разбирает `asDailies` (`lib/dailies.ts`). */
  getDailies: () => invoke<unknown>("get_dailies"),
  /** `at` — когда отмечено; `null` снимает отметку. */
  setDaily: (gameId: string, at: number | null, streak: Streak | null) => invoke<void>("set_daily", { gameId, at, streak }),
  setWeekly: (gameId: string, at: number | null) => invoke<void>("set_weekly", { gameId, at }),
  setWeeklyShown: (shown: boolean) => invoke<void>("set_weekly_shown", { shown }),
  setEnergy: (gameId: string, energy: Energy | null) => invoke<void>("set_energy", { gameId, energy }),
  setEnergyShown: (shown: boolean) => invoke<void>("set_energy_shown", { shown }),
  setDailiesShown: (shown: boolean) => invoke<void>("set_dailies_shown", { shown }),
  setDailyServer: (gameId: string, server: Tracking) => invoke<void>("set_daily_server", { gameId, server }),

  /** Сохранить настройки в файл. */
  exportSettings: (path: string) => invoke<void>("export_settings", { path }),
  saveCalendar: (path: string, text: string) => invoke<void>("save_calendar", { path, text }),
  /** Заменить настройки теми, что в файле; после этого страницу перезагружают. */
  importSettings: (path: string) => invoke<void>("import_settings", { path }),
  getDockCodes: () => invoke<boolean>("get_dock_codes"),
  setDockCodes: (enabled: boolean) => invoke<void>("set_dock_codes", { enabled }),

  getLanguage: () => invoke<Lang>("get_language"),
  setLanguage: (language: Lang) => invoke<void>("set_language", { language }),
  getVideoLanguage: () => invoke<VideoLang>("get_video_language"),
  setVideoLanguage: (language: VideoLang) => invoke<void>("set_video_language", { language }),
  /** Тема и свои цвета; разбирает `asTheme` (`lib/theme.ts`). */
  getTheme: () => invoke<unknown>("get_theme"),
  setTheme: (theme: Theme) => invoke<void>("set_theme", { theme }),
  /** Заголовок окна в тон теме; ничего не сохраняет. */
  setWindowTheme: (mode: Mode) => invoke<void>("set_window_theme", { mode }),
  /** Что свёрнуто на главном экране; разбирает `asCollapsed` (`lib/collapse.ts`). */
  getCollapsed: () => invoke<unknown>("get_collapsed"),
  /** Одно поле, а не весь блок: два нажатия вплотную не затирают друг друга. */
  setCollapsed: (fold: CollapsePart, collapsed: boolean) => invoke<void>("set_collapsed", { fold, collapsed }),
  /** Забранные коды (`codeKey`); разбирает `asRedeemed` (`lib/redeemed.ts`). */
  getRedeemed: () => invoke<unknown>("get_redeemed"),
  setRedeemed: (key: string, redeemed: boolean) => invoke<void>("set_redeemed", { key, redeemed }),
  getAutostart: () => invoke<boolean>("get_autostart"),
  setAutostart: (enabled: boolean) => invoke<void>("set_autostart", { enabled }),

  /** Проверяет выбранный файл видео (формат, вес) и разрешает окну читать его. */
  checkVideo: (path: string) => invoke<void>("check_video", { path }),

  setHubUrl: (url: string | null) => invoke<void>("set_hub_url", { url }),
  imageCacheSize: () => invoke<number>("image_cache_size"),
  clearImageCache: () => invoke<number>("clear_image_cache"),
  getAbout: () => invoke<About>("get_about"),
  /** Скачать и поставить вышедшую версию. Удачная установка не отвечает:
   *  приложение закрывается, установщик запускает новую версию. */
  /** Номер версии новее работающей или `null`. */
  checkUpdate: () => invoke<string | null>("check_update"),
  installUpdate: () => invoke<void>("install_update"),
  openLogFolder: () => invoke<void>("open_log_folder"),
  openGameFolder: (gameId: string) => invoke<void>("open_game_folder", { gameId }),
  openScreenshots: (gameId: string) => invoke<void>("open_screenshots", { gameId }),
  /** Записать в журнал приложения, из-за чего упал интерфейс (Rust режет и чистит текст). */
  reportUiError: (message: string) => invoke<void>("report_ui_error", { message }),

  /** Выбрать исполняемый файл игры. `null` — человек отменил. */
  pickExe: async () => {
    const picked = await open({
      multiple: false,
      directory: false,
      filters: [{ name: currentT().main.filters.program, extensions: ["exe"] }],
    });
    return typeof picked === "string" ? picked : null;
  },

  /** Куда сохранить настройки. `null` — человек отменил. */
  pickSettingsTarget: () =>
    save({ defaultPath: "kitsudock-settings.json", filters: [{ name: currentT().main.filters.settings, extensions: ["json"] }] }),

  /** Куда сохранить баннеры файлом календаря. `null` — человек отменил. */
  pickCalendarTarget: () =>
    save({ defaultPath: "kitsudock-banners.ics", filters: [{ name: currentT().main.filters.calendar, extensions: ["ics"] }] }),

  /** Файл с сохранёнными настройками. `null` — человек отменил. */
  pickSettingsFile: async () => {
    const picked = await open({
      multiple: false,
      directory: false,
      filters: [{ name: currentT().main.filters.settings, extensions: ["json"] }],
    });
    return typeof picked === "string" ? picked : null;
  },

  /** Выбрать картинку фона. `null` — человек отменил. */
  pickImage: async () => {
    const picked = await open({
      multiple: false,
      directory: false,
      filters: [{ name: currentT().main.filters.image, extensions: ["png", "jpg", "jpeg", "webp"] }],
    });
    return typeof picked === "string" ? picked : null;
  },

  /** Выбрать видео фона. `null` — человек отменил. */
  pickVideo: async () => {
    const picked = await open({
      multiple: false,
      directory: false,
      filters: [{ name: currentT().main.filters.video, extensions: ["mp4", "webm"] }],
    });
    return typeof picked === "string" ? picked : null;
  },
};
