// Какие промокоды появились недавно. Когда код увидели впервые, помнит конфиг
// (`config::note_codes`), а новым он считается сутки — независимо от того,
// открывали ли за это время его игру.

import { useSyncExternalStore } from "react";
import type { Code, HubData } from "../types";
import { codeKey } from "./redeemed";

const DAY = 86400;

export type CodesSeen = Readonly<Record<string, number>>;

/** Ответ моста: чужое пропускается поштучно, страница из-за него не падает. */
export function asCodesSeen(raw: unknown): CodesSeen {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, number] => typeof e[1] === "number"));
}

export function isNewCode(seen: CodesSeen, code: Pick<Code, "gameId" | "code">, nowSec: number): boolean {
  const at = seen[codeKey(code)];
  return at !== undefined && nowSec - at < DAY && at <= nowSec;
}

let current: CodesSeen = {};
const listeners = new Set<() => void>();

export function setCodesSeen(next: CodesSeen): void {
  current = next;
  for (const l of listeners) l();
}

export function codesSeenNow(): CodesSeen {
  return current;
}

export function useCodesSeen(): CodesSeen {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/**
 * Запоминает коды, которых ещё не видели. Только из данных с сервера: файл из
 * комплекта на свежей установке старше живого, и всё, что вышло после него,
 * назвалось бы новым. Не записалось — спросим со следующими данными.
 */
export async function noteCodes(
  hub: HubData,
  nowSec: number,
  save: (keys: string[], now: number) => Promise<unknown>,
): Promise<void> {
  if (hub._source !== "remote" && hub._source !== "override") return;
  const keys = hub.codes.map(codeKey);
  if (keys.every((k) => k in current)) return;
  try {
    setCodesSeen(asCodesSeen(await save(keys, nowSec)));
  } catch {
    // Меток просто нет — остальное работает.
  }
}
