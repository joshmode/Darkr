import { type Rgb, type Rgba, rgbToCss } from "../shared/color";
import type { ThemeTokens } from "../shared/theme";
import { mapBorderColor, mapSurfaceColor, mapTextColor, parseColorOrNull } from "./color-map";

/**
 * Themed colours are shared. Instead of writing a custom property onto every
 * element, each distinct (role, author colour, surface) combination becomes one
 * numbered entry, elements carry short tokens in one attribute
 * (`data-nero="s3 t7"`), and the stylesheet holds one rule per entry. A
 * configuration change recomputes the entries and rewrites the sheet; elements
 * are not touched.
 */
export type PaletteRole =
  | "s"
  | "t"
  // Text painted over an inline `!important` colour.
  | "tf"
  | "ba"
  | "bt"
  | "br"
  | "bb"
  | "bl"
  | "f"
  | "k"
  // An SVG shape that carries a label: its fill is a surface.
  | "fs"
  // A mask-image icon: its background colour is what draws the glyph.
  | "m"
  // Pseudo-elements: q = ::before, r = ::after; s surface, t text, b border, m icon.
  | "qs"
  | "qt"
  | "qb"
  | "qm"
  | "rs"
  | "rt"
  | "rb"
  | "rm";

/** Where a surface colour comes from: the page token, a fixed colour, or an entry. */
export type SurfaceRef = string;
export const PAGE_SURFACE: SurfaceRef = "bg";

type EntryKind = "surface" | "text" | "border" | "link" | "visited" | "authored";

export interface PaletteEntry {
  readonly id: number;
  readonly role: PaletteRole;
  readonly kind: EntryKind;
  readonly original: Rgba | null;
  readonly surface: SurfaceRef;
  /** CSS colour currently produced for this entry. */
  value: string;
  /** The same colour without alpha, used when it becomes a surface. */
  color: Rgb;
  /** Token written to elements. */
  readonly token: string;
  /** Used by state rules (hover, focus) only; never written to elements. */
  readonly silent: boolean;
  /** Stands in for every colour past the palette cap: the theme's own token. */
  readonly overflow?: boolean;
}

/** A page animating colours must not be able to grow the style sheet without bound. */
export const MAX_PALETTE_ENTRIES = 1500;

const PROPERTY: Record<PaletteRole, string> = {
  s: "background-color",
  t: "color",
  tf: "-webkit-text-fill-color",
  ba: "border-color",
  bt: "border-top-color",
  br: "border-right-color",
  bb: "border-bottom-color",
  bl: "border-left-color",
  f: "fill",
  k: "stroke",
  qs: "background-color",
  qt: "color",
  qb: "border-color",
  qm: "background-color",
  m: "background-color",
  fs: "fill",
  rs: "background-color",
  rt: "color",
  rb: "border-color",
  rm: "background-color",
};

const TEXT_ROLES = new Set<PaletteRole>(["t", "tf", "f", "k", "m", "qt", "qm", "rt", "rm"]);

const PSEUDO: Partial<Record<PaletteRole, string>> = {
  qs: "::before",
  qt: "::before",
  qb: "::before",
  qm: "::before",
  rs: "::after",
  rt: "::after",
  rb: "::after",
  rm: "::after",
};

const hex = (value: number): string => Math.round(value).toString(16).padStart(2, "0");

/** A surface colour that is not an entry (gradient or translucent backdrop). */
export function fixedSurface(color: Rgb): SurfaceRef {
  return `c${hex(color.r)}${hex(color.g)}${hex(color.b)}`;
}

export class Palette {
  private readonly byKey = new Map<string, PaletteEntry>();
  private readonly entries: PaletteEntry[] = [];
  private tokens: ThemeTokens | null = null;
  /**
   * Extra selector appended to every rule. Browsers without cascade layers use
   * it to outrank author `!important` rules that carry ID selectors
   * (`:not(#\#)` adds an ID's specificity per use and matches every element).
   */
  boost = "";
  /** Called when an entry is added, with the CSS rule body for each scope. */
  onAdd: ((entry: PaletteEntry) => void) | null = null;

  get size(): number {
    return this.entries.length;
  }

  clear(): void {
    this.byKey.clear();
    this.entries.length = 0;
    this.tokens = null;
  }

  /** Switches theme and recomputes every entry in creation order. */
  setTokens(tokens: ThemeTokens): void {
    this.tokens = tokens;
    for (const entry of this.entries) {
      this.compute(entry);
    }
  }

  /** Looks an entry up by the token an element carries (for tests and debugging). */
  byToken(token: string): PaletteEntry | undefined {
    return this.entries[Number(token.replace(/^\D+/, ""))];
  }

  surfaceColor(ref: SurfaceRef): Rgb {
    if (ref === PAGE_SURFACE || !this.tokens) {
      return this.tokens?.background ?? { r: 23, g: 24, b: 27 };
    }
    if (ref.startsWith("c")) {
      return {
        r: Number.parseInt(ref.slice(1, 3), 16),
        g: Number.parseInt(ref.slice(3, 5), 16),
        b: Number.parseInt(ref.slice(5, 7), 16),
      };
    }
    return this.entries[Number(ref.slice(1))]?.color ?? this.tokens.background;
  }

  surface(original: Rgba, role: "s" | "qs" | "rs" | "fs" = "s"): PaletteEntry {
    return this.get(role, "surface", original, PAGE_SURFACE);
  }

  paint(
    role: Exclude<PaletteRole, "s">,
    original: Rgba,
    surface: SurfaceRef,
    kind: "text" | "border" = TEXT_ROLES.has(role) ? "text" : "border",
  ): PaletteEntry {
    return this.get(role, kind, original, surface);
  }

  /** A colour for a state rule: tracked and recomputed like any entry, but with no attribute rule. */
  quiet(role: PaletteRole, original: Rgba, surface: SurfaceRef = PAGE_SURFACE): PaletteEntry {
    const kind = role === "s" ? "surface" : TEXT_ROLES.has(role) ? "text" : "border";
    return this.get(role, kind, original, surface, true);
  }

  /** The author's own text colour, restored where Nero stands aside. */
  authored(original: Rgba): PaletteEntry {
    return this.get("t", "authored", original, PAGE_SURFACE);
  }

  /** The theme's own link / visited colour as a text entry. */
  linkColor(visited: boolean): PaletteEntry {
    return this.get("t", visited ? "visited" : "link", null, PAGE_SURFACE);
  }

  /** Whether `color` is a surface colour of this palette, not one of the page's. */
  paints(color: Rgba): boolean {
    const value = rgbToCss(color);
    return this.entries.some((entry) => entry.kind === "surface" && entry.value === value);
  }

  /** CSS rules for every entry, each prefixed with `scope` (a selector ending before the attribute). */
  rules(scope: string): string[] {
    return this.entries
      .filter((entry) => !entry.silent)
      .map((entry) => rule(scope, entry, this.boost));
  }

  rule(scope: string, entry: PaletteEntry): string {
    return rule(scope, entry, this.boost);
  }

  private get(
    role: PaletteRole,
    kind: EntryKind,
    original: Rgba | null,
    surface: SurfaceRef,
    silent = false,
  ): PaletteEntry {
    let key = `${silent ? "q" : ""}${role}|${kind}|${original ? rgbToCss(original) : ""}|${surface}`;
    const known = this.byKey.get(key);
    if (known) {
      return known;
    }
    const overflow = this.entries.length >= MAX_PALETTE_ENTRIES && original !== null;
    if (overflow) {
      key = `${silent ? "q" : ""}${role}|${kind}|overflow`;
      const shared = this.byKey.get(key);
      if (shared) {
        return shared;
      }
    }
    const id = this.entries.length;
    const entry: PaletteEntry = {
      id,
      role,
      kind,
      original,
      surface,
      value: "transparent",
      color: { r: 0, g: 0, b: 0 },
      token: `${role}${id}`,
      silent,
      ...(overflow ? { overflow: true } : {}),
    };
    this.byKey.set(key, entry);
    this.entries.push(entry);
    this.compute(entry);
    if (!silent) {
      this.onAdd?.(entry);
    }
    return entry;
  }

  private compute(entry: PaletteEntry): void {
    const tokens = this.tokens;
    if (!tokens) {
      return;
    }
    let value: string;
    if (entry.kind === "link") {
      value = rgbToCss(tokens.link);
    } else if (entry.kind === "visited") {
      value = rgbToCss(tokens.visited);
    } else if (entry.overflow) {
      value = rgbToCss(
        entry.kind === "surface"
          ? tokens.background
          : entry.kind === "border"
            ? tokens.border
            : tokens.text,
      );
    } else if (!entry.original) {
      value = "transparent";
    } else if (entry.kind === "authored") {
      value = rgbToCss(entry.original);
    } else if (entry.kind === "surface") {
      value = mapSurfaceColor(entry.original, tokens);
    } else if (entry.kind === "border") {
      value = mapBorderColor(entry.original, this.surfaceColor(entry.surface), tokens);
    } else {
      value = mapTextColor(entry.original, this.surfaceColor(entry.surface), tokens);
    }
    entry.value = value;
    const parsed = parseColorOrNull(value);
    entry.color = parsed ? { r: parsed.r, g: parsed.g, b: parsed.b } : entry.color;
  }
}

function rule(scope: string, entry: PaletteEntry, boost: string): string {
  return `${scope} [data-nero~="${entry.token}"]${boost}${PSEUDO[entry.role] ?? ""} { ${PROPERTY[entry.role]}: ${entry.value} !important; }`;
}
