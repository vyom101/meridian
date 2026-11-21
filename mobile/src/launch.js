const launchKey = "placement.opened-this-session";
const sessionStore = () => globalThis.sessionStorage;

/**
 * True the first time it is asked during this app session, then false. The WebView's session
 * storage lasts while the app is running (including rotation and returning from the browser)
 * and starts empty after the app is closed and opened again.
 * If storage is unavailable, the app still opens the site once for this page load.
 */
export function shouldOpenOnLaunch(getStorage = sessionStore) {
  try {
    const storage = getStorage();
    if (!storage) return true;
    if (storage.getItem(launchKey) === "1") return false;
    storage.setItem(launchKey, "1");
    return true;
  } catch { return true; }
}
