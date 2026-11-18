import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { careerPreferencesSchema, emptyPreferences, type CareerPreferences } from "./schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export function createPreferencesStore(db: Database) {
  return {
    async read(studentId: string): Promise<CareerPreferences> {
      z.uuid().parse(studentId);
      const [row] = await db.select({ preferences: schema.careerPreferences.preferences }).from(schema.careerPreferences).where(eq(schema.careerPreferences.studentId, studentId)).limit(1);
      // A stored value that no longer validates is treated as empty rather than breaking the dashboard.
      const parsed = careerPreferencesSchema.safeParse(row?.preferences);
      return parsed.success ? parsed.data : emptyPreferences();
    },
    async write(studentId: string, value: unknown): Promise<CareerPreferences> {
      z.uuid().parse(studentId);
      const preferences = careerPreferencesSchema.parse(value);
      await db.insert(schema.careerPreferences).values({ studentId, preferences, updatedAt: new Date() })
        .onConflictDoUpdate({ target: schema.careerPreferences.studentId, set: { preferences, updatedAt: new Date() } });
      return preferences;
    },
  };
}
export type PreferencesStore = ReturnType<typeof createPreferencesStore>;
