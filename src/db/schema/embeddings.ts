import { boolean, integer, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { jobs, users } from "./tables";

const runtime = pgSchema("app_runtime");
const metadata = () => ({ modelKey: text("model_key").notNull(), fingerprint: text("fingerprint").notNull(), nativeDimensions: integer("native_dimensions").notNull(), storageDimensions: integer("storage_dimensions").notNull(), inputLimited: boolean("input_limited").notNull().default(false), generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow() });
export const profileEmbeddingMetadata = runtime.table("profile_embedding_metadata", { userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }), ...metadata() });
export const jobEmbeddingMetadata = runtime.table("job_embedding_metadata", { jobId: uuid("job_id").primaryKey().references(() => jobs.id, { onDelete: "cascade" }), ...metadata() });
