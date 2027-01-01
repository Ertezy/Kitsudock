import { useEffect, useRef, useState, type FormEvent } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { api } from "../../lib/api";
import { useDailies } from "../../lib/dailies";
import { energyAt, energyOf, fullAt, isFull, saveEnergy, type Energy } from "../../lib/energy";
import { tintOf } from "../../lib/gradient";
import { digits } from "../../lib/savings";
import { timeLeft } from "../../lib/time";
import { useLang, useT } from "../../i18n";
import { errorText } from "../../i18n/errors";
import type { GameView } from "../../types";

interface Props {
  games: GameView[];
  nowSec: number;
}

/** Энергия игр (`lib/energy.ts`): сколько сейчас и когда заполнится. Щелчок по
 *  игре открывает под строкой форму, где её вписывают. */
export default function EnergyRow({ games, nowSec }: Props) {
  const lang = useLang();
  const t = useT();
  const { energy } = useDailies();
  const [editing, setEditing] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const list = games.flatMap((game) => {
    const rules = energyOf(game.contentId);
    return rules ? [{ game, rules, saved: energy[game.id] as Energy | undefined }] : [];
  });
  if (list.length === 0) return null;

  const filling = list.flatMap(({ rules, saved }) => (saved && !isFull(saved, rules.rate, nowSec) ? [fullAt(saved, rules.rate)] : []));
  const edited = list.find((i) => i.game.id === editing);
  // Форма закрылась — фокус возвращается на игру, у которой её открыли.
  const close = () => {
    if (editing !== null) box.current?.querySelector<HTMLElement>(`[data-energy="${CSS.escape(editing)}"]`)?.focus();
    setEditing(null);
  };

  return (
    <div className="weekly" ref={box}>
      <div className="energy-list">
        {list.map(({ game, rules, saved }) => {
          const full = saved !== undefined && isFull(saved, rules.rate, nowSec);
          const state = !saved ? t.panel.energyUnset : full ? t.panel.energyFull : t.panel.energyFullIn(timeLeft(fullAt(saved, rules.rate), nowSec, lang));
          return (
            <button
              key={game.id}
              type="button"
              className={full ? "energy is-full" : "energy"}
              data-energy={game.id}
              aria-expanded={editing === game.id}
              aria-label={`${game.title}: ${saved ? `${energyAt(saved, rules.rate, nowSec)}/${saved.cap}, ` : ""}${state}`}
              title={`${game.title}: ${state}`}
              onClick={() => setEditing(editing === game.id ? null : game.id)}
            >
              {game.iconPath ? (
                <img className="energy-icon" src={convertFileSrc(game.iconPath)} alt="" />
              ) : (
                <span className="energy-icon soon-letter" style={{ background: tintOf(game.title) }} aria-hidden="true">
                  {game.title.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span>{saved ? `${energyAt(saved, rules.rate, nowSec)}/${saved.cap}` : "—"}</span>
            </button>
          );
        })}
      </div>
      {edited && <EnergyForm key={edited.game.id} {...edited} onClose={close} />}
      <div className="dailies-reset">
        {filling.length > 0 ? t.panel.energyNext(timeLeft(Math.min(...filling), nowSec, lang)) : t.panel.energy}
      </div>
    </div>
  );
}

interface FormProps {
  game: GameView;
  rules: { rate: number; cap: number };
  saved: Energy | undefined;
  onClose: () => void;
}

function EnergyForm({ game, rules, saved, onClose }: FormProps) {
  const t = useT();
  const nowSec = () => Math.floor(Date.now() / 1000);
  const [value, setValue] = useState(() => (saved ? String(energyAt(saved, rules.rate, nowSec())) : ""));
  const [cap, setCap] = useState(() => String(saved?.cap ?? rules.cap));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.select(), []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      // Пустое поле — забыть: вписывать ноль, чтобы убрать счётчик, никто не догадается.
      const text = digits(value);
      await saveEnergy(game.id, text === "" ? null : { value: Number(text), cap: Number(digits(cap)) || rules.cap, at: nowSec() }, api.setEnergy);
      onClose();
    } catch (err) {
      setError(errorText(t, err));
      setBusy(false);
    }
  };

  const field = (label: string, text: string, set: (v: string) => void, ref?: typeof first) => (
    <input
      className="energy-input"
      ref={ref}
      inputMode="numeric"
      autoComplete="off"
      aria-label={`${game.title}: ${label}`}
      placeholder={label}
      value={text}
      // Иероглифический ввод не трогаем, пока он не кончился (как в `SavingForm`).
      onChange={(e) => set((e.nativeEvent as InputEvent).isComposing ? e.target.value : digits(e.target.value))}
      onCompositionEnd={(e) => set(digits(e.currentTarget.value))}
    />
  );

  return (
    <form
      className="energy-form"
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => {
        // Цифры и стрелки главного экрана выбирают игру — в поле они просто цифры.
        e.stopPropagation();
        if (e.key === "Escape" && !e.nativeEvent.isComposing) onClose();
      }}
    >
      {field(t.panel.energyNow, value, setValue, first)}
      <span aria-hidden="true">/</span>
      {field(t.panel.energyCap, cap, setCap)}
      <button type="submit" className="link-button" disabled={busy}>
        {t.calendar.saving.save}
      </button>
      {error && <div className="energy-error">{error}</div>}
    </form>
  );
}
