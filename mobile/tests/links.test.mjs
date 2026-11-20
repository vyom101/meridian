import test from "node:test";
import assert from "node:assert/strict";
import { destinationUrl, PLACEMENT_ORIGIN } from "../src/links.js";

test("shortcuts only open the intended HTTPS Placement origin", () => {
  for (const name of ["home", "student", "tpo", "company", "privacy"]) {
    const url = new URL(destinationUrl(name));
    assert.equal(url.origin, PLACEMENT_ORIGIN);
    assert.equal(url.protocol, "https:");
    assert.equal(url.username, "");
    assert.equal(url.password, "");
  }
});
test("unrecognized or inherited destination keys cannot open another site", () => {
  for (const name of ["https://evil.example", "__proto__", "constructor", ""]) assert.throws(() => destinationUrl(name));
});
