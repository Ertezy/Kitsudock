// Видео фона, пока человек в игре. Ролик на паузе процессор не тратит, но
// держит загруженный файл и кадры в видеопамяти — десятки мегабайт, которые
// нужны самой игре. Поэтому, если окно неактивно уже долго, ролик выгружается, а
// на его месте остаётся снимок того же кадра: окно может быть видно на втором
// мониторе, и подмены там быть не должно. Человек вернулся — ролик загружается
// снова и идёт с того же места.

/** Сколько окно должно быть неактивно. Короткое переключение окон выгрузки не стоит. */
export const PARK_AFTER_MS = 60_000;

type Video = Pick<
  HTMLVideoElement,
  "videoWidth" | "videoHeight" | "clientWidth" | "clientHeight" | "readyState" | "currentTime" | "src" | "load" | "removeAttribute" | "addEventListener" | "removeEventListener"
>;

/** Кадр есть, если загружены данные текущей позиции (`HAVE_CURRENT_DATA`). */
const HAS_FRAME = 2;

/**
 * Снимает кадр на `canvas` и отдаёт место, на котором ролик стоял; `null` — кадра
 * ещё нет, снимать и выгружать нечего. Снимок не крупнее, чем показан: иначе
 * кадр 4K сам занял бы половину сбережённого.
 */
export function freeze(video: Video, canvas: HTMLCanvasElement, pixelRatio = 1): number | null {
  const { videoWidth: w, videoHeight: h } = video;
  if (video.readyState < HAS_FRAME || w === 0 || h === 0) return null;
  const cover = Math.max(video.clientWidth / w, video.clientHeight / h) * pixelRatio;
  const scale = cover > 0 ? Math.min(1, cover) : 1;
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(video as CanvasImageSource, 0, 0, canvas.width, canvas.height);
  return video.currentTime;
}

/** Выгружает ролик: без `load()` браузер держал бы его дальше. */
export function unload(video: Video): void {
  video.removeAttribute("src");
  video.load();
}

/** Освобождает снимок: холст нулевого размера памяти не держит. */
export function forget(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Загружает ролик снова и ставит на прежнее место; `onReady` — нужный кадр уже
 * на экране, снимок можно убрать. Файл пропал — `onReady` не придёт, и на экране
 * останется снимок. Возвращает отмену.
 */
export function restore(video: Video, src: string, time: number, onReady: () => void): () => void {
  const seek = () => {
    video.currentTime = time;
  };
  const done = () => {
    cancel();
    onReady();
  };
  const cancel = () => {
    video.removeEventListener("loadedmetadata", seek);
    video.removeEventListener("seeked", done);
  };
  video.addEventListener("loadedmetadata", seek);
  video.addEventListener("seeked", done);
  video.src = src;
  return cancel;
}
