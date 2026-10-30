import { requireWorkspaceSession } from "@/lib/auth/server";
import { createGroqTranscriber, createVoiceBudget, createVoiceHandler } from "@/lib/dashboard/voice-transcription";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const reserve = createVoiceBudget();
export const POST = createVoiceHandler({
  requireSession: requireWorkspaceSession,
  reserve,
  transcribe: (audio, signal) => createGroqTranscriber({ apiKey: process.env.GROQ_API_KEY ?? "" })(audio, signal),
});
