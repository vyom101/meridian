import "server-only";
import { openDatabase, type DatabaseConnection } from "./connection";

const globalForDb = globalThis as unknown as { placementDatabase?: DatabaseConnection };

// Lazy initialization keeps builds and public scaffold routes credential-free.
export function getDb() {
  globalForDb.placementDatabase ??= openDatabase(process.env.DATABASE_URL ?? "");
  return globalForDb.placementDatabase.db;
}
