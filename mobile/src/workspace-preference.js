const storageKey = "placement.last-workspace";
const workspaces = new Set(["student", "tpo", "company"]);
const deviceStorage = () => globalThis.localStorage;

// Store only a chosen shortcut, never an identity or an authentication state.
// Accessing localStorage itself can throw on restricted devices.
export function readLastWorkspace(getStorage = deviceStorage) {
  try {
    const value = getStorage()?.getItem(storageKey);
    return workspaces.has(value) ? value : null;
  } catch { return null; }
}

export function saveLastWorkspace(workspace, getStorage = deviceStorage) {
  if (!workspaces.has(workspace)) return;
  try { getStorage()?.setItem(storageKey, workspace); } catch { /* Opening still works without storage. */ }
}
