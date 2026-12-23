import {
  hostnamePreferenceKey,
  matchSiteRule,
  normalizeThemeConfig,
  resolveAppearance,
  themeConfigsEqual,
} from "../shared/config";
import {
  getBrowserApi,
  topHostnameFromAncestorOrigins,
  type ContentStatus,
  type PageState,
} from "../shared/extension-api";
import { preferencesFromStorageChange, readPreferences } from "../shared/preferences";
import type { NeroPreferences, ThemeConfig } from "../shared/types";
import { NeroSheet } from "./sheet";
import { removeLeftovers, TAKEOVER_EVENT } from "./takeover";
import { ThemeEngine } from "./theme-engine";

declare global {
  interface Window {
    /** Present once a content script runs in this isolated world. */
    __NERO_INSTANCE__?: { alive(): boolean };
  }
}

if (!window.__NERO_INSTANCE__?.alive()) {
  const browser = getBrowserApi();
  const engine = new ThemeEngine();
  let currentConfig: ThemeConfig | null = null;
  let currentOverrideNativeDark = false;
  let livePreviewTimer: number | null = null;
  // Whether stored preferences currently allow theming this page. Popup
  // previews must not override a paused extension or a blocked site.
  let themingAllowed = false;
  // Set once the extension context is invalidated (reload/update) or a newer
  // content script has taken the page over. The instance then does nothing.
  let orphaned = false;
  // Whether this instance has cleared the page of an earlier one's marks.
  let claimed = false;
  window.__NERO_INSTANCE__ = {
    alive: () => !orphaned && (!browser || Boolean(browser.runtime.id)),
  };

  // Preferences are resolved against the top-level site for every frame, so a
  // site's rule (or Never) also governs the frames it embeds. In a subframe the
  // top site comes from `location.ancestorOrigins` where the browser has it
  // (Chromium); otherwise (Safari, opaque origins) the background answers from
  // the sender's tab URL.
  const isTopFrame = window === window.top;
  let topHostname: string | null = isTopFrame
    ? location.hostname
    : topHostnameFromAncestorOrigins(
        (location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins,
      );
  const topHostnameReady: Promise<void> =
    topHostname !== null || !browser
      ? Promise.resolve()
      : browser.runtime
          .sendMessage<{ hostname?: string } | undefined>({ type: "nero:get-top-host" })
          .then((response) => {
            topHostname = response?.hostname || location.hostname;
          })
          .catch(() => {
            topHostname = location.hostname;
          });
  const hostname = hostnamePreferenceKey(topHostname ?? location.hostname);

  // Preferences live in asynchronous extension storage, so at document_start
  // the page would paint unthemed for a few frames. Hold painting until the
  // first resolution, with a hard timeout so a stalled storage call can never
  // leave a page blank.
  const PREPAINT_ID = "nero-prepaint";
  const PREPAINT_TIMEOUT_MS = 250;
  let prepaintStyle: NeroSheet | null = null;
  let prepaintTimer: number | null = null;
  const holdPainting = (): void => {
    // Subframes (ads, embeds, viewers) are not held: only the top document
    // flashes visibly, and hiding every frame delays unrelated content.
    // Nothing to flash on non-HTML documents (images, text, PDFs, SVG) or when
    // the script was injected after the page had already loaded.
    if (
      !browser ||
      !isTopFrame ||
      !document.documentElement ||
      document.contentType !== "text/html" ||
      document.readyState === "complete"
    ) {
      return;
    }
    prepaintStyle = new NeroSheet(
      document,
      document.documentElement,
      "html { visibility: hidden !important; }",
      { id: PREPAINT_ID },
    );
    prepaintTimer = window.setTimeout(releasePainting, PREPAINT_TIMEOUT_MS);
  };
  function releasePainting(): void {
    if (prepaintTimer !== null) {
      window.clearTimeout(prepaintTimer);
      prepaintTimer = null;
    }
    prepaintStyle?.remove();
    prepaintStyle = null;
  }
  holdPainting();

  const systemDarkQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;
  // Under forced colors the user's own high-contrast palette must win, so
  // Nero applies nothing. Browsers without the media feature report no match.
  const forcedColorsQuery =
    typeof window.matchMedia === "function" ? window.matchMedia("(forced-colors: active)") : null;
  const isSystemDark = (): boolean => systemDarkQuery?.matches ?? true;
  let latestPreferences: NeroPreferences | null = null;

  const applyConfig = (
    config: ThemeConfig,
    overrideNativeDark = currentOverrideNativeDark,
  ): void => {
    if (
      currentConfig &&
      currentOverrideNativeDark === overrideNativeDark &&
      themeConfigsEqual(currentConfig, config)
    ) {
      return;
    }
    currentConfig = { ...config };
    currentOverrideNativeDark = overrideNativeDark;
    engine.apply(config, { overrideNativeDark });
  };

  const applyResolvedPreferences = async (): Promise<void> => {
    teardownIfOrphaned();
    if (!browser || orphaned) {
      return;
    }
    const [preferences] = await Promise.all([
      readPreferences(browser.storage.local),
      topHostnameReady,
    ]);
    syncToPreferences(preferences);
  };

  // Lets the background show per-tab state on the toolbar icon. Only the top
  // frame speaks for the tab, and a missing background is not an error.
  let reportedState = "";
  const reportState = (state: PageState): void => {
    if (!isTopFrame || !browser?.runtime.id || state === reportedState) {
      return;
    }
    // A prerendered page shares its tab with the page still being read.
    if ((document as Document & { prerendering?: boolean }).prerendering) {
      document.addEventListener("prerenderingchange", resyncState, { once: true });
      return;
    }
    reportedState = state;
    browser.runtime.sendMessage({ type: "nero:state", state }).catch(() => undefined);
  };

  function resyncState(): void {
    if (latestPreferences) {
      syncToPreferences(latestPreferences);
    }
  }

  const syncToPreferences = (preferences: NeroPreferences): void => {
    if (orphaned) {
      return;
    }
    latestPreferences = preferences;
    if (topHostname === null) {
      // The top-level host is still being resolved; the initial load applies
      // the latest preferences once it is known.
      return;
    }
    if (!(document.documentElement instanceof HTMLElement)) {
      // An XML feed or a bare SVG image: nothing here takes a theme.
      reportState("unavailable");
      themingAllowed = false;
      return;
    }
    claimPage();
    if (!hostnamePreferenceKey(topHostname)) {
      reportState("unavailable");
      // A host that cannot be keyed is "unavailable" in the popup; theming it
      // would leave the user with a page they cannot control.
      themingAllowed = false;
      engine.clear();
      currentConfig = null;
      return;
    }
    const resolved = resolveAppearance(preferences, topHostname, {
      systemDark: isSystemDark(),
    });
    // The one rule a frame's own host keeps: Never leaves that frame alone
    // wherever it is embedded (a PDF viewer on a document host, say).
    const ownHost = isTopFrame ? "" : hostnamePreferenceKey(location.hostname);
    const frameOptedOut = ownHost !== "" && matchSiteRule(preferences, ownHost)?.policy === "block";
    // A site can also ask for its embedded frames to be left alone.
    const frameSkipped =
      !isTopFrame && matchSiteRule(preferences, topHostname)?.skipFrames === true;
    // The top page's grayscale filter already covers what is embedded in it;
    // filtering a frame again would drain it twice.
    const filteredByTop = !isTopFrame && resolved.config.mode === "grayscale";
    const enabled =
      resolved.enabled &&
      !forcedColorsQuery?.matches &&
      !frameOptedOut &&
      !frameSkipped &&
      !filteredByTop;
    themingAllowed = enabled;
    reportState(enabled ? "on" : resolved.policy === "block" ? "off-site" : "paused");
    if (enabled) {
      applyConfig(resolved.config, resolved.overrideNativeDark);
    } else {
      engine.clear();
      currentConfig = null;
    }
  };

  // The content document has not painted at document_start; persistence is
  // still synchronous-looking from the page's perspective once loaded below.
  const initialLoad = applyResolvedPreferences()
    .catch(() => undefined)
    .finally(releasePainting);

  forcedColorsQuery?.addEventListener("change", resyncState);

  // "Automatic" sites can follow the operating system's appearance, and pages
  // with their own light and dark styles repaint when it changes.
  systemDarkQuery?.addEventListener("change", () => {
    resyncState();
    engine.recheckAppearance();
  });

  /** Resolves once the browser has drawn; hidden tabs draw nothing, so time out. */
  const nextFrame = (): Promise<void> =>
    new Promise((resolve) => {
      window.requestAnimationFrame(() => window.setTimeout(resolve, 0));
      window.setTimeout(resolve, 200);
    });

  let hasRefreshedAfterLoad = false;
  const refreshForSettledDocument = async (): Promise<void> => {
    await initialLoad;
    if (hasRefreshedAfterLoad || !currentConfig) {
      return;
    }
    hasRefreshedAfterLoad = true;
    await applyResolvedPreferences();
    // Let the page lay itself out first, so the refresh does not pay for that
    // in the same long task.
    await nextFrame();
    engine.refresh();
  };

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        void refreshForSettledDocument();
      },
      { once: true },
    );
  } else {
    void refreshForSettledDocument();
  }

  // An app that draws itself after loading (crates.io) looked dark while it was
  // still empty, so look again once it has had time to fill in.
  const confirmDarkPage = (): void => {
    for (const delay of [0, 1500, 5000]) {
      window.setTimeout(() => engine.confirmNativeDark(), delay);
    }
  };
  if (document.readyState === "complete") {
    confirmDarkPage();
  } else {
    window.addEventListener("load", confirmDarkPage, { once: true });
  }

  browser?.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    // Each frame themes itself from storage. Only the top frame answers popup
    // requests so an iframe cannot report or apply state for the host page.
    if (window !== window.top) {
      return false;
    }
    if (message.type === "nero:preview" && message.config) {
      if (livePreviewTimer !== null) {
        window.clearTimeout(livePreviewTimer);
      }
      if (!themingAllowed) {
        sendResponse({ ok: true, ignored: true });
        return false;
      }
      // Messages come only from the extension's own pages, but treat the
      // payload as untrusted data anyway: clamp it before it reaches the DOM.
      const config = normalizeThemeConfig(message.config);
      // Acknowledge immediately and coalesce the expensive DOM work. The popup
      // already debounces storage writes, so this only smooths slider input.
      sendResponse({ ok: true });
      schedulePreview(config);
      return false;
    }

    if (message.type === "nero:get-status") {
      const status: ContentStatus = {
        hostname,
        mode: engine.status.mode,
        semanticActive: engine.status.semanticActive,
        nativeDark: engine.status.nativeDark,
        active: engine.status.active,
        refused: engine.status.refused,
        systemDark: isSystemDark(),
      };
      sendResponse(status);
      return false;
    }

    return false;
  });

  browser?.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") {
      return;
    }
    const preferences = preferencesFromStorageChange(changes);
    if (!preferences) {
      return;
    }
    syncToPreferences(preferences);
  });

  window.addEventListener(
    "pageshow",
    (event) => {
      if (event.persisted) {
        // The browser cleared the tab's badge when it left this page.
        reportedState = "";
        void applyResolvedPreferences().then(() => engine.resume());
      }
    },
    { passive: true },
  );

  // After an extension reload or update this script is orphaned: its storage
  // and messaging calls throw and it never hears about preference changes.
  // Detect that on the next sign of life, put the page back and stop.
  // A newer script that has taken over has already stopped this one (see
  // yieldToSuccessor), so this never strips marks that belong to another.
  function teardownIfOrphaned(): void {
    if (orphaned || !browser || browser.runtime.id) {
      return;
    }
    engine.destroy();
    stop();
  }

  // Another content script owns the page now: go quiet, and leave every
  // attribute it may have written alone.
  function yieldToSuccessor(): void {
    if (orphaned) {
      return;
    }
    engine.abandon();
    stop();
  }

  function stop(): void {
    orphaned = true;
    currentConfig = null;
    themingAllowed = false;
    latestPreferences = null;
    if (livePreviewTimer !== null) {
      window.clearTimeout(livePreviewTimer);
      livePreviewTimer = null;
    }
    releasePainting();
    document.removeEventListener("visibilitychange", teardownIfOrphaned);
    window.removeEventListener("focus", teardownIfOrphaned);
    document.removeEventListener(TAKEOVER_EVENT, yieldToSuccessor);
  }

  // Run once, just before this instance first writes to the page: stop whoever
  // was here before and remove what they left, so detection sees the page's own
  // colours.
  function claimPage(): void {
    if (claimed) {
      return;
    }
    claimed = true;
    document.removeEventListener(TAKEOVER_EVENT, yieldToSuccessor);
    document.dispatchEvent(new Event(TAKEOVER_EVENT));
    document.addEventListener(TAKEOVER_EVENT, yieldToSuccessor);
    if (removeLeftovers(document)) {
      engine.guardAgainstLegacy();
    }
  }
  document.addEventListener(TAKEOVER_EVENT, yieldToSuccessor);
  document.addEventListener("visibilitychange", teardownIfOrphaned);
  window.addEventListener("focus", teardownIfOrphaned);

  window.addEventListener("pagehide", () => engine.suspend(), { passive: true });

  function schedulePreview(config: ThemeConfig): void {
    if (livePreviewTimer !== null) {
      window.clearTimeout(livePreviewTimer);
    }
    livePreviewTimer = window.setTimeout(() => {
      livePreviewTimer = null;
      // Preferences may have paused Nero or turned the site off since the
      // preview arrived; a late preview must not theme the page again.
      if (themingAllowed && !orphaned) {
        applyConfig(config);
      }
    }, 28);
  }
}
