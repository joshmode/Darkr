/**
 * Formatting inside editable content. Darkr may not write attributes there, so
 * the colours an author (or the person typing) applied are re-stated as style
 * sheet rules that match the markup as it already is: tag, classes and the
 * exact `style` attribute, qualified by the parent's.
 */

/** Editors larger than this are sampled only up to here. */
export const MAX_EDITOR_ELEMENTS = 3000;

const quote = (value: string): string =>
  `"${value.replace(/["\\]/g, "\\$&").replace(/[\n\r\f]/g, "\\a ")}"`;

function compound(element: Element): string {
  const cssEscape = globalThis.CSS?.escape;
  const classes = cssEscape
    ? Array.from(element.classList, (name) => `.${cssEscape(name)}`).join("")
    : "";
  const style = element.getAttribute("style");
  const tag = cssEscape ? cssEscape(element.localName) : element.localName.replace(/[^\w-]/g, "");
  return `${tag || "*"}${classes}${style ? `[style=${quote(style)}]` : ""}`;
}

/**
 * The part of the selector that follows the editable root, for a descendant of
 * `root`. Elements that look alike in the same kind of parent share one rule.
 */
export function editorSelector(element: Element, root: Element): string {
  const parent = element.parentElement;
  return parent && parent !== root
    ? `${compound(parent)} > ${compound(element)}`
    : `> ${compound(element)}`;
}
