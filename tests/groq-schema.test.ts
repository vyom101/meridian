import { describe, expect, it } from "vitest";
import { z } from "zod";
import { compactGroqSchema } from "../src/lib/ai/groq-schema";
import { discoveryBatchSchema } from "../src/lib/agents/scout/schemas";
import { resumeModelSchema } from "../src/lib/agents/cv-generator/schemas";

function expand(value: unknown, root: Record<string, unknown>): unknown {
  if (Array.isArray(value)) return value.map((entry) => expand(entry, root));
  if (!value || typeof value !== "object") return value;
  const node = value as Record<string, unknown>;
  if (typeof node.$ref === "string" && node.$ref.startsWith("#/$defs/")) {
    const definition = (root.$defs as Record<string, unknown>)[node.$ref.slice(8)];
    expect(definition).toBeDefined();
    return expand(definition, root);
  }
  return Object.fromEntries(Object.entries(node).filter(([key]) => key !== "$defs").map(([key, entry]) => [key, expand(entry, root)]));
}
function adapted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(adapted);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => key !== "format" || typeof item !== "string").map(([key, item]) => [key, adapted(item)]));
}

describe("lossless Groq schema compaction", () => {
  it.each([["Scout", discoveryBatchSchema], ["CV", resumeModelSchema]] as const)("preserves every %s constraint and property while reducing bytes", (_name, schema) => {
    const original = z.toJSONSchema(schema);
    const compact = compactGroqSchema(original);
    expect(expand(compact, compact)).toEqual(adapted(original));
    expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(adapted(original)).length);
    expect(original).toEqual(z.toJSONSchema(schema));
  });
  it("keeps literal property maps and enums intact, including keys named format or type", () => {
    const original = z.toJSONSchema(z.strictObject({ format: z.string(), type: z.enum(["object", "string"]), metadata: z.record(z.string(), z.string()) }));
    const compact = compactGroqSchema(original);
    expect(expand(compact, compact)).toEqual(adapted(original));
  });
  it("leaves existing reference scopes intact", () => {
    const original = { type: "object", properties: { node: { $ref: "#/$defs/node" } }, $defs: { node: { type: "string" } } };
    expect(compactGroqSchema(original)).toEqual(original);
    const scoped = { $id: "https://schema.example.org/root", type: "object", properties: { a: { type: "string" } } };
    expect(compactGroqSchema(scoped)).toEqual(scoped);
  });
  it("does not expand a small schema merely to introduce references", () => {
    const original = { type: "object", properties: { one: { type: "string" }, two: { type: "string" } }, required: ["one", "two"], additionalProperties: false };
    expect(compactGroqSchema(original)).toEqual(original);
  });
});
