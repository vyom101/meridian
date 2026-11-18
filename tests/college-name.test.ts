import { describe, expect, it } from "vitest";
import { normalizeCollegeName } from "../src/lib/college-name";
import { validateInvitationInput } from "../src/lib/auth/store";

describe("college name normalisation", () => {
  it.each([
    ["SFIT", "St. Francis Institute of Technology"],
    ["  st francis institute of technology ", "St. Francis Institute of Technology"],
    ["Example   College\t", "Example College"],
    ["Another Institute", "Another Institute"],
  ])("stores %j as %j", (input, expected) => {
    expect(normalizeCollegeName(input)).toBe(expected);
  });

  it("applies the same spelling to placement officer invitations", () => {
    expect(validateInvitationInput({ email: "tpo@example.com", role: "tpo", collegeName: "sfit" }).collegeName).toBe("St. Francis Institute of Technology");
  });
});
