// The canonical tokens of docs/DESIGN.md §5.1, measured against the contrast table of §10,
// and the F3 names that now point at them (restyle spec R1).
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(import.meta.dir, "index.css"), "utf8");
const root = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));

function token(name: string): string {
  const match = root.match(new RegExp(`--${name}:\\s*([^;]+);`));
  if (!match) throw new Error(`--${name} is not defined in :root`);
  return match[1].trim();
}

function hex(name: string): string {
  const value = token(name);
  const alias = value.match(/^var\(--([a-z0-9-]+)\)$/);
  return alias ? hex(alias[1]) : value;
}

function luminance(color: string): number {
  const channels = [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: string, background: string): number {
  const [light, dark] = [luminance(hex(foreground)), luminance(hex(background))].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

describe("canonical tokens (DESIGN §5.1)", () => {
  test("hold the approved values", () => {
    expect([hex("bg"), hex("well"), hex("surface"), hex("raised")]).toEqual(["#121212", "#0a0a0a", "#171717", "#262626"]);
    expect([token("hairline"), token("input")]).toEqual(["oklch(1 0 0 / 10%)", "oklch(1 0 0 / 35%)"]);
    expect([hex("ink"), hex("muted-ink"), hex("faint"), hex("copper")]).toEqual(["#fafafa", "#a1a1a1", "#8e8e8e", "#d49a79"]);
    expect([
      hex("status-running"),
      hex("status-waiting"),
      hex("status-done"),
      hex("status-failed"),
      hex("status-idle"),
    ]).toEqual(["#22d3ee", "#d7af5f", "#78c69b", "#e8918f", "#737373"]);
  });

  test("meet the measured contrast of §10", () => {
    expect(contrast("ink", "surface")).toBeGreaterThanOrEqual(17);
    // The lightest surface is the hardest one for grey text.
    for (const text of ["muted-ink", "faint"]) expect(contrast(text, "raised")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("copper", "surface")).toBeGreaterThanOrEqual(7.4);
    expect(contrast("primary-foreground", "primary")).toBeGreaterThanOrEqual(7.4);
    for (const status of ["status-running", "status-waiting", "status-done", "status-failed"]) {
      expect(contrast(status, "surface")).toBeGreaterThanOrEqual(7.5);
    }
    // Idle is for dots and bars only, never text.
    expect(contrast("status-idle", "raised")).toBeGreaterThanOrEqual(3);
  });

  test.each(["bg", "surface", "raised"])("a field edge is visible on %s (WCAG 1.4.11)", (surface) => {
    const alpha = Number(token("input").match(/^oklch\(1 0 0 \/ (\d+)%\)$/)![1]) / 100;
    const channels = [1, 3, 5].map((start) => Number.parseInt(hex(surface).slice(start, start + 2), 16));
    const edge = `#${channels.map((c) => Math.round(255 * alpha + c * (1 - alpha)).toString(16).padStart(2, "0")).join("")}`;
    expect((luminance(edge) + 0.05) / (luminance(hex(surface)) + 0.05)).toBeGreaterThanOrEqual(3);
  });
});

test("no screen uses the colour name `danger`, which has no token and paints nothing", () => {
  const files = readdirSync(import.meta.dir, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".tsx") && /\b(text|bg|border)-danger\b/.test(readFileSync(join(import.meta.dir, name), "utf8")));
  expect(files).toEqual([]);
});

describe("the shadcn roles point at the canonical tokens", () => {
  test("failure, focus, primary and the surfaces", () => {
    expect(token("destructive")).toBe("var(--status-failed)");
    expect(token("ring")).toBe("var(--copper)");
    expect(token("primary")).toBe("var(--copper)");
    expect(token("background")).toBe("var(--bg)");
    expect(token("card")).toBe("var(--surface)");
    expect(token("accent")).toBe("var(--raised)");
  });
});

describe("the F3 aliases are gone (restyle R7)", () => {
  test.each(["status-queued", "status-succeeded", "status-cancelled", "spine"])("--%s", (name) => {
    expect(css).not.toContain(`--${name}:`);
    expect(css).not.toContain(`--color-${name}:`);
  });
});
