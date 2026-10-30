/* global chrome */
import { APP_ORIGIN } from "./config.js";
import { buildCaptureRequest, normalizeCaptureUrl, providerForUrl } from "./core.js";
import { readApplicationEvidence } from "./content.js";

// Capture tokens are private to trusted extension pages/service workers.
const storageReady = chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
async function callApp(path, body, token) {
  const response = await fetch(`${APP_ORIGIN}/api/browser-capture/${path}`, {
    method: "POST", mode: "cors", credentials: "omit", redirect: "error", cache: "no-store",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error?.message ?? "The workspace could not record this application.");
  return payload;
}
async function handle(message) {
  await storageReady;
  const stored = await chrome.storage.local.get(["connection", "installationId"]);
  if (message.type === "status") return { device: stored.connection?.appOrigin === APP_ORIGIN ? stored.connection.device : null, appOrigin: APP_ORIGIN };
  if (message.type === "forget") { await chrome.storage.local.remove("connection"); return {}; }
  if (message.type === "pair") {
    const installationId = stored.installationId ?? crypto.randomUUID();
    const payload = await callApp("pair", { code: message.code, installationId });
    await chrome.storage.local.set({ installationId, connection: { token: payload.token, device: payload.device, appOrigin: APP_ORIGIN } });
    return { device: payload.device };
  }
  if (message.type === "inspect") {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id || !tab.url) throw new Error("Open the employer's submitted application page first.");
    const sourceUrl = normalizeCaptureUrl(tab.url);
    const provider = providerForUrl(sourceUrl);
    if (provider === "manual") return { sourceUrl, provider, title: "", companyName: "", description: "", confirmedByPage: false };
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readApplicationEvidence });
    return { sourceUrl, provider, ...(result?.result ?? { title: "", companyName: "", description: "", confirmedByPage: false }) };
  }
  if (message.type === "capture") {
    if (!stored.connection || stored.connection.appOrigin !== APP_ORIGIN) throw new Error("Pair this extension with your student workspace first.");
    if (Date.parse(stored.connection.device.expiresAt) <= Date.now()) throw new Error("This browser connection expired. Pair it again.");
    return callApp("capture", buildCaptureRequest(message.draft, message.reviewed), stored.connection.token);
  }
  throw new Error("Unknown extension action.");
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup.html")) return false;
  handle(message).then((value) => sendResponse({ ok: true, value }), (error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : "The capture could not be completed." }));
  return true;
});
