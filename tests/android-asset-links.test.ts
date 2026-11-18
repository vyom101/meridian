import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The Android app opens the production site as a Trusted Web Activity. If this
// file is missing from a deploy, Chrome falls back to showing its address bar.
describe("Android Digital Asset Links", () => {
  it("publishes the app's package and signing fingerprint from public/", () => {
    const links = JSON.parse(readFileSync("public/.well-known/assetlinks.json", "utf8"));
    expect(links).toEqual([expect.objectContaining({
      relation: ["delegate_permission/common.handle_all_urls"],
      target: expect.objectContaining({ namespace: "android_app", package_name: "com.jasondsouza.placement", sha256_cert_fingerprints: [expect.stringMatching(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)] }),
    })]);
  });
});
