import { afterEach, describe, expect, it } from "vitest";
import { currentLocale, isLocale, LOCALES, setLocale, t } from "../../src/i18n/index.js";
import { resultHeading } from "../../src/presentation.js";

afterEach(() => setLocale("en"));

describe("TUI copy localization", () => {
  it("keeps English by default and interpolates placeholders", () => {
    expect(currentLocale()).toBe("en");
    expect(t("✓ Done · {time}", { time: "12s" })).toBe("✓ Done · 12s");
    expect(t("Not a key with {x}", { x: 1 })).toBe("Not a key with 1");
  });

  it("uses the Chinese catalog and falls back to English for unknown keys", () => {
    setLocale("zh-CN");
    expect(t("Result")).toBe("结果");
    expect(t("No such copy exists.")).toBe("No such copy exists.");
  });

  it("leaves an unfilled placeholder visible instead of dropping it", () => {
    setLocale("zh-CN");
    expect(t("Delete {label}?")).toBe("删除 {label}？");
  });

  it("renders a run heading in the active language", () => {
    const theme = { fg: (_color: string, value: string) => value, bold: (value: string) => value };
    const options = { state: { phase: "ready" as const, requestId: 1 }, contextLabel: "", openHint: "", elapsedSeconds: 12 };
    expect(resultHeading(options, theme, "◌")).toContain("Done");
    setLocale("zh-CN");
    expect(resultHeading(options, theme, "◌")).toContain("完成");
  });

  it("accepts only known locale ids", () => {
    expect(LOCALES).toContain("zh-CN");
    expect(isLocale("zh-CN")).toBe(true);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });
});
