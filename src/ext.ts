/** `browser` on Firefox, `chrome` elsewhere; both are promise based in Manifest V3. */
export const ext: typeof chrome = (globalThis as unknown as { browser?: typeof chrome }).browser ?? chrome;

export async function loadSettings(): Promise<import("./keys.ts").Settings> {
  const { DEFAULTS } = await import("./keys.ts");
  const got = await ext.storage.local.get("settings");
  return { ...DEFAULTS, ...((got.settings as Partial<import("./keys.ts").Settings>) ?? {}) };
}

export const saveSettings = (s: import("./keys.ts").Settings): Promise<void> =>
  ext.storage.local.set({ settings: s });
