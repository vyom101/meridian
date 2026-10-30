import { parseArgs } from "node:util";
import { validateInvitationInput } from "./store";

export function parseInvitationArguments(args: string[]) {
  const { values, tokens } = parseArgs({ args, strict: true, allowPositionals: false, tokens: true, options: { email: { type: "string" }, role: { type: "string" }, college: { type: "string" }, "company-id": { type: "string" }, hours: { type: "string" } } });
  const used = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if (used.has(token.name)) throw new Error(`Specify --${token.name} once.`);
    used.add(token.name);
  }
  return validateInvitationInput({ email: values.email, role: values.role, collegeName: values.college, ...(values["company-id"] ? { companyId: values["company-id"] } : {}), expiresInHours: values.hours === undefined ? 24 : Number(values.hours) });
}
