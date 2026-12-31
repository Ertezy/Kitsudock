import { describe, expect, it } from "vitest";
import form from "../../.github/ISSUE_TEMPLATE/bug_report.yml?raw";
import { releaseUrl, reportUrl } from "./report";

describe("сообщение об ошибке", () => {
  it("открывает форму с версиями, и поля с такими именами в ней есть", () => {
    const url = new URL(reportUrl({ version: "0.1.9", windows: "Windows 11 26H2 (build 26300.10251)" }));
    expect(url.origin + url.pathname).toBe("https://github.com/Ertezy/Kitsudock/issues/new");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      template: "bug_report.yml",
      version: "0.1.9",
      windows: "Windows 11 26H2 (build 26300.10251)",
    });
    for (const id of ["version", "windows"]) expect(form).toContain(`id: ${id}`);
  });

  it("описание версии — по её тегу", () => {
    expect(releaseUrl("0.1.9")).toBe("https://github.com/Ertezy/Kitsudock/releases/tag/v0.1.9");
  });

  it("без версий форма всё равно открывается", () => {
    for (const about of [null, { version: "", windows: "" }]) {
      expect([...new URL(reportUrl(about)).searchParams.keys()]).toEqual(["template"]);
    }
  });
});
