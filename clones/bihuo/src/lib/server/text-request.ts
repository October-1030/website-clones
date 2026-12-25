import type { ChatMessage } from "../chat";

export function buildTextRequest(model: string, messages: ChatMessage[], systemPrompt: string) {
  return {
    model,
    messages: [{ role: "system", content: systemPrompt }, ...messages],
    ...(model === "MiniMax-M3" ? { thinking: { type: "disabled" }, max_completion_tokens: 4096 } : { max_tokens: 2048 }),
    reasoning_split: true,
    stream: false,
  };
}
