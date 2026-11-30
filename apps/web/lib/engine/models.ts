// Load the three models the browser build runs: speech to text, the language
// model, and text to speech. Each is fetched once from Hugging Face and kept
// in this browser's storage; nothing a visitor says is ever part of a request.

import type { MLCEngineInterface } from "@mlc-ai/web-llm";
import { BROWSER_MODEL } from "./config.ts";

export const SPEECH_MODEL = "onnx-community/whisper-base.en";
export const VOICE_MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const VOICE = "af_heart";

// Bytes, measured from the Hugging Face file listings. Used to weight the
// progress bar and to tell a visitor what they are about to download.
export const DOWNLOAD = {
  speech: 82_500_000 + 123_600_000, // fp32 encoder, q4 decoder
  voice: 325_500_000 + 500_000, // fp32 model for WebGPU, one voice
  language: 2_390_000_000,
} as const;
export const DOWNLOAD_TOTAL = DOWNLOAD.speech + DOWNLOAD.voice + DOWNLOAD.language;

export type Stage = keyof typeof DOWNLOAD;
export type Progress = { stage: Stage; fraction: number; overall: number };

export type Models = {
  transcribe(audio: Float32Array): Promise<string>;
  llm: MLCEngineInterface;
  speak(text: string): Promise<{ audio: Float32Array; sampleRate: number }>;
};

const order: Stage[] = ["speech", "voice", "language"];
const before = (stage: Stage) => order.slice(0, order.indexOf(stage)).reduce((sum, s) => sum + DOWNLOAD[s], 0);
const overallOf = (stage: Stage, fraction: number) => (before(stage) + DOWNLOAD[stage] * fraction) / DOWNLOAD_TOTAL;

/** transformers.js reports per file; fold that into one fraction for the stage. */
function fileProgress(stage: Stage, report: (p: Progress) => void) {
  const files = new Map<string, { loaded: number; total: number }>();
  return (event: { status?: string; file?: string; loaded?: number; total?: number }) => {
    if (event.status !== "progress" || !event.file || !event.total) return;
    files.set(event.file, { loaded: event.loaded ?? 0, total: event.total });
    let loaded = 0;
    let total = 0;
    for (const f of files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    // Only a share of the stage's files may have reported yet, so never claim
    // more than the expected size allows.
    const fraction = Math.min(1, loaded / Math.max(total, DOWNLOAD[stage]));
    report({ stage, fraction, overall: overallOf(stage, fraction) });
  };
}

export async function loadModels(report: (p: Progress) => void): Promise<Models> {
  const [{ pipeline, env }, { CreateMLCEngine, prebuiltAppConfig }, { KokoroTTS }] = await Promise.all([
    import("@huggingface/transformers"),
    import("@mlc-ai/web-llm"),
    import("kokoro-js"),
  ]);
  // Never look for a /models folder on this site; everything comes from the hub.
  env.allowLocalModels = false;

  const asr = await pipeline("automatic-speech-recognition", SPEECH_MODEL, {
    device: "webgpu",
    dtype: { encoder_model: "fp32", decoder_model_merged: "q4" },
    progress_callback: fileProgress("speech", report),
  });
  report({ stage: "speech", fraction: 1, overall: overallOf("speech", 1) });

  const tts = await KokoroTTS.from_pretrained(VOICE_MODEL, {
    dtype: "fp32",
    device: "webgpu",
    progress_callback: fileProgress("voice", report),
  });
  // The voice file is fetched on first use. Speak once now, so that download
  // happens here and not in the middle of someone's first turn.
  await tts.generate("Hello.", { voice: VOICE });
  report({ stage: "voice", fraction: 1, overall: overallOf("voice", 1) });

  const llm = await CreateMLCEngine(BROWSER_MODEL, {
    appConfig: prebuiltAppConfig,
    initProgressCallback: (p) => report({ stage: "language", fraction: p.progress, overall: overallOf("language", p.progress) }),
  });
  report({ stage: "language", fraction: 1, overall: 1 });

  return {
    async transcribe(audio: Float32Array) {
      const out = await asr(audio);
      const result = Array.isArray(out) ? out[0] : out;
      return (result as { text?: string }).text?.trim() ?? "";
    },
    llm,
    async speak(text: string) {
      const raw = await tts.generate(text, { voice: VOICE });
      return { audio: raw.audio as Float32Array, sampleRate: raw.sampling_rate };
    },
  };
}
