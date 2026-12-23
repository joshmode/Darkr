import {
  APPEARANCE_MODES,
  DEFAULT_PREFERENCES,
  DEFAULT_THEME_CONFIG,
  type AppearanceEnvironment,
  type AppearanceMode,
  type AutoMode,
  type NeroPreferences,
  type DomainPreferences,
  type ResolvedAppearance,
  type SitePolicy,
  type SiteRule,
  type ThemeConfig,
} from "./types";

// Underscores occur in real hostnames (CI previews, internal services) and
// browsers load them, so they are accepted inside labels.
const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)*[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;

export function clamp(value: number, minimum = 0, maximum = 100): number {
  if (!Number.isFinite(value)) {
    return minimum;
  }
  return Math.min(maximum, Math.max(minimum, value));
}

export function roundSetting(value: number): number {
  return Math.round(clamp(value));
}

export function isAppearanceMode(value: unknown): value is AppearanceMode {
  return typeof value === "string" && (APPEARANCE_MODES as readonly string[]).includes(value);
}

export function isAutoMode(value: unknown): value is AutoMode {
  return value === "globals" || value === "system";
}

export function isSitePolicy(value: unknown): value is SitePolicy {
  return value === "auto" || value === "allow" || value === "block";
}

/**
 * Registrable-domain guard for "include subdomains". Without a public suffix
 * list, this rejects single labels, the common two-level country suffixes
 * (co.uk, com.au, …) and well-known shared hosting suffixes, so a rule can
 * never cover unrelated sites.
 */
const SECOND_LEVEL_LABELS = new Set([
  "co",
  "com",
  "org",
  "net",
  "ac",
  "gov",
  "edu",
  "ne",
  "or",
  "go",
]);
/**
 * Hosting platforms whose subdomains belong to different people. A short list
 * of the common ones; the full Public Suffix List is too large to ship.
 */
const SHARED_HOSTING_SUFFIXES = new Set(
  `github.io githubusercontent.com gitlab.io bitbucket.io codeberg.page sourceforge.io
  readthedocs.io neocities.org herokuapp.com vercel.app now.sh netlify.app
  pages.dev workers.dev r2.dev trycloudflare.com fly.dev onrender.com
  up.railway.app deno.dev surge.sh glitch.me replit.app repl.co
  codesandbox.io csb.app stackblitz.io ngrok.io ngrok.app ngrok-free.app
  loca.lt hf.space streamlit.app web.app firebaseapp.com appspot.com
  run.app cloudfunctions.net googleusercontent.com translate.goog storage.googleapis.com azurewebsites.net
  azurestaticapps.net azurecontainerapps.io cloudapp.net azureedge.net blob.core.windows.net web.core.windows.net
  trafficmanager.net sharepoint.com cloudfront.net s3.amazonaws.com elasticbeanstalk.com elb.amazonaws.com
  amplifyapp.com awsapprunner.com on.aws blogspot.com wordpress.com tumblr.com
  wixsite.com weebly.com myshopify.com webflow.io framer.website framer.app
  notion.site carrd.co atlassian.net zendesk.com`.split(/\s+/),
);

/** A shared suffix, or a domain that contains one (amazonaws.com holds s3.amazonaws.com). */
function holdsSharedHosting(host: string): boolean {
  return [...SHARED_HOSTING_SUFFIXES].some(
    (suffix) => suffix === host || suffix.endsWith(`.${host}`),
  );
}

export function canIncludeSubdomains(host: string): boolean {
  if (!host || host.startsWith("[") || /^[\d.]+$/.test(host)) {
    return false;
  }
  const labels = host.split(".");
  if (labels.length < 2) {
    return false;
  }
  if (holdsSharedHosting(host)) {
    return false;
  }
  const [first, last] = [labels[0] ?? "", labels[labels.length - 1] ?? ""];
  if (labels.length === 2 && last.length === 2 && SECOND_LEVEL_LABELS.has(first)) {
    return false;
  }
  return true;
}

/**
 * The rule that governs `host`: its own exact rule, otherwise the nearest
 * parent domain whose rule opted in with `includeSubdomains`. Hostnames that
 * are addresses (IPv4, IPv6) have no parents.
 */
export function matchSiteRule(preferences: NeroPreferences, host: string): SiteRule | undefined {
  const matched = matchSiteRuleHost(preferences, host);
  return matched === undefined ? undefined : getSiteRule(preferences, matched);
}

/** The hostname whose rule governs `host` (itself, or a parent that includes subdomains). */
export function matchSiteRuleHost(preferences: NeroPreferences, host: string): string | undefined {
  if (getSiteRule(preferences, host)) {
    return host;
  }
  if (host.startsWith("[") || /^[\d.]+$/.test(host)) {
    return undefined;
  }
  const labels = host.split(".");
  for (let start = 1; start < labels.length - 1; start += 1) {
    const parent = labels.slice(start).join(".");
    const rule = getSiteRule(preferences, parent);
    if (rule?.includeSubdomains && canIncludeSubdomains(parent)) {
      return parent;
    }
  }
  return undefined;
}

/**
 * The rule a new exact rule for `host` starts from: its own, or the policy and
 * overrides it currently inherits (so choosing "This site" never silently
 * replaces an inherited Always or Never).
 */
function baseRule(preferences: NeroPreferences, host: string): SiteRule | undefined {
  const exact = getSiteRule(preferences, host);
  if (exact) {
    return exact;
  }
  const inherited = matchSiteRule(preferences, host);
  if (!inherited) {
    return undefined;
  }
  const { includeSubdomains: _inherited, ...copy } = inherited;
  return copy;
}

/** Sets or clears "leave embedded frames alone" for a site (creating the rule if needed). */
export function setSiteSkipFrames(
  preferences: NeroPreferences,
  hostname: string,
  skip: boolean,
): NeroPreferences {
  const host = hostnamePreferenceKey(hostname);
  if (!host) {
    return preferences;
  }
  // Start from what the site inherits, like every other per-site edit, so an
  // exact rule never silently drops a parent's Always/Never or appearance.
  const existing = baseRule(preferences, host);
  return withRule(
    preferences,
    host,
    composeRule(
      existing?.policy ?? "auto",
      existing?.overrides,
      existing?.overrideNativeDark,
      existing?.includeSubdomains,
      skip,
    ),
  );
}

/** Sets or clears the "include subdomains" flag of an existing rule. */
export function setSiteIncludeSubdomains(
  preferences: NeroPreferences,
  hostname: string,
  include: boolean,
): NeroPreferences {
  const host = hostnamePreferenceKey(hostname);
  const existing = host ? getSiteRule(preferences, host) : undefined;
  if (!host || !existing || (include && !canIncludeSubdomains(host))) {
    return preferences;
  }
  return withRule(preferences, host, {
    ...existing,
    includeSubdomains: include || undefined,
  } as SiteRule);
}

/**
 * Looks up a site rule by own key only. Hostnames such as "constructor" are
 * valid and must not resolve to Object.prototype members.
 */
export function getSiteRule(preferences: NeroPreferences, host: string): SiteRule | undefined {
  // Own keys only ("constructor" is a valid hostname). Object.hasOwn needs Safari 15.4.
  return Object.getOwnPropertyDescriptor(preferences.sites, host)
    ? preferences.sites[host]
    : undefined;
}

/**
 * Builds a stored rule, or null when it carries nothing beyond the defaults
 * (an automatic policy with no overrides and no native-dark choice).
 */
function composeRule(
  policy: SitePolicy,
  overrides: DomainPreferences | undefined,
  overrideNativeDark: boolean | undefined,
  includeSubdomains?: boolean,
  skipFrames?: boolean,
): SiteRule | null {
  const hasOverrides = overrides !== undefined && Object.keys(overrides).length > 0;
  if (policy === "auto" && !hasOverrides && overrideNativeDark === undefined && !skipFrames) {
    return null;
  }
  return {
    policy,
    ...(includeSubdomains ? { includeSubdomains: true } : {}),
    ...(skipFrames ? { skipFrames: true } : {}),
    ...(hasOverrides ? { overrides } : {}),
    ...(overrideNativeDark !== undefined ? { overrideNativeDark } : {}),
  };
}

function withRule(
  preferences: NeroPreferences,
  host: string,
  rule: SiteRule | null,
): NeroPreferences {
  const sites = { ...preferences.sites };
  if (rule) {
    sites[host] = rule;
  } else {
    delete sites[host];
  }
  return { ...preferences, sites };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeHostname(hostname: string): string {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, "");

  if (/^\[[0-9a-f:.]+\]$/i.test(normalized)) {
    return normalized;
  }

  const withoutWwwAlias = normalized.replace(/^www\.(?=[^.]+\..+)/, "");
  if (!withoutWwwAlias || !HOSTNAME_PATTERN.test(withoutWwwAlias)) {
    return "";
  }

  return withoutWwwAlias;
}

/**
 * The hostname typed into Settings' "Add site" box. Accepts a bare hostname,
 * a pasted URL, or an internationalised name (bücher.de), which the browser
 * reports in its ASCII form (xn--bcher-kva.de), so it is converted the same
 * way. A bare `host:port` is returned as typed so the caller can explain that
 * rules match hostnames only.
 */
export function hostFromSiteInput(value: string): string {
  const trimmed = value.trim();
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed);
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matches any non-ASCII character
  const nonAscii = /[^\u0000-\u007f]/.test(trimmed);
  if (!/[/?#@]/.test(trimmed) && !hasScheme && !nonAscii) {
    return trimmed;
  }
  try {
    return new URL(hasScheme ? trimmed : `https://${trimmed}`).hostname;
  } catch {
    return trimmed;
  }
}

/**
 * Exact-host matching is intentional. A setting for example.com does not leak
 * to docs.example.com or to unrelated subdomains. The leading `www.` alias is
 * normalized so www.example.com and example.com share one preference.
 */
export function hostnamePreferenceKey(input: string | URL): string {
  const hostname = input instanceof URL ? input.hostname : input;
  return normalizeHostname(hostname);
}

export function normalizeThemeConfig(
  value: unknown,
  fallback: ThemeConfig = DEFAULT_THEME_CONFIG,
): ThemeConfig {
  const candidate = isRecord(value) ? value : {};
  const normalizedNumber = (key: keyof Omit<ThemeConfig, "mode">): number => {
    const current = candidate[key];
    if (typeof current === "number" && Number.isFinite(current)) {
      return roundSetting(current);
    }
    return fallback[key];
  };
  return {
    mode: isAppearanceMode(candidate.mode) ? candidate.mode : fallback.mode,
    darkBackground: normalizedNumber("darkBackground"),
    darkContrast: normalizedNumber("darkContrast"),
    sepiaIntensity: normalizedNumber("sepiaIntensity"),
    grayscaleIntensity: normalizedNumber("grayscaleIntensity"),
    warmth: normalizedNumber("warmth"),
  };
}

/** Current stored schema. Bump together with a new entry in MIGRATIONS. */
export const CURRENT_SCHEMA_VERSION = 2;

/**
 * Upgrades stored data one version at a time. `MIGRATIONS[n]` turns a version-n
 * payload into version n+1. Empty while version 1 is the only schema; stored
 * payloads without a version are treated as version 1.
 */
const MIGRATIONS: Record<number, (stored: Record<string, unknown>) => Record<string, unknown>> = {
  // v1 -> v2: "Original" stops being a mode. A global default of Original
  // becomes the master switch off; a site whose mode was Original becomes Never.
  1: (stored) => {
    const next: Record<string, unknown> = { ...stored, schemaVersion: 2 };
    const defaultWasOriginal = isRecord(stored.defaults) && stored.defaults.mode === "original";
    if (isRecord(stored.defaults) && defaultWasOriginal) {
      next.enabled = false;
      next.defaults = { ...stored.defaults, mode: DEFAULT_THEME_CONFIG.mode };
    }
    if (isRecord(stored.sites)) {
      const sites: Record<string, unknown> = {};
      for (const [host, rule] of Object.entries(stored.sites)) {
        if (!isRecord(rule)) {
          sites[host] = rule;
          continue;
        }
        const nested = isRecord(rule.overrides) ? rule.overrides : null;
        const source = nested ?? rule;
        if (source.mode !== "original") {
          // With Original as the default, a site that chose a real mode was the
          // only kind that got themed; it must stay themed once the default
          // becomes the master switch.
          const optedIn =
            defaultWasOriginal &&
            source.mode !== undefined &&
            (rule.policy === undefined || rule.policy === "auto");
          sites[host] = optedIn ? { ...rule, policy: "allow" } : rule;
          continue;
        }
        const { mode: _dropped, ...rest } = source;
        sites[host] = nested
          ? { ...rule, policy: "block", overrides: rest }
          : { ...rest, policy: "block" };
      }
      next.sites = sites;
    }
    return next;
  },
};

function migratePreferences(stored: Record<string, unknown>): Record<string, unknown> {
  let version = typeof stored.schemaVersion === "number" ? stored.schemaVersion : 1;
  let current = stored;
  while (version < CURRENT_SCHEMA_VERSION) {
    const migrate = MIGRATIONS[version];
    if (!migrate) {
      break;
    }
    current = migrate(current);
    version += 1;
  }
  return current;
}

/**
 * Whether `value` looks like a Nero settings export: a known schema version and
 * at least one of the two sections. Anything else (a package.json, an empty
 * object) would normalise to defaults and silently erase the user's rules.
 */
export function isNeroExport(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    typeof value.schemaVersion === "number" &&
    Number.isInteger(value.schemaVersion) &&
    value.schemaVersion >= 1 &&
    value.schemaVersion <= CURRENT_SCHEMA_VERSION &&
    (isRecord(value.defaults) || isRecord(value.sites))
  );
}

export function normalizePreferences(input: unknown): NeroPreferences {
  if (!isRecord(input)) {
    return cloneDefaultPreferences();
  }
  const value = migratePreferences(input);

  const defaults = normalizeThemeConfig(value.defaults, DEFAULT_THEME_CONFIG);
  const sites: Record<string, SiteRule> = {};

  if (isRecord(value.sites)) {
    for (const [rawHost, rawConfig] of Object.entries(value.sites)) {
      const host = normalizeHostname(rawHost);
      if (!host || !isRecord(rawConfig)) {
        continue;
      }
      const rawOverrides = isRecord(rawConfig.overrides) ? rawConfig.overrides : rawConfig;
      const normalized = normalizeThemeConfig(rawOverrides, defaults);
      const overrides: DomainPreferences = {};
      for (const key of [
        "mode",
        "darkBackground",
        "darkContrast",
        "sepiaIntensity",
        "grayscaleIntensity",
        "warmth",
      ] as const) {
        if (rawOverrides[key] !== undefined) {
          overrides[key] = normalized[key] as never;
        }
      }
      const rawPolicy = rawConfig.policy;
      const policy: SitePolicy = isSitePolicy(rawPolicy) ? rawPolicy : "auto";
      const rule = composeRule(
        policy,
        overrides,
        typeof rawConfig.overrideNativeDark === "boolean"
          ? rawConfig.overrideNativeDark
          : undefined,
        rawConfig.includeSubdomains === true,
        rawConfig.skipFrames === true,
      );
      if (rule) {
        sites[host] = rule;
      }
    }
  }

  // "Original" is not a mode in schema 2 (a hand-edited or imported payload may
  // still carry it): it is the master switch off, or Never for a site.
  let enabled = typeof value.enabled === "boolean" ? value.enabled : true;
  if (defaults.mode === "original") {
    enabled = false;
    defaults.mode = DEFAULT_THEME_CONFIG.mode;
  }
  for (const [host, rule] of Object.entries(sites)) {
    if (rule.overrides?.mode === "original") {
      const { mode: _original, ...rest } = rule.overrides;
      sites[host] = { ...rule, policy: "block", overrides: rest };
    }
  }

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    enabled,
    autoMode: isAutoMode(value.autoMode) ? value.autoMode : "globals",
    overrideNativeDark: value.overrideNativeDark === true,
    defaults,
    sites,
  };
}

export function cloneDefaultPreferences(): NeroPreferences {
  return {
    schemaVersion: DEFAULT_PREFERENCES.schemaVersion,
    enabled: DEFAULT_PREFERENCES.enabled,
    autoMode: DEFAULT_PREFERENCES.autoMode,
    overrideNativeDark: DEFAULT_PREFERENCES.overrideNativeDark,
    defaults: { ...DEFAULT_THEME_CONFIG },
    sites: {},
  };
}

export function themeConfigsEqual(left: ThemeConfig, right: ThemeConfig): boolean {
  return (
    left.mode === right.mode &&
    left.darkBackground === right.darkBackground &&
    left.darkContrast === right.darkContrast &&
    left.sepiaIntensity === right.sepiaIntensity &&
    left.grayscaleIntensity === right.grayscaleIntensity &&
    left.warmth === right.warmth
  );
}

export function themeConfigToOverrides(
  defaults: ThemeConfig,
  config: ThemeConfig,
): DomainPreferences {
  const overrides: DomainPreferences = {};
  for (const key of [
    "mode",
    "darkBackground",
    "darkContrast",
    "sepiaIntensity",
    "grayscaleIntensity",
    "warmth",
  ] as const) {
    if (config[key] !== defaults[key]) {
      overrides[key] = config[key] as never;
    }
  }
  return overrides;
}

/**
 * Decides whether a site is themed:
 * - Never: untouched.
 * - Always: themed, even while the master switch is off.
 * - Automatic: follows the master switch and, when `autoMode` is "system",
 *   only while the OS is in dark appearance.
 */
export function resolveAppearance(
  preferences: NeroPreferences,
  hostname: string,
  environment: AppearanceEnvironment = {},
): ResolvedAppearance {
  const host = hostnamePreferenceKey(hostname);
  const rule = host ? matchSiteRule(preferences, host) : undefined;
  const policy = rule?.policy ?? "auto";
  const overrides = rule?.overrides ?? {};
  const hasOverrides = Object.keys(overrides).length > 0;
  const automaticallyOn =
    preferences.enabled && (preferences.autoMode === "globals" || environment.systemDark !== false);
  return {
    enabled: policy === "block" ? false : policy === "allow" ? true : automaticallyOn,
    config: hasOverrides
      ? normalizeThemeConfig({ ...preferences.defaults, ...overrides }, preferences.defaults)
      : { ...preferences.defaults },
    overrideNativeDark: rule?.overrideNativeDark ?? preferences.overrideNativeDark,
    source: hasOverrides ? "site" : "defaults",
    policy,
  };
}

export function setSiteAppearance(
  preferences: NeroPreferences,
  hostname: string,
  config: ThemeConfig,
): NeroPreferences {
  const host = hostnamePreferenceKey(hostname);
  if (!host) {
    return preferences;
  }
  const existing = baseRule(preferences, host);
  const overrides =
    config.mode === "original"
      ? { mode: "original" as const }
      : themeConfigToOverrides(
          preferences.defaults,
          normalizeThemeConfig(config, preferences.defaults),
        );
  return withRule(
    preferences,
    host,
    composeRule(
      existing?.policy ?? "auto",
      overrides,
      existing?.overrideNativeDark,
      existing?.includeSubdomains,
      existing?.skipFrames,
    ),
  );
}

/** Drops a site's appearance overrides but keeps its policy and native-dark choice. */
export function clearSiteAppearance(
  preferences: NeroPreferences,
  hostname: string,
): NeroPreferences {
  const host = hostnamePreferenceKey(hostname);
  const rule = host ? getSiteRule(preferences, host) : undefined;
  if (!host || !rule) {
    return preferences;
  }
  return withRule(
    preferences,
    host,
    composeRule(
      rule.policy,
      undefined,
      rule.overrideNativeDark,
      rule.includeSubdomains,
      rule.skipFrames,
    ),
  );
}

export function removeSiteRule(preferences: NeroPreferences, hostname: string): NeroPreferences {
  const host = hostnamePreferenceKey(hostname);
  if (!host || !getSiteRule(preferences, host)) {
    return preferences;
  }
  return withRule(preferences, host, null);
}

export function setSitePolicy(
  preferences: NeroPreferences,
  hostname: string,
  policy: SitePolicy,
): NeroPreferences {
  const host = hostnamePreferenceKey(hostname);
  if (!host) {
    return preferences;
  }
  const existing = baseRule(preferences, host);
  return withRule(
    preferences,
    host,
    composeRule(
      policy,
      existing?.overrides,
      existing?.overrideNativeDark,
      existing?.includeSubdomains,
      existing?.skipFrames,
    ),
  );
}

/**
 * Flips Nero on or off for one site. Off is the "Never" policy. On prefers
 * "Automatic" and falls back to "Always" when pausing or the system appearance
 * would otherwise keep the site unthemed.
 */
export function toggleSiteEnabled(
  preferences: NeroPreferences,
  hostname: string,
  environment: AppearanceEnvironment = {},
): NeroPreferences {
  if (resolveAppearance(preferences, hostname, environment).enabled) {
    return setSitePolicy(preferences, hostname, "block");
  }
  const automatic = setSitePolicy(preferences, hostname, "auto");
  return resolveAppearance(automatic, hostname, environment).enabled
    ? automatic
    : setSitePolicy(preferences, hostname, "allow");
}

/**
 * Chooses whether one site is themed over its own dark appearance. Passing
 * the global value stores nothing, so the site keeps following the global.
 */
export function setSiteNativeDarkOverride(
  preferences: NeroPreferences,
  hostname: string,
  override: boolean,
): NeroPreferences {
  const host = hostnamePreferenceKey(hostname);
  if (!host) {
    return preferences;
  }
  const existing = baseRule(preferences, host);
  const stored = override === preferences.overrideNativeDark ? undefined : override;
  return withRule(
    preferences,
    host,
    composeRule(
      existing?.policy ?? "auto",
      existing?.overrides,
      stored,
      existing?.includeSubdomains,
      existing?.skipFrames,
    ),
  );
}

export function setGlobalNativeDarkOverride(
  preferences: NeroPreferences,
  overrideNativeDark: boolean,
): NeroPreferences {
  return { ...preferences, overrideNativeDark };
}

export function setDefaultAppearance(
  preferences: NeroPreferences,
  config: ThemeConfig,
): NeroPreferences {
  return {
    ...preferences,
    defaults: normalizeThemeConfig(config, DEFAULT_THEME_CONFIG),
  };
}

export function setMasterEnabled(preferences: NeroPreferences, enabled: boolean): NeroPreferences {
  return { ...preferences, enabled };
}

export function restoreDefaultValues(preferences: NeroPreferences): NeroPreferences {
  return {
    ...preferences,
    defaults: { ...DEFAULT_THEME_CONFIG },
  };
}

export function clearAllSiteAppearances(preferences: NeroPreferences): NeroPreferences {
  return { ...preferences, sites: {} };
}

export function setAutoMode(preferences: NeroPreferences, autoMode: AutoMode): NeroPreferences {
  return { ...preferences, autoMode };
}
