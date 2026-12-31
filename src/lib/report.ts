// Обратная связь: форма ошибки на GitHub и обсуждения. Само приложение ничего не
// отправляет — открывается страница в браузере, и человек видит, что в ней.

import type { About } from "../types";

const REPO = "https://github.com/Ertezy/Kitsudock";

/** Вопросы, идеи и отзывы. */
export const IDEAS_URL = `${REPO}/discussions`;

/**
 * Форма ошибки с уже заполненными версиями: искать их самому и просят чаще всего,
 * и забывают чаще всего. Имена полей — `id` из `.github/ISSUE_TEMPLATE/bug_report.yml`.
 * Больше ничего не подставляется: в тексте ошибки и пути журнала бывает имя
 * пользователя Windows. Версии неизвестны (`null`) — форма откроется пустой.
 */
export function reportUrl(about: Pick<About, "version" | "windows"> | null): string {
  const query = new URLSearchParams({ template: "bug_report.yml" });
  if (about?.version) query.set("version", about.version);
  if (about?.windows) query.set("windows", about.windows);
  return `${REPO}/issues/new?${query}`;
}
