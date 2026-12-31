// Обратная связь: форма ошибки на GitHub и обсуждения. Открывается страница в
// браузере; сообщение публикует сам человек. Но всё, что стоит в адресе, GitHub
// получает сразу, ещё до отправки формы, — поэтому там только версии.

import type { About } from "../types";

const REPO = "https://github.com/Ertezy/Kitsudock";

/** Описание этой версии — «Что нового». */
export function releaseUrl(version: string): string {
  return `${REPO}/releases/tag/v${encodeURIComponent(version)}`;
}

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
