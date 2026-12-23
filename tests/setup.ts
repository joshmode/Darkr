import { afterEach } from "vitest";

afterEach(() => {
  document.documentElement.className = "";
  document.documentElement.removeAttribute("style");
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

// jsdom parses cascade layers but leaves their rules out of computed styles.
// Without this interface the engine writes plain rules, which jsdom applies.
// The layered form is covered by the browser suite.
Reflect.deleteProperty(globalThis, "CSSLayerBlockRule");
