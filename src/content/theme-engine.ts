import { buildThemeTokens, themeVariables, type ThemeTokens } from "../shared/theme";
import { ElementRecords } from "./records";
import { NeroSheet } from "./sheet";
import { LEGACY_STYLE_SELECTOR, removeLegacyRootClasses } from "./takeover";
import { MEDIA_SELECTOR, VIEWER_SELECTOR, pictureContainer } from "./regions";
import { layoutLabels, outermostSvg } from "./svg";
import { MAX_EDITOR_ELEMENTS, editorSelector } from "./editor-styles";
import {
  type StateRule,
  collectCurrentColorSelectors,
  collectSheetStateRules,
  sheetsOf,
} from "./state-rules";
import {
  PAGE_SURFACE,
  Palette,
  type PaletteEntry,
  type PaletteRole,
  type SurfaceRef,
  fixedSurface,
} from "./palette";
import type { ThemeConfig } from "../shared/types";
import { opaqueColor, parseColorOrNull } from "./color-map";
import {
  contrastRatio,
  isPainted,
  mixRgb,
  parseCssColor,
  relativeLuminance,
  rgbToCss,
  type Rgb,
  type Rgba,
} from "../shared/color";
import { themeConfigsEqual } from "../shared/config";

const STYLE_ID = "nero-theme-styles";
/**
 * Active state lives in one attribute on <html>: "semantic" or "grayscale".
 * Page scripts routinely reset `className`, which used to wipe the theme.
 */
const ROOT_ATTRIBUTE = "data-nero";
const SEMANTIC_VALUE = "semantic";
const GRAYSCALE_VALUE = "grayscale";
const SEMANTIC_ROOT = `:root[${ROOT_ATTRIBUTE}="${SEMANTIC_VALUE}"]`;
const GRAYSCALE_ROOT = `:root[${ROOT_ATTRIBUTE}="${GRAYSCALE_VALUE}"]`;
const IGNORE_ATTRIBUTE = "data-nero-ignore";
/**
 * Elements carry their themed colours as tokens in one `data-nero` attribute
 * (`s3` surface, `t7` text, `ba2` all borders, `bt4 bb5` single sides, `f1` fill,
 * `k1` stroke) plus the flags `l` (unstyled link), `h` (drop text-shadow), `w`
 * (drop the text fill colour) and `u` (root of a region left as authored).
 * The root element uses the same attribute for the active state.
 */
/** Attributes whose change can reveal, hide or recolour content. */
const OBSERVED_ATTRIBUTES = [
  "class",
  "hidden",
  "open",
  "style",
  "contenteditable",
  "role",
  "aria-expanded",
  "aria-hidden",
  "data-state",
  "data-theme",
  "data-bs-theme",
  // A sheet switched on after it loaded: <link media="print" onload="…">.
  "media",
];
const RESAMPLE_ATTRIBUTES = new Set([
  "class",
  "aria-expanded",
  "aria-hidden",
  "data-state",
  "data-theme",
  "data-bs-theme",
]);
/** Attributes of <html> and <body> that pages switch their own themes with. */
const ROOT_WATCHED_ATTRIBUTES = [
  ROOT_ATTRIBUTE,
  "class",
  "data-theme",
  "data-color-mode",
  "data-color-scheme",
  "data-mui-color-scheme",
  "data-bs-theme",
  "data-mode",
  "style",
];
/** Quiet time before native-dark detection reruns, and the longest it may be put off. */
const REDETECT_DELAY_MS = 400;
/** Time a page is given to react to a change of the system's appearance. */
const APPEARANCE_SETTLE_MS = 80;
const STATE_RULE_LIMIT = 4000;
const REDETECT_MAX_WAIT_MS = 1500;
/** Inline properties of <html>/<body> that can change the page's own colours. */
const ROOT_STYLE_PROPERTIES = ["background-color", "background", "color", "color-scheme"];
const SHADOW_SWEEP_DELAY_MS = 800;
/** How often a constructed sheet is checked: page code can drop it unnoticed. */
const ATTACH_CHECK_MS = 1000;
/** Restorations of the root mark within a second before answering more slowly. */
const HEAL_LIMIT = 10;
const HEAL_BACKOFF_MS = 500;
const STATE_SCAN_DELAY_MS = 300;
/** Style sheets that keep arriving re-read the page at most this often. */
const SHEET_RESAMPLE_GAP_MS = 2000;
/** jsdom cannot compute pseudo-element styles (it logs "not implemented"). */
const SAMPLE_PSEUDO = typeof navigator === "undefined" || !/jsdom/i.test(navigator.userAgent);
const ELEMENT_ATTRIBUTE = "data-nero";
const LINK_TOKEN = "l";
const NO_SHADOW_TOKEN = "h";
/** The author's `-webkit-text-fill-color` would paint over the mapped colour. */
const FILL_TOKEN = "w";
/** Kept out of the page's state rules for text, or for backgrounds (see keepReadable). */
const KEEP_TEXT_TOKEN = "kt";
const KEEP_SURFACE_TOKEN = "ks";
/** Inside an element whose inline `!important` text colour Nero paints over. */
const PINNED_TOKEN = "i";
/** Root of a region left as authored (see regions.ts). */
const UNMAPPED_TOKEN = "u";
const BORDER_SIDES = [
  { property: "Top", role: "bt" },
  { property: "Right", role: "br" },
  { property: "Bottom", role: "bb" },
  { property: "Left", role: "bl" },
] as const;
const INITIAL_ELEMENT_BUDGET = 700;
const BATCH_SIZE = 180;
const IDLE_SLICE_SIZE = 400;
const NATIVE_DARK_THRESHOLD = 0.18;
const LIGHT_SURFACE_THRESHOLD = 0.5;
/** Boxes measured when working out what is in view. */
const VIEWPORT_SCAN_LIMIT = 2500;
/** Elements restyled when something is highlighted on hover or focus. */
const STATE_RESTYLE_LIMIT = 60;
/** Elements checked for readability when something is hovered or focused. */
const STATE_CHECK_LIMIT = 80;
const READABLE_CONTRAST = 4.5;
/** Labelled SVG shapes lighter than this are darkened; darker ones stay. */
const LIGHT_SHAPE = 0.4;
/** Unlabelled shapes in a labelled drawing count as backgrounds above this. */
const BACKGROUND_SHAPE = 0.6;
/** A masked box larger than this is a shape or panel, not an icon. */
const MAX_ICON_SIZE = 96;
/**
 * A class toggle on a container with more inspected descendants than this is
 * only re-walked when the container's own colors changed (theme classes such
 * as `.dark`), not for incidental toggles like scroll locks.
 */
const LARGE_SUBTREE = 300;
/** More colour changes than this within a second make an element "animated". */
const ANIMATED_CHANGES = 5;
const CURRENT_COLOR_VALUE = /^currentcolor$/i;
/** Flagged elements per batch up to which marks are lifted instead of the root switch. */
const STRIP_LIMIT = 2500;
/** Removed-node count after which detached bookkeeping is swept. */
const PRUNE_AFTER_REMOVALS = 1500;
const ROOT_VARIABLES = [
  "--nero-bg",
  "--nero-raised",
  "--nero-sunken",
  "--nero-text",
  "--nero-muted",
  "--nero-border",
  "--nero-link",
  "--nero-visited",
  "--nero-input-bg",
  "--nero-input-text",
  "--nero-code-bg",
  "--nero-code-text",
  "--nero-selection",
  "--nero-scheme",
  "--nero-grayscale",
] as const;

const SKIP_SUBTREES = new Set([
  "SCRIPT",
  "STYLE",
  "LINK",
  "META",
  "TITLE",
  "HEAD",
  "NOSCRIPT",
  "TEMPLATE",
  "IMG",
  "PICTURE",
  "VIDEO",
  "AUDIO",
  "CANVAS",
  "OBJECT",
  "EMBED",
  "MATH",
]);

/** Controls whose text colour is not a text colour at all. */
const NON_TEXT_CONTROL_SELECTOR = "progress, meter";
/** Form controls have no text node of their own but still show text. */
const FORM_TEXT_CONTROL_SELECTOR = "input, textarea, select, option, optgroup";
const SKIP_TEXT_INSIDE = ".monaco-editor, .CodeMirror, .cm-editor, .ace_editor";

interface InspectedElement {
  /** Marks added after a hover or focus, kept across restyles. */
  keep?: string[];
  /** An inline `!important` text colour: no rule can outrank it. */
  pinned?: Rgba | null;
  background: Rgba | null;
  /** The colour drawing a mask-image icon: a foreground paint, not a surface. */
  mask: Rgba | null;
  text: Rgba | null;
  /** An SVG paint here is `currentColor`: the text colour must reach it. */
  followsColor: boolean;
  /** SVG paint (computed fill / stroke); null outside SVG or when `none`. */
  fill: Rgba | null;
  stroke: Rgba | null;
  /** Painted colour per side (top, right, bottom, left); null when not painted. */
  borders: [Rgba | null, Rgba | null, Rgba | null, Rgba | null];
  hasDirectText: boolean;
  /** Own colours of ::before / ::after when they generate content. */
  pseudo: { before: PseudoSample | null; after: PseudoSample | null };
  /** The surface this element paints (own background or backdrop), if any. */
  surface: SurfaceInfo | null;
  /**
   * A gradient or translucent background Nero does not remap. Text on it is
   * mapped against what is really painted, not against the page surface.
   */
  backdrop: Backdrop | null;
  /**
   * The marks depend on the theme tokens beyond palette entries: a fixed
   * (mixed) surface, or a text-shadow decision. Restyled when the tokens change.
   */
  tokenDependent?: boolean;
  /** A blended layer (highlight): what is under it must show through. */
  blended: boolean;
  /** Keep inline edits from the host page instead of overriding them forever. */
  hostStyleSignature: string;
  samples: {
    background: string;
    backgroundImage: string;
    text: string;
    paint: string;
    textShadow: string;
    pseudo: string;
    borders: string;
    display: string;
    visibility: string;
    opacity: string;
    iconMask: boolean;
    blendMode: string;
    /** A url() image that fills the box (cover/contain or repeated). */
    imageFill: boolean;
    /** `-webkit-text-fill-color` where it hides `color`, else "". */
    textFill: string;
  };
}

/** Colours restated for one kind of element inside editable content. */
interface EditorRule {
  text: PaletteEntry | "transparent" | "link" | null;
  background: PaletteEntry | null;
  border: PaletteEntry | null;
}

interface PseudoSample {
  background: Rgba | null;
  mask: Rgba | null;
  text: Rgba | null;
  border: Rgba | null;
}

interface SurfaceInfo {
  ref: SurfaceRef;
  color: Rgb;
}

type Backdrop =
  | { kind: "gradient"; color: Rgb }
  | { kind: "translucent"; color: Rgb; alpha: number };

export interface ApplyOptions {
  /** Theme the page even when it already has its own dark appearance. */
  overrideNativeDark?: boolean;
}

interface EngineState {
  config: ThemeConfig | null;
  overrideNativeDark: boolean;
  tokens: ThemeTokens | null;
  nativeDark: boolean;
  hasApplied: boolean;
}

type IdleWindow = Window &
  typeof globalThis & {
    requestIdleCallback?: (
      callback: (deadline: { timeRemaining(): number }) => void,
      options?: { timeout: number },
    ) => number;
    cancelIdleCallback?: (handle: number) => void;
  };

function hasDirectText(element: Element): boolean {
  if (element.matches(FORM_TEXT_CONTROL_SELECTOR)) {
    return true;
  }
  for (const node of element.childNodes) {
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
      return true;
    }
  }
  return false;
}

/**
 * Computed colours of unstyled links (light and dark colour schemes). Only these
 * get the theme's link colours; an author-chosen link colour is mapped like any
 * other text colour.
 */
const UA_LINK_COLORS = new Set(["0,0,238", "158,158,255"]);
const UA_VISITED_COLORS = new Set(["85,26,139", "208,173,240"]);
const rgbKey = (color: Rgba): string => `${color.r},${color.g},${color.b}`;

// `role="textbox"` alone is deliberately not included: document viewers put it
// on their transparent text layers, and forcing inherited colours inside one
// paints the hidden text over the page. Real DOM editors are contenteditable.
const EDITABLE_SELECTOR = '[contenteditable]:not([contenteditable="false"])';
const DESIGN_MODE_ATTRIBUTE = "data-nero-designmode";
/** Set on <html> when the page paints its own `url()` background on html/body. */
const PAGE_IMAGE_ATTRIBUTE = "data-nero-pageimage";
/** Set on <html> when html/body paint a gradient, which Nero replaces. */
const PAGE_GRADIENT_ATTRIBUTE = "data-nero-pagegradient";
/** Set on <html> of an embedded frame that shows the page behind it. */
const PAGE_CLEAR_ATTRIBUTE = "data-nero-pageclear";

/**
 * True for anything inside an editable region, except the region's own root.
 * Nero must not write attributes or inline styles there: webmail composers,
 * CMS editors and note apps serialise that markup, and editors such as
 * ProseMirror and Slate watch their own DOM. The stylesheet makes these
 * subtrees inherit the themed colours instead.
 */
function isInsideEditable(element: Element): boolean {
  if (element.ownerDocument.designMode === "on") {
    return true;
  }
  const root = element.closest(EDITABLE_SELECTOR);
  return root !== null && root !== element;
}

/** The outermost editable element around `element` (or itself). */
function editableRoot(element: Element): Element | null {
  let root = element.closest(EDITABLE_SELECTOR);
  for (let next = root; next; next = next.parentElement?.closest(EDITABLE_SELECTOR) ?? null) {
    root = next;
  }
  return root ?? (element.ownerDocument.designMode === "on" ? element.ownerDocument.body : null);
}

function isProtectedEditor(element: Element): boolean {
  return Boolean(element.closest(".monaco-editor, .CodeMirror, .cm-editor, .ace_editor"));
}

/**
 * Icon systems draw a glyph as a small box whose background shows through a
 * `mask-image`. Gradient masks (fades) and large shaped panels are excluded.
 */
function isIconMask(style: CSSStyleDeclaration): boolean {
  const mask = style.maskImage || style.getPropertyValue("-webkit-mask-image");
  if (!mask?.includes("url(")) {
    return false;
  }
  const small = (value: string) => !(Number.parseFloat(value) > MAX_ICON_SIZE);
  return small(style.width) && small(style.height);
}

/**
 * A `url()` background that fills the element (a photo, a texture) paints
 * colours Nero cannot see. A small non-repeating one (an arrow on a select, a
 * sprite) does not.
 */
function isImageFill(style: CSSStyleDeclaration): boolean {
  if (!style.backgroundImage?.includes("url(")) {
    return false;
  }
  const size = style.backgroundSize ?? "";
  const repeat = style.backgroundRepeat ?? "";
  return (
    /cover|contain/.test(size) || /^(repeat|space|round)( (repeat|space|round))?$/.test(repeat)
  );
}

function inlineSnapshot(element: HTMLElement): string {
  return ROOT_STYLE_PROPERTIES.map((name) => element.style.getPropertyValue(name)).join("|");
}

/** The page's own colours at the root and body, for change detection. */
function authorRootSignature(doc: Document): string {
  return [doc.documentElement, doc.body]
    .map((element) => {
      if (!element) {
        return "";
      }
      const style = getComputedStyle(element);
      return `${style.backgroundColor}|${style.backgroundImage}|${style.color}|${style.colorScheme}`;
    })
    .join("||");
}

function sampleStyle(style: CSSStyleDeclaration): InspectedElement["samples"] {
  return {
    background: style.backgroundColor,
    backgroundImage: style.backgroundImage,
    text: style.color,
    paint: `${style.fill}|${style.stroke}`,
    textShadow: style.textShadow,
    pseudo: "",
    borders: BORDER_SIDES.map(
      (side) => `${style[`border${side.property}Color`]}/${style[`border${side.property}Style`]}`,
    ).join("|"),
    display: style.display,
    visibility: style.visibility,
    opacity: style.opacity,
    iconMask: isIconMask(style),
    blendMode: style.mixBlendMode,
    imageFill: isImageFill(style),
    textFill: visibleTextFill(style),
  };
}

/** The author's text fill colour when it is what the reader sees, else "". */
function visibleTextFill(style: CSSStyleDeclaration): string {
  const fill = style.webkitTextFillColor;
  return fill && fill !== style.color && inspectableColor(fill) ? fill : "";
}

/**
 * Inline properties that change how an element is coloured or whether it is
 * shown. Anything else (transform, top, width, will-change …) is what scripts
 * animate every frame and must not make the engine re-inspect the element.
 */
const COLOR_BEARING_PROPERTY =
  /^(color|background(-.+)?|border(-(top|right|bottom|left))?-(color|style)|fill|stroke|opacity|display|visibility)$/;

function inlineStyleSignature(element: Element): string {
  // An element in no known namespace (the source of an XML page the browser
  // displays, or a stray import) has no inline style at all.
  const style = (element as Partial<HTMLElement>).style;
  if (!style) {
    return "";
  }
  return Array.from(style)
    .filter((property) => COLOR_BEARING_PROPERTY.test(property))
    .map((property) => `${property}:${style.getPropertyValue(property)}`)
    .join(";");
}

const css = (color: Rgba | null): string => (color ? rgbToCss(color) : "");

/** What decides how an element and its subtree are coloured. */
function colourSignature(inspection: InspectedElement): string {
  return [
    css(inspection.background),
    css(inspection.text),
    css(inspection.pinned ?? null),
    inspection.borders.map(css).join(","),
    inspection.samples.backgroundImage,
    inspection.samples.display,
    inspection.samples.visibility,
    inspection.samples.opacity,
  ].join("|");
}

function samplesEqual(
  left: InspectedElement["samples"],
  right: InspectedElement["samples"],
): boolean {
  return (
    left.background === right.background &&
    left.backgroundImage === right.backgroundImage &&
    left.text === right.text &&
    left.paint === right.paint &&
    left.textShadow === right.textShadow &&
    left.pseudo === right.pseudo &&
    left.borders === right.borders &&
    left.display === right.display &&
    left.visibility === right.visibility &&
    left.opacity === right.opacity &&
    left.iconMask === right.iconMask &&
    left.blendMode === right.blendMode &&
    left.imageFill === right.imageFill &&
    left.textFill === right.textFill
  );
}

/** A `<link>` or `<style>` of the page, not one of Nero's own. */
function isSheetElement(element: Element): boolean {
  return (
    (element.localName === "link" || element.localName === "style") &&
    !element.hasAttribute(IGNORE_ATTRIBUTE)
  );
}

/** The parent, crossing shadow boundaries. */
function parentElementOf(element: Element): Element | null {
  return element.parentElement ?? (element.getRootNode() as ShadowRoot).host ?? null;
}

/** Number of ancestors, crossing shadow boundaries. */
function nodeDepth(element: Element): number {
  let depth = 0;
  let node: Node | null = element.parentNode;
  while (node) {
    depth += 1;
    node = node.parentNode ?? (node as ShadowRoot).host ?? null;
  }
  return depth;
}

/** Tag names compare case-insensitively: SVG and MathML report lowercase. */
function isSkippedElement(element: Element): boolean {
  return SKIP_SUBTREES.has(element.localName.toUpperCase());
}

function hasBorderStyle(value: string): boolean {
  return value !== "none" && value !== "hidden";
}

/** Every colour in a computed value; computed styles keep oklch(), lab(), color() … as written. */
function colorsIn(value: string): Rgba[] {
  return (value.match(/\b(?:rgba?|oklab|oklch|lab|lch|color)\([^()]*\)/g) ?? [])
    .map((color) => parseColorOrNull(color))
    .filter((color): color is Rgba => color !== null);
}

/** Mean of the colour stops in a computed gradient `background-image`. */
function gradientColor(value: string, minimumAlpha = 0): Rgb | null {
  if (!value.includes("gradient(")) {
    return null;
  }
  const colors = colorsIn(value);
  if (colors.some((color) => color.a < minimumAlpha)) {
    return null;
  }
  const stops = colors.filter((color) => color.a > 0);
  if (stops.length === 0) {
    return null;
  }
  const mean = (channel: "r" | "g" | "b") =>
    stops.reduce((sum, color) => sum + color[channel], 0) / stops.length;
  return { r: mean("r"), g: mean("g"), b: mean("b") };
}

function isBlended(samples: InspectedElement["samples"]): boolean {
  return Boolean(samples.blendMode) && samples.blendMode !== "normal";
}

/** A background that cannot be themed: text on it is judged by its real colour. */
function keptBackdrop(samples: InspectedElement["samples"]): Backdrop | null {
  const color = inspectableColor(samples.background);
  return color ? { kind: "translucent", color, alpha: color.a } : null;
}

function readBackdrop(samples: InspectedElement["samples"]): Backdrop | null {
  const painted = isBlended(samples) ? inspectableColor(samples.background) : null;
  if (painted) {
    // A blended highlight is judged by its own colour and left as authored.
    return { kind: "translucent", color: painted, alpha: painted.a };
  }
  const gradient = gradientColor(samples.backgroundImage);
  if (gradient) {
    return { kind: "gradient", color: gradient };
  }
  const background = parseColorOrNull(samples.background);
  if (background && isPainted(background) && background.a < 0.82) {
    return { kind: "translucent", color: background, alpha: background.a };
  }
  return null;
}

/** A colour worth mapping: parseable and actually painted (alpha >= 0.05). */
function inspectableColor(value: string): Rgba | null {
  const color = parseColorOrNull(value);
  return color && isPainted(color) ? color : null;
}

/** The colour an html/body style paints: a gradient lies over the background colour. */
function pageSurface(style: CSSStyleDeclaration): Rgba | null {
  const gradient = gradientColor(style.backgroundImage ?? "", 0.82);
  return gradient ? { ...gradient, a: 1 } : opaqueColor(style.backgroundColor);
}

function getOriginalSurface(doc: Document): Rgba {
  const rootStyle = getComputedStyle(doc.documentElement);
  const bodyStyle = doc.body ? getComputedStyle(doc.body) : null;
  return (
    (bodyStyle ? pageSurface(bodyStyle) : null) ??
    pageSurface(rootStyle) ?? { r: 255, g: 255, b: 255, a: 1 }
  );
}

/** Colour properties Nero's rules change, directly or through `currentcolor`. */
const COLOUR_TRANSITION =
  /^(background-color|color|fill|stroke|text-shadow|border-.+-color|(outline|caret|column-rule|text-decoration|text-emphasis|-webkit-text-fill|-webkit-text-stroke)-color)$/;
const TIMED = /[1-9]/;

/**
 * Ends the colour transitions running in `scope`, so its colours are at their
 * final values. A page with `transition: color .3s` would otherwise report the
 * colour it is fading from for every change Nero makes, and fade from the
 * author's colours to Nero's in front of the reader. Transitions of anything
 * else (menus sliding open) are left running.
 */
function endColourTransitions(scope: Document | ShadowRoot): boolean {
  let ended = false;
  for (const animation of scope.getAnimations?.() ?? []) {
    const property = (animation as CSSTransition).transitionProperty;
    if (property && COLOUR_TRANSITION.test(property)) {
      animation.cancel();
      ended = true;
    }
  }
  return ended;
}

/**
 * True when most of what is in view sits on light backgrounds, whatever the
 * page paints behind them (crates.io colours its <body> dark for the header).
 */
function mostlyLightInView(doc: Document): boolean {
  const view = doc.defaultView;
  if (!view || typeof doc.elementFromPoint !== "function") {
    return false;
  }
  let light = 0;
  let total = 0;
  for (const across of [0.2, 0.5, 0.8]) {
    for (const down of [0.15, 0.4, 0.65, 0.9]) {
      let element = doc.elementFromPoint(view.innerWidth * across, view.innerHeight * down);
      let color: Rgba | null = null;
      while (element && element !== doc.body && element !== doc.documentElement) {
        color = opaqueColor(getComputedStyle(element).backgroundColor);
        if (color) {
          break;
        }
        element = element.parentElement;
      }
      total += 1;
      if (color && relativeLuminance(color) > LIGHT_SURFACE_THRESHOLD) {
        light += 1;
      }
    }
  }
  return light * 2 > total;
}

function detectNativeDark(doc: Document): boolean {
  const rootStyle = getComputedStyle(doc.documentElement);
  const bodyStyle = doc.body ? getComputedStyle(doc.body) : null;
  const surface = getOriginalSurface(doc);
  const style = bodyStyle ?? rootStyle;
  const foreground = parseColorOrNull(style.color) ??
    parseColorOrNull(rootStyle.color) ?? { r: 0, g: 0, b: 0, a: 1 };
  const darkSurface = relativeLuminance(surface) < NATIVE_DARK_THRESHOLD;
  if (!darkSurface || mostlyLightInView(doc)) {
    return false;
  }
  const readableLightText =
    contrastRatio(foreground, surface) >= 4.5 &&
    relativeLuminance(foreground) > relativeLuminance(surface);
  const schemes = `${rootStyle.colorScheme ?? ""} ${style.colorScheme ?? ""}`.toLowerCase();
  // A theme-color only names the browser chrome's colour, so it does not
  // outweigh a page that says it is light.
  const declaresDarkScheme =
    schemes.includes("dark") ||
    Boolean(doc.querySelector('meta[name="color-scheme"][content*="dark"]')) ||
    (!schemes.includes("light") && Boolean(doc.querySelector('meta[name="theme-color"][content]')));
  return readableLightText || declaresDarkScheme;
}

/**
 * Nero's rules go in a cascade layer: an `!important` declaration in a layer
 * beats every unlayered `!important` one whatever its specificity, which is how
 * `#app .card p { color: … !important }` themes win or lose. Browsers without
 * layers get the plain rules.
 */
const SUPPORTS_LAYERS = typeof CSSLayerBlockRule !== "undefined";
const LAYER = "nero";
function layered(css: string): string {
  return SUPPORTS_LAYERS ? `@layer ${LAYER} {\n${css}\n}` : css;
}

/** The element's marks other than one. */
function tokensWithout(element: Element, token: string): string[] {
  return (element.getAttribute(ELEMENT_ATTRIBUTE) ?? "")
    .split(" ")
    .filter((mark) => mark && mark !== token);
}

function buildDocumentCss(tokens: ThemeTokens): string {
  const variables = Object.entries(themeVariables(tokens))
    .map(([name, value]) => `${name}: ${value};`)
    .join("\n");

  return `@media screen {
${SEMANTIC_ROOT} {
  ${variables}
  accent-color: var(--nero-link);
  scrollbar-color: var(--nero-border) var(--nero-bg);
}
}
${layered(`@media screen {
${SEMANTIC_ROOT} {
  color-scheme: var(--nero-scheme) !important;
}
/* A page that paints its own image behind everything keeps its colours: Nero
   would otherwise put light text on a light photo or texture. */
${SEMANTIC_ROOT}:not([${PAGE_IMAGE_ATTRIBUTE}], [${PAGE_CLEAR_ATTRIBUTE}]),
${SEMANTIC_ROOT}:not([${PAGE_IMAGE_ATTRIBUTE}], [${PAGE_CLEAR_ATTRIBUTE}]) body {
  background-color: var(--nero-bg) !important;
}
${SEMANTIC_ROOT}:not([${PAGE_IMAGE_ATTRIBUTE}]) body {
  color: var(--nero-text) !important;
}
/* A gradient would paint over the background colour above. */
${SEMANTIC_ROOT}[${PAGE_GRADIENT_ATTRIBUTE}],
${SEMANTIC_ROOT}[${PAGE_GRADIENT_ATTRIBUTE}] body {
  background-image: none !important;
}
${SEMANTIC_ROOT} :is(${EDITABLE_SELECTOR}) :where(*),
${SEMANTIC_ROOT}[${DESIGN_MODE_ATTRIBUTE}] body :where(*) {
  color: inherit !important;
  background-color: transparent !important;
}
/* Links the author left unstyled. Author-coloured links are sampled like any
   other text. */
${SEMANTIC_ROOT} [${ELEMENT_ATTRIBUTE}~="${LINK_TOKEN}"] {
  color: var(--nero-link) !important;
}
${SEMANTIC_ROOT} [${ELEMENT_ATTRIBUTE}~="${LINK_TOKEN}"]:visited {
  color: var(--nero-visited) !important;
}
/* Regions painted by a canvas or image keep the page's own light controls. */
${SEMANTIC_ROOT} [${ELEMENT_ATTRIBUTE}~="${UNMAPPED_TOKEN}"] {
  color-scheme: normal;
}
/* Things sampling cannot reach. */
${SEMANTIC_ROOT} :where(input[type="checkbox"], input[type="radio"], input[type="range"], input[type="color"]) {
  accent-color: var(--nero-link);
}
${SEMANTIC_ROOT} :where(input, textarea)::placeholder {
  color: var(--nero-muted) !important;
  opacity: 1 !important;
}
${SEMANTIC_ROOT} [${ELEMENT_ATTRIBUTE}~="${UNMAPPED_TOKEN}"] :where(input, textarea)::placeholder {
  color: GrayText !important;
}
${SEMANTIC_ROOT} :where(input, textarea):-webkit-autofill {
  -webkit-text-fill-color: var(--nero-input-text) !important;
  box-shadow: 0 0 0 1000px var(--nero-input-bg) inset !important;
}
${SEMANTIC_ROOT} dialog::backdrop {
  background: rgb(0 0 0 / 62%) !important;
}
/* Deliberately no ::selection rule. PDF text layers (PDF.js, LMS document
   viewers) are transparent text over a painted page and rely on their own
   translucent, colourless highlight; forcing a selection colour painted the
   hidden text, and forcing an opaque background covered the page. */
${SEMANTIC_ROOT} [${ELEMENT_ATTRIBUTE}~="${NO_SHADOW_TOKEN}"] {
  text-shadow: none !important;
}
${SEMANTIC_ROOT} [${ELEMENT_ATTRIBUTE}~="${FILL_TOKEN}"] {
  -webkit-text-fill-color: currentcolor !important;
}
/* What is inside a painted-over colour keeps its own. Weaker than the entry
   rules, so a locked colour nested in another is still painted over. */
${SEMANTIC_ROOT} :where([${ELEMENT_ATTRIBUTE}~="${PINNED_TOKEN}"] *) {
  -webkit-text-fill-color: currentcolor !important;
}
/* The variables above belong to the semantic root, so the amount is literal. */
${GRAYSCALE_ROOT} {
  filter: grayscale(${tokens.grayscale}) !important;
}
}`)}
`;
}

function buildShadowCss(): string {
  return `@media screen {
:host {
  color: var(--nero-text, #f4f1ea);
}
}
${layered(`@media screen {
:host [${ELEMENT_ATTRIBUTE}~="${NO_SHADOW_TOKEN}"] { text-shadow: none !important; }
:host [${ELEMENT_ATTRIBUTE}~="${FILL_TOKEN}"] { -webkit-text-fill-color: currentcolor !important; }
:host :where([${ELEMENT_ATTRIBUTE}~="${PINNED_TOKEN}"] *) { -webkit-text-fill-color: currentcolor !important; }
}`)}
`;
}

/** The page's own body paint, as the theme found it. */
interface BodyAuthor {
  text: Rgba | null;
  fill: Rgba | null;
  stroke: Rgba | null;
  image: boolean;
  gradient: boolean;
  /** An embedded frame that paints no page background of its own. */
  clear: boolean;
  surface: Rgb;
}

export class ThemeEngine {
  private readonly doc: Document;
  private readonly win: IdleWindow;
  private readonly inspections = new ElementRecords<InspectedElement>();
  private bodyAuthor: BodyAuthor | null = null;
  private readonly shadowStyles = new Map<ShadowRoot, NeroSheet>();
  private readonly shadowObservers = new Map<ShadowRoot, MutationObserver>();
  private readonly queuedElements = new Set<Element>();
  private observer: MutationObserver | null = null;
  private rootObserver: MutationObserver | null = null;
  private desiredRootValue: string | null = null;
  private redetectTimer: number | null = null;
  private redetectFirstRequest = 0;
  /** The page's own root/body colours as of the last detection (clean read). */
  private rootSignature: string | null = null;
  private readonly rootStyleSnapshots = new WeakMap<Element, string>();
  private shadowSweepTimer: number | null = null;
  private stateRules: StateRule[] = [];
  /** Selectors of rules painting with currentColor, as one `:is()` list per property. */
  private currentColorSelectors = { fill: "", stroke: "" };
  /** Elements whose own colour an icon inside them follows (currentColor). */
  private iconHosts = new WeakSet<Element>();
  private stateSheets = new Map<CSSStyleSheet, { length: number; rules: StateRule[] }>();
  private readonly shadowStates = new WeakMap<
    ShadowRoot,
    { signature: string; rules: StateRule[] }
  >();
  private stateScanTimer: number | null = null;
  /** A style sheet arrived since the page's colours were last read. */
  private sheetsChanged = false;
  private lastSheetResample = 0;
  /** An element with a timed transition was seen (see endColourTransitions). */
  private usesTransitions = false;
  private readonly onResourceLoad = (event: Event): void => {
    const target = event.target as Element | null;
    if (target && isSheetElement(target)) {
      this.sheetArrived(target);
    } else if (target?.localName === "img") {
      this.pendingMedia.add(target);
      this.scheduleBatchWork();
    }
  };
  /**
   * Backgrounds an element has only while hovered or focused, for the ones no
   * re-emitted state rule covers: those from sheets a script cannot read, or
   * set through a custom property.
   */
  private readonly stateSurfaces = new Map<Element, Rgba>();
  private readonly onPointerState = (event: Event): void => {
    const path = event.composedPath();
    if (event.type === "pointerdown") {
      // :active takes hold after this event, so look on the next frame.
      this.win.requestAnimationFrame?.(() => this.keepReadable(path));
      return;
    }
    const left = event.type === "pointerout";
    if (!left || (event as PointerEvent).relatedTarget === null) {
      this.updateStateSurfaces(left ? [] : path);
      if (!left) {
        this.keepReadable(path);
      }
    }
  };
  private style: NeroSheet | null = null;
  private attachTimer: number | null = null;
  /** Nero's colours are off while the browser copies the selection. */
  private lifted = false;
  private heals = 0;
  private healWindowStart = 0;
  private healTimer: number | null = null;
  private readonly palette = new Palette();
  private batchHandle: number | null = null;
  private idleHandle: number | null = null;
  private removalsSincePrune = 0;
  /** Set by abandon(): another instance owns the page, so never write again. */
  private abandoned = false;
  /** A 2.0.0 script is still running here and may put its own marks back. */
  private legacyGuard = false;
  /** Inspected elements whose author colors must be re-read before styling. */
  private readonly resampleQueue = new Set<Element>();
  /** Targets of class / ARIA toggles seen since the last frame. */
  private readonly toggled = new Set<Element>();
  private prioritiseNext = false;
  /** Inline colour changes per element, and the elements that change too often. */
  private readonly styleChurn = new WeakMap<Element, { start: number; count: number }>();
  private animated = new WeakSet<Element>();
  /** Rules for editor content by selector; null when nothing needs restating. */
  private readonly editorRules = new Map<string, EditorRule | null>();
  private readonly dirtyEditors = new Set<Element>();
  /** Containers found to be pictures (see regions.ts). */
  private pictures = new WeakSet<Element>();
  /** Which shape each SVG label sits on, and which shapes carry one. */
  private labelUnder = new WeakMap<Element, Element>();
  private labelledShapes = new WeakSet<Element>();
  /** Outermost <svg> elements already analysed; true when they have labels. */
  private drawings = new WeakMap<Element, boolean>();
  /** Canvases and images not yet checked for a picture container. */
  private readonly pendingMedia = new Set<Element>();
  private state: EngineState = {
    config: null,
    overrideNativeDark: false,
    tokens: null,
    nativeDark: false,
    hasApplied: false,
  };

  constructor(doc: Document = document, win: Window = window) {
    this.doc = doc;
    this.win = win as IdleWindow;
    this.palette.onAdd = (entry) => this.appendPaletteRule(entry);
    this.palette.boost = SUPPORTS_LAYERS ? "" : ":not(#\\#):not(#\\#)";
  }

  /** The CSS colour Nero currently paints for one role of an element (tests/debugging). */
  paletteValue(element: Element, role: PaletteRole): string | null {
    for (const token of (element.getAttribute(ELEMENT_ATTRIBUTE) ?? "").split(" ")) {
      const entry = this.palette.byToken(token);
      if (entry && token === entry.token && entry.role === role) {
        return entry.value;
      }
    }
    return null;
  }

  get status(): {
    active: boolean;
    semanticActive: boolean;
    nativeDark: boolean;
    mode: ThemeConfig["mode"];
    refused: boolean;
  } {
    return {
      refused: this.style?.refused === true,
      active: this.doc.documentElement.hasAttribute(ROOT_ATTRIBUTE) && this.state.config !== null,
      semanticActive: this.doc.documentElement.getAttribute(ROOT_ATTRIBUTE) === SEMANTIC_VALUE,
      nativeDark: this.state.nativeDark,
      mode: this.state.config?.mode ?? "original",
    };
  }

  apply(config: ThemeConfig, options: ApplyOptions = {}): void {
    if (this.abandoned) {
      return;
    }
    const overrideNativeDark = options.overrideNativeDark === true;
    if (
      this.state.hasApplied &&
      this.state.config !== null &&
      this.state.overrideNativeDark === overrideNativeDark &&
      themeConfigsEqual(this.state.config, config)
    ) {
      return;
    }

    const tokens = buildThemeTokens(config);
    const root = this.doc.documentElement;

    if (!tokens) {
      this.clear();
      this.state.config = { ...config };
      return;
    }

    // Detection must see the page's own styling, so it is cached from the
    // first apply and only recomputed after a clear().
    if (!this.state.hasApplied) {
      this.settleColours();
    }
    const nativeDark = this.state.hasApplied ? this.state.nativeDark : detectNativeDark(this.doc);
    if (!this.state.hasApplied) {
      this.rootSignature = this.readAuthorStyles(() => authorRootSignature(this.doc));
    }

    const preserveDarkPage = nativeDark && config.mode !== "grayscale" && !overrideNativeDark;
    if (preserveDarkPage) {
      this.teardownPageRendering();
      this.state = {
        config: { ...config },
        overrideNativeDark,
        tokens,
        nativeDark,
        hasApplied: true,
      };
      this.ensureRootObserver();
      return;
    }

    const previousMode = this.state.config?.mode;
    const wasSemantic = Boolean(
      previousMode && previousMode !== "grayscale" && previousMode !== "original",
    );
    const isSemantic = config.mode !== "grayscale";
    // Palette entries recompute from the new tokens by themselves. Only
    // elements whose marks were derived from token-dependent values need
    // another pass, and only when the scheme (light/dark) is unchanged.
    const sameScheme = this.state.tokens?.scheme === tokens.scheme;

    this.state = {
      config: { ...config },
      overrideNativeDark,
      tokens,
      nativeDark,
      hasApplied: true,
    };

    this.palette.setTokens(tokens);
    this.refreshCurrentColorSelectors();
    this.doc.addEventListener("load", this.onResourceLoad, true);
    this.watchPointerState(isSemantic);
    this.watchCopy(isSemantic);

    if (wasSemantic && !isSemantic) {
      this.clearElements();
      this.clearShadowStyles();
    }

    if (isSemantic) {
      this.restyleExistingElements(wasSemantic && sameScheme);
      if (this.inspections.size === 0) {
        this.inspectInitialPage();
      }
    }

    this.installStyle(tokens);
    this.desiredRootValue = isSemantic ? SEMANTIC_VALUE : GRAYSCALE_VALUE;
    root.setAttribute(ROOT_ATTRIBUTE, this.desiredRootValue);
    root.toggleAttribute(DESIGN_MODE_ATTRIBUTE, this.doc.designMode === "on");
    this.updatePageAttributes();
    // Asking for running animations makes the browser restyle the page at once.
    if (this.usesTransitions) {
      this.settleColours();
    }
    this.ensureRootObserver();

    if (isSemantic) {
      this.ensureObserver();
    } else {
      this.stopObserver();
      this.clearElements();
    }
  }

  /** How the page paints its own background; known for certain once it has a body. */
  private updatePageAttributes(): void {
    const root = this.doc.documentElement;
    const page = this.desiredRootValue === SEMANTIC_VALUE ? this.getBodyAuthor() : null;
    root.toggleAttribute(PAGE_IMAGE_ATTRIBUTE, page?.image === true);
    root.toggleAttribute(PAGE_GRADIENT_ATTRIBUTE, page?.gradient === true);
    root.toggleAttribute(PAGE_CLEAR_ATTRIBUTE, page?.clear === true);
  }

  /** See endColourTransitions. True when any colour was still fading. */
  private settleColours(): boolean {
    let ended = endColourTransitions(this.doc);
    for (const root of this.shadowStyles.keys()) {
      ended = endColourTransitions(root) || ended;
    }
    return ended;
  }

  clear(): void {
    if (this.abandoned) {
      return;
    }
    this.bodyAuthor = null;
    this.sheetsChanged = false;
    this.stopRootObserver();
    this.teardownPageRendering();
    this.state = {
      config: null,
      overrideNativeDark: false,
      tokens: null,
      nativeDark: false,
      hasApplied: false,
    };
  }

  /**
   * Watches the root and body for page code that undoes or invalidates the
   * theme: attribute resets, removal of Nero's stylesheet, and the page
   * switching its own light/dark theme after load.
   */
  private ensureRootObserver(): void {
    if (!this.rootObserver) {
      this.rootObserver = new MutationObserver((records) => {
        let heal = false;
        let redetect = false;
        for (const record of records) {
          if (record.type === "childList") {
            heal = true;
            if (record.target === this.doc.documentElement) {
              this.observeBody();
            }
          } else if (record.attributeName === ROOT_ATTRIBUTE) {
            heal = true;
          } else if (record.attributeName === "style") {
            // Scroll variables and scroll locks rewrite these constantly; only a
            // change to a colour-bearing property matters.
            const target = record.target as HTMLElement;
            const snapshot = inlineSnapshot(target);
            if (snapshot !== this.rootStyleSnapshots.get(target)) {
              this.rootStyleSnapshots.set(target, snapshot);
              redetect = true;
            }
          } else {
            if (this.legacyGuard && record.attributeName === "class") {
              removeLegacyRootClasses(this.doc.documentElement);
            }
            redetect = true;
          }
        }
        if (heal) {
          this.healRoot();
        }
        if (redetect) {
          this.scheduleRedetect();
        }
      });
    }
    const options = { attributes: true, attributeFilter: ROOT_WATCHED_ATTRIBUTES };
    this.rootObserver.observe(this.doc.documentElement, { ...options, childList: true });
    if (this.doc.head) {
      this.rootObserver.observe(this.doc.head, { childList: true });
    }
    this.observeBody();
  }

  private observeBody(): void {
    for (const element of [this.doc.documentElement, this.doc.body]) {
      if (element && !this.rootStyleSnapshots.has(element)) {
        this.rootStyleSnapshots.set(element, inlineSnapshot(element as HTMLElement));
      }
    }
    if (this.rootObserver && this.doc.body) {
      this.rootObserver.observe(this.doc.body, {
        attributes: true,
        attributeFilter: ROOT_WATCHED_ATTRIBUTES,
      });
    }
  }

  private stopRootObserver(): void {
    this.rootObserver?.disconnect();
    this.rootObserver = null;
    if (this.shadowSweepTimer !== null) {
      this.win.clearTimeout(this.shadowSweepTimer);
      this.shadowSweepTimer = null;
    }
    if (this.redetectTimer !== null) {
      this.win.clearTimeout(this.redetectTimer);
      this.redetectTimer = null;
    }
  }

  /** Puts back the root attribute or stylesheet when page code removed them. */
  /**
   * Page code that keeps removing what Nero adds, answered at once each time,
   * would trade turns with it forever and freeze the tab. Past a few in a
   * second, the next answer waits.
   */
  private mustWaitToHeal(): boolean {
    const now = Date.now();
    if (now - this.healWindowStart > 1000) {
      this.healWindowStart = now;
      this.heals = 0;
    }
    this.heals += 1;
    if (this.heals <= HEAL_LIMIT) {
      return false;
    }
    this.healTimer ??= this.win.setTimeout(() => {
      this.healTimer = null;
      this.healRoot();
    }, HEAL_BACKOFF_MS);
    return true;
  }

  private clearHealTimer(): void {
    if (this.healTimer !== null) {
      this.win.clearTimeout(this.healTimer);
      this.healTimer = null;
    }
  }

  private healRoot(): void {
    if (this.legacyGuard) {
      this.removeLegacyMarks();
    }
    const tokens = this.state.tokens;
    if (!tokens || this.desiredRootValue === null || this.lifted) {
      return;
    }
    const root = this.doc.documentElement;
    const lost = root.getAttribute(ROOT_ATTRIBUTE) !== this.desiredRootValue;
    if ((lost || !this.style?.isConnected) && this.mustWaitToHeal()) {
      return;
    }
    if (lost) {
      root.setAttribute(ROOT_ATTRIBUTE, this.desiredRootValue);
    }
    this.attachSheets();
    if (!this.style?.isConnected) {
      this.style?.remove();
      this.style = null;
      this.installStyle(tokens);
    }
  }

  /** Puts back constructed sheets that page code dropped. */
  private attachSheets(): void {
    this.style?.attach();
    for (const style of this.shadowStyles.values()) {
      style.attach();
    }
  }

  private watchSheets(): void {
    if (this.attachTimer === null && this.style?.isConstructed) {
      this.attachTimer = this.win.setInterval(() => this.attachSheets(), ATTACH_CHECK_MS);
    }
  }

  private unwatchSheets(): void {
    if (this.attachTimer !== null) {
      this.win.clearInterval(this.attachTimer);
      this.attachTimer = null;
    }
  }

  /**
   * Debounced: a page that keeps changing these attributes is detected once it
   * pauses, and at the latest REDETECT_MAX_WAIT_MS after the first change.
   */
  private scheduleRedetect(): void {
    const now = Date.now();
    if (this.redetectTimer !== null) {
      if (now - this.redetectFirstRequest >= REDETECT_MAX_WAIT_MS) {
        return;
      }
      this.win.clearTimeout(this.redetectTimer);
    } else {
      this.redetectFirstRequest = now;
    }
    const wait = Math.min(
      REDETECT_DELAY_MS,
      REDETECT_MAX_WAIT_MS - (now - this.redetectFirstRequest),
    );
    this.redetectTimer = this.win.setTimeout(
      () => {
        this.redetectTimer = null;
        this.redetectNativeDark();
      },
      Math.max(0, wait),
    );
  }

  /**
   * Native-dark detection normally runs once. A page that applies or toggles
   * its own dark theme later changes root/body attributes; re-run detection
   * with Nero's rules off and switch between theming and standing down.
   */
  private redetectNativeDark(): void {
    const config = this.state.config;
    if (
      !config ||
      !this.state.tokens ||
      config.mode === "grayscale" ||
      this.state.overrideNativeDark
    ) {
      return;
    }
    const { nativeDark, signature, body } = this.readAuthorStyles(() => ({
      nativeDark: detectNativeDark(this.doc),
      signature: authorRootSignature(this.doc),
      body: this.readBodyAuthor(),
    }));
    if (nativeDark !== this.state.nativeDark) {
      this.refresh();
    } else if (signature !== this.rootSignature) {
      // The page re-coloured itself (a theme class on <body>): read it all again.
      this.rootSignature = signature;
      this.resampleAll({ body });
    }
  }

  private teardownPageRendering(): void {
    this.doc.removeEventListener("load", this.onResourceLoad, true);
    this.watchPointerState(false);
    this.watchCopy(false);
    this.clearHealTimer();
    if (this.stateScanTimer !== null) {
      this.win.clearTimeout(this.stateScanTimer);
      this.stateScanTimer = null;
    }
    this.stateRules = [];
    this.stateSheets = new Map();
    this.unwatchSheets();
    this.stopObserver();
    this.cancelScheduledWork();
    this.clearElements();
    this.clearShadowStyles();
    this.style?.remove();
    this.style = null;
    this.palette.clear();

    const root = this.doc.documentElement;
    root.removeAttribute(ROOT_ATTRIBUTE);
    this.desiredRootValue = null;
    root.removeAttribute(DESIGN_MODE_ATTRIBUTE);
    root.removeAttribute(PAGE_IMAGE_ATTRIBUTE);
    root.removeAttribute(PAGE_GRADIENT_ATTRIBUTE);
    root.removeAttribute(PAGE_CLEAR_ATTRIBUTE);
    for (const name of ROOT_VARIABLES) {
      root.style.removeProperty(name);
    }
  }

  destroy(): void {
    this.clear();
  }

  /**
   * Stops for good without undoing anything on the page: only this instance's
   * observers, timers and style elements go. Element and root attributes may
   * already belong to the newer content script that asked for this.
   */
  abandon(): void {
    this.doc.removeEventListener("load", this.onResourceLoad, true);
    this.watchPointerState(false);
    this.watchCopy(false);
    this.clearHealTimer();
    if (this.stateScanTimer !== null) {
      this.win.clearTimeout(this.stateScanTimer);
      this.stateScanTimer = null;
    }
    this.unwatchSheets();
    this.stopRootObserver();
    this.stopObserver();
    this.cancelScheduledWork();
    for (const observer of this.shadowObservers.values()) {
      observer.disconnect();
    }
    this.shadowObservers.clear();
    for (const style of this.shadowStyles.values()) {
      style.remove();
    }
    this.shadowStyles.clear();
    this.style?.remove();
    this.style = null;
    this.desiredRootValue = null;
    this.state = { ...this.state, config: null, tokens: null, hasApplied: false };
    this.inspections.clear();
    this.queuedElements.clear();
    this.resampleQueue.clear();
    this.abandoned = true;
  }

  /**
   * A legacy (Darkr) script cannot be told to stop. Keep removing the stylesheet and root classes
   * it may re-create (its element marks do nothing without them).
   */
  guardAgainstLegacy(): void {
    this.legacyGuard = true;
  }

  private removeLegacyMarks(): void {
    removeLegacyRootClasses(this.doc.documentElement);
    for (const style of this.doc.querySelectorAll(`style#${STYLE_ID}, ${LEGACY_STYLE_SELECTOR}`)) {
      if (style !== this.style?.node) {
        style.remove();
      }
    }
  }

  /** Stop observers during navigation teardown; data is restored on next load. */
  suspend(): void {
    this.stopObserver();
    this.stopRootObserver();
    for (const observer of this.shadowObservers.values()) {
      observer.disconnect();
    }
    this.shadowObservers.clear();
    this.cancelScheduledWork();
  }

  /**
   * Re-evaluates the page after its author CSS and body have settled. The
   * initial document_start pass is intentionally optimistic; this second pass
   * fixes late-loaded stylesheets and native dark pages.
   */
  /** A page left alone as dark may have been judged before its content arrived. */
  confirmNativeDark(): void {
    if (this.state.nativeDark && !this.state.overrideNativeDark) {
      this.redetectNativeDark();
    }
  }

  /**
   * The system's appearance changed, so a page with its own light and dark
   * styles has repainted itself. Read it again once its own scripts have run.
   */
  recheckAppearance(): void {
    this.win.setTimeout(() => this.refresh(), APPEARANCE_SETTLE_MS);
  }

  refresh(): void {
    const config = this.state.config;
    if (!config) {
      return;
    }
    const overrideNativeDark = this.state.overrideNativeDark;
    // A themed page is re-read in place: every mark stays until its element has
    // been looked at again, so nothing flashes back to the author's colours.
    if (
      this.state.hasApplied &&
      this.state.tokens &&
      !(this.state.nativeDark && !overrideNativeDark) &&
      config.mode !== "grayscale" &&
      this.inspections.size > 0 &&
      !this.abandoned
    ) {
      // Geometry first, while the layout is still clean: reading the author's
      // colours restyles every element, so do that once, for everything.
      const near = this.viewportElements();
      const { nativeDark, signature, body } = this.readAuthorStyles(() => ({
        nativeDark: detectNativeDark(this.doc),
        signature: authorRootSignature(this.doc),
        body: this.readBodyAuthor(),
      }));
      if (nativeDark === this.state.nativeDark || overrideNativeDark) {
        this.rootSignature = signature;
        this.resampleAll({ near, body });
        return;
      }
    }
    this.clear();
    this.apply(config, { overrideNativeDark });
  }

  /** Re-reads every inspected element, and looks at new ones, those in view first. */
  private resampleAll(known?: { near?: Set<Element> | null; body: BodyAuthor }): void {
    this.bodyAuthor = known?.body ?? null;
    this.sheetsChanged = false;
    this.updatePageAttributes();
    // Everything the engine knows of, plus anything the first pass never saw
    // (shadow roots attached since, content that arrived while observing was off).
    const everything = new Set<Element>(this.inspections.keys());
    for (const element of this.queuedElements) {
      everything.add(element);
    }
    for (const element of this.collectElements(this.doc.documentElement)) {
      everything.add(element);
    }
    const near = known?.near !== undefined ? known.near : this.viewportElements();
    const inView: Element[] = [];
    const rest: Element[] = [];
    for (const element of everything) {
      (near?.has(element) ? inView : rest).push(element);
    }
    this.queuedElements.clear();
    for (const element of [...inView, ...rest]) {
      if (this.inspections.has(element)) {
        this.resampleQueue.add(element);
      }
      this.queuedElements.add(element);
    }
    this.scheduleBatchWork();
  }

  /**
   * Reattach work after the browser restores a page from the back/forward
   * cache. suspend() disconnected every observer; a refresh that re-reads the
   * page in place does not reconnect them, so do it here.
   */
  resume(): void {
    if (this.abandoned || !this.state.config || !this.state.tokens) {
      return;
    }
    if (!(this.state.nativeDark && !this.state.overrideNativeDark)) {
      this.refresh();
    }
    if (!this.state.tokens) {
      return;
    }
    // A natively dark page is still watched, so a later switch to light is seen.
    this.ensureRootObserver();
    const standingDown = this.state.nativeDark && !this.state.overrideNativeDark;
    if (!standingDown && this.state.config?.mode !== "grayscale") {
      this.ensureObserver();
      for (const root of this.shadowStyles.keys()) {
        this.observeShadowRoot(root);
      }
    }
  }

  /**
   * Test and preview hook: finish queued initial work immediately.
   */
  flush(): void {
    this.cancelScheduledWork();
    this.processToggles();
    const queued = [...this.queuedElements];
    this.queuedElements.clear();
    this.processElements(queued);
  }

  /**
   * Shadow roots can be attached after their host was inspected, and the DOM
   * offers no event for it. After the page changes, look again (debounced) at
   * inspected elements that now have an unstyled shadow root.
   */
  private scheduleShadowSweep(): void {
    if (this.shadowSweepTimer !== null) {
      return;
    }
    this.shadowSweepTimer = this.win.setTimeout(() => {
      this.shadowSweepTimer = null;
      if (!this.state.tokens || this.state.config?.mode === "grayscale") {
        return;
      }
      for (const element of this.inspections.keys()) {
        const root = element.shadowRoot;
        if (root && !this.shadowStyles.has(root)) {
          this.attachShadowStyle(root);
          for (const child of root.children) {
            this.queueSubtree(child);
          }
        }
      }
      if (this.queuedElements.size > 0) {
        this.scheduleBatchWork();
      }
    }, SHADOW_SWEEP_DELAY_MS);
  }

  /**
   * Hover, focus and active colours come from the page's readable style sheets
   * (see state-rules.ts). Re-scanned when sheets are added or finish loading.
   */
  /**
   * Notes a style sheet that may recolour what was already read. An inline one
   * seen while the page is still loading is left to the refresh that follows
   * DOMContentLoaded: re-reading a large page twice costs a long pause.
   */
  private sheetArrived(sheet: Element): void {
    this.sheetsChanged ||= sheet.localName === "link" || this.doc.readyState !== "loading";
    this.scheduleStateScan();
  }

  private scheduleStateScan(): void {
    if (this.stateScanTimer !== null) {
      return;
    }
    this.stateScanTimer = this.win.setTimeout(() => {
      this.stateScanTimer = null;
      const tokens = this.state.tokens;
      if (!tokens || this.state.config?.mode === "grayscale" || !this.style) {
        return;
      }
      this.scanStateRules(tokens);
      this.recheckStates();
      this.resampleForSheets();
    }, STATE_SCAN_DELAY_MS);
  }

  /**
   * A sheet that arrives after the page was read (loaded asynchronously, or
   * added by a script) can recolour anything already on it.
   */
  private resampleForSheets(): void {
    if (!this.sheetsChanged) {
      return;
    }
    const now = Date.now();
    if (now - this.lastSheetResample < SHEET_RESAMPLE_GAP_MS) {
      this.scheduleStateScan();
      return;
    }
    this.lastSheetResample = now;
    this.redetectNativeDark();
    if (this.sheetsChanged) {
      this.resampleAll();
    }
  }

  /**
   * Re-reads the page's sheets. A sheet already seen is reused as long as its
   * rule count is unchanged, and when sheets were only added, only their rules
   * are appended to Nero's sheet instead of re-emitting everything.
   */
  private scanStateRules(tokens: ThemeTokens): void {
    const seen = new Map<CSSStyleSheet, { length: number; rules: StateRule[] }>();
    const added: StateRule[] = [];
    let rewrite = false;
    const all: StateRule[] = [];
    for (const sheet of sheetsOf(this.doc)) {
      if (sheet === this.style?.sheet) {
        continue;
      }
      let length = -1;
      try {
        length = sheet.cssRules.length;
      } catch {
        // Cross-origin: nothing to read.
      }
      const known = this.stateSheets.get(sheet);
      if (known && known.length === length) {
        seen.set(sheet, known);
        all.push(...known.rules);
        continue;
      }
      const rules = length < 0 ? [] : (collectSheetStateRules(sheet) ?? []);
      seen.set(sheet, { length, rules });
      all.push(...rules);
      if (known) {
        rewrite = true; // an existing sheet changed: its old rules must go
      } else {
        added.push(...rules);
      }
    }
    for (const sheet of this.stateSheets.keys()) {
      if (!seen.has(sheet)) {
        rewrite = true; // a sheet was removed
      }
    }
    this.stateSheets = seen;
    this.stateRules = all.slice(0, STATE_RULE_LIMIT);
    this.scanShadowStateRules();
    this.refreshCurrentColorSelectors();
    if (rewrite || !this.style) {
      this.installStyle(tokens);
      return;
    }
    for (const rule of added) {
      if (this.stateRules.includes(rule)) {
        this.style.insert(layered(this.stateRuleCss(rule)));
      }
    }
  }

  private watchCopy(on: boolean): void {
    for (const type of ["copy", "cut", "dragstart"]) {
      this.doc.removeEventListener(type, this.onCopy, true);
      if (on) {
        this.doc.addEventListener(type, this.onCopy, true);
      }
    }
  }

  /**
   * Copied or dragged text carries its computed colours with it, so pasted
   * text would arrive light on dark. Nero's colours are lifted while the
   * browser reads the selection, which it does before the next task.
   */
  private readonly onCopy = (event: Event): void => {
    const selection = this.doc.getSelection?.();
    if (
      this.lifted ||
      this.desiredRootValue !== SEMANTIC_VALUE ||
      (event.type !== "dragstart" && (!selection || selection.isCollapsed))
    ) {
      return;
    }
    this.lifted = true;
    const root = this.doc.documentElement;
    root.removeAttribute(ROOT_ATTRIBUTE);
    this.setShadowSheetsDisabled(true);
    this.settleColours();
    this.win.setTimeout(() => {
      this.lifted = false;
      if (this.desiredRootValue !== SEMANTIC_VALUE) {
        return;
      }
      root.setAttribute(ROOT_ATTRIBUTE, SEMANTIC_VALUE);
      this.setShadowSheetsDisabled(false);
      this.settleColours();
    }, 0);
  };

  private watchPointerState(on: boolean): void {
    for (const type of ["pointerover", "pointerout", "focusin", "pointerdown"]) {
      this.doc.removeEventListener(type, this.onPointerState, true);
      if (on) {
        this.doc.addEventListener(type, this.onPointerState, { capture: true, passive: true });
      }
    }
  }

  /**
   * `path` is the event path of what is hovered or focused now. An element on
   * it that had no background when it was read and paints one now is mapped
   * like any other surface until the state ends.
   */
  private updateStateSurfaces(path: readonly EventTarget[]): void {
    if (this.desiredRootValue !== SEMANTIC_VALUE) {
      return;
    }
    const candidates: EventTarget[] = [...path];
    for (const element of [...this.stateSurfaces.keys()]) {
      if (!path.includes(element)) {
        this.stateSurfaces.delete(element);
        this.restyleTree(element);
        if (element.isConnected && element.matches(":focus-within")) {
          candidates.push(element);
        }
      }
    }
    for (const target of candidates) {
      if (!(target instanceof Element) || this.stateSurfaces.has(target)) {
        continue;
      }
      const inspection = this.inspections.get(target);
      if (!inspection || inspection.background || inspection.backdrop || inspection.mask) {
        continue;
      }
      const color = opaqueColor(this.colorAfterFade(target, "background-color"));
      if (color && !this.palette.paints(color)) {
        this.stateSurfaces.set(target, color);
        this.restyleTree(target);
      }
    }
  }

  /** One of the element's colours once a running fade is over, without ending the fade. */
  private colorAfterFade(element: Element, property: "color" | "background-color"): string {
    const style = getComputedStyle(element);
    const painted = style.getPropertyValue(property);
    if (TIMED.test(style.transitionDuration ?? "")) {
      for (const animation of element.getAnimations?.() ?? []) {
        if ((animation as CSSTransition).transitionProperty === property) {
          const frames = (animation.effect as KeyframeEffect | null)?.getKeyframes() ?? [];
          const key = property === "color" ? "color" : "backgroundColor";
          return String(frames[frames.length - 1]?.[key] ?? painted);
        }
      }
    }
    // Inherited text follows the fade of whatever it is inherited from.
    const parent = element.parentElement;
    if (property === "color" && parent && getComputedStyle(parent).color === painted) {
      return this.colorAfterFade(parent, property);
    }
    return painted;
  }

  /**
   * The colour behind an element's text, or null when a picture or gradient
   * makes it unknowable.
   */
  private paintedBehind(element: Element): Rgb | null {
    const layers: Rgba[] = [];
    let node: Element | null = element;
    while (node) {
      const image = getComputedStyle(node).backgroundImage;
      if (image && image !== "none") {
        return null;
      }
      const color = parseCssColor(this.colorAfterFade(node, "background-color"));
      if (color && color.a > 0) {
        layers.push(color);
        if (color.a >= 0.99) {
          break;
        }
      }
      const root: Node = node.getRootNode();
      node = node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
    const base = layers.pop();
    if (!base || base.a < 0.99) {
      return null;
    }
    return layers.reduceRight<Rgb>((under, layer) => mixRgb(under, layer, layer.a), base);
  }

  private textContrast(element: Element): number | null {
    const text = parseCssColor(this.colorAfterFade(element, "color"));
    const behind = text && this.paintedBehind(element);
    return text && behind ? contrastRatio(mixRgb(behind, text, text.a), behind) : null;
  }

  /** State rules can arrive while something is already hovered or focused. */
  private recheckStates(): void {
    let hovered: Element[] = [];
    try {
      hovered = [...this.doc.querySelectorAll(":hover")];
    } catch {
      // A DOM without :hover support has nothing hovered.
    }
    // Innermost first, the order of an event path.
    this.keepReadable(hovered.reverse());
    const focused = this.doc.activeElement;
    if (focused && focused !== this.doc.body) {
      this.keepReadable([focused]);
    }
  }

  /**
   * A state rule is re-emitted with !important, so it can win where the page's
   * own cascade would not let it (`a:hover` over `.menu a:hover`, say, when the
   * latter only restates a colour Nero had already read). Whatever is hard to
   * read under it is taken out of the state rules and keeps the colour it was
   * mapped to.
   */
  private keepReadable(path: readonly EventTarget[]): void {
    if (
      this.desiredRootValue !== SEMANTIC_VALUE ||
      (this.stateRules.length === 0 && !path.some((target) => target instanceof ShadowRoot))
    ) {
      return;
    }
    const around = path.filter(
      (target): target is Element =>
        target instanceof Element &&
        target !== this.doc.documentElement &&
        target !== this.doc.body,
    );
    // The hovered element, its ancestors, and what a rule on them can reach.
    const candidates = new Set<Element>(around);
    for (const element of around.slice(0, 4)) {
      for (const child of element.querySelectorAll("*")) {
        if (candidates.size >= STATE_CHECK_LIMIT) {
          break;
        }
        candidates.add(child);
      }
    }
    for (const element of candidates) {
      if (!element.isConnected || !hasDirectText(element)) {
        continue;
      }
      const before = this.textContrast(element);
      if (before === null || before >= READABLE_CONTRAST) {
        continue;
      }
      // The colour may come from a rule on an element around this one.
      const chain: Element[] = [element];
      for (let node = element.parentElement; node && chain.length < 8; node = node.parentElement) {
        chain.push(node);
      }
      const added: Array<[InspectedElement, Element, string]> = [];
      let after: number | null = before;
      for (const token of [KEEP_TEXT_TOKEN, KEEP_SURFACE_TOKEN]) {
        for (const node of chain) {
          const inspection = this.inspections.get(node);
          if (inspection && !inspection.keep?.includes(token)) {
            inspection.keep = [...(inspection.keep ?? []), token];
            this.setMarks(node, [...tokensWithout(node, token), token]);
            added.push([inspection, node, token]);
          }
        }
        after = this.textContrast(element);
        if (after !== null && after >= READABLE_CONTRAST) {
          break;
        }
      }
      if (after === null || after <= before) {
        for (const [inspection, node, token] of added) {
          inspection.keep = (inspection.keep ?? []).filter((kept) => kept !== token);
          this.setMarks(node, tokensWithout(node, token));
        }
      }
    }
  }

  private restyleTree(root: Element): void {
    const elements = [root, ...root.querySelectorAll("*")].slice(0, STATE_RESTYLE_LIMIT);
    for (const element of elements) {
      const inspection = this.inspections.get(element);
      if (inspection) {
        this.styleInspectedElement(element, inspection);
      }
    }
  }

  /** Re-reads which rules paint with currentColor; icons inspected before then are re-read. */
  private refreshCurrentColorSelectors(): void {
    const found = collectCurrentColorSelectors(this.doc);
    const next = {
      fill: found.fill.length ? `:is(${found.fill.join(", ")})` : "",
      stroke: found.stroke.length ? `:is(${found.stroke.join(", ")})` : "",
    };
    if (
      next.fill === this.currentColorSelectors.fill &&
      next.stroke === this.currentColorSelectors.stroke
    ) {
      return;
    }
    this.currentColorSelectors = next;
    for (const [element, inspection] of this.inspections) {
      if (inspection.fill || inspection.stroke) {
        this.resampleQueue.add(element);
        this.queuedElements.add(element);
      }
    }
    if (this.queuedElements.size > 0) {
      this.scheduleBatchWork();
    }
  }

  private stateCss(): string {
    return this.stateRules.map((rule) => this.stateRuleCss(rule)).join("\n");
  }

  /** `scope` is :root in the document, :host in a shadow root. */
  private stateRuleCss(rule: StateRule, scope = SEMANTIC_ROOT): string {
    const unmapped = `:not([${ELEMENT_ATTRIBUTE}~="${UNMAPPED_TOKEN}"] *)`;
    // A selector that starts at the root (`html.dark a:hover`) keeps its own
    // root compound: it is merged with Nero's, not placed under it.
    const select = (keep: string): string =>
      rule.selectors
        .map((part) => {
          const exclude = keep
            ? `${unmapped}:not(:where([${ELEMENT_ATTRIBUTE}~="${keep}"]))`
            : unmapped;
          if (part.startsWith(":host")) {
            return `${part}${exclude}`;
          }
          return scope === SEMANTIC_ROOT && /^(?::root|html)(?![\w-])/.test(part)
            ? `${scope}${part.replace(/^(?::root|html)/, "")}${exclude}`
            : `${scope} ${part}${exclude}`;
        })
        .join(", ");
    const body: string[] = [];
    let surface = PAGE_SURFACE;
    if (rule.background) {
      const entry = this.palette.quiet("s", rule.background);
      body.push(`${select(KEEP_SURFACE_TOKEN)} { background-color: ${entry.value} !important; }`);
      surface = `e${entry.id}`;
    }
    if (rule.text) {
      const value = this.palette.quiet("t", rule.text, surface).value;
      body.push(`${select(KEEP_TEXT_TOKEN)} { color: ${value} !important; }`);
    }
    if (rule.border) {
      const value = this.palette.quiet("ba", rule.border, surface).value;
      body.push(`${select("")} { border-color: ${value} !important; }`);
    }
    const open = ["@media screen", ...rule.wrappers].map((wrapper) => `${wrapper} {`).join(" ");
    const close = " }".repeat(rule.wrappers.length + 1);
    return `${open} ${body.join(" ")}${close}`;
  }

  private shadowCss(root: ShadowRoot): string {
    const states = (this.shadowStates.get(root)?.rules ?? [])
      .map((rule) => this.stateRuleCss(rule, ":host"))
      .join("\n");
    return `${buildShadowCss()}${this.paletteCss(":host")}\n${layered(states)}`;
  }

  /** Hover and focus colours declared inside shadow roots. */
  private scanShadowStateRules(): void {
    for (const [root, style] of this.shadowStyles) {
      const rules: StateRule[] = [];
      for (const sheet of sheetsOf(root)) {
        if (sheet !== style.sheet && rules.length < STATE_RULE_LIMIT) {
          rules.push(...(collectSheetStateRules(sheet) ?? []));
        }
      }
      const signature = JSON.stringify(rules);
      if (signature !== (this.shadowStates.get(root)?.signature ?? "[]")) {
        this.shadowStates.set(root, { signature, rules });
        style.setText(this.shadowCss(root));
      }
    }
  }

  private paletteCss(scope: string): string {
    return layered(
      this.palette
        .rules(scope)
        .map((css) => `@media screen { ${css} }`)
        .join("\n"),
    );
  }

  private appendPaletteRule(entry: PaletteEntry): void {
    this.style?.insert(layered(`@media screen { ${this.palette.rule(SEMANTIC_ROOT, entry)} }`));
    for (const style of this.shadowStyles.values()) {
      style.insert(layered(`@media screen { ${this.palette.rule(":host", entry)} }`));
    }
  }

  private installStyle(tokens: ThemeTokens): void {
    const css = `${buildDocumentCss(tokens)}${this.paletteCss(SEMANTIC_ROOT)}\n${layered(this.editorCss())}\n${layered(this.stateCss())}`;
    if (this.style) {
      this.style.setText(css);
    } else {
      // First in the document, so the page's own layers rank after Nero's.
      this.style = new NeroSheet(
        this.doc,
        this.doc.head ?? this.doc.documentElement,
        css,
        { id: STYLE_ID, [IGNORE_ATTRIBUTE]: "" },
        true,
      );
      this.watchSheets();
    }
    for (const [root, style] of this.shadowStyles) {
      style.setText(this.shadowCss(root));
    }
  }

  private restyleExistingElements(onlyTokenDependent = false): void {
    if (!this.state.tokens) {
      return;
    }
    for (const [element, inspection] of this.inspections) {
      if (onlyTokenDependent && !inspection.tokenDependent) {
        continue;
      }
      if (!element.isConnected) {
        this.cleanupElement(element);
        this.inspections.delete(element);
        continue;
      }
      this.styleInspectedElement(element, inspection);
    }
  }

  private inspectInitialPage(): void {
    if (!this.state.tokens) {
      return;
    }
    const all: Element[] = [];
    const stack: Element[] = [this.doc.documentElement];
    while (stack.length > 0) {
      const element = stack.pop();
      if (!element || element.hasAttribute(IGNORE_ATTRIBUTE) || isSkippedElement(element)) {
        continue;
      }
      all.push(element);
      if (element.shadowRoot) {
        this.attachShadowStyle(element.shadowRoot);
        // Top-level shadow children only; nested content is reached by the
        // walk itself, so no node is visited twice.
        for (
          let child = element.shadowRoot.lastElementChild;
          child;
          child = child.previousElementSibling
        ) {
          stack.push(child);
        }
      }
      for (let child = element.lastElementChild; child; child = child.previousElementSibling) {
        stack.push(child);
      }
    }
    // The synchronous budget goes to what is in view; the rest is queued in
    // document order.
    let ordered = all;
    if (all.length > INITIAL_ELEMENT_BUDGET) {
      const near = this.viewportElements();
      if (near) {
        ordered = [
          ...all.filter((element) => near.has(element)),
          ...all.filter((element) => !near.has(element)),
        ];
      }
    }
    const initial = ordered.slice(0, INITIAL_ELEMENT_BUDGET);
    for (let index = INITIAL_ELEMENT_BUDGET; index < ordered.length; index += 1) {
      this.queuedElements.add(ordered[index]!);
    }
    this.noteMedia(this.doc.documentElement);
    this.checkPendingMedia();
    // One batched read/write for everything above the fold.
    this.processElements(initial);
    this.scheduleShadowSweep();
    this.scheduleStateScan();
    if (this.queuedElements.size > 0) {
      this.prioritiseViewport();
      this.scheduleIdleWork();
    }
  }

  /**
   * Elements in or near the viewport, found top-down so that clipped content
   * (a menu cut off by `overflow: hidden`, a collapsed list) does not count as
   * visible. At most VIEWPORT_SCAN_LIMIT boxes are measured; the rest are
   * simply not prioritised. Ancestors always precede descendants. Null when
   * nothing is measurable.
   */
  private viewportElements(): Set<Element> | null {
    const body = this.doc.body;
    if (!body) {
      return null;
    }
    const height = this.win.innerHeight || 800;
    const near = new Set<Element>();
    let measured = 0;
    const visit = (element: Element, clipTop: number, clipBottom: number): void => {
      if (measured >= VIEWPORT_SCAN_LIMIT || isSkippedElement(element)) {
        return;
      }
      measured += 1;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        return;
      }
      if (rect.bottom <= clipTop || rect.top >= clipBottom) {
        return;
      }
      near.add(element);
      if (element.shadowRoot) {
        for (const child of element.shadowRoot.children) {
          visit(child, clipTop, clipBottom);
        }
      }
      if (element.childElementCount === 0) {
        return;
      }
      let top = clipTop;
      let bottom = clipBottom;
      if (getComputedStyle(element).overflowY !== "visible") {
        top = Math.max(top, rect.top);
        bottom = Math.min(bottom, rect.bottom);
      }
      for (const child of element.children) {
        visit(child, top, bottom);
      }
    };
    for (const child of body.children) {
      near.add(child);
      visit(child, -height, height * 2);
    }
    return near.size > body.children.length ? near : null;
  }

  /**
   * Moves queued elements inside (or near) the viewport to the front, so a
   * long page restored at a scroll position is themed where the user is
   * looking before the rest.
   */
  private prioritiseViewport(minimum = INITIAL_ELEMENT_BUDGET): void {
    if (this.queuedElements.size < minimum) {
      return;
    }
    const near = this.viewportElements();
    if (!near) {
      return;
    }
    const priority = new Set<Element>();
    for (const element of this.queuedElements) {
      if (near.has(element)) {
        priority.add(element);
      }
    }
    if (priority.size === 0 || priority.size === this.queuedElements.size) {
      return;
    }
    const rest = [...this.queuedElements].filter((element) => !priority.has(element));
    this.queuedElements.clear();
    for (const element of priority) {
      this.queuedElements.add(element);
    }
    for (const element of rest) {
      this.queuedElements.add(element);
    }
  }

  /** Analyses the drawings a batch touches, while layout is still clean. */
  private layoutDrawings(batch: readonly Element[]): void {
    const pending = new Set<Element>();
    for (const element of batch) {
      const svg = outermostSvg(element);
      if (svg && !this.drawings.has(svg)) {
        pending.add(svg);
      }
    }
    for (const svg of pending) {
      const layout = layoutLabels(svg);
      if (!layout) {
        continue;
      }
      this.drawings.set(svg, layout.under.size > 0);
      for (const [label, shape] of layout.under) {
        this.labelUnder.set(label, shape);
        this.labelledShapes.add(shape);
      }
    }
  }

  /**
   * How a shape's fill is treated: "surface" is darkened, "keep" stays as drawn
   * (a dark node with light text), "paint" is contrast-mapped like text.
   */
  private fillRole(element: Element, fill: Rgba): "surface" | "keep" | "paint" {
    const svg = outermostSvg(element);
    if (
      !svg ||
      !this.drawings.get(svg) ||
      !element.matches("rect, circle, ellipse, path, polygon")
    ) {
      return "paint";
    }
    const luminance = relativeLuminance(fill);
    if (this.labelledShapes.has(element)) {
      return luminance > LIGHT_SHAPE ? "surface" : "keep";
    }
    return luminance > BACKGROUND_SHAPE ? "surface" : "paint";
  }

  /** The surface a drawing's label sits on, from the shape under it. */
  private shapeSurface(label: Element): SurfaceInfo | null {
    const shape = this.labelUnder.get(label);
    const inspection = shape ? this.inspections.get(shape) : undefined;
    if (!shape || !inspection?.fill) {
      return null;
    }
    if (this.fillRole(shape, inspection.fill) === "surface") {
      const entry = this.palette.surface(inspection.fill, "fs");
      return { ref: `e${entry.id}`, color: entry.color };
    }
    return { ref: fixedSurface(inspection.fill), color: inspection.fill };
  }

  /** New content in a drawing: analyse it again and restyle its parts. */
  private redraw(added: Element): void {
    const svg = outermostSvg(added);
    if (svg && this.drawings.delete(svg)) {
      for (const element of [svg, ...svg.querySelectorAll("*")]) {
        this.queuedElements.add(element);
      }
    }
  }

  private noteMedia(scope: Element): void {
    if (scope.matches(MEDIA_SELECTOR)) {
      this.pendingMedia.add(scope);
    }
    for (const media of scope.querySelectorAll(MEDIA_SELECTOR)) {
      this.pendingMedia.add(media);
    }
  }

  /** Finds picture containers, and restyles what was already themed in them. */
  private checkPendingMedia(): void {
    const found: Element[] = [];
    const ownBackground = (element: Element): boolean => {
      const known = this.inspections.get(element);
      return known
        ? known.background !== null
        : opaqueColor(getComputedStyle(element).backgroundColor) !== null;
    };
    for (const media of this.pendingMedia) {
      const container = media.isConnected ? pictureContainer(media, ownBackground) : null;
      if (container && !this.pictures.has(container)) {
        this.pictures.add(container);
        found.push(container);
      }
    }
    this.pendingMedia.clear();
    for (const container of found) {
      for (const element of [container, ...container.querySelectorAll("*")]) {
        const inspection = this.inspections.get(element);
        if (inspection) {
          this.styleInspectedElement(element, inspection);
        }
      }
    }
  }

  private isRegionRoot(element: Element): boolean {
    return (
      this.pictures.has(element) ||
      this.animated.has(element) ||
      element.matches(VIEWER_SELECTOR) ||
      this.inspections.get(element)?.samples.imageFill === true
    );
  }

  private isInsideRegion(element: Element): boolean {
    for (let node = parentElementOf(element); node; node = parentElementOf(node)) {
      if (this.isRegionRoot(node)) {
        return true;
      }
    }
    return false;
  }

  private setMarks(element: Element, marks: string[]): void {
    const value = marks.join(" ");
    if (value) {
      if (element.getAttribute(ELEMENT_ATTRIBUTE) !== value) {
        element.setAttribute(ELEMENT_ATTRIBUTE, value);
      }
    } else if (element.hasAttribute(ELEMENT_ATTRIBUTE)) {
      element.removeAttribute(ELEMENT_ATTRIBUTE);
    }
  }

  private collectElements(root: Element): Element[] {
    const elements: Element[] = [];
    const stack: Element[] = [root];
    while (stack.length > 0) {
      const element = stack.pop();
      if (!element || element.hasAttribute(IGNORE_ATTRIBUTE) || isSkippedElement(element)) {
        continue;
      }
      elements.push(element);
      if (element.shadowRoot) {
        this.attachShadowStyle(element.shadowRoot);
        for (
          let child = element.shadowRoot.lastElementChild;
          child;
          child = child.previousElementSibling
        ) {
          stack.push(child);
        }
      }
      for (let child = element.lastElementChild; child; child = child.previousElementSibling) {
        stack.push(child);
      }
    }
    return elements;
  }

  /**
   * Inspects and styles a batch in three phases so layout is never forced
   * between writes: (1) with Nero's rules switched off, read every computed
   * value the batch needs (this also keeps late elements from sampling
   * Nero's own colours); (2) the rules go back on; (3) compute and write,
   * parents before children.
   */
  private processElements(elements: Iterable<Element>): void {
    if (!this.state.tokens) {
      return;
    }
    const batch: Element[] = [];
    for (const element of elements) {
      if (this.prepareElement(element)) {
        batch.push(element);
      }
    }
    if (batch.length === 0) {
      this.sampleEditors();
      return;
    }

    // Flagged elements (class swaps) need the page's own colours, so those
    // batches read with Nero's rules off. Every other batch reads with the
    // rules on and corrects inherited values from the records instead: a
    // document-wide switch costs two full style recalculations per batch.
    const flagged = batch.filter((element) => this.resampleQueue.has(element));
    // A few flagged elements are read with just their own marks lifted (no
    // document-wide recalculation); a whole page worth falls back to the switch.
    const stripMarks = flagged.length > 0 && flagged.length <= STRIP_LIMIT;
    const needsCleanRead = flagged.length > 0 && !stripMarks;
    // Parents first, for reading (a child looks up its parent's original
    // colour) and for writing (a child resolves its surface from the parent).
    const ordered = batch
      .map((element) => ({ element, depth: nodeDepth(element) }))
      .sort((left, right) => left.depth - right.depth);
    const contaminated =
      !needsCleanRead && this.doc.documentElement.getAttribute(ROOT_ATTRIBUTE) === SEMANTIC_VALUE;
    this.layoutDrawings(batch);
    const read = () => {
      if (this.usesTransitions) {
        this.settleColours();
      }
      const fresh = new Map<Element, InspectedElement>();
      const resampled = new Map<Element, InspectedElement>();
      // Records made earlier in this batch, which children inherit from.
      const batchRecords = new Map<Element, InspectedElement>();
      for (const { element } of ordered) {
        const wasFlagged = this.resampleQueue.delete(element);
        const known = this.inspections.has(element);
        if (!known || wasFlagged) {
          const inspection = this.buildInspection(
            element,
            getComputedStyle(element),
            contaminated,
            batchRecords,
          );
          batchRecords.set(element, inspection);
          (known ? resampled : fresh).set(element, inspection);
        }
      }
      return { fresh, resampled };
    };
    const reads = needsCleanRead
      ? this.readAuthorStyles(read)
      : stripMarks
        ? this.readWithoutMarks(flagged, read)
        : read();

    for (const [element, next] of reads.resampled) {
      const previous = this.inspections.get(element);
      if (
        previous &&
        (!samplesEqual(previous.samples, next.samples) ||
          previous.hasDirectText !== next.hasDirectText)
      ) {
        next.surface = previous.surface;
        this.inspections.set(element, next);
      }
    }
    for (const [element, inspection] of reads.fresh) {
      this.inspections.set(element, inspection);
    }

    for (const { element } of ordered) {
      const inspection = this.inspections.get(element);
      if (inspection) {
        this.styleInspectedElement(element, inspection);
        if (element.shadowRoot) {
          this.attachShadowStyle(element.shadowRoot);
        }
        if (element.matches(EDITABLE_SELECTOR)) {
          this.dirtyEditors.add(element);
        }
      }
    }
    this.sampleEditors();
    if (this.usesTransitions) {
      this.settleColours();
    }
  }

  private sampleEditors(): void {
    if (this.dirtyEditors.size === 0) {
      return;
    }
    const roots = [...this.dirtyEditors].filter((root) => root.isConnected);
    this.dirtyEditors.clear();
    // Only look-alikes not seen before cost a style read.
    const unseen: { element: Element; root: Element; selector: string }[] = [];
    for (const root of roots) {
      const elements = root.querySelectorAll("*");
      const count = Math.min(elements.length, MAX_EDITOR_ELEMENTS);
      for (let index = 0; index < count; index += 1) {
        const element = elements[index]!;
        const selector = editorSelector(element, root);
        if (!this.editorRules.has(selector)) {
          this.editorRules.set(selector, null);
          unseen.push({ element, root, selector });
        }
      }
    }
    if (unseen.length === 0) {
      return;
    }
    const added = this.readAuthorStyles(() =>
      unseen.map(({ element, root, selector }) => ({
        selector,
        rule: this.readEditorRule(element, root),
      })),
    );
    for (const { selector, rule } of added) {
      if (rule) {
        this.editorRules.set(selector, rule);
        this.style?.insert(layered(this.editorRuleCss(selector, rule)));
      }
    }
  }

  /** Call with Nero's rules off. */
  private readEditorRule(element: Element, root: Element): EditorRule | null {
    if (element.hasAttribute(IGNORE_ATTRIBUTE) || isSkippedElement(element)) {
      return null;
    }
    const style = getComputedStyle(element);
    const own = opaqueColor(style.backgroundColor);
    const background = own ? this.palette.quiet("s", own) : null;
    // The surface under the text: this element's, an ancestor's inside the
    // editor, or the editor's own.
    let surface: SurfaceRef = background ? `e${background.id}` : PAGE_SURFACE;
    if (!background) {
      let found: Rgba | null = null;
      for (let node = element.parentElement; node && node !== root; node = node.parentElement) {
        found = opaqueColor(getComputedStyle(node).backgroundColor);
        if (found) {
          break;
        }
      }
      surface = found
        ? `e${this.palette.quiet("s", found).id}`
        : (this.inspections.get(root)?.surface ?? this.resolveParentSurface(root)).ref;
    }
    const color = parseColorOrNull(style.color);
    const inherited = element.parentElement ? getComputedStyle(element.parentElement).color : "";
    let text: EditorRule["text"] = null;
    if (color && (background || style.color !== inherited)) {
      if (!isPainted(color)) {
        text = "transparent";
      } else if (UA_LINK_COLORS.has(rgbKey(color)) && element.matches("a[href]")) {
        text = "link";
      } else {
        text = this.palette.quiet("t", color, surface);
      }
    }
    const borderColor = hasBorderStyle(style.borderTopStyle)
      ? inspectableColor(style.borderTopColor)
      : null;
    const border = borderColor ? this.palette.quiet("ba", borderColor, surface) : null;
    return text || background || border ? { text, background, border } : null;
  }

  private editorRuleCss(selector: string, rule: EditorRule): string {
    const body: string[] = [];
    if (rule.background) {
      body.push(`background-color: ${rule.background.value} !important;`);
    }
    if (rule.text) {
      const value =
        rule.text === "link"
          ? "var(--nero-link)"
          : rule.text === "transparent"
            ? "transparent"
            : rule.text.value;
      body.push(`color: ${value} !important;`);
    }
    if (rule.border) {
      body.push(`border-color: ${rule.border.value} !important;`);
    }
    // One prefix for contenteditable regions, one for designMode documents.
    const prefixes = [
      `${SEMANTIC_ROOT} :is(${EDITABLE_SELECTOR})`,
      `${SEMANTIC_ROOT}[${DESIGN_MODE_ATTRIBUTE}] body`,
    ];
    const selectors = prefixes.map((prefix) => `${prefix} ${selector}`).join(", ");
    return `@media screen { ${selectors} { ${body.join(" ")} } }`;
  }

  private editorCss(): string {
    const out: string[] = [];
    for (const [selector, rule] of this.editorRules) {
      if (rule) {
        out.push(this.editorRuleCss(selector, rule));
      }
    }
    return out.join("\n");
  }

  /** Single-element convenience for mutation handlers. */
  private inspectAndStyle(element: Element): void {
    this.processElements([element]);
  }

  /** Filters elements the engine never touches; cleans up newly editable ones. */
  private prepareElement(element: Element): boolean {
    if (
      !element.isConnected ||
      element.hasAttribute(IGNORE_ATTRIBUTE) ||
      element.tagName === "HTML" ||
      element.tagName === "BODY"
    ) {
      return false;
    }
    if (isInsideEditable(element)) {
      if (this.inspections.has(element)) {
        this.cleanupElement(element);
        this.inspections.delete(element);
      }
      const root = editableRoot(element);
      if (root) {
        this.dirtyEditors.add(root);
      }
      return false;
    }
    if (this.inspections.has(element)) {
      return true;
    }
    // Marks on an element the engine has never inspected were copied with it
    // (cloneNode, a framework reusing rendered markup). Reading through them
    // would take Nero's mapped colours for the author's and map them twice.
    if (element.hasAttribute(ELEMENT_ATTRIBUTE)) {
      element.removeAttribute(ELEMENT_ATTRIBUTE);
    }
    return !isSkippedElement(element);
  }

  /**
   * ::before / ::after that generate content (custom checkboxes, dividers,
   * overlays) are styled separately from their element. Only pseudo-elements
   * that actually have content are sampled, and a text colour only when it
   * differs from the element's own (otherwise it inherits the themed colour).
   */
  private readPseudo(element: Element, style: CSSStyleDeclaration): InspectedElement["pseudo"] {
    if (!SAMPLE_PSEUDO) {
      return { before: null, after: null };
    }
    const read = (which: "::before" | "::after"): PseudoSample | null => {
      const pseudo = getComputedStyle(element, which);
      if (pseudo.content === "none" || pseudo.content === "normal" || pseudo.display === "none") {
        return null;
      }
      const masked = isIconMask(pseudo);
      const background = masked ? null : opaqueColor(pseudo.backgroundColor);
      const mask = masked ? inspectableColor(pseudo.backgroundColor) : null;
      const text = pseudo.color !== style.color ? inspectableColor(pseudo.color) : null;
      const border =
        hasBorderStyle(pseudo.borderTopStyle) && pseudo.borderTopWidth !== "0px"
          ? inspectableColor(pseudo.borderTopColor)
          : null;
      return background || mask || text || border ? { background, mask, text, border } : null;
    };
    return { before: read("::before"), after: read("::after") };
  }

  /**
   * `contaminated` is true when Nero's rules are active during the read.
   * Inherited properties (colour, SVG paint) of an element that merely
   * inherits then show Nero's mapped value, so they are replaced by the
   * author's original taken from the parent's record. Properties an element
   * declares itself are unaffected.
   */
  private buildInspection(
    element: Element,
    style: CSSStyleDeclaration,
    contaminated = false,
    pending: ReadonlyMap<Element, InspectedElement> = new Map(),
  ): InspectedElement {
    const textControl = element.matches(NON_TEXT_CONTROL_SELECTOR);
    // Inline `!important` cannot be outranked; what it paints stays as authored.
    const inline = (element as HTMLElement).style;
    const importantInline = (property: string): boolean =>
      Boolean(inline?.getPropertyValue(property)) &&
      inline.getPropertyPriority(property) === "important";
    const keepBackground = importantInline("background-color") || importantInline("background");
    const isSvg = element instanceof SVGElement;
    this.usesTransitions ||= TIMED.test(style.transitionDuration ?? "");
    const samples = sampleStyle(style);
    const pseudo = this.readPseudo(element, style);
    samples.pseudo = JSON.stringify(pseudo);
    const parent = contaminated ? parentElementOf(element) : null;
    const parentStyle = parent ? getComputedStyle(parent) : null;
    /** The author's value for an inherited property, or the sampled one. */
    const original = (
      key: "text" | "fill" | "stroke",
      own: string,
      inherited: string | undefined,
    ): Rgba | null => {
      if (parent && inherited === own) {
        const value = this.authorInherited(parent, key, pending);
        if (value !== undefined) {
          return value;
        }
      }
      return inspectableColor(own);
    };
    const text =
      textControl || importantInline("color")
        ? null
        : samples.textFill
          ? inspectableColor(samples.textFill)
          : original("text", samples.text, parentStyle?.color);
    // currentColor paints follow the text colour; freezing them to today's
    // value would stop them following :hover and :focus.
    const followsColor =
      isSvg &&
      (this.paintIsCurrentColor(element, "fill") || this.paintIsCurrentColor(element, "stroke"));
    const fill =
      isSvg && !this.paintIsCurrentColor(element, "fill")
        ? original("fill", style.fill, parentStyle?.fill)
        : null;
    const stroke =
      isSvg && !this.paintIsCurrentColor(element, "stroke")
        ? original("stroke", style.stroke, parentStyle?.stroke)
        : null;
    const blended = isBlended(samples);
    return {
      background:
        samples.iconMask || blended || keepBackground ? null : opaqueColor(samples.background),
      blended,
      mask: samples.iconMask ? inspectableColor(samples.background) : null,
      text,
      pinned: !textControl && importantInline("color") ? inspectableColor(style.color) : null,
      followsColor,
      fill,
      stroke,
      borders: BORDER_SIDES.map((side) =>
        hasBorderStyle(style[`border${side.property}Style`])
          ? inspectableColor(style[`border${side.property}Color`])
          : null,
      ) as InspectedElement["borders"],
      hasDirectText: !textControl && hasDirectText(element),
      pseudo,
      surface: null,
      backdrop: samples.iconMask
        ? null
        : keepBackground
          ? keptBackdrop(samples)
          : readBackdrop(samples),
      hostStyleSignature: inlineStyleSignature(element),
      samples,
    };
  }

  /**
   * Runs `read` with Nero's semantic rules switched off so computed styles
   * are the page's own. The switch is synchronous, so nothing paints between.
   */
  /** The author's value of an inherited property for `node`'s subtree. */
  private authorInherited(
    parent: Element,
    key: "text" | "fill" | "stroke",
    pending: ReadonlyMap<Element, InspectedElement>,
  ): Rgba | null | undefined {
    if (parent === this.doc.body || parent === this.doc.documentElement) {
      return this.getBodyAuthor()[key];
    }
    // Only the immediate parent: skipping past an unknown one could pick up
    // the wrong ancestor's colour.
    return (pending.get(parent) ?? this.inspections.get(parent))?.[key];
  }

  private getBodyAuthor(): BodyAuthor {
    this.bodyAuthor ??= this.readAuthorStyles(() => this.readBodyAuthor());
    return this.bodyAuthor;
  }

  /** How the page's body paints itself. Call inside readAuthorStyles. */
  private readBodyAuthor(): BodyAuthor {
    const body = this.doc.body ?? this.doc.documentElement;
    const style = getComputedStyle(body);
    const rootStyle = getComputedStyle(this.doc.documentElement);
    this.usesTransitions ||= [style, rootStyle].some((entry) =>
      TIMED.test(entry.transitionDuration ?? ""),
    );
    const background = opaqueColor(style.backgroundColor) ?? opaqueColor(rootStyle.backgroundColor);
    const image = isImageFill(style) || isImageFill(rootStyle);
    const gradient = [style, rootStyle].some((entry) =>
      entry.backgroundImage?.includes("gradient("),
    );
    return {
      text: inspectableColor(style.color),
      fill: inspectableColor(style.fill),
      stroke: inspectableColor(style.stroke),
      image,
      gradient: gradient && !image,
      clear: this.win !== this.win.top && !background && !gradient && !image,
      surface: background ?? { r: 255, g: 255, b: 255 },
    };
  }

  private setShadowSheetsDisabled(disabled: boolean): void {
    for (const style of this.shadowStyles.values()) {
      style.disabled = disabled;
    }
  }

  private readAuthorStyles<T>(read: () => T): T {
    const root = this.doc.documentElement;
    const wasSemantic = root.getAttribute(ROOT_ATTRIBUTE) === SEMANTIC_VALUE;
    if (wasSemantic) {
      root.removeAttribute(ROOT_ATTRIBUTE);
      // Shadow rules cannot see the root attribute, so switch their sheets off.
      this.setShadowSheetsDisabled(true);
    }
    const faded = this.settleColours();
    try {
      return read();
    } finally {
      if (wasSemantic) {
        this.setShadowSheetsDisabled(false);
        root.setAttribute(ROOT_ATTRIBUTE, SEMANTIC_VALUE);
        if (faded) {
          this.settleColours();
        }
      }
    }
  }

  /**
   * Runs `read` with the marks of `elements` lifted, so their own colours are
   * the page's. Only those elements are restyled for the read.
   */
  private readWithoutMarks<T>(elements: readonly Element[], read: () => T): T {
    const saved = elements.map((element) => [element, element.getAttribute(ELEMENT_ATTRIBUTE)]);
    for (const [element] of saved) {
      (element as Element).removeAttribute(ELEMENT_ATTRIBUTE);
    }
    const faded = this.usesTransitions && this.settleColours();
    try {
      return read();
    } finally {
      for (const [element, value] of saved) {
        if (value !== null) {
          (element as Element).setAttribute(ELEMENT_ATTRIBUTE, value as string);
        }
      }
      if (faded) {
        this.settleColours();
      }
    }
  }

  /** Flags a container and its inspected descendants for re-sampling. */
  private markForResample(container: Element): void {
    for (const element of [container, ...container.querySelectorAll("*")]) {
      if (this.inspections.has(element)) {
        this.resampleQueue.add(element);
        this.queuedElements.add(element);
      }
    }
  }

  /**
   * Class and ARIA toggles are handled once per frame. A toggle that leaves the
   * target's own colours alone does not re-read a large subtree (scroll locks,
   * "in view" classes, expanded states); one that changes them does.
   */
  private processToggles(): void {
    const targets = [...this.toggled];
    this.toggled.clear();
    for (const target of targets) {
      if (!target.isConnected) {
        continue;
      }
      const inspection = this.inspections.get(target);
      if (!inspection) {
        this.queueSubtree(target, true);
        this.markForResample(target);
        continue;
      }
      const changed = this.ownColoursChanged(target, inspection);
      const small = target.getElementsByTagName("*").length <= LARGE_SUBTREE;
      if (changed || small) {
        this.queueSubtree(target, true);
        this.markForResample(target);
        if (changed) {
          this.resampleQueue.add(target);
        }
      }
    }
  }

  /** Whether the specified (not computed) fill / stroke of `element` is currentColor. */
  private paintIsCurrentColor(element: Element, property: "fill" | "stroke"): boolean {
    const selector = this.currentColorSelectors[property];
    for (let node: Element | null = element; node; node = node.parentElement) {
      const inline = (node as SVGElement).style?.getPropertyValue(property).trim();
      let value = inline || "";
      if (!value && selector) {
        try {
          if (node.matches(selector)) {
            return true;
          }
        } catch {
          // An unparseable selector from a page sheet.
        }
      }
      value = value || node.getAttribute(property)?.trim() || "";
      if (value && value !== "inherit") {
        return CURRENT_COLOR_VALUE.test(value);
      }
      if (node.localName === "svg" && !(node as SVGElement).ownerSVGElement) {
        return false;
      }
    }
    return false;
  }

  /** The nearest ancestor that declares the colour an icon in `element` follows. */
  private colourHost(element: Element, inspection: InspectedElement): Element | null {
    if (!inspection.text) {
      return null;
    }
    const own = rgbToCss(inspection.text);
    let host: Element = element;
    for (
      let parent = parentElementOf(element);
      parent && parent !== this.doc.body && parent !== this.doc.documentElement;
      parent = parentElementOf(parent)
    ) {
      const text = this.inspections.get(parent)?.text;
      if (!text || rgbToCss(text) !== own) {
        break;
      }
      host = parent;
    }
    const bodyText = this.getBodyAuthor().text;
    return bodyText && rgbToCss(bodyText) === own && host !== element ? null : host;
  }

  /**
   * Counts an inline colour change. An element that keeps changing colour (a
   * hue cycle, a fade) is left as authored: every frame's colour would
   * otherwise become a palette entry and a style rule.
   */
  private becameAnimated(element: Element): boolean {
    const now = Date.now();
    const seen = this.styleChurn.get(element);
    if (!seen || now - seen.start > 1000) {
      this.styleChurn.set(element, { start: now, count: 1 });
      return false;
    }
    seen.count += 1;
    if (seen.count > ANIMATED_CHANGES) {
      this.animated.add(element);
      return true;
    }
    return false;
  }

  private ownColoursChanged(element: Element, previous: InspectedElement): boolean {
    const next = this.readWithoutMarks([element], () =>
      this.buildInspection(
        element,
        getComputedStyle(element),
        this.doc.documentElement.getAttribute(ROOT_ATTRIBUTE) === SEMANTIC_VALUE,
        new Map(),
      ),
    );
    return colourSignature(next) !== colourSignature(previous);
  }

  /**
   * The mapped surface behind an element, taken from the engine's own records
   * (nearest ancestor with a `mappedSurface`, crossing shadow boundaries).
   * Never from live computed style: while the first pass runs the stylesheet
   * is not installed yet, so computed ancestors still show the author's light
   * colours.
   */
  private resolveParentSurface(element: Element): SurfaceInfo {
    const own = this.shapeSurface(element);
    if (own) {
      return own;
    }
    let node: Node | null = element.parentNode;
    while (node) {
      if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE && (node as ShadowRoot).host) {
        node = (node as ShadowRoot).host;
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        const surface =
          this.shapeSurface(node as Element) ?? this.inspections.get(node as Element)?.surface;
        if (surface) {
          return surface;
        }
      } else {
        break;
      }
      node = node.parentNode;
    }
    if (this.getBodyAuthor().image) {
      const color = this.getBodyAuthor().surface;
      return { ref: fixedSurface(color), color };
    }
    return { ref: PAGE_SURFACE, color: this.palette.surfaceColor(PAGE_SURFACE) };
  }

  private styleInspectedElement(element: Element, inspection: InspectedElement): void {
    const tokens = this.state.tokens;
    if (!tokens || !element.isConnected) {
      return;
    }

    if (isInsideEditable(element)) {
      this.cleanupElement(element);
      this.inspections.delete(element);
      return;
    }
    if (inlineStyleSignature(element) !== inspection.hostStyleSignature) {
      this.becameAnimated(element);
      this.cleanupElement(element);
      this.inspections.delete(element);
      this.inspectAndStyle(element);
      return;
    }
    const palette = this.palette;
    if (this.isInsideRegion(element)) {
      inspection.surface = null;
      this.setMarks(element, []);
      return;
    }
    if (this.isRegionRoot(element)) {
      inspection.surface = null;
      const marks = [UNMAPPED_TOKEN];
      if (inspection.text) {
        marks.push(palette.authored(inspection.text).token);
      }
      this.setMarks(element, marks);
      return;
    }
    const parentSurface = this.resolveParentSurface(element);
    const marks: string[] = [];
    let surface = parentSurface;

    const background = inspection.background ?? this.stateSurfaces.get(element);
    if (background) {
      const entry = palette.surface(background);
      marks.push(entry.token);
      surface = { ref: `e${entry.id}`, color: entry.color };
      inspection.surface = surface;
    } else if (inspection.backdrop) {
      // Unmapped gradient/translucent backgrounds stay as authored, so what
      // sits on them is judged against the colour actually painted.
      const backdrop = inspection.backdrop;
      const color =
        backdrop.kind === "gradient"
          ? backdrop.color
          : mixRgb(parentSurface.color, backdrop.color, backdrop.alpha);
      surface = { ref: fixedSurface(color), color };
      inspection.surface = surface;
    } else {
      inspection.surface = null;
    }

    let mappedText: Rgb | null = null;
    // An editable root carries the text colour its content inherits, whether or
    // not it has text of its own yet.
    if (inspection.followsColor) {
      const host = this.colourHost(element, inspection);
      if (host && !this.iconHosts.has(host)) {
        this.iconHosts.add(host);
        const hostInspection = this.inspections.get(host);
        if (hostInspection && host !== element) {
          this.styleInspectedElement(host, hostInspection);
        }
      }
    }
    const bearsText =
      inspection.hasDirectText || this.iconHosts.has(element) || element.matches(EDITABLE_SELECTOR);
    if (inspection.text && bearsText && !isProtectedEditor(element)) {
      if (!element.matches(SKIP_TEXT_INSIDE)) {
        const key = rgbKey(inspection.text);
        const isUaLink = UA_LINK_COLORS.has(key) || UA_VISITED_COLORS.has(key);
        if (isUaLink && element.matches("a:any-link, a[href]")) {
          // Unstyled link: the stylesheet applies the link/visited colours.
          marks.push(LINK_TOKEN);
        } else {
          const entry = isUaLink
            ? palette.linkColor(UA_VISITED_COLORS.has(key))
            : palette.paint("t", inspection.text, surface.ref);
          marks.push(entry.token);
          mappedText = entry.color;
        }
      }
    }

    // The colour is locked inline, but the text is painted with the fill
    // colour, which the element does not set. Only a colour that no longer
    // reads is painted over.
    if (
      inspection.pinned &&
      bearsText &&
      !inspection.samples.textFill &&
      contrastRatio(inspection.pinned, surface.color) < READABLE_CONTRAST
    ) {
      marks.push(palette.paint("tf", inspection.pinned, surface.ref).token, PINNED_TOKEN);
    }

    if (inspection.mask) {
      marks.push(palette.paint("m", inspection.mask, parentSurface.ref).token);
    }

    inspection.tokenDependent =
      surface.ref.startsWith("c") ||
      (inspection.samples.textShadow !== "" && inspection.samples.textShadow !== "none");
    if (this.dropsLightShadow(inspection, mappedText, tokens)) {
      marks.push(NO_SHADOW_TOKEN);
    }
    if (inspection.samples.textFill && bearsText) {
      marks.push(FILL_TOKEN);
    }
    this.borderMarks(inspection, surface.ref, marks);
    this.pseudoMarks(inspection.pseudo.before, "q", surface.ref, marks);
    this.pseudoMarks(inspection.pseudo.after, "r", surface.ref, marks);
    if (inspection.fill) {
      const role = this.fillRole(element, inspection.fill);
      if (role === "surface") {
        marks.push(palette.surface(inspection.fill, "fs").token);
      } else if (role === "paint") {
        marks.push(palette.paint("f", inspection.fill, surface.ref).token);
      }
    }
    if (inspection.stroke) {
      marks.push(palette.paint("k", inspection.stroke, surface.ref).token);
    }

    this.setMarks(element, inspection.keep ? [...marks, ...inspection.keep] : marks);
  }

  /**
   * Light halos (`text-shadow: 0 1px 0 #fff`) designed for dark text turn into
   * a glow once the text is light, so they are dropped on dark schemes.
   */
  private dropsLightShadow(
    inspection: InspectedElement,
    mappedText: Rgb | null,
    tokens: ThemeTokens,
  ): boolean {
    const shadow = inspection.samples.textShadow;
    if (tokens.scheme !== "dark" || !mappedText || !shadow || shadow === "none") {
      return false;
    }
    const textLuminance = relativeLuminance(mappedText);
    return colorsIn(shadow).some(
      (color) => isPainted(color) && relativeLuminance(color) > textLuminance,
    );
  }

  private pseudoMarks(
    sample: PseudoSample | null,
    prefix: "q" | "r",
    surface: SurfaceRef,
    marks: string[],
  ): void {
    if (!sample) {
      return;
    }
    let own = surface;
    if (sample.mask) {
      marks.push(this.palette.paint(`${prefix}m` as "qm" | "rm", sample.mask, surface).token);
    }
    if (sample.background) {
      const entry = this.palette.surface(sample.background, `${prefix}s` as "qs" | "rs");
      marks.push(entry.token);
      own = `e${entry.id}`;
    }
    if (sample.text) {
      marks.push(this.palette.paint(`${prefix}t` as "qt" | "rt", sample.text, own).token);
    }
    if (sample.border) {
      marks.push(this.palette.paint(`${prefix}b` as "qb" | "rb", sample.border, own).token);
    }
  }

  /** Border tokens: one for all four sides when they share a colour, else one per painted side. */
  private borderMarks(inspection: InspectedElement, surface: SurfaceRef, marks: string[]): void {
    const painted = inspection.borders;
    const count = painted.filter((color) => color !== null).length;
    if (count === 0) {
      return;
    }
    const first = painted[0];
    if (
      count === 4 &&
      first &&
      painted.every((color) => color !== null && rgbToCss(color) === rgbToCss(first))
    ) {
      marks.push(this.palette.paint("ba", first, surface).token);
      return;
    }
    BORDER_SIDES.forEach((side, index) => {
      const color = painted[index];
      if (color) {
        marks.push(this.palette.paint(side.role, color, surface).token);
      }
    });
  }

  private attachShadowStyle(root: ShadowRoot): void {
    if (this.shadowStyles.has(root)) {
      return;
    }
    const style = new NeroSheet(root, root, this.shadowCss(root), {
      [IGNORE_ATTRIBUTE]: "",
      "data-nero-shadow-style": "",
    });
    root.host.setAttribute("data-nero-shadow", "");
    this.shadowStyles.set(root, style);
    this.observeShadowRoot(root);
    // Its sheets may hold hover colours of their own.
    this.scheduleStateScan();
  }

  private observeShadowRoot(root: ShadowRoot): void {
    if (this.shadowObservers.has(root)) {
      return;
    }
    const observer = new MutationObserver((records) => {
      this.handleMutations(records);
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: OBSERVED_ATTRIBUTES,
    });
    this.shadowObservers.set(root, observer);
  }

  private clearShadowStyles(): void {
    for (const observer of this.shadowObservers.values()) {
      observer.disconnect();
    }
    this.shadowObservers.clear();
    for (const [root, style] of this.shadowStyles) {
      style.remove();
      root.host.removeAttribute("data-nero-shadow");
    }
    this.shadowStyles.clear();
  }

  private ensureObserver(): void {
    if (this.observer) {
      return;
    }
    this.observer = new MutationObserver((records) => {
      this.handleMutations(records);
    });
    this.observer.observe(this.doc.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: OBSERVED_ATTRIBUTES,
    });
  }

  private handleMutations(records: MutationRecord[]): void {
    for (const record of records) {
      if (record.target === this.style?.node) {
        continue;
      }
      if (record.type === "attributes" && record.attributeName === "style") {
        const target = record.target as Element;
        if (this.animated.has(target)) {
          continue;
        }
        const inspection = this.inspections.get(target);
        if (inspection) {
          const signature = inlineStyleSignature(target);
          if (signature !== inspection.hostStyleSignature) {
            // Re-sample in place, synchronously: the observer callback runs
            // before the next paint, so the element never shows the author's
            // colours in between.
            this.becameAnimated(target);
            this.cleanupElement(target);
            this.inspections.delete(target);
            this.inspectAndStyle(target);
          }
        } else if (target.isConnected && !target.hasAttribute(IGNORE_ATTRIBUTE)) {
          // Never inspected, typically because it was hidden during the scan
          // and a script just revealed it through an inline style.
          this.queuedElements.add(target);
        }
        continue;
      }
      if (record.type === "attributes" && record.attributeName === "media") {
        if (isSheetElement(record.target as Element)) {
          this.sheetArrived(record.target as Element);
        }
        continue;
      }
      if (record.type === "attributes") {
        const target = record.target;
        if (target === this.doc.body) {
          this.bodyAuthor = null;
        }
        if (target === this.doc.body || target === this.doc.documentElement) {
          // Changes to the page's own colours at the root are detected, debounced,
          // by the root observer; they must not re-walk the whole document here.
          continue;
        }
        if (target.nodeType === Node.ELEMENT_NODE) {
          if (record.attributeName && RESAMPLE_ATTRIBUTES.has(record.attributeName)) {
            this.toggled.add(target as Element);
          } else {
            this.queueSubtree(
              target as Element,
              record.attributeName !== "contenteditable" && record.attributeName !== "role",
            );
          }
        }
        continue;
      }

      for (const node of record.removedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          this.cleanupSubtree(node as Element);
          this.removalsSincePrune += 1;
        }
      }
      for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const element = node as Element;
          if (!element.hasAttribute(IGNORE_ATTRIBUTE)) {
            this.redraw(element);
            this.noteMedia(element);
            this.queueSubtree(element);
          }
        } else if (
          node.nodeType === Node.TEXT_NODE &&
          record.target.nodeType === Node.ELEMENT_NODE
        ) {
          const parent = record.target as Element;
          const inspection = this.inspections.get(parent);
          if (inspection) {
            inspection.hasDirectText = hasDirectText(parent);
          }
          if (!parent.hasAttribute(IGNORE_ATTRIBUTE)) {
            this.queuedElements.add(parent);
          }
        }
      }
    }
    if (this.style?.isConstructed) {
      this.attachSheets();
    }
    if (this.removalsSincePrune >= PRUNE_AFTER_REMOVALS) {
      this.pruneDetached();
    }
    if (records.some((record) => record.type === "childList" && record.addedNodes.length > 0)) {
      this.scheduleShadowSweep();
    }
    const sheet = records
      .flatMap((record) => [...record.addedNodes, ...record.removedNodes])
      .find((node) => node.nodeType === Node.ELEMENT_NODE && isSheetElement(node as Element));
    if (sheet) {
      this.sheetArrived(sheet as Element);
    }
    if (this.queuedElements.size > BATCH_SIZE) {
      this.prioritiseNext = true;
    }
    if (this.queuedElements.size > 0 || this.pendingMedia.size > 0 || this.toggled.size > 0) {
      this.scheduleBatchWork();
    }
  }

  /**
   * Drops bookkeeping for elements that left the document without being
   * reported, such as descendants inside shadow trees of removed hosts. The
   * maps hold strong references, so without this they would pin detached DOM.
   */
  private pruneDetached(): void {
    this.removalsSincePrune = 0;
    for (const element of this.inspections.keys()) {
      if (!element.isConnected) {
        this.inspections.delete(element);
      }
    }
    for (const element of this.queuedElements) {
      if (!element.isConnected) {
        this.queuedElements.delete(element);
      }
    }
    for (const root of [...this.shadowStyles.keys()]) {
      if (!root.host.isConnected) {
        this.removeShadowStyle(root);
      }
    }
  }

  private stopObserver(): void {
    this.observer?.disconnect();
    this.observer = null;
  }

  private queueSubtree(root: Element, onlyUninspected = false): void {
    if (
      root.hasAttribute(IGNORE_ATTRIBUTE) ||
      root.tagName === "SCRIPT" ||
      root.tagName === "STYLE"
    ) {
      return;
    }
    this.queuedElements.add(root);
    for (const child of this.collectElements(root).slice(1)) {
      if (onlyUninspected && this.inspections.has(child)) {
        continue;
      }
      if (child.isConnected && !child.hasAttribute(IGNORE_ATTRIBUTE)) {
        this.queuedElements.add(child);
      }
    }
  }

  private scheduleBatchWork(): void {
    if (this.batchHandle !== null || !this.state.tokens) {
      return;
    }
    this.batchHandle = this.win.requestAnimationFrame(() => {
      this.batchHandle = null;
      this.processQueuedBatch();
    });
  }

  private processQueuedBatch(): void {
    // A large burst of new content (a page still loading) is themed where the
    // user is looking first. That first batch is as large as the first pass, or
    // the rest of what is in view shows the page's own dark text for some
    // frames; everything after it is worked through a small batch at a time.
    let size = BATCH_SIZE;
    if (this.prioritiseNext && this.queuedElements.size > BATCH_SIZE) {
      this.prioritiseNext = false;
      this.prioritiseViewport(BATCH_SIZE);
      size = INITIAL_ELEMENT_BUDGET;
    }
    if (this.toggled.size > 0 && this.state.tokens) {
      this.processToggles();
    }
    if (this.pendingMedia.size > 0 && this.state.tokens) {
      this.checkPendingMedia();
    }
    const batch: Element[] = [];
    for (const element of this.queuedElements) {
      if (batch.length >= size) {
        break;
      }
      batch.push(element);
    }
    for (const element of batch) {
      this.queuedElements.delete(element);
    }
    this.processElements(batch);
    if (this.queuedElements.size > 0) {
      this.scheduleBatchWork();
    }
  }

  private scheduleIdleWork(): void {
    if (this.idleHandle !== null) {
      return;
    }
    const process = (deadline?: { timeRemaining(): number }) => {
      this.idleHandle = null;
      const start = Date.now();
      const max = deadline ? 10 : 8;
      while (
        this.queuedElements.size > 0 &&
        Date.now() - start < max &&
        (!deadline || deadline.timeRemaining() > 1)
      ) {
        const slice: Element[] = [];
        for (const element of this.queuedElements) {
          if (slice.length >= IDLE_SLICE_SIZE) {
            break;
          }
          slice.push(element);
        }
        for (const element of slice) {
          this.queuedElements.delete(element);
        }
        this.processElements(slice);
      }
      if (this.queuedElements.size > 0) {
        this.scheduleIdleWork();
      }
    };

    if (this.win.requestIdleCallback) {
      this.idleHandle = this.win.requestIdleCallback(process, { timeout: 350 });
    } else {
      this.idleHandle = this.win.setTimeout(() => process(), 32) as unknown as number;
    }
  }

  private cleanupSubtree(root: Element): void {
    const forget = (element: Element): void => {
      this.queuedElements.delete(element);
      this.resampleQueue.delete(element);
      this.stateSurfaces.delete(element);
      const inspection = this.inspections.get(element);
      if (inspection) {
        // The node may be re-inserted elsewhere (a move reports a removal and
        // an addition). Strip our overrides so it is re-inspected from its
        // original author colors instead of from Nero's mapped ones.
        this.cleanupElement(element);
        this.inspections.delete(element);
      }
      if (element.shadowRoot) {
        this.removeShadowStyle(element.shadowRoot);
      }
    };
    forget(root);
    for (const child of root.querySelectorAll("*")) {
      forget(child);
    }
  }

  private removeShadowStyle(root: ShadowRoot): void {
    this.shadowObservers.get(root)?.disconnect();
    this.shadowObservers.delete(root);
    this.shadowStyles.get(root)?.remove();
    this.shadowStyles.delete(root);
    root.host.removeAttribute("data-nero-shadow");
  }

  private cleanupElement(element: Element): void {
    element.removeAttribute(ELEMENT_ATTRIBUTE);
  }

  private clearElements(): void {
    for (const element of this.inspections.keys()) {
      this.cleanupElement(element);
    }
    this.inspections.clear();
    this.queuedElements.clear();
    this.resampleQueue.clear();
    this.pendingMedia.clear();
    this.toggled.clear();
    this.stateSurfaces.clear();
    this.pictures = new WeakSet();
    this.iconHosts = new WeakSet();
    this.animated = new WeakSet();
    this.editorRules.clear();
    this.dirtyEditors.clear();
    this.drawings = new WeakMap();
    this.labelUnder = new WeakMap();
    this.labelledShapes = new WeakSet();
    this.removalsSincePrune = 0;
  }

  private cancelScheduledWork(): void {
    if (this.batchHandle !== null) {
      this.win.cancelAnimationFrame(this.batchHandle);
      this.batchHandle = null;
    }
    if (this.idleHandle !== null) {
      if (this.win.cancelIdleCallback) {
        this.win.cancelIdleCallback(this.idleHandle);
      } else {
        this.win.clearTimeout(this.idleHandle);
      }
      this.idleHandle = null;
    }
  }
}

export const themeEngineTestUtilities = {
  detectNativeDark,
  buildDocumentCss,
  buildShadowCss,
  STYLE_ID,
  ROOT_ATTRIBUTE,
};
