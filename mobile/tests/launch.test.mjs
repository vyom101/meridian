import test from "node:test";
import assert from "node:assert/strict";
import { shouldOpenOnLaunch } from "../src/launch.js";

const memory = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
};

test("starting the app opens Placement once per app session", () => {
  const storage = memory();
  assert.equal(shouldOpenOnLaunch(() => storage), true);
  // Returning from the browser, rotating or reloading the launcher must not reopen it in a loop.
  assert.equal(shouldOpenOnLaunch(() => storage), false);
  assert.equal(shouldOpenOnLaunch(() => storage), false);
});
test("a new app session (empty session storage) opens Placement again", () => {
  assert.equal(shouldOpenOnLaunch(() => memory()), true);
});
test("blocked or missing storage still opens Placement instead of leaving the launcher stuck", () => {
  const blocked = () => { throw new DOMException("Blocked", "SecurityError"); };
  for (const getStorage of [blocked, () => ({ getItem: blocked, setItem: blocked }), () => undefined]) {
    assert.equal(shouldOpenOnLaunch(getStorage), true);
  }
});
