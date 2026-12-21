import { afterEach, describe, expect, it, vi } from "vitest";

type Listener = (...args: unknown[]) => unknown;

/** Loads the service worker against a stub extension API and returns its listeners. */
async function loadBackground(
  storage: { get: Listener; set: Listener },
  sendMessage: Listener = async () => undefined,
) {
  const listeners: Record<string, Listener> = {};
  const api = {
    runtime: {
      onInstalled: { addListener: (fn: Listener) => (listeners.installed = fn) },
      onMessage: { addListener: (fn: Listener) => (listeners.message = fn) },
      openOptionsPage: vi.fn(async () => undefined),
      getURL: (path: string) => `chrome-extension://id/${path}`,
    },
    storage: { local: storage },
    tabs: {
      query: vi.fn(async () => [{ id: 1, url: "https://example.com/" }]),
      sendMessage: vi.fn(sendMessage),
    },
    commands: { onCommand: { addListener: (fn: Listener) => (listeners.command = fn) } },
  };
  (globalThis as { chrome?: unknown }).chrome = api;
  vi.resetModules();
  await import("../src/background/index");
  return listeners;
}

describe("background commands", () => {
  afterEach(() => {
    delete (globalThis as { chrome?: unknown }).chrome;
  });

  it("never overwrites stored preferences when they cannot be read", async () => {
    const set = vi.fn(async () => undefined);
    const get = vi.fn(async () => {
      throw new Error("storage unavailable");
    });
    const listeners = await loadBackground({ get, set });
    for (const command of ["toggle-everywhere", "toggle-site"]) {
      listeners.command?.(command);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(get).toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it("toggles the master switch from stored preferences", async () => {
    const set = vi.fn(async () => undefined);
    const get = vi.fn(async () => ({}));
    const listeners = await loadBackground({ get, set });
    listeners.command?.("toggle-everywhere");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(set).toHaveBeenCalledTimes(1);
    const [items] = set.mock.calls[0] as unknown as [Record<string, { enabled: boolean }>];
    expect(items["darkr.preferences.v1"]?.enabled).toBe(false);
  });

  it("turns a site on with the shortcut while the system is light", async () => {
    // "Automatic" follows the system here and the system is light, so the site
    // is off without a rule; the shortcut must turn it on (Always), not Never.
    const stored = { schemaVersion: 2, enabled: true, autoMode: "system", sites: {} };
    const set = vi.fn(async () => undefined);
    const get = vi.fn(async () => ({ "darkr.preferences.v1": stored }));
    const listeners = await loadBackground({ get, set }, async () => ({ systemDark: false }));
    listeners.command?.("toggle-site");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const [items] = set.mock.calls[0] as unknown as [
      Record<string, { sites: Record<string, { policy: string }> }>,
    ];
    expect(items["darkr.preferences.v1"]?.sites["example.com"]?.policy).toBe("allow");
  });
});
