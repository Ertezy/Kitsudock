import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { useT } from "../../i18n";
import { errorText } from "../../i18n/errors";

interface Props {
  /** Версия, о которой уже знает файл данных; null — он о новой не слышал. */
  known: string | null;
}

type State =
  | { kind: "idle" | "checking" | "latest" | "installing" }
  | { kind: "found"; version: string }
  | { kind: "failed"; text: string };

/**
 * Обновление в настройках. Файл данных узнаёт о релизе через несколько часов,
 * поэтому кнопка спрашивает сразу у GitHub. Удачная установка не отвечает:
 * установщик закрывает приложение и запускает новую версию сам.
 */
export default function UpdateRow({ known }: Props) {
  const t = useT();
  const texts = t.settings.about;
  const [state, setState] = useState<State>({ kind: "idle" });

  useEffect(() => {
    if (known !== null) setState((s) => (s.kind === "idle" ? { kind: "found", version: known } : s));
  }, [known]);

  const check = async () => {
    setState({ kind: "checking" });
    try {
      const version = await api.checkUpdate();
      setState(version === null ? { kind: "latest" } : { kind: "found", version });
    } catch (e) {
      setState({ kind: "failed", text: errorText(t, e) });
    }
  };
  const install = () => {
    setState({ kind: "installing" });
    api.installUpdate().catch((e: unknown) => setState({ kind: "failed", text: errorText(t, e) }));
  };

  const busy = state.kind === "checking" || state.kind === "installing";
  const hint = {
    idle: texts.updateHint,
    checking: texts.updateChecking,
    latest: texts.updateLatest,
    installing: t.panel.updating,
    found: state.kind === "found" ? t.panel.updateAvailable(state.version) : "",
    failed: state.kind === "failed" ? state.text : "",
  }[state.kind];

  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span className="settings-row-title">{texts.updates}</span>
        <span className="settings-row-hint" role="status">
          {hint}
        </span>
      </div>
      <div className="settings-row-control">
        {state.kind === "found" ? (
          <button type="button" className="button accent" onClick={install}>
            {t.panel.update}
          </button>
        ) : (
          <button type="button" className="button" disabled={busy} onClick={() => void check()}>
            {texts.checkUpdates}
          </button>
        )}
      </div>
    </div>
  );
}
