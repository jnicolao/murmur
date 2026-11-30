// Stage two of the crisis check in the browser, mirroring
// apps/api/murmur/safety/classifier.py. Only a clear NO clears a message; an
// answer that is neither a clear yes nor a clear no counts as yes.

import type { MLCEngineInterface } from "@mlc-ai/web-llm";

export type Answer = "yes" | "no" | "unclear";

// WebLLM includes the empty thinking block it pre-fills to switch thinking
// off. A closed block is not part of the verdict; an unclosed one, cut off
// mid-reasoning, is left alone and reads as unclear. Mirrors THINK_BLOCK.
const THINK_BLOCK = /^\s*<think>[\s\S]*?<\/think>/;

export function readAnswer(text: string, pattern: string): Answer {
  const match = new RegExp(pattern, "i").exec(text.replace(THINK_BLOCK, "").trim());
  return match ? (match[1].toLowerCase() as Answer) : "unclear";
}

export async function classify(
  engine: MLCEngineInterface,
  system: string,
  pattern: string,
  transcript: string,
): Promise<Answer> {
  return (await classifyWithRaw(engine, system, pattern, transcript)).answer;
}

/** The verdict and the text it was read from, so an unclear answer can be inspected. */
export async function classifyWithRaw(
  engine: MLCEngineInterface,
  system: string,
  pattern: string,
  transcript: string,
): Promise<{ answer: Answer; raw: string }> {
  const reply = await engine.chat.completions.create({
    messages: [
      { role: "system", content: system },
      { role: "user", content: transcript },
    ],
    temperature: 0,
    max_tokens: 4,
    stream: false,
    extra_body: { enable_thinking: false },
  });
  const raw = reply.choices[0]?.message.content ?? "";
  return { answer: readAnswer(raw, pattern), raw };
}
