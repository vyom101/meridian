import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const keyPath = resolve("signing/placement-upload.jks");
const detailsPath = resolve("signing/placement-upload.private.json");
if (existsSync(keyPath) || existsSync(detailsPath)) throw new Error("An upload key or its details already exist. Preserve them and do not replace the key.");
await mkdir("signing", { recursive: true });
const password = randomBytes(24).toString("base64url");
const result = spawnSync("keytool", ["-genkeypair", "-keystore", keyPath, "-storetype", "PKCS12", "-alias", "placement-upload", "-keyalg", "RSA", "-keysize", "3072", "-validity", "10000", "-dname", "CN=Placement Android Upload, OU=Mobile, O=Jason Dsouza, C=IN", "-storepass:env", "PLACEMENT_KEY_SECRET", "-keypass:env", "PLACEMENT_KEY_SECRET"], {
  env: { ...process.env, PLACEMENT_KEY_SECRET: password }, encoding: "utf8", windowsHide: true,
});
if (result.status !== 0) throw new Error("The upload key could not be created. Check the local keytool installation and preserve any partially created key.");
await writeFile(detailsPath, JSON.stringify({ alias: "placement-upload", password, packageId: "com.jasondsouza.placement", createdAt: new Date().toISOString() }, null, 2), { encoding: "utf8", flag: "wx", mode: 0o600 });
console.log("Created the local upload key and its private recovery details. Back up both files securely.");
