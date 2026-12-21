/** The storage the marker lives in: the app's sandbox, which uninstall erases. */
export interface SandboxStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
}

const INSTALL_MARKER_KEY = "install-marker";

/**
 * Runs `forget` on the first launch since the app was installed, then records
 * the install. iOS erases the sandbox on uninstall but keeps Keychain items, so
 * a reinstall restored the previous account's session for up to a year
 * (w21/154).
 *
 * A missing marker alone is not a fresh install: every install from before
 * the marker existed lacks it too, and signing all of them out on upgrade
 * would be its own bug. Only a sandbox with nothing in it at all is new.
 * Import-free so the unit runner can load it.
 */
export async function onFreshInstall(
  storage: SandboxStorage,
  forget: () => Promise<void>,
): Promise<void> {
  if ((await storage.getItem(INSTALL_MARKER_KEY)) !== null) return;
  if ((await storage.getAllKeys()).length === 0) {
    await forget().catch(() => undefined);
  }
  // Last, so the first launch counts only once `forget` has settled. The caller
  // awaits this before anyone can sign in, so a repeat finds no newer session.
  // Best effort: a full disk must not stop an existing install's launch here,
  // before its session is loaded.
  await storage.setItem(INSTALL_MARKER_KEY, "1").catch(() => undefined);
}
