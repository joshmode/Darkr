import { describe, expect, it } from "vitest";
import {
  clearAllSiteAppearances,
  clearSiteAppearance,
  hostnamePreferenceKey,
  isDarkrExport,
  matchSiteRuleHost,
  normalizeHostname,
  normalizePreferences,
  normalizeThemeConfig,
  resolveAppearance,
  restoreDefaultValues,
  setDefaultAppearance,
  setMasterEnabled,
  setSitePolicy,
  setSiteNativeDarkOverride,
  setSiteAppearance,
  themeConfigsEqual,
} from "../src/shared/config";
import { DEFAULT_THEME_CONFIG, type ThemeConfig } from "../src/shared/types";

const warmConfig: ThemeConfig = {
  mode: "warm",
  darkBackground: 12,
  darkContrast: 75,
  sepiaIntensity: 40,
  grayscaleIntensity: 100,
  warmth: 55,
};

describe("domain matching", () => {
  it("normalizes case, whitespace, trailing dots, and www aliases", () => {
    expect(normalizeHostname(" WWW.Example.COM. ")).toBe("example.com");
    expect(hostnamePreferenceKey(new URL("https://docs.example.com/path"))).toBe(
      "docs.example.com",
    );
    expect(normalizeHostname("not a host")).toBe("");
  });

  it("keeps subdomains independent", () => {
    const preferences = setSiteAppearance(normalizePreferences(null), "example.com", warmConfig);
    expect(resolveAppearance(preferences, "example.com").source).toBe("site");
    expect(resolveAppearance(preferences, "docs.example.com").source).toBe("defaults");
    expect(resolveAppearance(preferences, "www.example.com").source).toBe("site");
  });
});

describe("configuration validation", () => {
  it("clamps numeric values and falls back for invalid fields", () => {
    expect(
      normalizeThemeConfig({
        mode: "sepia",
        darkBackground: 900,
        darkContrast: -20,
        sepiaIntensity: Number.NaN,
        grayscaleIntensity: 22.6,
        warmth: "70",
      }),
    ).toEqual({
      mode: "sepia",
      darkBackground: 100,
      darkContrast: 0,
      sepiaIntensity: DEFAULT_THEME_CONFIG.sepiaIntensity,
      grayscaleIntensity: 23,
      warmth: DEFAULT_THEME_CONFIG.warmth,
    });
  });

  it("rejects unknown modes and non-object storage", () => {
    expect(normalizeThemeConfig({ mode: "neon" }).mode).toBe(DEFAULT_THEME_CONFIG.mode);
    expect(normalizePreferences("broken")).toEqual({
      schemaVersion: 2,
      enabled: true,
      autoMode: "globals",
      overrideNativeDark: false,
      defaults: { ...DEFAULT_THEME_CONFIG },
      sites: {},
    });
  });

  it("drops invalid site keys and normalizes valid ones", () => {
    const preferences = normalizePreferences({
      enabled: false,
      defaults: { mode: "dark" },
      sites: {
        "WWW.Example.com": { mode: "sepia" },
        "bad host": { mode: "warm" },
        "docs.example.com": "not-an-object",
      },
    });
    expect(preferences.enabled).toBe(false);
    expect(preferences.defaults.mode).toBe("dark");
    expect(preferences.sites["example.com"]?.overrides?.mode).toBe("sepia");
    expect(preferences.sites["docs.example.com"]).toBeUndefined();
  });
});

describe("theme state transitions", () => {
  it("sets, resolves, clears, and restores site preferences", () => {
    let preferences = normalizePreferences(null);
    preferences = setSiteAppearance(preferences, "www.example.com", warmConfig);
    expect(resolveAppearance(preferences, "example.com").config).toEqual(warmConfig);
    preferences = clearSiteAppearance(preferences, "example.com");
    expect(resolveAppearance(preferences, "example.com").source).toBe("defaults");
  });

  it("updates master enable and default values", () => {
    let preferences = normalizePreferences(null);
    preferences = setMasterEnabled(preferences, false);
    expect(resolveAppearance(preferences, "example.com").enabled).toBe(false);
    preferences = setDefaultAppearance(preferences, { ...warmConfig, mode: "warm" });
    expect(preferences.defaults.mode).toBe("warm");
    preferences = restoreDefaultValues(preferences);
    expect(themeConfigsEqual(preferences.defaults, DEFAULT_THEME_CONFIG)).toBe(true);
  });

  it("clears all sites without changing defaults", () => {
    let preferences = setSiteAppearance(normalizePreferences(null), "a.test", warmConfig);
    preferences = setSiteAppearance(preferences, "b.test", { ...warmConfig, mode: "sepia" });
    preferences = clearAllSiteAppearances(preferences);
    expect(preferences.sites).toEqual({});
    expect(preferences.defaults).toEqual(DEFAULT_THEME_CONFIG);
  });
});

describe("migration from v1 when Original was the default (R-07)", () => {
  it("keeps sites that chose a real mode themed", () => {
    const stored = {
      schemaVersion: 1,
      enabled: true,
      defaults: { mode: "original", darkBackground: 12 },
      sites: {
        "news.example": { policy: "auto", overrides: { mode: "dark" } },
        "flat.example": { mode: "sepia" },
        "other.example": { policy: "auto", overrides: { warmth: 50 } },
        "never.example": { policy: "block", overrides: { mode: "dark" } },
        "orig.example": { policy: "auto", overrides: { mode: "original" } },
      },
    };
    const preferences = normalizePreferences(stored);
    expect(preferences.enabled).toBe(false);
    const on = (host: string) => resolveAppearance(preferences, host);
    expect(on("news.example")).toMatchObject({ enabled: true, config: { mode: "dark" } });
    expect(on("flat.example")).toMatchObject({ enabled: true, config: { mode: "sepia" } });
    expect(on("other.example").enabled).toBe(false);
    expect(on("never.example").enabled).toBe(false);
    expect(on("orig.example").enabled).toBe(false);
    expect(on("unlisted.example").enabled).toBe(false);
  });

  it("does not turn automatic sites into Always when the default was a real mode", () => {
    const preferences = normalizePreferences({
      schemaVersion: 1,
      defaults: { mode: "dark" },
      sites: { "a.example": { policy: "auto", overrides: { mode: "sepia" } } },
    });
    expect(preferences.sites["a.example"]?.policy).toBe("auto");
  });
});

describe("import guard (R-14)", () => {
  it("accepts exports and rejects other JSON", () => {
    expect(isDarkrExport(normalizePreferences({}))).toBe(true);
    expect(isDarkrExport({ schemaVersion: 1, sites: {} })).toBe(true);
    expect(isDarkrExport({ name: "package", version: "1.0.0" })).toBe(false);
    expect(isDarkrExport({ schemaVersion: 2 })).toBe(false);
    expect(isDarkrExport({ schemaVersion: 9, sites: {} })).toBe(false);
    expect(isDarkrExport([])).toBe(false);
    expect(isDarkrExport(null)).toBe(false);
  });

  it("turns Original in a v2 payload into off / Never instead of enabled-but-unthemed", () => {
    const preferences = normalizePreferences({
      schemaVersion: 2,
      defaults: { mode: "original" },
      sites: { "a.example": { policy: "auto", overrides: { mode: "original", warmth: 20 } } },
    });
    expect(preferences.enabled).toBe(false);
    expect(preferences.defaults.mode).toBe("dark");
    expect(preferences.sites["a.example"]).toEqual({ policy: "block", overrides: { warmth: 20 } });
  });
});

describe("inherited subdomain rules (R-19)", () => {
  const parent = normalizePreferences({
    schemaVersion: 2,
    sites: {
      "example.com": {
        policy: "allow",
        includeSubdomains: true,
        overrides: { mode: "sepia", warmth: 70 },
      },
    },
  });

  it("finds the host whose rule governs a subdomain", () => {
    expect(matchSiteRuleHost(parent, "docs.example.com")).toBe("example.com");
    expect(matchSiteRuleHost(parent, "example.com")).toBe("example.com");
    expect(matchSiteRuleHost(parent, "other.org")).toBeUndefined();
  });

  it("an exact rule for the subdomain keeps the inherited policy and overrides", () => {
    const next = setSiteNativeDarkOverride(parent, "docs.example.com", true);
    expect(next.sites["docs.example.com"]).toEqual({
      policy: "allow",
      overrides: { mode: "sepia", warmth: 70 },
      overrideNativeDark: true,
    });
    const flipped = setSitePolicy(parent, "docs.example.com", "block");
    expect(flipped.sites["docs.example.com"]?.policy).toBe("block");
    expect(flipped.sites["docs.example.com"]?.overrides).toEqual({ mode: "sepia", warmth: 70 });
  });

  it("choosing a site appearance does not turn an inherited Always into Automatic", () => {
    const next = setSiteAppearance(parent, "docs.example.com", {
      ...DEFAULT_THEME_CONFIG,
      mode: "dark",
    });
    expect(next.sites["docs.example.com"]?.policy).toBe("allow");
  });
});
