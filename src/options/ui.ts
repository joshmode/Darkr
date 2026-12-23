import {
  canIncludeSubdomains,
  clearAllSiteAppearances,
  isNeroExport,
  removeSiteRule,
  normalizePreferences,
  normalizeThemeConfig,
  resolveAppearance,
  restoreDefaultValues,
  setAutoMode,
  setDefaultAppearance,
  setGlobalNativeDarkOverride,
  setMasterEnabled,
  setSiteIncludeSubdomains,
  setSitePolicy,
  setSiteSkipFrames,
  hostFromSiteInput,
} from "../shared/config";
import { getBrowserApi } from "../shared/extension-api";
import { localizeDocument, t } from "../shared/i18n";
import {
  completeOnboarding,
  needsOnboarding,
  type PreferenceChange,
  readPreferences,
  updatePreferences,
} from "../shared/preferences";
import { contrastDescription, darknessDescription, warmthDescription } from "../shared/theme";
import {
  DEFAULT_THEME_CONFIG,
  MODE_LABELS,
  type AutoMode,
  type NeroPreferences,
  type SitePolicy,
  type ThemeConfig,
} from "../shared/types";
import { PREFERENCES_STORAGE_KEY } from "../shared/preferences";

localizeDocument();
const browser = getBrowserApi();
let preferences: NeroPreferences | null = null;
let saveTimer: number | null = null;
let lastSerializedPreferences = "";

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Nero settings are missing #${id}`);
  }
  return element as unknown as T;
}

const mode = byId<HTMLSelectElement>("default-mode");
const background = byId<HTMLInputElement>("default-dark-background");
const contrast = byId<HTMLInputElement>("default-dark-contrast");
const sepia = byId<HTMLInputElement>("default-sepia");
const grayscale = byId<HTMLInputElement>("default-grayscale");
const warmth = byId<HTMLInputElement>("default-warmth");
const backgroundValue = byId<HTMLOutputElement>("default-dark-background-value");
const contrastValue = byId<HTMLOutputElement>("default-dark-contrast-value");
const sepiaValue = byId<HTMLOutputElement>("default-sepia-value");
const grayscaleValue = byId<HTMLOutputElement>("default-grayscale-value");
const warmthValue = byId<HTMLOutputElement>("default-warmth-value");
const sitesList = byId<HTMLUListElement>("sites-list");
const sitesEmpty = byId<HTMLElement>("sites-empty");
const clearSites = byId<HTMLButtonElement>("clear-sites");
const siteForm = byId<HTMLFormElement>("site-form");
const siteHostname = byId<HTMLInputElement>("site-hostname");
const sitePolicy = byId<HTMLSelectElement>("site-policy");
const autoMode = byId<HTMLSelectElement>("auto-mode");
const nativeDarkPolicy = byId<HTMLSelectElement>("native-dark-policy");
const restoreDefaults = byId<HTMLButtonElement>("restore-defaults");
const extensionStatus = byId<HTMLElement>("extension-status");
const versionLine = byId<HTMLElement>("version-line");
const onboardingCard = byId<HTMLElement>("onboarding-card");
const onboardingDismiss = byId<HTMLButtonElement>("onboarding-dismiss");
const aboutButton = byId<HTMLButtonElement>("about-button");
const aboutDialog = byId<HTMLDialogElement>("about-dialog");
const aboutClose = byId<HTMLButtonElement>("about-close");
const aboutVersion = byId<HTMLElement>("about-version");
const siteSearch = byId<HTMLInputElement>("site-search");
const siteError = byId<HTMLElement>("site-error");
const exportButton = byId<HTMLButtonElement>("export-settings");
const importButton = byId<HTMLButtonElement>("import-settings");
const importFile = byId<HTMLInputElement>("import-file");
const dataMessage = byId<HTMLElement>("data-message");
const undoBar = byId<HTMLElement>("undo-bar");
const undoMessage = byId<HTMLElement>("undo-message");
const undoButton = byId<HTMLButtonElement>("undo-button");

/**
 * Offers to revert a destructive change instead of asking for confirmation
 * first. The revert puts back only what was removed, so changes made since,
 * here or in the popup, survive it.
 */
let undoChange: PreferenceChange | null = null;
let undoTimer: number | null = null;
function offerUndo(message: string, revert: PreferenceChange): void {
  undoChange = revert;
  undoMessage.textContent = message;
  undoBar.hidden = false;
  if (undoTimer !== null) {
    window.clearTimeout(undoTimer);
  }
  undoTimer = window.setTimeout(hideUndo, 12000);
}
function hideUndo(): void {
  undoChange = null;
  undoBar.hidden = true;
  if (undoTimer !== null) {
    window.clearTimeout(undoTimer);
    undoTimer = null;
  }
}
undoButton.addEventListener("click", () => {
  if (undoChange) {
    const revert = undoChange;
    hideUndo();
    void applyChange(revert);
  }
});

function setSliderProgress(input: HTMLInputElement): void {
  const minimum = Number(input.min || 0);
  const maximum = Number(input.max || 100);
  const value = Number(input.value);
  const percent = maximum === minimum ? 0 : ((value - minimum) / (maximum - minimum)) * 100;
  input.style.setProperty("--slider-progress", `${percent}%`);
}

function renderDefaults(config: ThemeConfig): void {
  mode.value = config.mode;
  background.value = String(config.darkBackground);
  contrast.value = String(config.darkContrast);
  sepia.value = String(config.sepiaIntensity);
  grayscale.value = String(config.grayscaleIntensity);
  warmth.value = String(config.warmth);
  backgroundValue.textContent = darknessDescription(config.darkBackground);
  contrastValue.textContent = contrastDescription(config.darkContrast);
  sepiaValue.textContent =
    config.sepiaIntensity < 35
      ? t("levelSubtle", "Subtle")
      : config.sepiaIntensity < 70
        ? t("levelPaper", "Paper")
        : t("levelStrong", "Strong");
  grayscaleValue.textContent =
    config.grayscaleIntensity >= 99 ? t("levelFull", "Full") : `${config.grayscaleIntensity}%`;
  warmthValue.textContent = warmthDescription(config.warmth);
  for (const input of [background, contrast, sepia, grayscale, warmth]) {
    setSliderProgress(input);
  }
  // Only the active mode's sliders are shown.
  for (const row of document.querySelectorAll<HTMLElement>("[data-mode-group]")) {
    row.hidden = row.dataset.modeGroup !== config.mode;
  }
}

function describeConfig(config: ThemeConfig): string {
  if (config.mode === "dark") {
    const level = contrastDescription(config.darkContrast);
    return `${t("optModeDarkLabel", "Dark")} · ${darknessDescription(config.darkBackground)} · ${t("optContrastSuffix", `${level} contrast`, level)}`;
  }
  if (config.mode === "sepia") {
    return `${t("optModeSepiaLabel", "Sepia")} · ${t("optIntensity", `${config.sepiaIntensity}% intensity`, String(config.sepiaIntensity))}`;
  }
  if (config.mode === "grayscale") {
    return `${t("optModeGrayLabel", "Grayscale")} · ${config.grayscaleIntensity >= 99 ? t("levelFull", "Full") : `${config.grayscaleIntensity}%`}`;
  }
  if (config.mode === "warm") {
    return `${t("optModeWarmLabel", "Warm Light")} · ${warmthDescription(config.warmth)}`;
  }
  return MODE_LABELS[config.mode];
}

function renderSites(): void {
  if (!preferences) {
    return;
  }
  const total = Object.keys(preferences.sites).length;
  const query = siteSearch.value.trim().toLowerCase();
  const entries = Object.entries(preferences.sites)
    .filter(([host]) => host.includes(query))
    .sort(([a], [b]) => a.localeCompare(b));
  // Rebuilding the list must not drop the keyboard focus inside it.
  const focused = sitesList.contains(document.activeElement)
    ? (document.activeElement as HTMLElement)
    : null;
  const focusedHost = focused?.closest<HTMLElement>(".site-row")?.dataset.host;
  const focusedControl = focused?.dataset.control;
  sitesList.replaceChildren();
  sitesEmpty.hidden = entries.length > 0;
  sitesEmpty.querySelector("p")!.textContent =
    total === 0 ? t("optNoRules", "No site rules yet.") : t("optNoMatch", "No rules match.");
  clearSites.disabled = total === 0;

  for (const [host, rule] of entries) {
    const resolved = resolveAppearance(preferences, host);
    const row = document.createElement("li");
    row.className = "site-row";
    row.dataset.host = host;

    const copy = document.createElement("div");
    copy.className = "site-row-copy";
    const hostname = document.createElement("p");
    hostname.className = "site-row-host";
    hostname.textContent = host;
    const detail = document.createElement("p");
    detail.className = "site-row-detail";
    const base =
      rule.policy === "block"
        ? t("optNeverTheme", "Never theme")
        : rule.policy === "allow"
          ? `${t("optAlways", "Always")} · ${describeConfig(resolved.config)}`
          : `${describeConfig(resolved.config)} · ${t("optAutomatic", "Automatic")}`;
    detail.textContent =
      rule.overrideNativeDark === undefined || rule.policy === "block"
        ? base
        : `${base} · ${rule.overrideNativeDark ? t("optOverNativeDark", "over native dark") : t("optNativeDarkKept", "native dark kept")}`;
    copy.append(hostname, detail);

    const actions = document.createElement("div");
    actions.className = "site-row-actions";

    const policy = document.createElement("select");
    policy.className = "select site-row-policy";
    policy.dataset.control = "policy";
    policy.setAttribute("aria-label", t("optPolicyFor", `Policy for ${host}`, host));
    const policies: Array<[SitePolicy, string]> = [
      ["auto", t("optAutomatic", "Automatic")],
      ["allow", t("optAlways", "Always")],
      ["block", t("optNever", "Never")],
    ];
    for (const [value, label] of policies) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      policy.append(option);
    }
    policy.value = rule.policy;
    policy.addEventListener("change", () => {
      const value = policy.value as SitePolicy;
      void applyChange((current) => setSitePolicy(current, host, value));
    });

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "text-button";
    remove.dataset.control = "remove";
    remove.textContent = t("optRemove", "Remove");
    remove.setAttribute("aria-label", t("optRemoveRuleFor", `Remove site rule for ${host}`, host));
    remove.addEventListener("click", () => {
      offerUndo(t("optRemovedRule", `Removed the rule for ${host}.`, host), (current) =>
        current.sites[host] ? current : { ...current, sites: { ...current.sites, [host]: rule } },
      );
      void applyChange((current) => removeSiteRule(current, host));
    });

    const subdomains = document.createElement("label");
    subdomains.className = "site-row-sub";
    const subdomainsBox = document.createElement("input");
    subdomainsBox.type = "checkbox";
    subdomainsBox.dataset.control = "subdomains";
    subdomainsBox.checked = rule.includeSubdomains === true;
    subdomainsBox.disabled = !canIncludeSubdomains(host);
    if (subdomainsBox.disabled) {
      subdomainsBox.title = t(
        "optSubdomainsUnavailable",
        "Not available for shared or top-level domains",
      );
    }
    subdomainsBox.addEventListener("change", () => {
      const include = subdomainsBox.checked;
      void applyChange((current) => setSiteIncludeSubdomains(current, host, include));
    });
    subdomains.append(subdomainsBox, t("optIncludeSubdomains", "Include subdomains"));
    actions.append(subdomains);

    // Set from the popup, so it is shown only where it is on, to be switched off.
    if (rule.skipFrames) {
      const frames = document.createElement("label");
      frames.className = "site-row-sub";
      const framesBox = document.createElement("input");
      framesBox.type = "checkbox";
      framesBox.checked = true;
      framesBox.dataset.control = "frames";
      framesBox.addEventListener("change", () => {
        const skip = framesBox.checked;
        void applyChange((current) => setSiteSkipFrames(current, host, skip));
      });
      frames.append(framesBox, t("optSkipFrames", "Leave embedded documents alone"));
      actions.append(frames);
    }

    actions.append(policy, remove);
    row.append(copy, actions);
    sitesList.append(row);
    if (host === focusedHost && focusedControl) {
      row.querySelector<HTMLElement>(`[data-control="${focusedControl}"]`)?.focus();
    }
  }
}

function render(): void {
  if (!preferences) {
    return;
  }
  renderDefaults(preferences.defaults);
  autoMode.value = preferences.autoMode;
  nativeDarkPolicy.value = preferences.overrideNativeDark ? "override" : "keep";
  renderSites();
  extensionStatus.classList.toggle("is-off", !preferences.enabled);
  extensionStatus.setAttribute("aria-checked", String(preferences.enabled));
  extensionStatus.lastElementChild!.textContent = preferences.enabled
    ? t("optExtensionEnabled", "Extension enabled")
    : t("optExtensionPaused", "Extension paused");
}

/** Applies a change to what is stored now, then shows the result. */
async function applyChange(change: PreferenceChange): Promise<void> {
  if (!browser || !preferences) {
    return;
  }
  preferences = change(preferences);
  try {
    const saved = await updatePreferences(browser.storage.local, change);
    lastSerializedPreferences = JSON.stringify(saved);
    // A slider still being dragged keeps its place; its own save follows.
    preferences = saveTimer !== null ? { ...saved, defaults: preferences.defaults } : saved;
    extensionStatus.removeAttribute("data-error");
  } catch {
    extensionStatus.setAttribute("data-error", "");
    extensionStatus.lastElementChild!.textContent = t("optSaveError", "Couldn’t save settings");
    return;
  }
  render();
}

function schedulePersist(): void {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
  }
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    const defaults = preferences?.defaults;
    if (defaults) {
      void applyChange((current) => setDefaultAppearance(current, defaults));
    }
  }, 180);
}

function readDefaults(): ThemeConfig {
  return normalizeThemeConfig({
    mode: mode.value,
    darkBackground: Number(background.value),
    darkContrast: Number(contrast.value),
    sepiaIntensity: Number(sepia.value),
    grayscaleIntensity: Number(grayscale.value),
    warmth: Number(warmth.value),
  });
}

function applyDefaultChange(): void {
  if (!preferences) {
    return;
  }
  const config = readDefaults();
  preferences = setDefaultAppearance(preferences, config);
  renderDefaults(config);
  schedulePersist();
}

mode.addEventListener("change", applyDefaultChange);
for (const input of [background, contrast, sepia, grayscale, warmth]) {
  input.addEventListener("input", applyDefaultChange);
}

autoMode.addEventListener("change", () => {
  const value = autoMode.value as AutoMode;
  void applyChange((current) => setAutoMode(current, value));
});

nativeDarkPolicy.addEventListener("change", () => {
  const override = nativeDarkPolicy.value === "override";
  void applyChange((current) => setGlobalNativeDarkOverride(current, override));
});

restoreDefaults.addEventListener("click", () => {
  if (!preferences) {
    return;
  }
  const { defaults } = preferences;
  renderDefaults({ ...DEFAULT_THEME_CONFIG });
  offerUndo(t("optDefaultsRestored", "Default appearance restored."), (current) => ({
    ...current,
    defaults,
  }));
  void applyChange(restoreDefaultValues);
});

clearSites.addEventListener("click", () => {
  if (!preferences) {
    return;
  }
  const { sites } = preferences;
  const count = Object.keys(sites).length;
  offerUndo(
    count === 1
      ? t("optRemovedOne", "Removed 1 site rule.")
      : t("optRemovedMany", `Removed ${count} site rules.`, String(count)),
    (current) => ({ ...current, sites: { ...sites, ...current.sites } }),
  );
  void applyChange(clearAllSiteAppearances);
});

/** Accepts a bare hostname or a pasted address such as https://example.com/a. */
siteForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!preferences) {
    return;
  }
  const host = hostFromSiteInput(siteHostname.value);
  const fail = (message: string): void => {
    siteHostname.setAttribute("aria-invalid", "true");
    siteError.textContent = message;
    siteError.hidden = false;
    siteHostname.focus();
  };
  if (!host) {
    fail(t("optEnterHost", "Enter a hostname such as example.com."));
    return;
  }
  const policy = sitePolicy.value as SitePolicy;
  if (setSitePolicy(preferences, host, policy) === preferences) {
    fail(
      /:\d+$/.test(host)
        ? t("optNoPorts", "Rules match hostnames only; remove the port number.")
        : t("optInvalidHost", `“${host}” is not a valid hostname.`, host),
    );
    return;
  }
  siteHostname.removeAttribute("aria-invalid");
  siteError.hidden = true;
  siteHostname.value = "";
  sitePolicy.value = "block";
  void applyChange((current) => setSitePolicy(current, host, policy));
});

async function initialize(): Promise<void> {
  if (!browser) {
    extensionStatus.lastElementChild!.textContent = t(
      "optExtensionUnavailable",
      "Extension unavailable",
    );
    return;
  }
  try {
    preferences = await readPreferences(browser.storage.local);
  } catch {
    // Showing defaults here would let the first change save them over every
    // stored rule, so the page stays inert instead.
    extensionStatus.setAttribute("data-error", "");
    extensionStatus.lastElementChild!.textContent = t(
      "loadError",
      "Couldn’t load your settings. Close and reopen to try again.",
    );
    return;
  }
  onboardingCard.hidden = !(await needsOnboarding(browser.storage.local));
  lastSerializedPreferences = JSON.stringify(preferences);
  const version = browser.runtime.getManifest().version;
  versionLine.textContent = t("optLocalSettings", `Nero ${version} · Local settings`, version);
  aboutVersion.textContent = versionLine.textContent;
  render();

  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") {
      return;
    }
    const change = changes[PREFERENCES_STORAGE_KEY];
    if (!change) {
      return;
    }
    const updated = normalizePreferences(change.newValue);
    const serialized = JSON.stringify(updated);
    if (serialized === lastSerializedPreferences) {
      return;
    }
    lastSerializedPreferences = serialized;
    // Keep defaults the user is still dragging; the pending save will write
    // them. Everything else (sites, switches) takes the remote value.
    preferences =
      saveTimer !== null && preferences ? { ...updated, defaults: preferences.defaults } : updated;
    render();
  });
}

extensionStatus.addEventListener("click", () => {
  if (!preferences) {
    return;
  }
  const enabled = !preferences.enabled;
  void applyChange((current) => setMasterEnabled(current, enabled));
});

siteSearch.addEventListener("input", renderSites);

exportButton.addEventListener("click", () => {
  if (!preferences) {
    return;
  }
  const blob = new Blob([`${JSON.stringify(preferences, null, 2)}\n`], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "nero-settings.json";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  dataMessage.textContent = t("optExported", "Settings exported.");
});

importButton.addEventListener("click", () => importFile.click());
importFile.addEventListener("change", async () => {
  const file = importFile.files?.[0];
  importFile.value = "";
  if (!file || !preferences) {
    return;
  }
  try {
    const parsed: unknown = JSON.parse(await file.text());
    if (!isNeroExport(parsed)) {
      throw new Error("not a Nero export");
    }
    const previous = preferences;
    const imported = normalizePreferences(parsed);
    const count = Object.keys(imported.sites).length;
    dataMessage.textContent =
      count === 1
        ? t("optImportedOne", "Imported settings with 1 site rule.")
        : t("optImportedMany", `Imported settings with ${count} site rules.`, String(count));
    offerUndo(t("optImported", "Settings imported."), () => previous);
    await applyChange(() => imported);
  } catch {
    dataMessage.textContent = t(
      "optBadFile",
      "That file is not a Nero settings export. Nothing was changed.",
    );
  }
});

onboardingDismiss.addEventListener("click", async () => {
  if (!browser) {
    return;
  }
  await completeOnboarding(browser.storage.local);
  onboardingCard.hidden = true;
});

aboutButton.addEventListener("click", () => {
  aboutDialog.showModal();
});

aboutClose.addEventListener("click", () => {
  aboutDialog.close();
});

aboutDialog.addEventListener("click", (event) => {
  if (event.target === aboutDialog) {
    aboutDialog.close();
  }
});

void initialize();
