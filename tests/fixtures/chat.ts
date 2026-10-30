import { createPlacementChatModel } from "../../src/lib/ai/runtime";

export function response(output: unknown[], status = "completed") {
  return { id: "resp_scripted", object: "response", created_at: 1, status, model: "gpt-5.4-mini", output,
    error: null, incomplete_details: status === "incomplete" ? { reason: "max_output_tokens" } : null,
    parallel_tool_calls: false, tool_choice: "auto", tools: [], metadata: {}, store: false,
    text: { format: { type: "text" } }, usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 } };
}
export const jsonMessage = (value: unknown) => ({ id: "msg_scripted", type: "message", status: "completed", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(value), annotations: [] }] });
export const toolCall = (name: string, args: unknown, id = `call_${name}`) => ({ type: "function_call", id: `fc_${id}`, call_id: id, name, arguments: JSON.stringify(args), status: "completed" });

/** Runs the real LangChain integration over a local scripted HTTP transport. */
export function scriptedChat(replies: unknown[]) {
  const requests: Record<string, unknown>[] = [];
  const factory = createPlacementChatModel({ apiKey: "test-only", model: "gpt-5.4-mini", fetch: async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    if (!reply) throw new Error("Unexpected model request; live network is forbidden in tests.");
    return Response.json(reply);
  } });
  return { factory, requests };
}
