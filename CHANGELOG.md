# Changelog

## 2.1.0 - 2026-12-22

### Changed
- Removed the "Page surface / Text / Link / Muted" preview strip from the
  popup and settings; changes already show live on the page.
- Darkr is now **Nero**, with a new crescent logo, icons and wordmark.
  Settings exported from Darkr can still be imported.
- The extension and store listings are named **Nero Reader**. The popup and
  settings headers show the wordmark alone.

### Fixed (launch readiness review)
- Sites that forbid inline styles are themed in Safari.
- The settings page and popup fit a phone screen, with larger touch targets,
  and the setup steps match Safari on a Mac and on an iPhone.
- Hover text stays readable in Sepia and Warm Light; nested and shadow-page
  hover effects are themed.
- A page is themed again when the system switches from dark to light, and when
  a site changes its own theme.
- A light site with a dark page background is no longer taken for a dark one.
- Copied text keeps the page's colours, not Nero's.
- Dark inline colours marked `!important` stay readable.
- A page that keeps removing Nero's marker can no longer freeze the tab.
- Two windows changing settings no longer overwrite each other. Removing one
  site rule can be undone.
- Very large pages pause for less time while they are themed.
- A list that renders late no longer shows dark text on the dark page for a
  moment.
- The French and Spanish wording has been proofread.

### Fixed (pre-launch review, N-01 to N-10)
- Grayscale mode works again; it had no visible effect (N-01).
- In the popup, setting a site back to the default look no longer makes the next
  change apply to every site (N-02).
- Pages that fade their colours (`transition: color .3s`) stay themed and no
  longer flash from light to dark (N-03).
- Transparent embedded frames, such as full-page overlays, no longer hide the
  page behind them (N-04).
- Hover and focus highlights that use a named colour, a custom property or a
  cross-origin style sheet stay readable (N-05).
- Text on a gradient page, or on a gradient written with `oklch()`, is readable,
  and a page with a dark gradient counts as already dark (N-06).
- Style sheets that load after the page are themed (N-07).
- Text coloured with `-webkit-text-fill-color` is themed (N-08).
- XML feeds and foreign elements no longer stop theming with an error (N-09).
- The toolbar badge is right after going Back (N-10).

### Fixed (lead review, L-01 to L-07)
- Going back to a page restored from the back/forward cache keeps theming new
  content and heals a removed style sheet (L-01).
- A failed storage read no longer lets the shortcut, popup or settings page
  save defaults over your site rules; they say the settings could not be
  loaded instead (L-02).
- A popup preview arriving just after a site was turned off no longer themes
  it again (L-03).
- Turning on "Leave embedded documents alone" on a subdomain keeps the rule it
  inherits from its parent domain (L-04).
- The Alt+Shift+D shortcut turns a site on while the system appearance is light
  and Darkr follows it (L-05).
- Settings accepts internationalised hostnames such as bücher.de (L-06).
- Content cloned from a themed part of the page is read from the author's
  colours, not re-mapped from Darkr's (L-07).

### Fixed (production-readiness review)
- **Updating the extension no longer breaks open tabs (R-01).** The newly
  injected script announces itself with a DOM event; the older one stops without
  touching the page, and the new one clears what 2.0.0 or an earlier instance
  left behind before it reads the page's colours.
- Toolbar icons drawn with `mask-image` stay visible (R-02).
- Pages painted by a canvas or image (PDF viewers) and the form fields, ink and
  comments laid over them keep readable colours; `mix-blend-mode` highlights and
  PDF.js find highlights are left as authored (R-03, R-12, R-18).
- Labelled SVG diagrams and SVG-rendered pages are readable (R-04); `currentColor`
  SVG icons follow the text colour and `:hover` again (R-21).
- Rich-text editors: the editable root carries the text colour, and colours
  applied inside are restated through the style sheet, still without writing
  into editable content (R-05).
- Darkr's rules sit in a cascade layer, so author `!important` rules with ID
  selectors no longer win; inline `!important` backgrounds are left alone (R-06).
- Migration from schema 1 with Original as the default keeps the sites you had
  opted in themed (R-07).
- Class/ARIA toggles, scroll-variable churn on `<html>`, refreshes and
  configuration previews no longer cost whole-document recalculations or
  repeated native-dark detection (R-08, R-09, R-17); no flash of unthemed cards
  after DOMContentLoaded (R-10).
- Text over `url()` background images keeps the author's colours (R-11).
- A **Never** rule on a frame's own host leaves that frame alone, and the popup has a "Leave embedded documents alone" switch that skips every embedded frame of the current site (R-13).
- Pages with their own `url()` background on `<body>`/`<html>` keep their colours (R-11); browsers without cascade layers outrank ID-selector `!important` author rules by selector weight (R-06).
- Importing a file that is not a Darkr export is refused (R-14).
- Colour-animating pages cannot grow the style sheet without bound (R-16).
- The popup shows and edits inherited subdomain rules and keeps their policy
  (R-19), and explains a locked "All sites" scope and a natively dark page (R-25).
- State rules that start at the root (`html.dark a:hover`) match, and a new
  style sheet only appends its rules (R-20).
- The preview "Page" label and the welcome sample are translated; shortcut hints
  say Option on a Mac (R-22).

### Changed (review)
- Version 2.1.0; `check-manifest-version` also requires a dated changelog entry
  and a version newer than any `vX.Y.Z` release tag (R-15).
- `tests/performance.mjs` asserts budgets; CI also runs `test:contrast` and
  `test:perf` (R-24).
- Theme variables are no longer written inline on `<html>`.
- No `Object.hasOwn` / `Array.prototype.at`; Safari baseline documented (R-26).

### Fixed
- Text inside cards, headers and panels was unreadable on first load (E-01).
- Transparent text (PDF.js text layers, gradient headings) was repainted opaque,
  and partially transparent text lost its alpha (E-02).
- Embedded frames ignored the top site's rule; `srcdoc`/`about:blank`/`blob:`
  frames were never themed (E-03).
- Darkr no longer writes attributes or inline styles into editable content (E-04).
- Elements animated through inline `transform` etc. no longer flicker (E-05).
- The 9,000-element cap is gone; long pages are fully themed (E-06).
- Links, buttons, dialogs, inputs and code keep the author's colours; unstyled
  links still get the theme's link colours (E-07).
- Borders are sampled per side; CSS triangles and reserved transparent borders
  keep their shape (E-08).
- Text over gradients and translucent bars stays readable (E-09); CSS-revealed
  menus are themed when they appear (E-10).
- Printing and forced-colors mode are left alone (E-11, E-21).
- The theme recovers when page code resets `<html>` or removes the stylesheet,
  and a site toggling its own dark theme is re-detected (E-12, E-13).
- Late-inspected elements no longer sample Darkr's own colours (E-14); SVG fills
  and strokes are mapped (E-15); light text-shadow halos are dropped on dark
  themes (E-19); hostnames with underscores can be controlled (E-24).

### Changed
- The popup has one "Darkr on this site" switch, a This site / All sites scope,
  no Original mode, and a stable dark palette with a preview strip. Stored
  settings migrate to schema 2 (Original becomes off / Never).
- Settings: default-appearance preview, search, include-subdomains rules,
  export/import, undo instead of confirm dialogs, master switch, project links.
- Active state is a `data-darkr` attribute on `<html>` instead of classes.
- Production builds are minified (content script 87.7 kB → 39.3 kB; 2.0.0
  shipped 69.0 kB unminified). Source maps are built but excluded from the zip.
- The pre-paint hold applies to the top document only.

### Added
- Hover, focus and active colours from readable style sheets are themed (E-20).
- Spanish and French UI (machine-drafted; native review welcome).
- `::before`/`::after` backgrounds, text and borders are themed (E-20).
- Shadow roots attached after load are picked up (E-16).
- Palette indexing: one `data-darkr` token attribute per element, one rule per
  colour; slider changes rewrite the palette without touching elements (B2).
- UI text and manifest strings come from `_locales/en/messages.json` (English only).
- axe accessibility runs on the popup, settings and welcome pages; real-popup
  behaviour tests; `npm run test:matrix` for real-site checks.
- Darkr is injected into tabs that were open at install/update (new `scripting` permission).
- Welcome page on install; keyboard shortcuts (Alt+Shift+D, Alt+Shift+P);
  toolbar "off" badge; Reload button on the unreachable-page notice.
- Biome lint, GitHub Actions CI and a named, isolated Chromium test suite.
- English locale scaffold for the manifest.
