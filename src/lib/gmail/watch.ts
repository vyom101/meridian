import type { TrackerStore } from "../agents/tracker/store";
import { z } from "zod";

export function createGmailWatchService({ store, client, decrypt, topic }: { store: Pick<TrackerStore, "credentials" | "registerMailbox">; client: { open(token: string): Promise<{ profile(): Promise<string>; watch(topic: string): Promise<{ historyId: string; expiresAt: Date }> }> }; decrypt(token: string, studentId: string): string; topic: string }) {
  return {
    async start(studentId: string, { resetHistory = false }: { resetHistory?: boolean } = {}) {
      z.uuid().parse(studentId);
      const credentials = await store.credentials(studentId);
      const mailbox = await client.open(decrypt(credentials.encryptedRefreshToken, studentId));
      const emailAddress = await mailbox.profile();
      const watch = await mailbox.watch(topic);
      await store.registerMailbox({ studentId, emailAddress, historyId: watch.historyId, expiresAt: watch.expiresAt }, resetHistory);
      return { emailAddress, ...watch };
    },
  };
}
