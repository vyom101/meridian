import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import * as schema from "../../db/schema";
import { requireWorkspaceSession } from "../auth/server";
import { createCvPdfHandler } from "./cv-pdf-http";
import { createResumePdf } from "./pdf";

export const cvPdfHandler = createCvPdfHandler({
  requireSession: requireWorkspaceSession,
  async readIdentity(userId) {
    const [user] = await getDb().select({ fullName: schema.users.fullName, email: schema.users.email, githubUsername: schema.users.githubUsername, linkedinUrl: schema.users.linkedinUrl }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
    return user ? { fullName: user.fullName, email: user.email, githubUrl: user.githubUsername ? `https://github.com/${user.githubUsername}` : null, linkedinUrl: user.linkedinUrl } : null;
  },
  createPdf: createResumePdf,
});
