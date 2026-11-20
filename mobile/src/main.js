import { registerPlugin } from "@capacitor/core";
import { destinationUrl } from "./links.js";
import { readLastWorkspace, saveLastWorkspace } from "./workspace-preference.js";

const Browser = registerPlugin("PlacementBrowser");

const notice = document.querySelector("#notice");
const buttons = [...document.querySelectorAll("[data-destination]")];
const primary = document.querySelector(".primary");
const primaryLabel = document.querySelector("#primary-label");
const home = document.querySelector("#home-shortcut");
const workspaceNames = { student: "Student", tpo: "Placement team", company: "Company" };
let opening = false;

function rememberWorkspace(key) {
  if (!Object.hasOwn(workspaceNames, key)) return;
  primary.dataset.destination = key;
  primaryLabel.textContent = `Continue to ${workspaceNames[key]}`;
  home.hidden = false;
}
rememberWorkspace(readLastWorkspace());

async function openDestination(key) {
  if (opening) return;
  opening = true;
  for (const button of buttons) button.disabled = true;
  notice.dataset.state = "loading";
  notice.textContent = "Opening Placement…";
  try {
    saveLastWorkspace(key);
    rememberWorkspace(key);
    await Browser.open({ url: destinationUrl(key) });
    notice.textContent = "";
  } catch {
    notice.dataset.state = "error";
    notice.textContent = "Could not open Placement. Check your internet connection and browser, then try again.";
  } finally {
    for (const button of buttons) button.disabled = false;
    opening = false;
  }
}

for (const button of buttons) {
  button.addEventListener("click", () => { void openDestination(button.dataset.destination); });
}

// Let the user choose a workspace. Activity/theme restoration must not launch
// another browser page or take focus away from the local launcher.
