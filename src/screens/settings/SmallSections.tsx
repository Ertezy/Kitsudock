import { useEffect, useState } from "react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { api } from "../../lib/api";
import { TRACKINGS, nextReset, setDailiesAll, trackingOf, useDailies, type Tracking } from "../../lib/dailies";
import { useNow } from "../../lib/now";
import { dataStatus } from "../../lib/panel";
import { timeLeft } from "../../lib/time";
import { IDEAS_URL, reportUrl } from "../../lib/report";
import { availableUpdate } from "../../lib/update";
import { useLang, useT } from "../../i18n";
import { errorText } from "../../i18n/errors";
import type { About, Behaviour, GameView, HubData } from "../../types";
import Segmented from "./Segmented";
import Switch from "./Switch";
import UpdateRow from "./UpdateRow";

interface Props {
  tab: "behaviour" | "data" | "about";
}

/** Подсказка: какие клавиши что делают (`lib/keys.ts`). Названия клавиш — как
 *  на самой клавиатуре, на всех языках одинаково. */
function Keys() {
  const t = useT().settings.keys;
  const rows: [string, string[]][] = [
    [t.pick, ["1", "…", "9"]],
    [t.step, ["←", "→"]],
    [t.launch, ["Enter"]],
    [t.settings, ["Ctrl", ","]],
    [t.back, ["Esc"]],
  ];
  return (
    <>
      <div className="settings-card-caption">{t.title}</div>
      <div className="settings-card">
        {rows.map(([what, keys]) => (
          <div className="settings-row" key={what}>
            <div className="settings-row-text">
              <span className="settings-row-title">{what}</span>
            </div>
            <div className="settings-row-control key-row">
              {keys.map((k) => (k === "…" ? <span key={k}>{k}</span> : <kbd key={k}>{k}</kbd>))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/** Ежедневки: показывать ли раздел и на каком сервере каждая игра. Рядом —
 *  сколько до сброса: по нему видно, тот ли сервер выбран. */
function DailiesCard() {
  const lang = useLang();
  const t = useT();
  const texts = t.settings.dailies;
  const dailies = useDailies();
  const nowSec = useNow();
  const [games, setGames] = useState<GameView[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    void api.getGames().then(setGames).catch(() => setGames([]));
  }, []);

  // Видно сразу; не сохранилось — возвращается, как было.
  const change = (next: typeof dailies, save: Promise<void>) => {
    setDailiesAll(next);
    setError("");
    save.catch((e: unknown) => {
      setDailiesAll(dailies);
      setError(errorText(t, e));
    });
  };

  return (
    <>
      <div className="settings-card-caption">{t.panel.dailies}</div>
      {error && <div className="settings-error">{error}</div>}
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">{texts.shown}</span>
            <span className="settings-row-hint">{texts.shownHint}</span>
          </div>
          <div className="settings-row-control">
            <Switch
              checked={dailies.shown}
              label={texts.shown}
              onChange={(shown) => change({ ...dailies, shown }, api.setDailiesShown(shown))}
            />
          </div>
        </div>
        {dailies.shown && (
          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-row-title">{texts.weekly}</span>
              <span className="settings-row-hint">{texts.weeklyHint}</span>
            </div>
            <div className="settings-row-control">
              <Switch
                checked={dailies.weeklyShown}
                label={texts.weekly}
                onChange={(weeklyShown) => change({ ...dailies, weeklyShown }, api.setWeeklyShown(weeklyShown))}
              />
            </div>
          </div>
        )}
        {dailies.shown && (
          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-row-title">{texts.energy}</span>
              <span className="settings-row-hint">{texts.energyHint}</span>
            </div>
            <div className="settings-row-control">
              <Switch
                checked={dailies.energyShown}
                label={texts.energy}
                onChange={(energyShown) => change({ ...dailies, energyShown }, api.setEnergyShown(energyShown))}
              />
            </div>
          </div>
        )}
        {dailies.shown &&
          games.map((g) => {
            const server = trackingOf(dailies, g);
            return (
              <div className="settings-row" key={g.id}>
                <div className="settings-row-text">
                  <span className="settings-row-title">{g.title}</span>
                  <span className="settings-row-hint">
                    {server === "off" ? texts.offHint : texts.serverHint(timeLeft(nextReset(nowSec, server, g.contentId), nowSec, lang))}
                  </span>
                </div>
                <div className="settings-row-control">
                  <Segmented<Tracking>
                    options={TRACKINGS.map((value) => ({ value, label: texts.servers[value] }))}
                    value={server}
                    label={g.title}
                    onChange={(next) =>
                      change({ ...dailies, servers: { ...dailies.servers, [g.id]: next } }, api.setDailyServer(g.id, next))
                    }
                  />
                </div>
              </div>
            );
          })}
      </div>
    </>
  );
}

function Behaviours() {
  const [b, setB] = useState<Behaviour | null>(null);
  const [error, setError] = useState("");
  const t = useT();

  useEffect(() => {
    void api.getBehaviour().then(setB);
  }, []);

  const [autostart, setAutostart] = useState<boolean | null>(null);

  useEffect(() => {
    void api.getAutostart().then(setAutostart).catch(() => setAutostart(false));
  }, []);

  // Как и галочки выше: переключается сразу, откатывается, если запись в
  // реестр не прошла.
  const toggleAutostart = (next: boolean) => {
    const prev = autostart;
    setAutostart(next);
    setError("");
    void api.setAutostart(next).catch((e) => {
      setError(errorText(t, e));
      setAutostart(prev);
    });
  };

  if (!b) return null;

  // Галочка переключается сразу, для отзывчивости. Но если запись в конфиг
  // не прошла (папка только на чтение, файл занят), об этом нужно сказать и
  // вернуть галочку назад — иначе экран покажет состояние, которого на самом
  // деле нет, и человек, например, снимет «крестик прячет окно», закроет его
  // и получит сворачивание в трей вместо выхода.
  const save = (next: Behaviour) => {
    const prev = b;
    setB(next);
    setError("");
    void api.setBehaviour(next).catch((e) => {
      setError(errorText(t, e));
      setB(prev);
    });
  };

  return (
    <div>
      <h2 className="settings-section-title">{t.settings.tabs.behaviour}</h2>
      {error && <div className="settings-error">{error}</div>}
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">{t.settings.behaviour.closeToTray}</span>
            <span className="settings-row-hint">{t.settings.behaviour.closeToTrayHint}</span>
          </div>
          <div className="settings-row-control">
            <Switch
              checked={b.closeToTray}
              label={t.settings.behaviour.closeToTray}
              onChange={(next) => save({ ...b, closeToTray: next })}
            />
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">{t.settings.behaviour.trayOnLaunch}</span>
            <span className="settings-row-hint">{t.settings.behaviour.trayOnLaunchHint}</span>
          </div>
          <div className="settings-row-control">
            <Switch
              checked={b.trayOnLaunch}
              label={t.settings.behaviour.trayOnLaunch}
              onChange={(next) => save({ ...b, trayOnLaunch: next })}
            />
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">{t.settings.behaviour.trayMark}</span>
            <span className="settings-row-hint">{t.settings.behaviour.trayMarkHint}</span>
          </div>
          <div className="settings-row-control">
            <Switch
              checked={b.trayMark}
              label={t.settings.behaviour.trayMark}
              onChange={(next) => save({ ...b, trayMark: next })}
            />
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">{t.settings.behaviour.autostart}</span>
            <span className="settings-row-hint">{t.settings.behaviour.autostartHint}</span>
          </div>
          <div className="settings-row-control">
            <Switch
              checked={autostart === true}
              label={t.settings.behaviour.autostart}
              disabled={autostart === null}
              onChange={toggleAutostart}
            />
          </div>
        </div>
      </div>
      <DailiesCard />
      <Keys />
    </div>
  );
}

function Data() {
  const [url, setUrl] = useState("");
  // Последнее сохранённое значение — по нему решаем, можно ли жать
  // «Сохранить». Без него нетронутое (и потому пустое до загрузки) поле
  // могло бы стереть уже настроенный адрес одним нажатием вслепую.
  const [savedUrl, setSavedUrl] = useState("");
  const [hub, setHub] = useState<HubData | null>(null);
  const [size, setSize] = useState(0);
  const [error, setError] = useState("");
  const lang = useLang();
  const t = useT();

  const [busy, setBusy] = useState(false);
  const [exported, setExported] = useState(false);

  // Пока открыто окно выбора файла или идёт запись, обе кнопки ждут.
  const transfer = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setExported(false);
    try {
      await work();
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const exportFile = () =>
    transfer(async () => {
      const path = await api.pickSettingsTarget();
      if (path === null) return;
      await api.exportSettings(path);
      setExported(true);
    });

  const importFile = () =>
    transfer(async () => {
      const path = await api.pickSettingsFile();
      if (path === null) return;
      const yes = await confirm(t.settings.data.importConfirm, {
        title: t.settings.data.importTitle,
        kind: "warning",
        okLabel: t.settings.data.importOk,
        cancelLabel: t.settings.data.importCancel,
      });
      if (!yes) return;
      await api.importSettings(path);
      // Язык, тема и остальное читаются один раз при открытии страницы —
      // проще открыть её заново, чем обновлять каждое по отдельности.
      window.location.reload();
    });

  const reload = () => {
    void api.getHub().then(setHub).catch(() => setHub(null));
    void api.imageCacheSize().then(setSize);
  };

  useEffect(() => {
    reload();
    void api.getConfig().then((cfg) => {
      setUrl(cfg.hubUrl ?? "");
      setSavedUrl(cfg.hubUrl ?? "");
    });
  }, []);

  const nowSec = Math.floor(Date.now() / 1000);

  return (
    <div>
      <h2 className="settings-section-title">{t.settings.tabs.data}</h2>
      {error && <div className="settings-error">{error}</div>}

      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">{dataStatus(hub, nowSec, lang)}</span>
          </div>
          <div className="settings-row-control">
            <button type="button" className="button" onClick={reload}>
              {t.settings.data.refreshNow}
            </button>
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">{t.settings.data.imageCache}</span>
            <span className="settings-row-hint">
              {t.settings.data.imageCacheHint((size / 1024 / 1024).toFixed(1))}
            </span>
          </div>
          <div className="settings-row-control">
            <button
              type="button"
              className="button"
              onClick={() =>
                void api
                  .clearImageCache()
                  .then(reload)
                  .catch((e) => setError(errorText(t, e)))
              }
            >
              {t.settings.data.clearCache}
            </button>
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">{t.settings.data.transfer}</span>
            <span className="settings-row-hint">{t.settings.data.transferHint}</span>
            <span className="settings-row-hint" role="status">
              {exported && t.settings.data.exported}
            </span>
          </div>
          <div className="settings-row-control transfer-buttons">
            <button type="button" className="button" disabled={busy} onClick={() => void exportFile()}>
              {t.settings.data.exportFile}
            </button>
            <button type="button" className="button" disabled={busy} onClick={() => void importFile()}>
              {t.settings.data.importFile}
            </button>
          </div>
        </div>

        {/* Поле адреса свёрнуто: человеку со стороны вписывать туда нечего,
            а открытое поле на виду читается как обязательное. */}
        <details className="settings-extra">
          <summary>{t.settings.advanced}</summary>
          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-row-title">{t.settings.data.hubUrl}</span>
              <span className="settings-row-hint">{t.settings.data.hubUrlHint}</span>
            </div>
            <div className="settings-row-control">
              <input
                className="input editor-input"
                aria-label={t.settings.data.hubUrl}
                value={url}
                placeholder={t.settings.data.hubUrlPlaceholder}
                onChange={(e) => setUrl(e.target.value)}
              />
              <button
                type="button"
                className="button accent"
                disabled={url === savedUrl}
                onClick={() =>
                  void api
                    .setHubUrl(url)
                    .then(() => {
                      setError("");
                      setSavedUrl(url);
                      reload();
                    })
                    .catch((e) => setError(errorText(t, e)))
                }
              >
                {t.settings.save}
              </button>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}

function AboutSection() {
  const [about, setAbout] = useState<About | null>(null);
  const [hub, setHub] = useState<HubData | null>(null);
  const [error, setError] = useState("");
  const t = useT();

  useEffect(() => {
    void api.getAbout().then(setAbout);
    void api.getHub().then(setHub).catch(() => setHub(null));
  }, []);

  const update = availableUpdate(hub, about?.version ?? null);

  return (
    <div>
      <h2 className="settings-section-title">{t.settings.tabs.about}</h2>
      {error && <div className="settings-error">{error}</div>}
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">
              {t.settings.about.version(about?.version ?? "…")}
            </span>
          </div>
          <div className="settings-row-control">
            <button
              type="button"
              className="button"
              onClick={() => void api.openSafeUrl("https://github.com/Ertezy/Kitsudock")}
            >
              {t.settings.about.repository}
            </button>
          </div>
        </div>
        <UpdateRow known={update?.version ?? null} />
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">{t.settings.about.log}</span>
            <span className="settings-row-hint">{t.settings.about.logHint(about?.logPath ?? "…")}</span>
          </div>
          <div className="settings-row-control">
            <button
              type="button"
              className="button"
              onClick={() => void api.openLogFolder().catch((e) => setError(errorText(t, e)))}
            >
              {t.settings.about.showLog}
            </button>
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">{t.settings.about.feedback}</span>
            <span className="settings-row-hint">{t.settings.about.feedbackHint}</span>
          </div>
          <div className="settings-row-control">
            <button type="button" className="button" onClick={() => void api.openSafeUrl(IDEAS_URL)}>
              {t.settings.about.idea}
            </button>
            <button type="button" className="button accent" onClick={() => void api.openSafeUrl(reportUrl(about))}>
              {t.settings.about.reportProblem}
            </button>
          </div>
        </div>
      </div>
      <p className="settings-note">{t.settings.about.disclaimer}</p>
    </div>
  );
}

export default function SmallSections({ tab }: Props) {
  if (tab === "behaviour") return <Behaviours />;
  if (tab === "data") return <Data />;
  return <AboutSection />;
}
