import { describe, expect, it, vi } from "vitest";
import { forget, freeze, restore, unload } from "./videoPark";

function fakeVideo(over: Record<string, unknown> = {}) {
  const on = new Map<string, () => void>();
  const video = {
    videoWidth: 2560,
    videoHeight: 1440,
    clientWidth: 1280,
    clientHeight: 760,
    readyState: 4,
    currentTime: 7.5,
    src: "a.webm",
    load: vi.fn(),
    removeAttribute: vi.fn(),
    addEventListener: (name: string, f: () => void) => on.set(name, f),
    removeEventListener: (name: string) => on.delete(name),
    ...over,
  };
  return { video: video as unknown as HTMLVideoElement, fire: (name: string) => on.get(name)?.(), listening: () => on.size };
}

function fakeCanvas() {
  const drawImage = vi.fn();
  const canvas = { width: 300, height: 150, getContext: () => ({ drawImage }) } as unknown as HTMLCanvasElement;
  return { canvas, drawImage };
}

describe("видео фона, пока человек в игре", () => {
  it("снимок закрывает то же место, что ролик, и не крупнее показанного", () => {
    const { canvas, drawImage } = fakeCanvas();
    expect(freeze(fakeVideo().video, canvas)).toBe(7.5);
    // Ролик растянут по высоте (760 из 1440), лишнее обрезано по бокам.
    expect([canvas.width, canvas.height]).toEqual([1351, 760]);
    expect(drawImage).toHaveBeenCalledOnce();
  });

  it("мелкий ролик снимается в своём размере, а не раздувается", () => {
    const { canvas } = fakeCanvas();
    freeze(fakeVideo({ videoWidth: 640, videoHeight: 360 }).video, canvas, 2);
    expect([canvas.width, canvas.height]).toEqual([640, 360]);
  });

  it("кадра ещё нет — снимать нечего", () => {
    const { canvas, drawImage } = fakeCanvas();
    expect(freeze(fakeVideo({ readyState: 1 }).video, canvas)).toBeNull();
    expect(freeze(fakeVideo({ videoWidth: 0 }).video, canvas)).toBeNull();
    expect(drawImage).not.toHaveBeenCalled();
  });

  it("выгрузка убирает файл и просит браузер забыть его", () => {
    const { video } = fakeVideo();
    unload(video);
    expect(video.removeAttribute).toHaveBeenCalledWith("src");
    expect(video.load).toHaveBeenCalledOnce();
    const { canvas } = fakeCanvas();
    forget(canvas);
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it("ролик возвращается на прежнее место, и только потом уходит снимок", () => {
    const { video, fire, listening } = fakeVideo({ currentTime: 0 });
    const ready = vi.fn();
    restore(video, "b.webm", 7.5, ready);
    expect(video.src).toBe("b.webm");
    fire("loadedmetadata");
    expect(video.currentTime).toBe(7.5);
    expect(ready).not.toHaveBeenCalled();
    fire("seeked");
    expect(ready).toHaveBeenCalledOnce();
    expect(listening()).toBe(0);
  });

  it("передумали на полпути — снимок остаётся", () => {
    const { video, fire, listening } = fakeVideo();
    const ready = vi.fn();
    restore(video, "b.webm", 1, ready)();
    fire("seeked");
    expect(ready).not.toHaveBeenCalled();
    expect(listening()).toBe(0);
  });
});
