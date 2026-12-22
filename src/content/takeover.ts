/**
 * Hand-over between content scripts. After an extension update or reload the
 * old script keeps running in every open tab, beside the newly injected one.
 * Both see the same DOM, so the newcomer announces itself (DOM events reach
 * every isolated world, synchronously), the older one goes quiet without
 * touching the page, and the newcomer removes whatever was left behind.
 */
export const TAKEOVER_EVENT = "nero:takeover";

/**
 * Earlier builds shipped as "Darkr" and used the `darkr` prefix. Version 2.0.0
 * also marked the root with classes and elements with extra attributes. Any of
 * these comes from a script that does not listen for TAKEOVER_EVENT, so it is
 * treated as legacy: it cannot be told to stop and may write its marks again.
 */
const LEGACY = "darkr";
const LEGACY_ROOT_CLASSES = [`${LEGACY}-active`, `${LEGACY}-semantic`, `${LEGACY}-grayscale`];
const LEGACY_ELEMENT_ATTRIBUTES = [
  `data-${LEGACY}`,
  `data-${LEGACY}-shadow`,
  `data-${LEGACY}-surface`,
  `data-${LEGACY}-text`,
  `data-${LEGACY}-border`,
];
const LEGACY_ELEMENT_VARIABLES = [
  `--${LEGACY}-element-surface`,
  `--${LEGACY}-element-text`,
  `--${LEGACY}-element-border`,
];

const stylesFor = (prefix: string): string =>
  `#${prefix}-theme-styles, #${prefix}-prepaint, style[data-${prefix}-shadow-style], style[data-${prefix}-ignore][id^='${prefix}-']`;

/** Style sheets a legacy script inserts; it may re-create them until the tab reloads. */
export const LEGACY_STYLE_SELECTOR = stylesFor(LEGACY);

const ELEMENT_SELECTOR = ["data-nero", "data-nero-shadow", ...LEGACY_ELEMENT_ATTRIBUTES]
  .map((name) => `[${name}]`)
  .join(",");

const STYLE_SELECTOR = `${stylesFor("nero")}, ${LEGACY_STYLE_SELECTOR}`;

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
  const names = Array.from(root.style).filter(
    (name) => name.startsWith("--nero-") || name.startsWith(`--${LEGACY}-`),
  );
  for (const name of names) {
    root.style.removeProperty(name);
  }
  if (root.getAttribute("style") === "") {
    root.removeAttribute("style");
  }
}

function cleanElement(element: Element): void {
  element.removeAttribute("data-nero");
  element.removeAttribute("data-nero-shadow");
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
 * Returns true when the leftovers came from a legacy (Darkr) script, which
 * cannot be told to stop and may write them again.
 */
export function removeLeftovers(doc: Document): boolean {
  const root = doc.documentElement;
  const legacy =
    LEGACY_ROOT_CLASSES.some((name) => root.classList.contains(name)) ||
    root.hasAttribute(`data-${LEGACY}`) ||
    doc.querySelector(
      `${LEGACY_STYLE_SELECTOR},${LEGACY_ELEMENT_ATTRIBUTES.map((name) => `[${name}]`).join(",")}`,
    ) !== null;
  const found =
    legacy ||
    root.hasAttribute("data-nero") ||
    doc.querySelector(`${STYLE_SELECTOR},${ELEMENT_SELECTOR}`) !== null;
  if (!found) {
    return false;
  }
  removeLegacyRootClasses(root);
  for (const prefix of ["nero", LEGACY]) {
    root.removeAttribute(`data-${prefix}`);
    root.removeAttribute(`data-${prefix}-designmode`);
  }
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
