import { afterEach, describe, expect, it } from "vitest";
import { removeLeftovers } from "../src/content/takeover";
import { ThemeEngine } from "../src/content/theme-engine";
import { DEFAULT_THEME_CONFIG } from "../src/shared/types";

afterEach(() => {
  document.documentElement.innerHTML = "<head></head><body></body>";
  for (const { name } of [...document.documentElement.attributes]) {
    document.documentElement.removeAttribute(name);
  }
});

describe("removeLeftovers", () => {
  it("clears Darkr 2.0.0 marks, including in shadow roots, and keeps the page's own", () => {
    const root = document.documentElement;
    root.className = "page darkr-active darkr-semantic";
    root.setAttribute("style", "--darkr-bg: #111; color: red;");
    document.head.innerHTML = '<style id="darkr-theme-styles" data-darkr-ignore></style>';
    document.body.innerHTML = `
      <div id="a" data-darkr-surface style="--darkr-element-surface: #222; width: 1px"></div>
      <p id="b" data-darkr-text style="--darkr-element-text: #eee">x</p>
      <div id="host"></div>`;
    const host = document.getElementById("host")!;
    host.setAttribute("data-darkr-shadow", "");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML =
      "<style data-darkr-ignore data-darkr-shadow-style></style><i data-darkr-text></i>";

    expect(removeLeftovers(document)).toBe(true);
    expect(root.className).toBe("page");
    expect(root.getAttribute("style")).toBe("color: red;");
    expect(document.getElementById("darkr-theme-styles")).toBeNull();
    expect(document.getElementById("a")!.getAttribute("style")).toBe("width: 1px;");
    expect(document.getElementById("b")!.hasAttribute("style")).toBe(false);
    expect(document.body.innerHTML).not.toContain("data-darkr");
    expect(shadow.innerHTML).toBe("<i></i>");
  });

  it("clears the current version's marks and reports them as not legacy", () => {
    document.documentElement.setAttribute("data-nero", "semantic");
    document.body.innerHTML = '<p data-nero="t4">x</p>';
    expect(removeLeftovers(document)).toBe(false);
    expect(document.documentElement.hasAttribute("data-nero")).toBe(false);
    expect(document.body.innerHTML).toBe("<p>x</p>");
  });

  it("treats marks from a pre-rename Darkr build as legacy", () => {
    document.documentElement.setAttribute("data-darkr", "semantic");
    document.head.innerHTML = '<style id="darkr-theme-styles" data-darkr-ignore></style>';
    document.body.innerHTML = '<p data-darkr="t4">x</p>';
    expect(removeLeftovers(document)).toBe(true);
    expect(document.documentElement.hasAttribute("data-darkr")).toBe(false);
    expect(document.getElementById("darkr-theme-styles")).toBeNull();
    expect(document.body.innerHTML).toBe("<p>x</p>");
  });

  it("leaves an untouched page alone", () => {
    document.body.innerHTML = '<p class="x" style="color: red">x</p>';
    const before = document.documentElement.outerHTML;
    expect(removeLeftovers(document)).toBe(false);
    expect(document.documentElement.outerHTML).toBe(before);
  });
});

describe("ThemeEngine.abandon", () => {
  it("removes only its own style and never touches attributes", () => {
    document.body.innerHTML = '<div style="background:#fff"><p style="color:#222">x</p></div>';
    const engine = new ThemeEngine();
    engine.apply(DEFAULT_THEME_CONFIG);
    engine.flush();
    const marked = document.body.innerHTML;
    expect(marked).toContain("data-nero");

    engine.abandon();
    expect(document.getElementById("nero-theme-styles")).toBeNull();
    expect(document.body.innerHTML).toBe(marked);
    expect(document.documentElement.getAttribute("data-nero")).toBe("semantic");
    // Nothing brings it back.
    engine.apply({ ...DEFAULT_THEME_CONFIG, warmth: 80 });
    engine.destroy();
    expect(document.body.innerHTML).toBe(marked);
    expect(document.getElementById("nero-theme-styles")).toBeNull();
    expect(document.documentElement.getAttribute("data-nero")).toBe("semantic");
  });
});
