# Nero for Chrome

Nero is a local-first reading utility that adjusts webpage appearance without
replacing the page. It offers Dark, Sepia, Grayscale and Warm Light modes with
live controls, global defaults, and per-site overrides. One switch turns Nero
on or off for the site you are on.

![Nero popup](docs/screenshots/popup.png)

![A themed article](docs/screenshots/article-dark.png)

No account, no analytics, no network requests. See [docs/PRIVACY.md](docs/PRIVACY.md).

## Requirements

- Node.js 20 or newer
- Chrome 109 or newer

## Develop

```sh
npm ci
npm run build          # → dist/chrome-extension
npm run build:watch
```

Open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and
select `dist/chrome-extension`.

## Test

```sh
npm run check          # typecheck, lint, unit/DOM tests, package, manifest checks
npm run lint           # Biome lint + format check (npm run format to fix)
npm run test:e2e       # Chromium end-to-end suite (also runs in CI)
npm run check:all      # check + popup contrast + e2e
npm run test:perf      # startup and long-page timings
```

See [docs/TESTING.md](docs/TESTING.md) for the manual matrix.

## Package

```sh
npm run package
```

Outputs `dist/releases/nero-chrome-v<version>.zip` with `manifest.json` at the
archive root, ready for the Chrome Web Store, and an unpacked folder with
install notes.

## Layout

| Path | Purpose |
| --- | --- |
| `src/content/` | Page theming engine (content script) |
| `src/popup/`, `src/options/`, `src/welcome/` | Toolbar popup, settings page, first-run welcome page |
| `src/background/` | Service worker (welcome page, toolbar badge, keyboard shortcuts, top-site lookup for frames) |
| `src/_locales/` | All UI strings and manifest strings: English, Spanish, French |
| `tests/e2e/` | Browser test cases and fixtures (`tests/fixtures/`) |
| `src/shared/` | Colour math, theme tokens, preference model |
| `build.mjs` | esbuild bundler; `NERO_MANIFEST`, `NERO_OUT`, `NERO_BROWSERS` let other hosts reuse the sources |

## Permissions

- `storage` persists global and per-domain settings locally.
- `scripting` injects Nero into tabs that were already open when it was
  installed or updated, so they work without a reload. It is used for nothing else.
- Host access to `http://` and `https://` pages lets Nero read computed colors
  and apply a visual theme. Page text, history, and form contents are never read
  or transmitted.

## Domain matching

Preferences are keyed by exact hostname. A setting for `example.com` does not
apply to `docs.example.com` unless that rule has **Include subdomains** ticked in
Settings (an exact rule on the subdomain always wins). The `www.` alias is normalized only when doing so
leaves a valid hostname, so `www.example.com` shares `example.com` while
`www.com` remains distinct. IPv6 hosts are preserved.

Site entries store only fields that differ from global defaults. Each saved site
can also carry one of three policies. The popup's switch sets **Never** (off) or
back to **Automatic** (or **Always**, when Nero is paused and you switch a site
on); **Always** can also be set from Settings:

- **Automatic** (the default for every site) follows the global on/off switch,
  or — if you choose *System appearance* in Settings — themes only while your
  operating system is in dark mode.
- **Always** themes the site even while Nero is paused or the system is light.
- **Never** leaves the site untouched.

### Embedded frames

The site in the address bar governs everything embedded in it. A page's policy,
site overrides and native-dark choice apply to all of its frames, whichever host
a frame is served from, so setting a site to **Never** also leaves an embedded
document viewer or video player on another host untouched.

One rule belongs to the frame itself: a **Never** rule on a frame's own host
leaves that frame alone wherever it is embedded. Setting `canvadocs.example` to
Never keeps its viewer unthemed inside a themed learning-management page, while
every other rule (Always, Automatic, overrides, native-dark choice) still comes
from the site in the address bar. The popup's **Leave embedded documents
alone** switch does the same for every frame of the site you are on, without
needing to know the viewer's host. Frames without a network address of their own
(`about:blank`, `srcdoc`, `blob:`, `data:`) are covered too, so they match the
page around them.

Nero finds the top-level site from `location.ancestorOrigins` where the browser
provides it, and otherwise by asking its background script, which reads the
tab's URL. Nothing is sent anywhere outside the browser.

To avoid a flash of the unthemed page, the top document is briefly held at
`document_start` until your preferences have loaded (with a 250 ms safety
timeout so a stalled storage call can never leave a page blank). Embedded
frames are not held.

## Shortcuts and toolbar

- <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> (<kbd>Option</kbd> on a Mac) turns Nero on or off for the
  current site; <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> pauses or resumes
  it everywhere. Rebind them at `chrome://extensions/shortcuts`.
- The toolbar icon shows an **off** badge on tabs where Nero is off for the
  site or paused.
- Printing and forced-colors (high-contrast) modes are left untouched.

## Appearance modes

- **Dark** uses semantic surface and text mapping with a continuous background
  tone and contrast control. The left endpoint is true `#000000` for OLED
  displays; raised surfaces remain subtly separated.
- **Sepia** uses a warm parchment surface palette and adjustable intensity.
- **Grayscale** uses a root-level CSS filter. It intentionally affects images,
  video, and canvas content.
- **Warm Light** shifts light surfaces and foregrounds toward a warm tone
  without turning the page dark.
Turning Nero off for a site removes injected styles, attributes, observers and
filters from it.

Pages that already have a dark appearance are left untouched except for an
explicitly selected grayscale effect.

## Known limitations

- Canvas-rendered applications cannot be recolored, and SVG, canvas and image
  content keeps its own colours. Pages painted by a canvas or an image (PDF
  viewers, scanned documents) and the text, form fields and annotations laid
  over them are left as the author drew them, so they stay readable on the
  white page that is really there. Diagrams drawn in SVG get their labelled
  shapes darkened and their labels re-contrasted. Frames are themed by their
  own copy of Nero, following the top-level site's rule.
- Gradients and images are not remapped; text over them is kept readable
  instead (elements with a filling `url()` background image keep the author's
  colours). A page whose `<body>` has its own background image keeps its
  colours; a gradient there is replaced by Nero's page colour. Hover and focus
  highlights from style sheets the browser does not let Nero read (cross-origin
  ones, which would need a network fetch Nero never makes) are mapped as they
  appear; a border or text colour that changes on its own there is not.
- Closed shadow roots cannot be styled. Open shadow roots receive a style sheet.
- Some sites use inline styles or third-party widgets that do not expose stable
  semantic colors; Nero preserves author inline edits rather than repeatedly
  overriding them.
- Restricted pages (`chrome://`, the Web Store) are not supported.
- After an extension update, tabs that were open keep the previous version's
  script running quietly until they are reloaded; the new version takes over
  the page without a reload. Anything 2.0.0 left behind is removed.
- Rich-text editors: Nero never writes into editable content, so colours
  applied there are re-stated through the style sheet, keyed on the markup as it
  is. Two elements with the same tag, classes and inline style are treated alike.
