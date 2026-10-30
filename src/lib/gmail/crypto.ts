import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";
import { TrackerError } from "../agents/tracker/errors";

function encryptionKey(value: string) {
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) throw new TrackerError("GMAIL_CONFIGURATION", "GMAIL_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  return key;
}
export function encryptGmailRefreshToken(token: string, studentId: string, key: string): string {
  z.uuid().parse(studentId);
  z.string().min(1).max(8192).parse(token);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(key), nonce);
  cipher.setAAD(Buffer.from(studentId));
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return ["v1", nonce.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}
export function decryptGmailRefreshToken(value: string, studentId: string, key: string): string {
  const decodedKey = encryptionKey(key);
  try {
    z.uuid().parse(studentId);
    const parts = value.split(".");
    if (parts.length !== 4 || parts[0] !== "v1" || parts.slice(1).some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) throw new Error("invalid envelope");
    const [, iv, tag, content] = parts.map((part, index) => index === 0 ? Buffer.alloc(0) : Buffer.from(part, "base64url"));
    if (iv.length !== 12 || tag.length !== 16 || content.length === 0 || content.length > 8192) throw new Error("invalid ciphertext");
    const decipher = createDecipheriv("aes-256-gcm", decodedKey, iv);
    decipher.setAAD(Buffer.from(studentId));
    decipher.setAuthTag(tag);
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat([decipher.update(content), decipher.final()]));
  } catch { throw new TrackerError("GMAIL_TOKEN_INVALID", "The Gmail connection must be reconnected with a valid encrypted token."); }
}
