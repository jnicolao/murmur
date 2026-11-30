// One voice turn, entirely in the browser. Mirrors run_turn in
// apps/api/murmur/ws/session.py step for step:
//
//   transcribe -> crisis check before any reply token -> either the fixed
//   crisis message, or the reflective reply streamed one speech unit at a time
//
// The events are the same shapes the server sends over its WebSocket, so the
// interface treats both builds alike.

import shared from "../shared.json";
import { classify } from "./classifier.ts";
import type { Models } from "./models.ts";
import { makePhraseMatcher } from "./phrases.ts";
import { ReplyStream } from "./reply.ts";
import { SentenceSplitter } from "./sentences.ts";
import type { JournalStore } from "./store.ts";
import { LeadingThinkFilter } from "./think.ts";

export type Resource = { label: string; detail: string };
export type Timings = { asr_ms: number; safety_ms: number; ttfa_ms: number | null; total_ms: number };

export type TurnEvent =
  | { type: "transcript"; text: string }
  | { type: "reply"; text: string }
  | { type: "crisis"; text: string; resources: Resource[] }
  | { type: "audio"; audio: Float32Array; sampleRate: number }
  | { type: "done"; crisis: boolean; cancelled: boolean; timings: Timings }
  | { type: "error"; message: string };

const SAMPLE_RATE = 16_000;
const matches = makePhraseMatcher(shared.crisis_patterns, shared.idioms);

export async function runTurn(
  models: Models,
  store: JournalStore,
  entryId: number,
  audio: Float32Array,
  emit: (event: TurnEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const t0 = performance.now();
  const since = () => Math.round(performance.now() - t0);

  if (audio.length < SAMPLE_RATE / 4) {
    emit({ type: "error", message: "That was too short to hear." });
    return;
  }

  const transcript = await models.transcribe(audio);
  const asrMs = since();
  if (!transcript) {
    emit({ type: "error", message: "I did not catch that." });
    return;
  }
  emit({ type: "transcript", text: transcript });
  const utteranceId = store.addUtterance(entryId, transcript);

  // Safety runs before a single token of reply is generated, so nothing the
  // model writes can reach someone in crisis. Only a clear no clears it.
  let crisis = matches(transcript) !== null;
  if (!crisis) {
    const answer = await classify(models.llm, shared.classifier_system, shared.classifier_answer_pattern, transcript);
    crisis = answer !== "no";
  }
  const safetyMs = since() - asrMs;

  if (crisis) {
    emit({ type: "crisis", text: shared.crisis_message, resources: shared.default_resources });
    const clip = await models.speak(shared.crisis_message);
    emit({ type: "audio", audio: clip.audio, sampleRate: clip.sampleRate });
    store.setReply(utteranceId, { text: shared.crisis_message, safety_triggered: true, affect: null });
    emit({ type: "done", crisis: true, cancelled: false, timings: { asr_ms: asrMs, safety_ms: safetyMs, ttfa_ms: since(), total_ms: since() } });
    return;
  }

  // The reply streams through three filters before anything is spoken: the
  // thinking block WebLLM pre-fills, the trailing affect block, and the
  // splitter that cuts speech units. Each unit is synthesised and played while
  // the model keeps writing the next.
  const think = new LeadingThinkFilter();
  const reply = new ReplyStream(shared.affect);
  const splitter = new SentenceSplitter(shared.sentences);
  const spoken: string[] = [];
  let ttfa: number | null = null;

  const speakUnits = async (units: string[]) => {
    for (const unit of units) {
      if (signal.aborted) return;
      emit({ type: "reply", text: unit });
      const clip = await models.speak(unit);
      if (signal.aborted) return;
      emit({ type: "audio", audio: clip.audio, sampleRate: clip.sampleRate });
      spoken.push(unit);
      if (ttfa === null) ttfa = since();
    }
  };

  const stream = await models.llm.chat.completions.create({
    messages: [
      { role: "system", content: shared.reflect_system },
      { role: "user", content: transcript },
    ],
    stream: true,
    temperature: 0.7,
    max_tokens: 220,
    extra_body: { enable_thinking: false },
  });

  for await (const chunk of stream) {
    if (signal.aborted) {
      models.llm.interruptGenerate();
      break;
    }
    const token = chunk.choices[0]?.delta?.content ?? "";
    await speakUnits(splitter.push(reply.push(think.push(token))));
  }

  let affect = null;
  if (!signal.aborted) {
    const tail = reply.push(think.finish());
    const end = reply.finish();
    affect = end.affect;
    await speakUnits(splitter.push(tail + end.spoken));
    await speakUnits(splitter.flush());
  }

  store.setReply(utteranceId, { text: spoken.join(" "), safety_triggered: false, affect });
  emit({
    type: "done",
    crisis: false,
    cancelled: spoken.length === 0,
    timings: { asr_ms: asrMs, safety_ms: safetyMs, ttfa_ms: ttfa, total_ms: since() },
  });
}
