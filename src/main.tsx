import React from "react";
import ReactDOM from "react-dom/client";
// Шрифт лежит в проекте, а не тянется из сети: политика содержимого внешние
// шрифты запрещает, да и настольное приложение не должно ждать интернет,
// чтобы нарисовать буквы. Вариативное начертание — один файл на все веса.
import "@fontsource-variable/golos-text";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { api } from "./lib/api";
import { hideBrowserMenu } from "./lib/contextMenu";
import { asLang, setLanguage } from "./i18n";
import { asVideoLang, setVideoLanguage } from "./lib/videoLanguage";
import { NOTHING_COLLAPSED, asCollapsed, setCollapsedAll } from "./lib/collapse";
import { asRedeemed, setDockCodes, setRedeemedAll } from "./lib/redeemed";
import { NO_DAILIES, asDailies, setDailiesAll } from "./lib/dailies";
import { asCodesSeen, setCodesSeen } from "./lib/newCodes";
import { asHiddenParts, setHiddenParts } from "./lib/panelParts";
import { asNotes, setNotesAll } from "./lib/notes";
import { asWishes, setWishesAll } from "./lib/wishes";
import { asSavings, setSavingsAll } from "./lib/savings";
import { DEFAULT_THEME, asTheme, setThemeAll, startTheme } from "./lib/theme";
import "./styles.css";

hideBrowserMenu(document);

// Язык читается до первой отрисовки: иначе при запуске на миг мелькнул бы
// английский у того, кто выбрал русский. Свёрнутые разделы — тоже: свёрнутое
// должно сразу встать свёрнутым, а не сворачиваться на глазах. И тема: светлая
// не загорается поверх тёмной. Отказ моста —
// значения по умолчанию, приложение всё равно открывается.
void Promise.all([
  api.getLanguage().then(asLang, () => "en" as const),
  api.getVideoLanguage().then(asVideoLang, () => "en" as const),
  api.getCollapsed().then(asCollapsed, () => NOTHING_COLLAPSED),
  api.getTheme().then(asTheme, () => DEFAULT_THEME),
  api.getRedeemed().then(asRedeemed, () => []),
  api.getDockCodes().catch(() => true),
  api.getDailies().then(asDailies, () => NO_DAILIES),
  api.getSavings().then(asSavings, () => ({})),
  api.getCodesSeen().then(asCodesSeen, () => ({})),
  api.getWishes().then(asWishes, () => []),
  api.getNotes().then(asNotes, () => ({})),
  api.getHiddenParts().then(asHiddenParts, () => []),
]).then(([lang, videoLang, collapsed, theme, redeemed, dockCodes, dailies, savings, codesSeen, wishes, notes, hiddenParts]) => {
  setThemeAll(theme);
  startTheme();
  setLanguage(lang);
  setVideoLanguage(videoLang);
  setCollapsedAll(collapsed);
  setRedeemedAll(redeemed);
  setDockCodes(dockCodes);
  setDailiesAll(dailies);
  setSavingsAll(savings);
  setCodesSeen(codesSeen);
  setWishesAll(wishes);
  setNotesAll(notes);
  setHiddenParts(hiddenParts);
  // Предохранитель снаружи App: упавшая отрисовка не должна оставлять пустое
  // окно — вместо него короткое сообщение и кнопка перезагрузки.
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );
});
