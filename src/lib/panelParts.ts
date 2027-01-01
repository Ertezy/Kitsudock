// Какие разделы панели человек убрал совсем. Свернуть раздел — другое
// (`collapse.ts`): свёрнутый остаётся на панели заголовком.

import { useSyncExternalStore } from "react";

/** Имена — как в Rust (`config::PanelPart`), порядок — как на панели. */
export const PANEL_PARTS = ["soon", "codes", "banners", "videos", "note"] as const;
export type PanelPart = (typeof PANEL_PARTS)[number];

/** Ответ моста: чужое пропускается поштучно, страница из-за него не падает. */
export function asHiddenParts(raw: unknown): PanelPart[] {
  return Array.isArray(raw) ? PANEL_PARTS.filter((p) => raw.includes(p)) : [];
}

let current: ReadonlySet<PanelPart> = new Set();
const listeners = new Set<() => void>();

export function setHiddenParts(parts: readonly PanelPart[]): void {
  current = new Set(parts);
  for (const l of listeners) l();
}

export function hiddenPartsNow(): ReadonlySet<PanelPart> {
  return current;
}

export function useHiddenParts(): ReadonlySet<PanelPart> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** Убрать раздел или вернуть. На экране — только после записи: ошибку
 *  показывают настройки. */
export async function hidePart(part: PanelPart, hidden: boolean, save: (part: PanelPart, hidden: boolean) => Promise<void>): Promise<void> {
  await save(part, hidden);
  setHiddenParts(PANEL_PARTS.filter((p) => (p === part ? hidden : current.has(p))));
}
