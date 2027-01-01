// Заметки к играм: что прокачать, на кого копить. Одно значение на всё
// приложение, читается из конфига до первой отрисовки (main.tsx).

import { useSyncExternalStore } from "react";

/** Столько же хранит Rust (`config::MAX_NOTE`). */
export const MAX_NOTE = 2000;

export type Notes = Readonly<Record<string, string>>;

/** Ответ моста: чужое пропускается поштучно, страница из-за него не падает. */
export function asNotes(raw: unknown): Notes {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === "string"));
}

let current: Notes = {};
const listeners = new Set<() => void>();

export function setNotesAll(next: Notes): void {
  current = next;
  for (const l of listeners) l();
}

export function notesNow(): Notes {
  return current;
}

export function useNote(gameId: string): string {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current[gameId] ?? "",
  );
}

/** Записывает заметку; пустая — убирает. На экране — только после записи:
 *  ошибку показывает поле, и набранное в нём остаётся. */
export async function saveNote(gameId: string, text: string, save: (gameId: string, text: string) => Promise<void>): Promise<void> {
  const clean = text.trim() === "" ? "" : text.trimEnd();
  if (clean === (current[gameId] ?? "")) return;
  await save(gameId, clean);
  const { [gameId]: _old, ...rest } = current;
  setNotesAll(clean === "" ? rest : { ...rest, [gameId]: clean });
}
