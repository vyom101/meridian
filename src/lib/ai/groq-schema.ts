/** Groq transport adaptation; the original Zod validator remains authoritative. */
export function compactGroqSchema(schema: Record<string, unknown>): Record<string, unknown> {
  function visit(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(visit);
    if (typeof value !== "object" || value === null) return value;
    return Object.fromEntries(Object.entries(value).filter(([key, item]) => key !== "format" || typeof item !== "string").map(([key, item]) => [key, visit(item)]));
  }
  const adapted = visit(schema) as Record<string, unknown>;
  // Moving an existing reference scope could change its meaning. Leave such
  // schemas alone rather than attempting to rewrite user/SDK references.
  const scoped = (value: unknown): boolean => Array.isArray(value) ? value.some(scoped)
    : !!value && typeof value === "object" && Object.entries(value).some(([key, item]) =>
      ["$ref", "$id", "$anchor", "$dynamicRef", "$dynamicAnchor", "$defs", "definitions"].includes(key) || scoped(item));
  if (scoped(adapted)) return adapted;

  type Schema = Record<string, unknown>;
  function children(node: Schema, map: (child: Schema) => Schema): Schema {
    const result = { ...node };
    for (const key of ["properties", "patternProperties", "dependentSchemas"]) {
      const values = node[key];
      if (values && typeof values === "object" && !Array.isArray(values)) result[key] = Object.fromEntries(Object.entries(values).map(([name, child]) => [name, child && typeof child === "object" && !Array.isArray(child) ? map(child as Schema) : child]));
    }
    for (const key of ["items", "additionalProperties", "unevaluatedProperties", "propertyNames", "contains", "not", "if", "then", "else"]) {
      const child = node[key];
      if (child && typeof child === "object" && !Array.isArray(child)) result[key] = map(child as Schema);
    }
    for (const key of ["anyOf", "oneOf", "allOf", "prefixItems"]) {
      if (Array.isArray(node[key])) result[key] = node[key].map((child) => child && typeof child === "object" && !Array.isArray(child) ? map(child as Schema) : child);
    }
    return result;
  }
  const counts = new Map<string, number>();
  function count(node: Schema): Schema {
    const key = JSON.stringify(node);
    if (key.length >= 80) counts.set(key, (counts.get(key) ?? 0) + 1);
    children(node, count);
    return node;
  }
  count(adapted);
  const names = new Map<string, string>();
  const definitions: Schema = {};
  function factor(node: Schema): Schema {
    const key = JSON.stringify(node);
    if ((counts.get(key) ?? 0) < 2) return children(node, factor);
    let name = names.get(key);
    if (!name) {
      name = `shared${names.size}`; names.set(key, name);
      definitions[name] = children(node, factor);
    }
    return { $ref: `#/$defs/${name}` };
  }
  const result = { ...children(adapted, factor), $defs: definitions };
  // References can cost more than tiny repetitions; never grow the request.
  return JSON.stringify(result).length < JSON.stringify(adapted).length ? result : adapted;
}
