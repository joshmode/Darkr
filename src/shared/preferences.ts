import { cloneDefaultPreferences, normalizePreferences } from "./config";
import type { NeroPreferences } from "./types";

export const PREFERENCES_STORAGE_KEY = "nero.preferences.v1";
export const ONBOARDING_STORAGE_KEY = "nero.onboarding.v1";

export interface StorageAreaLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

/**
 * Reads preferences and lets storage errors propagate. The content script uses
 * this so a failed read never themes a page for someone who paused Nero.
 */
export async function readPreferences(storage: StorageAreaLike): Promise<NeroPreferences> {
  const stored = await storage.get(PREFERENCES_STORAGE_KEY);
  return normalizePreferences(stored[PREFERENCES_STORAGE_KEY]);
}

/** Like readPreferences, but falls back to defaults for UI pages that must render. */
export async function loadPreferences(storage: StorageAreaLike): Promise<NeroPreferences> {
  try {
    return await readPreferences(storage);
  } catch {
    return cloneDefaultPreferences();
  }
}

export async function savePreferences(
  storage: StorageAreaLike,
  preferences: NeroPreferences,
): Promise<void> {
  await storage.set({
    [PREFERENCES_STORAGE_KEY]: normalizePreferences(preferences),
  });
}

export type PreferenceChange = (current: NeroPreferences) => NeroPreferences;

/**
 * Applies a change to what is stored now, one writer at a time, so the popup,
 * the settings page and the keyboard shortcuts cannot save an older copy over
 * each other's work. `onWrite` sees the value just before it is stored.
 */
export function updatePreferences(
  storage: StorageAreaLike,
  change: PreferenceChange,
  onWrite?: (next: NeroPreferences) => void,
): Promise<NeroPreferences> {
  const run = async (): Promise<NeroPreferences> => {
    const next = normalizePreferences(change(await readPreferences(storage)));
    onWrite?.(next);
    await storage.set({ [PREFERENCES_STORAGE_KEY]: next });
    return next;
  };
  // Every extension page and the background share one lock manager.
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request("nero-preferences", run) : run();
}

export function preferencesFromStorageChange(
  changes: Record<string, { newValue?: unknown }>,
): NeroPreferences | null {
  const change = changes[PREFERENCES_STORAGE_KEY];
  if (!change) {
    return null;
  }
  return normalizePreferences(change.newValue);
}

export async function needsOnboarding(storage: StorageAreaLike): Promise<boolean> {
  try {
    const stored = await storage.get(ONBOARDING_STORAGE_KEY);
    return stored[ONBOARDING_STORAGE_KEY] !== true;
  } catch {
    return false;
  }
}

export async function completeOnboarding(storage: StorageAreaLike): Promise<void> {
  await storage.set({ [ONBOARDING_STORAGE_KEY]: true });
}
