import { registerPlugin } from "@capacitor/core";
import { destinationUrl } from "./links.js";
import { shouldOpenOnLaunch } from "./launch.js";

const Browser = registerPlugin("PlacementBrowser");

const notice = document.querySelector("#notice");
const buttons = [...document.querySelectorAll("[data-destination]")];
let opening = false;

async function openDestination(key) {
  if (opening) return;
  opening = true;
  for (const button of buttons) button.disabled = true;
  notice.dataset.state = "loading";
  notice.textContent = "Opening Placement…";
  try {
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

// Starting the app opens Placement's home address straight away. The site itself sends a
// signed-in person to their own dashboard (student, placement team or company) and shows the
// public page to everyone else, so the launcher never has to guess a workspace. This happens
// once per app start: coming back from the browser shows this page with "Open Placement"
// instead of reopening the site in a loop.
if (shouldOpenOnLaunch()) void openDestination("home");
