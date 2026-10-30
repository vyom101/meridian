/* global chrome */
import { APP_ORIGIN, APP_PERMISSION } from "./config.js";
const element = (id) => document.getElementById(id);
let draft = null;
let pending = false;
async function message(value) {
  const response = await chrome.runtime.sendMessage(value);
  if (!response?.ok) throw new Error(response?.error ?? "The extension could not complete this action.");
  return response.value;
}
async function run(operation) {
  if (pending) return;
  pending = true; element("error").hidden = true;
  document.querySelectorAll("button").forEach((button) => { button.disabled = true; });
  try { await operation(); }
  catch (error) { element("error").textContent = error instanceof Error ? error.message : "The action could not be completed."; element("error").hidden = false; }
  finally { pending = false; document.querySelectorAll("button").forEach((button) => { button.disabled = false; }); }
}
function connected(device) {
  element("pairing").hidden = Boolean(device); element("connected").hidden = !device;
  if (device) element("connection").textContent = `${device.label} · expires ${new Date(device.expiresAt).toLocaleDateString()}`;
}
element("extension-id").value = chrome.runtime.id;
element("workspace").href = `${APP_ORIGIN}/dashboard/student#browser-connections`;
element("copy-id").addEventListener("click", () => run(async () => { await navigator.clipboard.writeText(chrome.runtime.id); element("status").textContent = "Extension ID copied."; }));
element("pair-form").addEventListener("submit", (event) => {
  event.preventDefault();
  // Request the exact backend origin during this direct user gesture.
  const permission = chrome.permissions.request({ origins: [APP_PERMISSION] });
  run(async () => {
    if (!await permission) throw new Error("Allow access to your configured Next Move workspace to pair this browser.");
    const result = await message({ type: "pair", code: element("pair-code").value.trim() });
    element("pair-code").value = ""; connected(result.device); element("status").textContent = "Browser connected. Open a submitted application to review it.";
  });
});
element("inspect").addEventListener("click", () => run(async () => {
  draft = { ...(await message({ type: "inspect" })), captureId: crypto.randomUUID() };
  element("company").value = draft.companyName; element("title").value = draft.title; element("description").value = draft.description; element("source-url").value = draft.sourceUrl;
  element("reviewed").checked = false; element("capture-form").hidden = false;
  element("evidence").textContent = draft.confirmedByPage ? "This page contains submission confirmation language. Check every field before recording." : "No reliable submission confirmation was detected. Complete the real details and confirm that you saw a successful submission.";
  element("status").textContent = "Page details are ready for your review.";
}));
element("capture-form").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    if (!draft) throw new Error("Read the application page first.");
    const edited = { ...draft, companyName: element("company").value, title: element("title").value, sourceUrl: element("source-url").value, description: element("description").value };
    // A changed URL is explicitly reviewed manual evidence, not page detection.
    if (edited.sourceUrl !== draft.sourceUrl) edited.confirmedByPage = false;
    const result = await message({ type: "capture", draft: edited, reviewed: element("reviewed").checked });
    element("status").textContent = result.duplicate ? "This application was already recorded. No duplicate was added." : "Application recorded in your workspace.";
    element("capture-form").hidden = true; draft = null;
  });
});
element("forget").addEventListener("click", () => run(async () => { await message({ type: "forget" }); connected(null); element("capture-form").hidden = true; draft = null; element("status").textContent = "Local token removed. Revoke the browser in your workspace to invalidate its server access."; }));
run(async () => connected((await message({ type: "status" })).device));
