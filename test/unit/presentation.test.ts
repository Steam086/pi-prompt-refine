import { matchesKey, parseKey } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { formatCount, resultHeading, sanitizeTerminalText } from "../../src/presentation.js";

describe("presentation helpers", () => {
  it("normalizes display-only CRLF and tabs without permitting cursor controls", () => {
    expect(sanitizeTerminalText("one\r\n\tcode\r\x1b[2J")).toBe("one\n    code\ufffd\ufffd[2J");
  });

  it("recognizes Control+backslash without Kitty keyboard protocol", () => {
    expect(parseKey("\x1c")).toBe("ctrl+\\");
    expect(matchesKey("\x1c", "ctrl+\\")).toBe(true);
  });

  it("formats grouped counts and uses Ready in completed result headings", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(16000)).toBe("16,000");
    expect(formatCount(100000)).toBe("100,000");
    const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
    const heading = resultHeading({
      state: { phase: "ready", requestId: 1 },
      contextLabel: "Draft only",
      openHint: "ctrl+\\",
      elapsedSeconds: 3,
    }, theme);
    expect(heading).toBe("✓ Ready · 3s");
  });
});
