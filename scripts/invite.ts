import nextEnv from "@next/env";
import { openDatabase } from "../src/db/connection";
import { readAuthConfig } from "../src/lib/auth/config";
import { parseInvitationArguments } from "../src/lib/auth/invite-cli";
import { createAccountStore } from "../src/lib/auth/store";

nextEnv.loadEnvConfig(process.cwd());

async function main() {
  if (process.argv.slice(2).length === 1 && process.argv[2] === "--help") {
    console.log("Create an email-bound, one-use administrator invitation.\nUsage: npm run account:invite -- --email ADDRESS --role tpo|company --college NAME [--company-id UUID] [--hours 1-168]\nCompany representatives require --company-id for an existing company. Invitations expire after 24 hours by default. This command prints a private link; it does not send it.");
    return;
  }
  const input = parseInvitationArguments(process.argv.slice(2));
  const config = readAuthConfig();
  const { db, pool } = openDatabase(process.env.DATABASE_URL ?? "");
  try {
    const invitation = await createAccountStore(db).createInvitation(input);
    const url = new URL("/signin", config.appUrl);
    url.searchParams.set("invite", invitation.token);
    console.log(`Invitation for ${input.email} (${input.role}), expires ${invitation.expiresAt.toISOString()}:\n${url.toString()}`);
  } finally { await pool.end(); }
}

main().catch(() => {
  console.error("Invitation failed. Check the command arguments, APP_URL, DATABASE_URL and Google sign-in configuration; apply migrations first. Use --email ADDRESS --role tpo|company --college NAME [--company-id UUID] [--hours 1-168]. Connection details are omitted to protect credentials.");
  process.exitCode = 1;
});
