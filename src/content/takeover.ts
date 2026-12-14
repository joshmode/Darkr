/**
 * Hand-over between content scripts. After an extension update or reload the
 * old script keeps running in every open tab, beside the newly injected one.
 * Both see the same DOM, so the newcomer announces itself (DOM events reach
 * every isolated world, synchronously), the older one goes quiet without
 * touching the page, and the newcomer removes whatever was left behind.
 */
export const TAKEOVER_EVENT = "darkr:takeover";

/** Version 2.0.0 marked the root with classes and elements with these. */
const LEGACY_ROOT_CLASSES = ["darkr-active", "darkr-semantic", "darkr-grayscale"];
const LEGACY_ELEMENT_ATTRIBUTES = ["data-darkr-surface", "data-darkr-text", "data-darkr-border"];
const LEGACY_ELEMENT_VARIABLES = [
  "--darkr-element-surface",
  "--darkr-element-text",
  "--darkr-element-border",
];

const ELEMENT_SELECTOR = ["data-darkr", "data-darkr-shadow", ...LEGACY_ELEMENT_ATTRIBUTES]
  .map((name) => `[${name}]`)
  .join(",");

const STYLE_SELECTOR =
  "#darkr-theme-styles, #darkr-prepaint, style[data-darkr-shadow-style], style[data-darkr-ignore][id^='darkr-']";

export function removeLegacyRootClasses(root: Element): void {
  for (const name of LEGACY_ROOT_CLASSES) {
    if (root.classList.contains(name)) {
      root.classList.remove(name);
    }
  }
  if (root.getAttribute("class") === "") {
    root.removeAttribute("class");
  }
}

function removeRootVariables(root: HTMLElement): void {
  const names = Array.from(root.style).filter((name) => name.startsWith("--darkr-"));
  for (const name of names) {
    root.style.removeProperty(name);
  }
  if (root.getAttribute("style") === "") {
    root.removeAttribute("style");
  }
}

function cleanElement(element: Element): void {
  element.removeAttribute("data-darkr");
  element.removeAttribute("data-darkr-shadow");
  for (const name of LEGACY_ELEMENT_ATTRIBUTES) {
    element.removeAttribute(name);
  }
  const style = (element as HTMLElement).style;
  if (style?.length) {
    for (const name of LEGACY_ELEMENT_VARIABLES) {
      style.removeProperty(name);
    }
    if (element.getAttribute("style") === "") {
      element.removeAttribute("style");
    }
  }
}

function sweep(scope: Document | ShadowRoot): void {
  for (const element of scope.querySelectorAll(STYLE_SELECTOR)) {
    element.remove();
  }
  for (const element of scope.querySelectorAll(ELEMENT_SELECTOR)) {
    cleanElement(element);
  }
}

/**
 * Removes every mark an earlier content script left in the document. Call only
 * after that script has been told to stop, and before reading any page colour.
 * Returns true when the leftovers came from 2.0.0, which cannot be told to
 * stop and may write them again.
 */
export function removeLeftovers(doc: Document): boolean {
  const root = doc.documentElement;
  const legacy =
    LEGACY_ROOT_CLASSES.some((name) => root.classList.contains(name)) ||
    doc.querySelector(LEGACY_ELEMENT_ATTRIBUTES.map((name) => `[${name}]`).join(",")) !== null;
  const found =
    legacy ||
    root.hasAttribute("data-darkr") ||
    doc.querySelector(`${STYLE_SELECTOR},${ELEMENT_SELECTOR}`) !== null;
  if (!found) {
    return false;
  }
  removeLegacyRootClasses(root);
  root.removeAttribute("data-darkr");
  root.removeAttribute("data-darkr-designmode");
  removeRootVariables(root);
  sweep(doc);
  // Shadow trees are invisible to the queries above.
  const hosts: Element[] = Array.from(doc.querySelectorAll("*"));
  while (hosts.length > 0) {
    const shadow = hosts.pop()?.shadowRoot;
    if (shadow) {
      sweep(shadow);
      hosts.push(...shadow.querySelectorAll("*"));
    }
  }
  return legacy;
}
