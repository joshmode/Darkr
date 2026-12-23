import { type Rgba, hexToRgb } from "../shared/color";
import { opaqueColor, parseColorOrNull } from "./color-map";

/**
 * Colours that only exist in a state (:hover, :focus, :active …) cannot be
 * sampled from an element, so they are read from the page's own style sheets
 * where the browser lets a script see them (same-origin or CORS-enabled sheets;
 * cross-origin sheets throw and are skipped, because fetching them would be a
 * network request). Each state rule that sets a background, text or border
 * colour is remembered with the colour it set; the engine re-emits it with the
 * mapped colour.
 */
export interface StateRule {
  /** At-rule wrappers to preserve, outermost first (for example `@media (hover: hover)`). */
  readonly wrappers: readonly string[];
  /** Selectors (already filtered to the state ones). */
  readonly selectors: readonly string[];
  readonly background: Rgba | null;
  readonly text: Rgba | null;
  readonly border: Rgba | null;
}

/** Keywords that are not a colour of their own. */
const NOT_A_COLOR = /^(transparent|currentcolor|none|inherit|initial|unset|revert|revert-layer)$/i;
const namedColors = new Map<string, Rgba | null>();
let resolver: CanvasRenderingContext2D | null | undefined;

/**
 * A style sheet reports a named colour (`white`) as it was written, unlike a
 * computed style. A canvas that is never drawn or attached turns it into hex.
 */
function namedColor(name: string): Rgba | null {
  if (!/^[a-z]+$/i.test(name) || NOT_A_COLOR.test(name)) {
    return null;
  }
  const key = name.toLowerCase();
  if (!namedColors.has(key)) {
    resolver ??= document.createElement("canvas").getContext("2d");
    let color: Rgba | null = null;
    if (resolver) {
      // An invalid value leaves fillStyle as it was.
      const unset = "#010203";
      resolver.fillStyle = unset;
      resolver.fillStyle = key;
      const value = String(resolver.fillStyle);
      const parsed = value === unset ? null : hexToRgb(value);
      color = parsed ? { ...parsed, a: 1 } : null;
    }
    namedColors.set(key, color);
  }
  return namedColors.get(key) ?? null;
}

const STATE = /:(hover|focus|focus-visible|focus-within|active)\b/;

/** Splits a selector list on top-level commas. */
export function splitSelectors(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of list) {
    if (char === "(" || char === "[") depth += 1;
    if (char === ")" || char === "]") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/**
 * A nested selector written out in full. CSSOM keeps the `&` it stands on;
 * `:is()` gives it the specificity nesting gives it.
 */
function nest(selector: string, parents: readonly string[] | null): string {
  if (!parents) return selector;
  const base = `:is(${parents.join(", ")})`;
  return selector.includes("&") ? selector.replaceAll("&", () => base) : `${base} ${selector}`;
}

function collect(
  style: CSSStyleDeclaration,
  candidates: readonly string[],
  wrappers: string[],
  out: StateRule[],
): void {
  const selectors = candidates.filter(
    (selector) => STATE.test(selector) && !selector.includes("::") && !selector.includes("&"),
  );
  if (selectors.length === 0) return;
  const backgroundValue =
    style.getPropertyValue("background-color") || style.getPropertyValue("background");
  const background = opaqueColor(backgroundValue) ?? namedColor(backgroundValue);
  const textValue = style.getPropertyValue("color");
  const text = parseColorOrNull(textValue) ?? namedColor(textValue);
  const borderValue =
    style.getPropertyValue("border-top-color") || style.getPropertyValue("border-color") || "";
  const border = parseColorOrNull(borderValue) ?? namedColor(borderValue);
  if (background || text || border) {
    out.push({ wrappers: [...wrappers], selectors, background, text, border });
  }
}

/** `parents` are the selectors a nested rule sits inside. */
function walk(
  rules: CSSRuleList,
  wrappers: string[],
  out: StateRule[],
  parents: readonly string[] | null = null,
): void {
  for (const rule of Array.from(rules)) {
    if (rule.type === 1) {
      const styleRule = rule as CSSStyleRule;
      const selectors = splitSelectors(styleRule.selectorText).map((part) => nest(part, parents));
      collect(styleRule.style, selectors, wrappers, out);
      const nested = (styleRule as Partial<CSSGroupingRule>).cssRules;
      if (nested?.length) walk(nested, wrappers, out, selectors);
    } else if (rule.type === 4) {
      const media = rule as CSSMediaRule;
      const condition = media.conditionText ?? media.media?.mediaText ?? "all";
      walk(media.cssRules, [...wrappers, `@media ${condition}`], out, parents);
    } else if (rule.type === 12) {
      const supports = rule as CSSSupportsRule;
      walk(supports.cssRules, [...wrappers, `@supports ${supports.conditionText}`], out, parents);
    } else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) {
      // @layer and similar grouping rules: their contents still apply.
      walk((rule as CSSGroupingRule).cssRules, wrappers, out, parents);
    } else if (parents && "style" in rule) {
      // Declarations inside a nested at-rule belong to the rule around it.
      collect((rule as CSSStyleRule).style, parents, wrappers, out);
    }
  }
}

/** The state rules of one sheet, or null when it cannot be read (cross-origin). */
export function collectSheetStateRules(sheet: CSSStyleSheet): StateRule[] | null {
  let rules: CSSRuleList;
  try {
    rules = sheet.cssRules;
  } catch {
    return null;
  }
  const out: StateRule[] = [];
  walk(rules, [], out);
  return out;
}

/** The sheets of a document or shadow root, including ones scripts constructed. */
export function sheetsOf(root: Document | ShadowRoot): CSSStyleSheet[] {
  return [...Array.from(root.styleSheets ?? []), ...(root.adoptedStyleSheets ?? [])];
}

/** Collects state rules from every readable style sheet of the document. */
export function collectStateRules(doc: Document, limit = 4000): StateRule[] {
  const out: StateRule[] = [];
  for (const sheet of sheetsOf(doc)) {
    if (sheet.ownerNode && (sheet.ownerNode as Element).id === "nero-theme-styles") continue;
    const rules = collectSheetStateRules(sheet);
    if (rules) {
      out.push(...rules);
    }
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

const CURRENT_COLOR = /^currentcolor$/i;

function walkPaint(rules: CSSRuleList, out: { fill: string[]; stroke: string[] }): void {
  for (const rule of Array.from(rules)) {
    if (rule.type === 1) {
      const styleRule = rule as CSSStyleRule;
      for (const property of ["fill", "stroke"] as const) {
        if (CURRENT_COLOR.test(styleRule.style.getPropertyValue(property).trim())) {
          out[property].push(
            ...splitSelectors(styleRule.selectorText).filter(
              (selector) => !selector.includes("::") && !STATE.test(selector),
            ),
          );
        }
      }
    } else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) {
      walkPaint((rule as CSSGroupingRule).cssRules, out);
    }
  }
}

/**
 * Selectors of readable rules that paint with `currentColor`
 * (`.icon path { fill: currentColor }`), so such icons keep following the text
 * colour instead of being frozen to one value.
 */
export function collectCurrentColorSelectors(doc: Document): { fill: string[]; stroke: string[] } {
  const out = { fill: [] as string[], stroke: [] as string[] };
  for (const sheet of sheetsOf(doc)) {
    if (sheet.ownerNode && (sheet.ownerNode as Element).id === "nero-theme-styles") continue;
    try {
      walkPaint(sheet.cssRules, out);
    } catch {
      // cross-origin sheet
    }
  }
  return out;
}
