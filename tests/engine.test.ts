import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildThemeTokens } from "../src/shared/theme";
import { ThemeEngine } from "../src/content/theme-engine";
import { parseCssColor } from "../src/shared/color";
import { DEFAULT_THEME_CONFIG, type ThemeConfig } from "../src/shared/types";

/** Palette tokens an element carries in its `data-darkr` attribute. */
const tokensOf = (element: Element): string[] =>
  (element.getAttribute("data-darkr") ?? "").split(" ").filter(Boolean);
const hasRole = (element: Element, role: string): boolean =>
  tokensOf(element).some((token) => new RegExp(`^${role}\\d+$`).test(token));
const withRole = (role: string): Element[] =>
  [...document.querySelectorAll("[data-darkr]")].filter(
    (element) => element !== document.documentElement && hasRole(element, role),
  );

function config(overrides: Partial<ThemeConfig> = {}): ThemeConfig {
  return { ...DEFAULT_THEME_CONFIG, ...overrides };
}

function loadFixture(name: string): void {
  const fixture = fixtures[name] ?? "";
  const parsed = new DOMParser().parseFromString(fixture, "text/html");
  const style = parsed.documentElement.getAttribute("style");
  if (style) {
    document.documentElement.setAttribute("style", style);
  }
  document.head.innerHTML = parsed.head.innerHTML;
  document.body.innerHTML = parsed.body.innerHTML;
}

const fixtures: Record<string, string> = {
  article: `
    <html style="background:#ffffff;color:#202124">
    <head><style>body{background:#fff;color:#222}.card{background:#f4f6f8;border:1px solid #ddd}.accent{background:#e7f1ff;color:#123;border:1px solid #b7d5ff}a{color:#0756c9}</style></head>
    <body><header style="background:#f7f7f8;border-bottom:1px solid #ddd"><h1>Fixture</h1></header>
    <main><p id="text">Readable text</p><a id="link" href="#x">Link</a>
    <div class="card" id="card"><p>Panel text</p><button id="button">Button</button></div>
    <div class="accent" id="accent">Accent</div>
    <input id="input" value="Hello"><pre id="pre"><code>const a = 1;</code></pre>
    <div id="dynamic"></div><div id="shadow-host"></div></main></body></html>`,
  dark: `
    <html style="color-scheme:dark;background:#121416;color:#f1efe8">
    <head><style>body{background:#121416;color:#f1efe8}</style></head>
    <body><main><h1 id="heading">Dark page</h1><a id="link">Link</a></main></body></html>`,
};

describe("ThemeEngine", () => {
  let engine: ThemeEngine;

  beforeEach(() => {
    document.documentElement.innerHTML = "";
    engine = new ThemeEngine(document, window);
  });

  afterEach(() => {
    engine.destroy();
    vi.restoreAllMocks();
  });

  it("applies semantic styling and exposes readable computed text", () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark", darkBackground: 20 }));
    engine.flush();
    expect(document.documentElement.hasAttribute("data-darkr")).toBe(true);
    expect(document.documentElement.getAttribute("data-darkr") === "semantic").toBe(true);
    const text = getComputedStyle(document.getElementById("text")!);
    expect(text.color).not.toBe("rgb(34, 34, 34)");
    expect(hasRole(document.getElementById("text")!, "t")).toBe(true);
    expect(hasRole(document.getElementById("card")!, "s")).toBe(true);
  });

  it("is idempotent and removes every injected attribute and style", () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark" }));
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    expect(document.querySelectorAll("style#darkr-theme-styles")).toHaveLength(1);
    expect(withRole("s").length).toBeGreaterThan(0);
    engine.clear();
    engine.clear();
    expect(document.querySelector("#darkr-theme-styles")).toBeNull();
    expect(withRole("s").length).toBe(0);
    expect(withRole("t").length).toBe(0);
    expect(withRole("ba").length + withRole("bt").length).toBe(0);
    expect(withRole("s").length).toBe(0);
    expect(document.documentElement.hasAttribute("data-darkr")).toBe(false);
  });

  it("supports live theme changes without layering styles", () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark", darkBackground: 10 }));
    engine.apply(config({ mode: "sepia", sepiaIntensity: 80 }));
    engine.flush();
    expect(document.querySelectorAll("style#darkr-theme-styles")).toHaveLength(1);
    expect(document.querySelector("#darkr-theme-styles")?.textContent).toContain("--darkr-bg:");
    expect(document.documentElement.style.getPropertyValue("--darkr-bg")).toBe("");
    expect(hasRole(document.getElementById("card")!, "s")).toBe(true);
  });

  it("remaps host inline edits without losing the author background", () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    const card = document.getElementById("card") as HTMLElement;
    card.style.backgroundColor = "#112233";
    engine.apply(config({ mode: "sepia" }));
    engine.flush();
    expect(card.style.backgroundColor).toBe("rgb(17, 34, 51)");
    expect(hasRole(card, "s")).toBe(true);
    expect(engine.paletteValue(card, "s") ?? "").not.toBe("");
  });

  it("detects host inline edits made after observation", async () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    const card = document.getElementById("card") as HTMLElement;
    card.style.backgroundColor = "#112233";
    await new Promise((resolve) => setTimeout(resolve, 70));
    engine.flush();
    expect(hasRole(card, "s")).toBe(true);
    expect(engine.paletteValue(card, "s") ?? "").not.toBe("");
    expect(card.getAttribute("data-darkr-ignore")).toBeNull();
  });

  it("cleans semantic attributes in grayscale mode and only uses the filter", () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    engine.apply(config({ mode: "grayscale", grayscaleIntensity: 100 }));
    engine.flush();
    expect(document.documentElement.getAttribute("data-darkr") === "grayscale").toBe(true);
    expect(document.documentElement.getAttribute("data-darkr") === "semantic").toBe(false);
    expect(withRole("s")).toHaveLength(0);
    expect(document.querySelector("#darkr-theme-styles")?.textContent).toContain("grayscale");
  });

  it("leaves an existing dark page alone but allows grayscale", () => {
    loadFixture("dark");
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    expect(document.documentElement.hasAttribute("data-darkr")).toBe(false);
    expect(engine.status.nativeDark).toBe(true);
    engine.apply(config({ mode: "grayscale", grayscaleIntensity: 100 }));
    expect(document.documentElement.getAttribute("data-darkr") === "grayscale").toBe(true);
  });

  it("themes elements inserted after initial load in a batched pass", async () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    const dynamic = document.getElementById("dynamic")!;
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = "<p id='new-text'>New text</p><a id='new-link'>New link</a>";
    dynamic.append(card);
    await new Promise((resolve) => setTimeout(resolve, 70));
    engine.flush();
    expect(hasRole(document.getElementById("new-text")!, "t")).toBe(true);
    expect(hasRole(card, "s")).toBe(true);
  });

  it("restyles direct-text replacements inside themed elements", async () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    const text = document.getElementById("text")!;
    text.textContent = "Changed text";
    await new Promise((resolve) => setTimeout(resolve, 70));
    engine.flush();
    expect(hasRole(text, "t")).toBe(true);
  });

  it("adds a shadow style and removes it on clear", () => {
    loadFixture("article");
    const host = document.getElementById("shadow-host")!;
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<div id='shadow-panel' style='background:#fff;color:#222'>Shadow</div>";
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    expect(shadow.querySelector("[data-darkr-shadow-style]")).not.toBeNull();
    expect(host.hasAttribute("data-darkr-shadow")).toBe(true);
    engine.clear();
    expect(shadow.querySelector("[data-darkr-shadow-style]")).toBeNull();
    expect(host.hasAttribute("data-darkr-shadow")).toBe(false);
  });

  it("uses the active palette for CSS variables", () => {
    loadFixture("article");
    engine.apply(config({ mode: "warm", warmth: 60 }));
    engine.flush();
    const tokens = buildThemeTokens(config({ mode: "warm", warmth: 60 }));
    expect(tokens).not.toBeNull();
    if (!tokens) return;
    const sheet = document.querySelector("#darkr-theme-styles")?.textContent ?? "";
    expect(sheet).toContain("--darkr-scheme: light;");
    expect(parseCssColor(sheet.match(/--darkr-bg: ([^;]+);/)?.[1] ?? "")).not.toBeNull();
  });

  it("does nothing in Original mode", () => {
    loadFixture("article");
    engine.apply(config({ mode: "original" }));
    expect(document.documentElement.hasAttribute("data-darkr")).toBe(false);
    expect(document.getElementById("darkr-theme-styles")).toBeNull();
  });

  it("does not rewrite images or SVG", () => {
    loadFixture("article");
    const image = document.createElement("img");
    image.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E";
    document.getElementById("dynamic")!.append(image);
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    expect(hasRole(image, "s")).toBe(false);
    expect(hasRole(image, "t")).toBe(false);
  });

  it("does not apply inline text colors inside code editors", () => {
    loadFixture("article");
    const editor = document.createElement("div");
    editor.className = "monaco-editor";
    editor.innerHTML = "<span id='token'>const value = 1;</span>";
    document.getElementById("dynamic")!.append(editor);
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    expect(hasRole(document.getElementById("token")!, "t")).toBe(false);
  });

  it("resumes after BFCache suspension", () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    engine.suspend();
    expect(document.querySelector("#darkr-theme-styles")).not.toBeNull();
    engine.resume();
    engine.flush();
    expect(document.documentElement.getAttribute("data-darkr") === "semantic").toBe(true);
    expect(document.querySelector("#darkr-theme-styles")).not.toBeNull();
  });

  it("watches the page again after a BFCache restore", async () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    engine.suspend();
    engine.resume();
    engine.flush();
    // New content after the restore is still themed...
    const added = document.createElement("div");
    added.id = "late";
    added.setAttribute("style", "background:#ffffff");
    added.textContent = "Arrived after restore";
    document.body.append(added);
    await new Promise((resolve) => setTimeout(resolve, 0));
    engine.flush();
    expect(hasRole(added, "s")).toBe(true);
    // ...and page code removing the style sheet is still healed.
    document.querySelector("#darkr-theme-styles")?.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector("#darkr-theme-styles")).not.toBeNull();
  });

  it("re-reads cloned content instead of trusting the marks it was copied with", async () => {
    document.head.innerHTML =
      "<style>body{background:#f4f4f4;color:#111}.card{background:#fff}.muted{color:#666}</style>";
    document.body.innerHTML =
      '<div class="card"><p id="para">Primary</p><p id="muted" class="muted">Muted</p></div>';
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    const clone = document.querySelector(".card")!.cloneNode(true) as Element;
    for (const element of clone.querySelectorAll("[id]")) {
      element.id = `late-${element.id}`;
    }
    document.body.append(clone);
    await new Promise((resolve) => setTimeout(resolve, 0));
    engine.flush();
    for (const id of ["para", "muted"]) {
      expect(engine.paletteValue(document.getElementById(`late-${id}`)!, "t")).toBe(
        engine.paletteValue(document.getElementById(id)!, "t"),
      );
    }
  });

  it("uses true black for the OLED endpoint without losing controls", () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark", darkBackground: 0 }));
    engine.flush();
    expect(document.querySelector("#darkr-theme-styles")?.textContent).toContain(
      "--darkr-bg: #000000;",
    );
    expect(document.querySelector("#darkr-theme-styles")?.textContent).toContain(
      "background-color: var(--darkr-bg) !important",
    );
    expect(document.querySelector("#darkr-theme-styles")?.textContent).toContain("--darkr-raised");
  });

  it("preserves accent hue on coloured surfaces", () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    const accent = document.getElementById("accent") as HTMLElement;
    const mapped = engine.paletteValue(accent, "s") ?? "";
    const parsed = parseCssColor(mapped);
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.b).toBeGreaterThan(parsed.r);
  });

  it("survives a page toggling out of and back into visibility", async () => {
    loadFixture("article");
    engine.apply(config({ mode: "warm", warmth: 70 }));
    engine.flush();
    engine.suspend();
    engine.resume();
    engine.flush();
    const heading = document.querySelector("h1")!;
    expect(hasRole(heading, "t")).toBe(true);
  });

  it("releases removed-subtree bookkeeping", async () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    const card = document.getElementById("card")!;
    card.remove();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(
      (engine as unknown as { inspections: Map<Element, unknown> }).inspections.has(card),
    ).toBe(false);
    expect((engine as unknown as { queuedElements: Set<Element> }).queuedElements.has(card)).toBe(
      false,
    );
  });
  it("prunes bookkeeping for shadow descendants of removed hosts", async () => {
    loadFixture("article");
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    const host = document.getElementById("shadow-host")!;
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = '<div id="inner" style="background:#fff;color:#111">Shadow</div>';
    engine.refresh();
    engine.flush();
    const internals = engine as unknown as {
      inspections: Map<Element, unknown>;
      shadowStyles: Map<ShadowRoot, unknown>;
      pruneDetached(): void;
    };
    const inner = root.getElementById("inner")!;
    expect(internals.inspections.has(inner)).toBe(true);
    host.remove();
    internals.pruneDetached();
    expect(internals.inspections.has(inner)).toBe(false);
    expect(internals.shadowStyles.has(root)).toBe(false);
  });
  it("themes hidden elements up front so a later reveal is already themed", async () => {
    loadFixture("article");
    const host = document.getElementById("dynamic")!;
    host.innerHTML = '<div id="late" style="display:none;background:#fff;color:#111">Late</div>';
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    const late = document.getElementById("late")!;
    expect(hasRole(late, "s")).toBe(true);
    late.style.display = "block";
    await new Promise((resolve) => setTimeout(resolve, 80));
    engine.flush();
    expect(hasRole(late, "s")).toBe(true);
  });

  /**
   * jsdom does not apply Darkr's `!important` attribute rules, so emulate what a
   * browser does: an element carrying our surface attribute reports the mapped
   * (dark) background. Reads that forget to strip Darkr first get this value.
   */
  function emulateContamination(): void {
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(globalThis, "getComputedStyle").mockImplementation(((
      element: Element,
      pseudo?: string | null,
    ) => {
      const style = real(element, pseudo);
      const semantic = document.documentElement.getAttribute("data-darkr") === "semantic";
      if (!semantic || !hasRole(element, "s")) {
        return style;
      }
      return new Proxy(style, {
        get(target, key) {
          if (key === "backgroundColor") return "rgb(20, 20, 20)";
          const value = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    }) as typeof getComputedStyle);
  }

  const internals = () =>
    engine as unknown as {
      inspections: Map<Element, { background: { r: number } | null }>;
      queuedElements: Set<Element>;
    };

  it("re-inspects a moved element from its author colors, not Darkr's override", async () => {
    loadFixture("article");
    emulateContamination();
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    const card = document.getElementById("card")!;
    expect(internals().inspections.get(card)?.background?.r).toBe(244);
    document.querySelector("main")!.append(card);
    await new Promise((resolve) => setTimeout(resolve, 80));
    engine.flush();
    expect(internals().inspections.get(card)?.background?.r).toBe(244);
  });

  it("re-reads author colors after the page swaps a class", async () => {
    loadFixture("article");
    const rule = document.createElement("style");
    rule.textContent = ".card.night{background:#101820}";
    document.head.append(rule);
    emulateContamination();
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    const card = document.getElementById("card")!;
    expect(internals().inspections.get(card)?.background?.r).toBe(244);
    const before = engine.paletteValue(card, "s") ?? "";
    card.classList.add("night");
    await new Promise((resolve) => setTimeout(resolve, 120));
    engine.flush();
    // 16 = #101820 read cleanly; 20 would mean Darkr's own override was read.
    expect(internals().inspections.get(card)?.background?.r).toBe(16);
    expect(engine.paletteValue(card, "s") ?? "").not.toBe(before);
  });

  it("skips re-walking a large container whose own colors did not change", async () => {
    loadFixture("article");
    const big = document.createElement("div");
    big.id = "big";
    big.innerHTML = Array.from({ length: 320 }, () => '<p style="color:#222">row</p>').join("");
    document.querySelector("main")!.append(big);
    engine.apply(config({ mode: "dark" }));
    engine.flush();
    big.classList.add("first");
    await new Promise((resolve) => setTimeout(resolve, 150));
    engine.flush();
    big.classList.add("second");
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(internals().queuedElements.size).toBeLessThan(5);
  });
  describe("native dark override", () => {
    const themed = () => document.documentElement.hasAttribute("data-darkr");

    it("leaves a natively dark page untouched by default", () => {
      loadFixture("dark");
      engine.apply(config({ mode: "dark" }));
      expect(themed()).toBe(false);
      expect(engine.status.nativeDark).toBe(true);
    });

    it("themes a natively dark page when overridden, and still reports it as native dark", () => {
      loadFixture("dark");
      engine.apply(config({ mode: "dark" }), { overrideNativeDark: true });
      engine.flush();
      expect(themed()).toBe(true);
      expect(document.documentElement.getAttribute("data-darkr") === "semantic").toBe(true);
      expect(engine.status.nativeDark).toBe(true);
    });

    it("flips in both directions without a reload", () => {
      loadFixture("dark");
      const dark = config({ mode: "dark" });
      engine.apply(dark);
      expect(themed()).toBe(false);
      engine.apply(dark, { overrideNativeDark: true });
      engine.flush();
      expect(themed()).toBe(true);
      expect(hasRole(document.getElementById("heading")!, "t")).toBe(true);
      engine.apply(dark, { overrideNativeDark: false });
      expect(themed()).toBe(false);
      expect(withRole("t").concat(withRole("s"))[0] ?? null).toBeNull();
    });

    it("keeps the override across refresh and bfcache resume", () => {
      loadFixture("dark");
      engine.apply(config({ mode: "dark" }), { overrideNativeDark: true });
      engine.refresh();
      expect(themed()).toBe(true);
      engine.suspend();
      engine.resume();
      expect(themed()).toBe(true);
    });

    it("does not change pages that are not natively dark", () => {
      loadFixture("article");
      engine.apply(config({ mode: "dark" }), { overrideNativeDark: false });
      expect(themed()).toBe(true);
      expect(engine.status.nativeDark).toBe(false);
    });
  });
  it("queues every element of very large documents instead of dropping the tail", () => {
    loadFixture("article");
    const big = document.createElement("div");
    big.innerHTML = "<p>row</p>".repeat(12000);
    document.body.append(big);
    engine.apply(config({ mode: "dark" }));
    const queued = (engine as unknown as { queuedElements: Set<Element> }).queuedElements;
    expect(queued.size).toBeGreaterThan(10000);
  });
});
