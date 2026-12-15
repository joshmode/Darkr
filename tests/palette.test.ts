import { describe, expect, it } from "vitest";
import { MAX_PALETTE_ENTRIES, Palette } from "../src/content/palette";
import { buildThemeTokens } from "../src/shared/theme";
import { DEFAULT_THEME_CONFIG } from "../src/shared/types";

describe("Palette cap (R-16)", () => {
  it("stops growing past the cap and falls back to the theme's own colours", () => {
    const palette = new Palette();
    const tokens = buildThemeTokens(DEFAULT_THEME_CONFIG)!;
    palette.setTokens(tokens);
    for (let step = 0; step < MAX_PALETTE_ENTRIES + 500; step += 1) {
      palette.surface({ r: step % 256, g: Math.floor(step / 256), b: 40, a: 1 });
    }
    expect(palette.size).toBeLessThanOrEqual(MAX_PALETTE_ENTRIES + 1);
    const late = palette.surface({ r: 255, g: 250, b: 99, a: 1 });
    expect(late.overflow).toBe(true);
    expect(late.color).toEqual(tokens.background);
  });
});
