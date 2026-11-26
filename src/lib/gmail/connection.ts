import { z } from "zod";
import { TrackerError } from "../agents/tracker/errors";
import type { WorkspaceAccount } from "../auth/types";

export type GmailConnectionStatus = {
  connected: boolean; emailAddress: string | null; mode: "poll" | "push" | null; resyncRequired: boolean;
  connectedAt?: string | null; lastCheckedAt?: string | null; watchExpiresAt?: string | null;
  lastErrorCode?: string | null;
  watchRegistered?: boolean;
  throttled?: boolean; syncPending?: boolean;
  /** The most recent emails still waiting for the student (up to 30), for finding untracked applications. */
  flaggedMessageIds?: string[];
  recentEvents: { messageId: string; threadId?: string; outcome: string; notification: string | null; applicationId: string | null; createdAt: string }[];
};
export type GmailConnectionStore = {
  prepareConsent(studentId: string): Promise<number>;
  connect(value: { studentId: string; emailAddress: string; historyId: string; encryptedRefreshToken: string; connectionVersion: number }): Promise<void>;
  disconnect(studentId: string): Promise<void>;
  status(studentId: string): Promise<GmailConnectionStatus>;
  credentials(studentId: string): Promise<{ encryptedRefreshToken: string; emailAddress: string }>;
  reservePoll(studentId: string): Promise<boolean>;
  checked(studentId: string): Promise<void>;
  failed(studentId: string, code: string): Promise<void>;
};

export function createGmailConnectionService({ store, client, encrypt, decrypt, sync, startWatch, pushSetupIncomplete = false }: {
  store: GmailConnectionStore;
  client: { open(token: string): Promise<{ profileSnapshot(): Promise<{ emailAddress: string; historyId: string }> }> };
  encrypt(token: string, studentId: string): string; decrypt(token: string, studentId: string): string;
  sync: { process(value: { emailAddress: string; historyId: string }, options?: { timeBudgetMs?: number }): Promise<void> };
  startWatch?(studentId: string): Promise<void>;
  pushSetupIncomplete?: boolean;
}) {
  const status = async (studentId: string) => {
    const saved = await store.status(z.uuid().parse(studentId));
    return saved.connected && pushSetupIncomplete && !saved.lastErrorCode ? { ...saved, lastErrorCode: "GMAIL_WATCH_UNAVAILABLE" } : saved;
  };
  return {
    prepareConsent: (studentId: string) => store.prepareConsent(z.uuid().parse(studentId)),
    status,
    disconnect: (studentId: string) => store.disconnect(z.uuid().parse(studentId)),
    async connect(account: WorkspaceAccount, grant: { email: string; refreshToken: string; connectionVersion: number }) {
      if (account.role !== "student") throw new TrackerError("GMAIL_FORBIDDEN", "Only students can connect an application inbox.");
      if (grant.email.toLowerCase() !== account.email.toLowerCase()) throw new TrackerError("GMAIL_ACCOUNT_CHANGED", "Connect the Google account you use to sign in.");
      const mailbox = await client.open(grant.refreshToken);
      const profile = await mailbox.profileSnapshot();
      if (profile.emailAddress !== account.email.toLowerCase()) throw new TrackerError("GMAIL_ACCOUNT_CHANGED", "The Gmail mailbox does not match your signed-in account.");
      await store.connect({ studentId: account.userId, emailAddress: profile.emailAddress, historyId: profile.historyId, encryptedRefreshToken: encrypt(grant.refreshToken, account.userId), connectionVersion: grant.connectionVersion });
      // A future-only cursor is saved before optional push setup. A failed watch
      // keeps an honest polling connection and does not discard granted consent.
      let pushSetupPending = pushSetupIncomplete;
      if (startWatch && !pushSetupIncomplete) { try { await startWatch(account.userId); } catch { pushSetupPending = true; await store.failed(account.userId, "GMAIL_WATCH_UNAVAILABLE"); } }
      return { ...await status(account.userId), pushSetupPending };
    },
    async poll(studentId: string, options?: { timeBudgetMs?: number }) {
      z.uuid().parse(studentId);
      const connection = await store.credentials(studentId);
      if (!await store.reservePoll(studentId)) return { ...await status(studentId), throttled: true };
      try {
        const mailbox = await client.open(decrypt(connection.encryptedRefreshToken, studentId));
        const profile = await mailbox.profileSnapshot();
        if (profile.emailAddress !== connection.emailAddress) throw new TrackerError("GMAIL_ACCOUNT_CHANGED", "The saved Gmail account changed. Reconnect Gmail.");
        await sync.process(profile, options);
        await store.checked(studentId);
        const saved = await status(studentId);
        if (startWatch && !pushSetupIncomplete && (!saved.watchExpiresAt || Date.parse(saved.watchExpiresAt) < Date.now() + 24 * 60 * 60_000)) {
          try { await startWatch(studentId); } catch { await store.failed(studentId, "GMAIL_WATCH_UNAVAILABLE"); }
        }
        return { ...await status(studentId), throttled: false };
      } catch (error) {
        const code = error instanceof TrackerError ? error.code : "GMAIL_UNAVAILABLE";
        await store.failed(studentId, code);
        throw error;
      }
    },
  };
}
export type GmailConnectionService = ReturnType<typeof createGmailConnectionService>;
