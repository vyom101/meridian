import test from "node:test";
import assert from "node:assert/strict";
import { readLastWorkspace, saveLastWorkspace } from "../src/workspace-preference.js";

const memory = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
};

test("a new installation does not assume a workspace", () => {
  assert.equal(readLastWorkspace(() => memory()), null);
});
test("only explicit supported workspace choices are remembered", () => {
  const storage = memory();
  for (const role of ["student", "tpo", "company"]) {
    saveLastWorkspace(role, () => storage);
    assert.equal(readLastWorkspace(() => storage), role);
    for (const ignored of ["home", "privacy", "https://example.test", "constructor", "__proto__", null]) {
      saveLastWorkspace(ignored, () => storage);
      assert.equal(readLastWorkspace(() => storage), role);
    }
  }
});
test("invalid stored values cannot become destinations", () => {
  for (const value of ["home", "privacy", "constructor", "__proto__", "https://example.test", "", "STUDENT"]) {
    assert.equal(readLastWorkspace(() => ({ getItem: () => value })), null);
  }
});
test("unavailable or blocked device storage never prevents opening the app", () => {
  const blocked = () => { throw new DOMException("Blocked", "SecurityError"); };
  const broken = () => ({ getItem: blocked, setItem: blocked });
  for (const getStorage of [blocked, broken, () => undefined]) {
    assert.equal(readLastWorkspace(getStorage), null);
    assert.doesNotThrow(() => saveLastWorkspace("student", getStorage));
  }
});
