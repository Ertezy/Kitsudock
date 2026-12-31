import { describe, expect, it } from "vitest";
import { asTheme, colorsOf, DEFAULT_THEME, isHex, PRESETS, SWATCHES, tokensFor, windowMode } from "./theme";

describe("тема из конфига", () => {
  it("незнакомое — тёмная тема без своих цветов", () => {
    for (const raw of [null, 7, "light", {}, { mode: "neon" }]) expect(asTheme(raw)).toEqual(DEFAULT_THEME);
  });

  it("код не цвета выбрасывается, остальное приводится к строчным", () => {
    expect(asTheme({ mode: "light", colors: { accent: "#6AA8FF", bg: "red", text: "#12345", panel: 5 } })).toEqual({
      mode: "light",
      colors: { accent: "#6aa8ff" },
    });
  });

  it("код цвета — только #rrggbb", () => {
    expect(["#a1b2c3", "#FFFFFF"].every(isHex)).toBe(true);
    expect(["a1b2c3", "#fff", "#gggggg", "#a1b2c3 "].some(isHex)).toBe(false);
  });
});

describe("заголовок окна", () => {
  it("следует фону, а без своего фона — выбранной теме", () => {
    for (const mode of ["dark", "light", "system"] as const) {
      expect(windowMode({ mode, colors: { accent: "#ffffff" } })).toBe(mode);
      // Те же цвета и ответы, что в тесте Rust (`config.rs`).
      for (const bg of ["#f4eef6", "#ffffff", "#e4d9eb", "#ffd166"]) expect(windowMode({ mode, colors: { bg } }), bg).toBe("light");
      for (const bg of ["#0f0a12", "#1b1f2a", "#f56b76", "#6aa8ff"]) expect(windowMode({ mode, colors: { bg } }), bg).toBe("dark");
    }
  });
});

describe("цвета темы", () => {
  it("свой цвет поверх готовой темы, остальные — из неё", () => {
    expect(colorsOf({ mode: "light", colors: { accent: "#6aa8ff" } })).toEqual({ ...PRESETS.light, accent: "#6aa8ff" });
  });

  it("свой фон приносит цвета под свою яркость: на светлом — тёмный текст, и наоборот", () => {
    expect(colorsOf({ mode: "dark", colors: { bg: "#e4d9eb" } })).toEqual({ ...PRESETS.light, bg: "#e4d9eb" });
    expect(colorsOf({ mode: "light", colors: { bg: "#1b1f2a" } })).toEqual({ ...PRESETS.dark, bg: "#1b1f2a" });
  });

  it("выбранный самим текст остаётся своим и на светлом фоне", () => {
    expect(colorsOf({ mode: "dark", colors: { bg: "#ffffff", text: "#123456" } }).text).toBe("#123456");
  });

  it("цвета текста на картинках тема не трогает", () => {
    const tokens = Object.keys(tokensFor(PRESETS.light));
    for (const name of ["--on-art", "--on-art-content", "--fallback-ink", "--shadow-text"]) expect(tokens).not.toContain(name);
  });

  it("тёмная тема даёт те же основные токены, что палитра в стилях", () => {
    const tokens = tokensFor(PRESETS.dark);
    expect(tokens["--bg"]).toBe("#0f0a12");
    expect(tokens["--ink-dim"]).toBe("rgba(247, 241, 249, 0.64)");
    expect(tokens["--glass"]).toBe("rgba(71, 58, 77, 0.55)");
    expect(tokens["--line"]).toBe("rgba(202, 181, 212, 0.16)");
  });

  it("надпись на кнопке PLAY тёмная на светлом акценте и белая на тёмном", () => {
    expect(tokensFor({ ...PRESETS.dark, accent: "#ffd166" })["--accent-ink"]).not.toBe("#ffffff");
    expect(tokensFor({ ...PRESETS.dark, accent: "#1b1f2a" })["--accent-ink"]).toBe("#ffffff");
  });

  it("надпись на кнопке PLAY читается на любом готовом цвете", () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const s = parseInt(hex.slice(i, i + 2), 16) / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const accent of SWATCHES) {
      const [hi, lo] = [lum(accent), lum(tokensFor({ ...PRESETS.dark, accent })["--accent-ink"])].sort((x, y) => y - x);
      expect((hi + 0.05) / (lo + 0.05), accent).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("подложки светлеют вместе с фоном: свой светлый фон в тёмной теме — светлые подложки", () => {
    expect(tokensFor({ ...PRESETS.dark, bg: "#ffffff" })["--plate"]).toBe("rgba(255, 255, 255, 0.66)");
  });
});
