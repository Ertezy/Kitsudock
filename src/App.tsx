import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "./lib/api";
import { launchNote, wayChoices } from "./lib/launch";
import { mainAction, type FocusSpot } from "./lib/keys";
import { setMotion } from "./lib/motion";
import { hubTooOld } from "./lib/panel";
import { watchWindowActivity } from "./lib/windowActive";
import { REFRESH_EVERY_MS, backgroundsKey, finishCheck, sameHub, startCheck, shouldRefreshOnShow, shouldRefreshOnOnline, type HubCheck } from "./lib/hubRefresh";
import { noteCodes } from "./lib/newCodes";
import { useTrayStatus } from "./lib/trayStatus";
import SidePanel from "./components/SidePanel";
import GameArt from "./components/GameArt";
import PlayButton from "./components/PlayButton";
import GameDock from "./components/GameDock";
import GameMenu, { type MenuItem } from "./components/GameMenu";
import SocialLinks from "./components/SocialLinks";
import AllCodes from "./screens/AllCodes";
import Calendar from "./screens/Calendar";
import Settings from "./screens/Settings";
import FirstRunView from "./screens/settings/FirstRunView";
import { currentLang, currentT, setLanguage, systemLang, useT } from "./i18n";
import { errorText } from "./i18n/errors";
import type { GameView, HubData, LaunchResult, LaunchWay } from "./types";

type Screen = "loading" | "firstRun" | "main" | "settings" | "calendar" | "codes";

export default function App() {
  const [games, setGames] = useState<GameView[]>([]);
  const [hub, setHub] = useState<HubData | null>(null);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Ошибка запуска из трея: держим отдельно от `error`, чтобы она показывалась
  // у кнопки Play, а не общим баннером. `id` растёт с каждым провалом — иначе
  // повторный провал того же текста не отличался бы от предыдущего и
  // PlayButton не показал бы его снова.
  const [trayFailure, setTrayFailure] = useState<{ gameId: string; text: string; id: number } | null>(null);
  const trayFailureId = useRef(0);
  // "loading" — пока не узнали, был ли уже первый запуск: не показывать
  // главный экран, чтобы не мигнуть им перед экраном первого запуска.
  const [screen, setScreen] = useState<Screen>("loading");
  // Версия работающего приложения — для строки «Вышла версия» в панели.
  const [appVersion, setAppVersion] = useState<string | null>(null);
  useEffect(() => {
    void api.getAbout().then((about) => setAppVersion(about.version)).catch(() => setAppVersion(null));
  }, []);
  const t = useT();
  useTrayStatus(games, hub);
  useEffect(() => {
    if (hub) void noteCodes(hub, Math.floor(Date.now() / 1000), api.noteCodes);
  }, [hub]);

  // Когда данные панели проверялись последний раз и дошла ли проверка до
  // сервера — для проверки при возвращении окна и при появлении сети.
  const lastHubCheck = useRef<HubCheck>({ at: 0, reachedServer: false });

  // Счётчик запросов к хабу: запросы могут идти внахлёст (таймер, возврат
  // окна, load() после настроек) и ответить не в том порядке, в каком ушли.
  // Побеждает последний запущенный запрос, а не последний ответивший —
  // иначе смена адреса хаба в настройках могла бы откатиться назад, если
  // медленный ответ со старого адреса придёт позже нового.
  const hubRequestId = useRef(0);

  // Только список игр, без выбора и хаба: событие о новых фонах не должно
  // сбрасывать игру, которую человек уже выбрал в доке.
  const reloadGames = useCallback(async () => {
    try {
      setGames(await api.getGames());
      setError("");
    } catch (e) {
      // `currentT()` по той же причине, что и в `load`: подписка ниже не
      // должна пересоздаваться при смене языка.
      setError(errorText(currentT(), e));
    }
  }, []);

  // Отпечаток официальных фонов в последних применённых данных хаба. Rust берёт
  // фоны из ЛОКАЛЬНОГО файла хаба, а свежие данные приходят по сети уже после
  // того, как список игр собран: без перечитывания фон HoYoPlay появился бы
  // только после следующей сборки списка (на первом запуске и в день патча —
  // после перезапуска). Начальное значение — отпечаток «хаба нет».
  const appliedBackgrounds = useRef(backgroundsKey(null));

  // Хаб грузится отдельно: он может ходить в сеть, и его задержка не должна
  // откладывать появление главного экрана. Те же данные панель не
  // перерисовывают; отказ сети оставляет на экране то, что уже показано.
  const refreshHub = useCallback(async () => {
    lastHubCheck.current = startCheck(lastHubCheck.current, Date.now());
    const requestId = ++hubRequestId.current;
    try {
      const next = await api.getHub();
      if (hubRequestId.current !== requestId) return;
      hubAnswered.current = true;
      lastHubCheck.current = finishCheck(lastHubCheck.current, next);
      // Побочный эффект здесь, а не внутри функции для `setHub`: та обязана быть
      // чистой, а React может вызвать её не один раз. Перечитываем только при
      // смене отпечатка — почти все проверки хаба фонов не меняют.
      const key = backgroundsKey(next);
      if (key !== appliedBackgrounds.current) {
        appliedBackgrounds.current = key;
        void reloadGames();
      }
      setHub((current) => (sameHub(current, next) ? current : next));
    } catch {
      // Показанные данные остаются; следующая проверка попробует снова.
      if (hubRequestId.current === requestId) lastHubCheck.current = finishCheck(lastHubCheck.current, null);
    }
  }, [reloadGames]);

  // Запуск: панель заполняется тем, что уже лежит на диске, а не ждёт сеть — при
  // плохой связи это секунды. Ответ `refreshHub` потом тихо заменит эти данные;
  // успел раньше — диск уже не нужен. Старше недели — не показываются: панель
  // сказала бы «данные устарели» и тут же поменяла бы ответ.
  const hubAnswered = useRef(false);
  const showLocalHub = useCallback(async () => {
    try {
      const local = await api.getLocalHub();
      if (hubAnswered.current) return;
      // Список игр собран по этому же файлу: перечитывать его ради фонов стоит,
      // только если сервер пришлёт другие.
      appliedBackgrounds.current = backgroundsKey(local);
      if (!hubTooOld(local, Date.now() / 1000)) setHub((current) => current ?? local);
    } catch {
      // Не прочиталось — панель дождётся сети, как и без этого.
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const [list, last] = await Promise.all([api.getGames(), api.getLastPlayed()]);
      setGames(list);
      setSelectedId(last);
      setError("");
    } catch (e) {
      // `currentT()`, а не `t`: с `t` в зависимостях `load` менялась бы при
      // смене языка, и эффект первого запуска ниже срабатывал бы заново —
      // уводил бы из настроек на главный экран.
      setError(errorText(currentT(), e));
    }
    void refreshHub();
  }, [refreshHub]);

  // Фоны Epic докачиваются после запуска, и Rust сообщает об этом событием.
  // Подписка регистрируется асинхронно, а Tauri не копит события для тех, кто
  // подпишется позже: докачка, закончившаяся до регистрации, прошла бы мимо.
  // Поэтому, как только подписка точно действует, список перечитывается один
  // раз — картинка, успевшая скачаться, уже лежит в кеше. Всё, что докачается
  // позже, придёт событием.
  useEffect(() => {
    let active = true;
    const unlisten = listen("games-changed", () => void reloadGames());
    void unlisten.then(() => {
      if (active) void reloadGames();
    });
    return () => {
      active = false;
      void unlisten.then((stop) => stop());
    };
  }, [reloadGames]);

  // Запуск из трея не удался: окно уже открыто Rust — выбрать игру и
  // показать ошибку у кнопки Play.
  const showTrayFailure = useCallback(({ gameId, error }: { gameId: string; error: unknown }) => {
    setSelectedId(gameId);
    // В календаре и на экране кодов кнопки Play нет, и ошибку было бы негде
    // увидеть.
    setScreen((current) => (current === "calendar" || current === "codes" ? "main" : current));
    trayFailureId.current += 1;
    setTrayFailure({ gameId, text: errorText(currentT(), error), id: trayFailureId.current });
  }, []);
  useEffect(() => {
    const unlisten = listen<{ gameId: string; error: unknown }>("tray-launch-failed", (e) => showTrayFailure(e.payload));
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, [showTrayFailure]);

  useEffect(() => {
    if (screen !== "loading") api.rememberSelected(selectedId).catch(() => {});
  }, [screen, selectedId]);

  // Выбор другой игры гасит чужую ошибку трея: иначе при возврате к прежней
  // игре она всплыла бы снова, хотя могла давно устареть.
  useEffect(() => {
    setTrayFailure((current) => (current && current.gameId !== selectedId ? null : current));
  }, [selectedId]);

  // Приложение живёт в трее днями: данные панели проверяются раз в 3 часа и
  // при возвращении окна, если с прошлой проверки прошёл час.
  useEffect(() => {
    const timer = window.setInterval(() => void refreshHub(), REFRESH_EVERY_MS);
    const onShown = () => {
      if (shouldRefreshOnShow(lastHubCheck.current.at, Date.now())) void refreshHub();
    };
    const unlisten = listen<boolean>("window-visibility", (e) => {
      if (e.payload) onShown();
    });
    const onVisibility = () => {
      if (document.visibilityState === "visible") onShown();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const onOnline = () => {
      if (shouldRefreshOnOnline(lastHubCheck.current, Date.now())) void refreshHub();
    };
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(timer);
      void unlisten.then((stop) => stop());
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, [refreshHub]);

  useEffect(() => {
    void showLocalHub();
    void (async () => {
      if (await api.needsFirstRun()) {
        // Свежая установка говорит на языке системы, если он у нас есть;
        // сменить его можно тут же, на экране первого запуска. Не сохранилось —
        // не беда: при следующем запуске язык определится так же.
        const own = systemLang(navigator.language);
        if (currentLang() === "en" && own !== "en") {
          setLanguage(own);
          api.setLanguage(own).catch(() => {});
        }
        setScreen("firstRun");
        return;
      }
      await load();
      // Окно закрывалось в трее и создано заново — возвращаемся на ту же игру.
      const kept = await api.getSelected().catch(() => null);
      if (kept !== null) setSelectedId(kept);
      setScreen("main");
      // Запускали из трея, когда окна не было: отказ дождался страницы. После
      // `load` — она выбирает игру, запущенную последней.
      const failure = await api.takeTrayFailure().catch(() => null);
      if (failure) showTrayFailure(failure);
    })();
  }, [load, showLocalHub, showTrayFailure]);

  // Тумблер «Анимация» читается один раз при запуске: дальше `motion.ts` сам
  // держит актуальное значение и рассылает его подписчикам при переключении
  // на вкладке «Вид».
  useEffect(() => {
    api.getAnimation().then(setMotion).catch(() => {});
  }, []);

  // Активно ли окно — одно слежение на всё приложение (`lib/windowActive.ts`):
  // видео фона, карусель и бесконечное движение в стилях стоят, пока окно
  // спрятано, свёрнуто или не в фокусе.
  useEffect(() => watchWindowActivity(), []);

  // Экран первого запуска закрывается — список игр мог измениться.
  // Сначала список, потом экран: иначе панель на миг сказала бы «игр пока нет»
  // тому, кто только что их добавил.
  const finishFirstRun = useCallback(async () => {
    await load();
    setScreen("main");
  }, [load]);

  const selected = games.find((g) => g.id === selectedId) ?? games[0] ?? null;
  // Запись хаба выбранной игры — ради её официальных соцсетей.
  const selectedHub = selected?.contentId ? hub?.games.find((g) => g.id === selected.contentId) : undefined;

  // Фон какой игры уже начал проявляться. Подпись и кнопка PLAY поднимаются
  // вслед за фоном своей игры, а не сразу после выбора: большая картинка
  // может грузиться заметно дольше, чем длится их появление.
  const [artShownFor, setArtShownFor] = useState<string | null>(null);

  const mainRef = useRef<HTMLDivElement>(null);

  const select = useCallback((id: string) => {
    setSelectedId(id);
  }, []);

  // Выбор не щелчком по иконке — клавишей или строкой панели. Фокус идёт за
  // ним в док, где бы ни стоял: следующий Enter должен запустить эту игру, а не
  // нажать прежнюю иконку или шестерёнку; а строка панели, на которой он был,
  // после выбора пропадает.
  const pick = useCallback(
    (id: string) => {
      setSelectedId(id);
      const index = games.findIndex((g) => g.id === id);
      mainRef.current?.querySelectorAll<HTMLElement>(".dock-item")[index]?.focus();
    },
    [games],
  );

  const launch = useCallback(async (): Promise<LaunchResult> => {
    if (!selected) return { ok: false, msg: t.main.noGameSelected };
    try {
      await api.launchGame(selected.id);
      return { ok: true, msg: "" };
    } catch (e) {
      return { ok: false, msg: errorText(t, e) };
    }
  }, [selected, t]);

  // Выбор способа запуска виден сразу — подпись над кнопкой следует за ним, —
  // а сохраняется следом. Не сохранился — список перечитывается, и на экране
  // снова то, что записано на самом деле.
  const chooseWay = useCallback(
    async (way: LaunchWay): Promise<string | null> => {
      if (!selected) return null;
      const id = selected.id;
      setGames((list) => list.map((g) => (g.id === id ? { ...g, way } : g)));
      try {
        await api.setLaunchWay(id, way);
        return null;
      } catch (e) {
        void reloadGames();
        return t.main.launch.way.saveFailed(errorText(t, e));
      }
    },
    [selected, t, reloadGames],
  );

  // Меню игры: правая кнопка на её иконке в доке.
  const [menu, setMenu] = useState<{ id: string; centre: number; top: number } | null>(null);
  const [menuFailure, setMenuFailure] = useState<{ gameId: string; text: string } | null>(null);
  // Как и ошибка трея: выбрали другую игру — отказ прежней устарел.
  useEffect(() => {
    setMenuFailure((current) => (current && current.gameId !== selectedId ? null : current));
  }, [selectedId]);
  const openMenu = useCallback((id: string, centre: number, top: number) => {
    setMenuFailure(null);
    setMenu({ id, centre, top });
  }, []);
  const closeMenu = (back: boolean) => {
    const index = games.findIndex((g) => g.id === menu?.id);
    setMenu(null);
    if (back) mainRef.current?.querySelectorAll<HTMLElement>(".dock-item")[index]?.focus({ preventScroll: true });
  };
  // «Играть» из меню сперва выбирает игру, а потом нажимает ту же кнопку: ошибка
  // запуска и защита от второго нажатия живут в ней.
  const [launchNext, setLaunchNext] = useState<string | null>(null);
  useEffect(() => {
    if (launchNext === null || selected?.id !== launchNext) return;
    setLaunchNext(null);
    mainRef.current?.querySelector<HTMLElement>(".play")?.click();
  }, [launchNext, selected?.id]);
  /** Чьи настройки открыть; null — настройки открыты шестерёнкой. */
  const [settingsGame, setSettingsGame] = useState<string | null>(null);
  const menuItems = (game: GameView): MenuItem[] => {
    // Отказ виден у кнопки «Играть» этой игры, поэтому она и выбирается.
    const folder = (open: (id: string) => Promise<void>) => () => {
      pick(game.id);
      open(game.id).catch((e: unknown) => setMenuFailure({ gameId: game.id, text: errorText(currentT(), e) }));
    };
    const play = () => {
      pick(game.id);
      setLaunchNext(game.id);
    };
    const settings = () => {
      setSettingsGame(game.id);
      setScreen("settings");
    };
    return [
      { key: "play", label: t.main.menu.play, run: play },
      { key: "folder", label: t.main.menu.folder, run: folder(api.openGameFolder) },
      ...(game.contentId !== null ? [{ key: "shots", label: t.main.screenshots, run: folder(api.openScreenshots) }] : []),
      { key: "settings", label: t.main.menu.settings, run: settings },
    ];
  };
  const menuGame = menu && games.find((g) => g.id === menu.id);

  // Возврат из настроек обязан перечитать список игр: человек мог там всё
  // поменять (добавить, убрать, переименовать, отвязать от хаба, сменить фон).
  // Куда встанет фокус, когда главный экран вернётся; null — возвращаться не откуда.
  const returnFocus = useRef<string | null>(null);
  const closeSettings = useCallback(() => {
    returnFocus.current = ".panel-gear";
    setSettingsGame(null);
    setScreen("main");
    void load();
  }, [load]);

  const closeCalendar = useCallback(() => {
    returnFocus.current = ".panel-calendar";
    setScreen("main");
  }, []);

  const closeCodes = useCallback(() => {
    returnFocus.current = ".panel-all-codes";
    setScreen("main");
  }, []);

  // Игра выбрана в календаре: фокус — на её иконке, как после выбора в панели.
  const pickFromCalendar = useCallback((id: string) => {
    returnFocus.current = '.dock-item[aria-current="true"]';
    setSelectedId(id);
    setScreen("main");
  }, []);

  // Кнопка «Назад» пропала вместе с экраном — фокус возвращается на кнопку,
  // которой его открыли, а не теряется в начале страницы. Если фокус
  // уже где-то стоит, его не трогаем.
  useEffect(() => {
    const target = returnFocus.current;
    if (screen !== "main" || target === null) return;
    returnFocus.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    mainRef.current?.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
  }, [screen]);

  // Клавиши главного экрана (`lib/keys.ts`). Запуск — нажатием самой кнопки
  // «Играть»: пока игра запускается, она выключена, и второй раз не нажмётся.
  useEffect(() => {
    if (screen !== "main") return;
    const onKey = (e: KeyboardEvent) => {
      const active = document.activeElement;
      const icon = active?.closest<HTMLElement>(".dock-item") ?? null;
      const focus: FocusSpot =
        !active || active === document.body ? "none"
        : icon === null ? "other"
        : icon.getAttribute("aria-current") === "true" ? "current"
        : "dock";
      const action = mainAction(e, focus, games.length, games.findIndex((g) => g.id === selected?.id));
      if (action === null) return;
      e.preventDefault();
      if (action.kind === "settings") {
        setScreen("settings");
        return;
      }
      if (action.kind === "launch") {
        mainRef.current?.querySelector<HTMLElement>(".play")?.click();
        return;
      }
      pick(games[action.index].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [screen, games, selected?.id, pick]);

  if (screen === "loading") {
    return <div className="screen" />;
  }

  if (screen === "firstRun") {
    // Тот же визуальный каркас, что и у настроек, но без навигации по
    // вкладкам: настраивать пока нечего, кроме списка игр. Без колонки вкладок
    // слева содержимое стоит посередине окна, а не прижато к краю.
    return (
      <div className="settings is-first-run">
        <div className="settings-body">
          <FirstRunView onDone={finishFirstRun} />
        </div>
      </div>
    );
  }

  if (screen === "settings") {
    return <Settings onClose={closeSettings} game={settingsGame} />;
  }

  if (screen === "codes") {
    return <AllCodes hub={hub} games={games} onClose={closeCodes} />;
  }

  if (screen === "calendar") {
    return <Calendar hub={hub} games={games} onClose={closeCalendar} onPick={pickFromCalendar} />;
  }

  return (
    <div className="screen" ref={mainRef}>
      <SidePanel
        hub={hub}
        games={games}
        onSelect={pick}
        selectedContentId={selected?.contentId ?? null}
        selectedTitle={selected?.title ?? null}
        selectedId={selected?.id ?? null}
        // Ошибка здесь бывает только от загрузки списка игр (`load`, `reloadGames`),
        // и удачная загрузка её снимает.
        gamesFailed={error !== ""}
        onOpenSettings={() => setScreen("settings")}
        onOpenCalendar={() => setScreen("calendar")}
        onOpenCodes={() => setScreen("codes")}
        appVersion={appVersion}
      />
      <main className="stage">
        <GameArt game={selected} onShown={setArtShownFor} />
        {selected && (
          <PlayButton
            // key: при смене игры кнопка пересоздаётся, а не переиспользуется —
            // иначе её состояние ошибки осталось бы висеть под новой игрой.
            key={selected.id}
            gameId={selected.id}
            artShown={artShownFor === selected.id}
            note={launchNote(t, selected)}
            choices={wayChoices(t, selected)}
            onChooseWay={chooseWay}
            screenshots={selected.contentId !== null}
            menuFailure={menuFailure?.gameId === selected.id ? menuFailure.text : null}
            onLaunch={launch}
            onFixed={load}
            externalFailure={trayFailure?.gameId === selected.id ? { id: trayFailure.id, text: trayFailure.text } : null}
          />
        )}
        {/* key: столбик другой игры проявляется заново, как подпись над PLAY.
            Ключ свой, не как у PlayButton: у соседей одинаковый ключ React
            не различает и оставляет на экране лишнюю копию. */}
        {selected && <SocialLinks key={`socials:${selected.id}`} socials={selectedHub?.socials} />}
        {error && <div className="banner">{t.main.loadFailed(error)}</div>}
        <GameDock games={games} hub={hub} selectedId={selected?.id ?? null} onSelect={select} onMenu={openMenu} />
        {menu && menuGame && (
          <GameMenu
            key={menu.id}
            title={menuGame.title}
            centre={menu.centre}
            top={menu.top}
            items={menuItems(menuGame)}
            onClose={closeMenu}
          />
        )}
      </main>
    </div>
  );
}
