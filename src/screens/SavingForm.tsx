import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { currencyAt, dailyReward, digits, forField, pityOf, saveSaving, type Saving } from "../lib/savings";
import { useT } from "../i18n";
import { errorText } from "../i18n/errors";
import type { GameView } from "../types";

interface Props {
  game: GameView;
  /** Валюты за одну крутку. */
  cost: number;
  saved: Saving | undefined;
  onDone: () => void;
}

/**
 * Накопленное на крутки в одной игре. Валюта подставляется уже с доходом за
 * прошедшие дни: человек сверяет её с игрой, а не вспоминает, что вписал.
 */
export default function SavingForm({ game, cost, saved, onDone }: Props) {
  const t = useT();
  const texts = t.calendar.saving;
  const nowSec = () => Math.floor(Date.now() / 1000);
  const [currency, setCurrency] = useState(() => (saved ? forField(currencyAt(saved, nowSec())) : ""));
  const [tickets, setTickets] = useState(() => (saved ? forField(saved.tickets) : ""));
  const [perDay, setPerDay] = useState(() => forField(saved ? saved.perDay : dailyReward(game.contentId)));
  const [pity, setPity] = useState(() => (saved?.pity ? forField(saved.pity) : ""));
  const guarantee = pityOf(game.contentId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => first.current?.select(), []);

  const put = async (saving: Saving | null) => {
    setBusy(true);
    setError("");
    try {
      await saveSaving(game.id, saving, api.setSaving);
      onDone();
    } catch (e) {
      setError(errorText(t, e));
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const number = (text: string) => Number(digits(text));
    void put({ currency: number(currency), tickets: number(tickets), perDay: number(perDay), pity: number(pity), at: nowSec() });
  };

  // Пока число набирается через иероглифический ввод, текст не трогаем: замена
  // значения посреди набора обрывает его. Лишнее уходит, когда набор кончился.
  const field = (label: string, value: string, set: (v: string) => void, ref?: typeof first) => (
    <label className="saving-field">
      <span>{label}</span>
      <input
        className="input"
        ref={ref}
        inputMode="numeric"
        autoComplete="off"
        placeholder="0"
        value={value}
        onChange={(e) => set((e.nativeEvent as InputEvent).isComposing ? e.target.value : digits(e.target.value))}
        onCompositionEnd={(e) => set(digits(e.currentTarget.value))}
      />
    </label>
  );

  return (
    <form className="saving" onSubmit={submit} aria-label={`${t.calendar.countPulls}: ${game.title}`}>
      {field(texts.currency, currency, setCurrency, first)}
      {field(texts.tickets, tickets, setTickets)}
      {field(texts.perDay, perDay, setPerDay)}
      {guarantee && field(texts.pity(guarantee.rank), pity, setPity)}
      <button type="submit" className="button accent" disabled={busy}>
        {texts.save}
      </button>
      {saved && (
        <button type="button" className="button" disabled={busy} onClick={() => void put(null)}>
          {texts.clear}
        </button>
      )}
      <p className="saving-hint">{error || `${texts.hint(cost)}${guarantee ? ` ${texts.pityHint(guarantee.pulls, guarantee.rank)}` : ""}`}</p>
    </form>
  );
}
