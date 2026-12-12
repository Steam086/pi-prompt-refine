import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { stripVTControlCharacters as strip } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { formatKeyHint } from "../../src/key-hints.js";
import { renderModelChoices, renderModelPicker, renderFramedModelPicker, type ModelChoice, type ModelPickerOptions } from "../../src/model-picker.js";
import { panelLayout } from "../../src/panel-layout.js";
import { workspaceHeight } from "../../src/workspace-overlay.js";
import { getThemeByName } from "../support/pi-theme.js";

const items: ModelChoice[] = Array.from({ length: 30 }, (_, i) => ({
  provider: i < 15 ? "provider-a" : "provider-b",
  value: `${i < 15 ? "provider-a" : "provider-b"}/model-identifier-${i}`,
  label: `模型 Model ${i}`,
  thinkingCapable: i !== 13,
  current: i === 12,
}));
const picker = (overrides: Partial<ModelPickerOptions> = {}): ModelPickerOptions => ({
  items, selectedKey: items[13]!.value, query: "", title: "Optimizer model",
  subtitle: "Optimizer only · Main session unchanged", thinkingKeys: "Shift+Tab",
  thinkingStatus: "Thinking level: high · Last used for this model", run: false, ...overrides,
});

describe.each(["dark", "light"])("model picker layout (%s)", (name) => {
  const theme = getThemeByName(name)!;

  it("keeps the bounded Settings shell and essential actions through resize, search and empty results", () => {
    const options = picker({ fromSettings: true, query: "中文😀\x1b[2J" });
    const sizes = [[80, 24], [100, 30], [120, 36], [160, 45], [200, 50], [40, 12], [32, 9], [20, 8], [7, 5], [1, 1], [120, 36]] as const;
    for (const [width, rows] of sizes) {
      const lines = renderFramedModelPicker(options, width, rows, theme);
      const output = lines.join("\n");
      expect(lines.map(visibleWidth)).toEqual(Array<number>(workspaceHeight(rows)).fill(width));
      expect(output).not.toContain("\x1b[2J");
      if (width >= 32) {
        expect(strip(lines[0]!)).toMatch(/^╭─+╮$/);
        expect(strip(lines.at(-1)!)).toMatch(/^╰─+╯$/);
        expect(output).toContain(theme.fg("text", "中文😀�[2J"));
        expect(output).toContain(formatKeyHint(["Esc", "Cancel"], theme));
        expect(output).toContain(formatKeyHint([width <= 40 ? "↵" : "Enter", width <= 40 ? "Save" : "Save default"], theme));
        expect(strip(output)).toMatch(/› 模型 Model 13/);
      }
      if (width >= 80) {
        expect(output).toContain(theme.bg("selectedBg", theme.fg("text", theme.bold(" Settings "))));
        expect(output).toContain(formatKeyHint(["Shift+Tab", "Change"], theme));
        expect(output).not.toMatch(/quota|charges/);
        expect(output).toContain(items[13]!.value);
      }
    }
    const empty = renderFramedModelPicker({ ...options, items: [] }, 32, 9, theme).join("\n");
    expect(empty).toContain(theme.fg("muted", "No matching models"));
    expect(empty).toContain(formatKeyHint(["Esc", "Cancel"], theme));
    expect(empty).not.toContain("Enter Save");
  });

  it.each(["draft", "settings", "default", "run"])("keeps the effect and thinking control visible at 48 columns in %s", mode => {
    const options = picker({ selectedKey: items[12]!.value, run: mode === "run", forDraft: mode === "draft", fromSettings: mode === "settings" });
    const output = strip(renderFramedModelPicker(options, 48, 18, theme, "dock").join("\n"));
    expect(output).toContain(mode === "draft" ? "Enter Select" : mode === "run" ? "Enter Run" : "Enter Save default");
    expect(output).toMatch(/Thinking: high +Shift\+Tab Change/);
    expect(output.includes("charges")).toBe(mode === "run");
    expect(output).toContain("Esc");
  });

  it("keeps duplicate display names identifiable when the picker is short", () => {
    const twins = items.slice(0, 2).map((item, i) => ({ ...item, provider: "provider-" + i, value: "provider-" + i + "/model", label: "Writer" }));
    for (const item of twins) {
      const frame = renderFramedModelPicker(picker({ fromSettings: true, items: twins, selectedKey: item.value }), 80, 11, theme);
      const output = strip(frame.join("\n"));
      expect(output).toContain("› Writer");
      expect(output).toContain(item.value);
      expect(output).not.toMatch(/quota|charges/);
    }
  });

  it("uses one row per model and separate provider headers, focus and model state", () => {
    const choices: ModelChoice[] = [items[12]!, { ...items[13]!, usedInTask: true, runStatus: "Running" }, items[15]!];
    const lines = renderModelChoices(choices, choices[1]!.value, 80, 8, theme);
    expect(lines.map((line) => strip(line).trimEnd())).toEqual([
      "provider-a", "  模型 Model 12 · Current", "› 模型 Model 13 · This task · Running · No thinking", "provider-b", "  模型 Model 15",
    ]);
    expect(lines.filter((line) => line.includes(theme.getBgAnsi("selectedBg")))).toEqual([lines[2]]);
    expect(lines[2]).toContain(theme.fg("accent", "› ") + theme.fg("text", theme.bold("模型 Model 13")));
    expect(lines[2]).toContain(theme.fg("muted", " · This task · Running · No thinking"));
    expect(visibleWidth(lines[2]!)).toBe(80);
  });

  it("uses the internal list viewport rather than an entry count cap", () => {
    const options = picker({ run: true });
    for (const rows of [8, 12, 24, 40, 80, 12]) for (const width of [1, 12, 20, 40, 100, 180]) {
      const lines = renderModelPicker(options, width, rows, theme);
      expect(lines).toHaveLength(panelLayout(width, rows).height);
      expect(lines.every((line) => visibleWidth(line) <= Math.min(width, 100))).toBe(true);
      if (width >= 40 && rows >= 12) expect(strip(lines.join("\n"))).toContain("› 模型 Model 13");
      if (width >= 100 && rows >= 40) {
        expect(lines.filter((line) => line.includes("模型 Model")).length).toBeGreaterThan(10);
        expect(lines.filter((line) => line.includes("model-identifier"))).toHaveLength(1);
        expect(lines.join("\n")).toContain("14/30 · More models");
      }
    }
    for (const height of [0, 1, 2, 3, 4, 10, 20]) for (const width of [1, 2, 12, 30, 80]) {
      const choices = renderModelChoices(items, items[12]!.value, width, height, theme);
      expect(choices.length).toBeLessThanOrEqual(height);
      expect(choices.every((line) => visibleWidth(line) <= width)).toBe(true);
      if (height) expect(choices.filter((line) => line.includes(theme.getBgAnsi("selectedBg")))).toHaveLength(1);
    }
  });

  it("emphasizes only the thinking level and discloses unavailable thinking", () => {
    const bold = vi.spyOn(theme, "bold").mockImplementation((text) => `\x1b[1m${text}\x1b[22m`);
    try {
      const options = picker();
      const render = () => renderFramedModelPicker(options, 100, 30, theme).join("\n");
      const level = theme.fg("text", theme.bold("high"));
      expect(render()).toContain(theme.fg("muted", "Thinking: ") + level + theme.fg("muted", " · Last used for this model"));
      options.fromSettings = true;
      expect(render()).toContain(theme.fg("muted", "Thinking: ") + level);
      options.thinkingStatus = "Thinking level: not supported by this model";
      options.thinkingKeys = "";
      expect(render()).toContain(theme.fg("muted", "Thinking: not supported by this model"));
      expect(render()).not.toContain("Shift+Tab");
    } finally { bold.mockRestore(); }
  });

  it("wraps and pages only the focused model ID and sanitizes external text", () => {
    const unsafe = "\x1b[31m";
    const item = { provider: `provider${unsafe}`, value: `provider�[31m/${"长模型😀abcdef".repeat(28)}-end`,
      label: `Model 中文😀${unsafe}`, thinkingCapable: true };
    const position = { listStart: 0, detailPage: 0 };
    const options = picker({ items: [item, items[0]!], selectedKey: item.value, position });
    const { innerWidth } = panelLayout(44, 40);
    const wrapped = wrapTextWithAnsi(item.value, innerWidth);
    expect(wrapped.join("")).toBe(item.value);
    const output = renderModelPicker(options, 44, 40, theme).join("\n");
    expect(output).toContain(theme.fg("muted", "provider�[31m"));
    expect(output).toContain(theme.fg("text", theme.bold("Model 中文😀�[31m")));
    expect(output).not.toContain(unsafe);
    expect(output).not.toContain(items[0]!.value);
    expect(output).toContain(wrapped[0]);
    expect(strip(output)).toMatch(/PgUp\/PgDn · 1\/\d+/);
    position.detailPage = 100; // A resize or scroll request past the end clamps.
    const end = strip(renderModelPicker(options, 44, 40, theme).join("\n"));
    expect(end).toContain(wrapped.at(-1));
    expect(end).toContain(`PgUp/PgDn · ${position.detailPage + 1}/${position.detailPage + 1}`);
  });
});
