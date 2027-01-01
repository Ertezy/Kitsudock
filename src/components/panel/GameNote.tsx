import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { MAX_NOTE, notesNow, saveNote, useNote } from "../../lib/notes";
import { useT } from "../../i18n";
import { errorText } from "../../i18n/errors";

interface Props {
  gameId: string;
  title: string;
}

/**
 * Заметка к игре в конце панели. Пусто — одна тихая строка; щелчок по ней или
 * по тексту открывает поле. Сохраняется сама, когда из поля уходят, — и если
 * оно пропало вместе с игрой или экраном, тоже. Esc возвращает, как было.
 */
export default function GameNote({ gameId, title }: Props) {
  const t = useT();
  const saved = useNote(gameId);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const editing = draft !== null;

  // Незаписанное к мигу, когда компонент исчезает.
  const pending = useRef<string | null>(null);
  pending.current = draft;
  useEffect(
    () => () => {
      if (pending.current !== null) void saveNote(gameId, pending.current, api.setNote).catch(() => {});
    },
    [gameId],
  );

  useEffect(() => {
    const el = field.current;
    if (!editing || !el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);

  // Поле растёт вместе с текстом: своей прокрутки внутри прокрутки панели нет.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [draft]);

  const finish = async (refocus: boolean) => {
    if (draft === null) return;
    try {
      await saveNote(gameId, draft, api.setNote);
      setError("");
      setDraft(null);
      if (refocus) requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
    } catch (e) {
      setError(errorText(t, e));
    }
  };

  if (!editing) {
    return (
      <section className="panel-section game-note">
        <button
          ref={opener}
          type="button"
          className={saved ? "note-text" : "note-add"}
          aria-label={saved ? `${t.panel.noteEdit}: ${saved}` : `${t.panel.noteAdd}: ${title}`}
          title={saved ? t.panel.noteEdit : undefined}
          onClick={() => setDraft(notesNow()[gameId] ?? "")}
        >
          {saved || t.panel.noteAdd}
        </button>
      </section>
    );
  }
  return (
    <section className="panel-section game-note">
      <textarea
        ref={field}
        className="note-field"
        rows={2}
        maxLength={MAX_NOTE}
        aria-label={`${t.panel.noteAdd}: ${title}`}
        placeholder={t.panel.notePlaceholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void finish(false)}
        onKeyDown={(e) => {
          // Цифры, стрелки и Enter главного экрана выбирают и запускают игру — в
          // заметке это просто текст.
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            setError("");
            setDraft(null);
            requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
          } else if (e.key === "Enter" && e.ctrlKey) {
            e.preventDefault();
            void finish(true);
          }
        }}
      />
      {error && <div className="energy-error">{error}</div>}
    </section>
  );
}
