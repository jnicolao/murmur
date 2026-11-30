"use client";

// The browser build's voice loop. Same shape as useVoice, which talks to the
// server, so the page renders either without knowing which it has. The
// difference is underneath: here the microphone audio goes to models running
// in this tab, and never to a network.

import { useCallback, useEffect, useRef, useState } from "react";
import { loadModels, type Models, type Progress } from "./engine/models";
import { JournalStore } from "./engine/store";
import { runTurn, type TurnEvent } from "./engine/turn";
import type { Turn, VoiceState } from "./useVoice";

const CAPTURE_RATE = 16_000;

export type LocalPhase = "checking" | "unsupported" | "ready-to-load" | "loading" | "loaded" | "failed";

const WORKLET = `
class Capture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0][0];
    if (channel) this.port.postMessage(new Float32Array(channel));
    return true;
  }
}
registerProcessor("capture", Capture);
`;

function concat(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function useLocalVoice(onTurnFinished: () => void) {
  const [phase, setPhase] = useState<LocalPhase>("checking");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [state, setState] = useState<VoiceState>("loading");
  const [status, setStatus] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [askMood, setAskMood] = useState(false);
  const [unsupportedReason, setUnsupportedReason] = useState("");

  const models = useRef<Models | null>(null);
  const store = useRef<JournalStore | null>(null);
  const entryId = useRef<number | null>(null);
  const capture = useRef<AudioContext | null>(null);
  const playback = useRef<AudioContext | null>(null);
  const micNode = useRef<AudioWorkletNode | null>(null);
  const micStream = useRef<MediaStream | null>(null);
  const chunks = useRef<Float32Array[]>([]);
  const sources = useRef<AudioBufferSourceNode[]>([]);
  const playHead = useRef(0);
  const stateRef = useRef<VoiceState>("loading");
  const turnAbort = useRef<AbortController | null>(null);
  const nextId = useRef(0);

  const move = useCallback((next: VoiceState, message = "") => {
    stateRef.current = next;
    setState(next);
    setStatus(message);
  }, []);

  // Decide up front whether this browser can run it at all.
  useEffect(() => {
    store.current = new JournalStore(browserStorage());
    (async () => {
      if (!("gpu" in navigator)) {
        setUnsupportedReason("This browser does not support WebGPU, which Murmur needs to run its models on your device.");
        setPhase("unsupported");
        return;
      }
      const adapter = await (navigator as Navigator & { gpu: GPU }).gpu.requestAdapter().catch(() => null);
      if (!adapter) {
        setUnsupportedReason("This browser has WebGPU switched off or no compatible graphics adapter.");
        setPhase("unsupported");
        return;
      }
      setPhase("ready-to-load");
    })();
  }, []);

  const load = useCallback(async () => {
    setPhase("loading");
    try {
      models.current = await loadModels(setProgress);
      setPhase("loaded");
      move("idle");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
      setPhase("failed");
    }
  }, [move]);

  const stopPlayback = useCallback(() => {
    for (const s of sources.current) {
      try {
        s.stop();
      } catch {
        // already finished
      }
    }
    sources.current = [];
    playHead.current = 0;
  }, []);

  const play = useCallback(
    (audio: Float32Array, sampleRate: number) => {
      playback.current ??= new AudioContext({ sampleRate });
      const context = playback.current;
      const buffer = context.createBuffer(1, audio.length, sampleRate);
      buffer.getChannelData(0).set(audio);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      const startAt = Math.max(context.currentTime, playHead.current);
      source.start(startAt);
      playHead.current = startAt + buffer.duration;
      sources.current.push(source);
      source.onended = () => {
        sources.current = sources.current.filter((s) => s !== source);
        if (sources.current.length === 0 && stateRef.current === "speaking") {
          move("idle");
          setAskMood(true);
        }
      };
    },
    [move],
  );

  const onEvent = useCallback(
    (event: TurnEvent) => {
      if (event.type === "audio") {
        move("speaking");
        play(event.audio, event.sampleRate);
      } else if (event.type === "transcript") {
        const id = ++nextId.current;
        setTurns((previous) => [{ id, said: event.text, reply: "", crisis: false, resources: [] }, ...previous]);
      } else if (event.type === "reply") {
        setTurns(([first, ...rest]) => (first ? [{ ...first, reply: `${first.reply} ${event.text}`.trim() }, ...rest] : []));
      } else if (event.type === "crisis") {
        setTurns(([first, ...rest]) =>
          first ? [{ ...first, reply: event.text, crisis: true, resources: event.resources }, ...rest] : [],
        );
      } else if (event.type === "done") {
        setTurns(([first, ...rest]) => (first ? [{ ...first, timings: event.timings }, ...rest] : []));
        if (sources.current.length === 0) move("idle");
        onTurnFinished();
      } else if (event.type === "error") {
        move("idle", event.message);
      }
    },
    [move, play, onTurnFinished],
  );

  const startRecording = useCallback(async () => {
    if (!capture.current) {
      capture.current = new AudioContext({ sampleRate: CAPTURE_RATE });
      await capture.current.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" })));
    }
    await capture.current.resume();
    micStream.current = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    chunks.current = [];
    const node = new AudioWorkletNode(capture.current, "capture");
    node.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (stateRef.current === "recording") chunks.current.push(event.data);
    };
    capture.current.createMediaStreamSource(micStream.current).connect(node);
    micNode.current = node;
    setAskMood(false);
    move("recording", "Listening. Press again when you are done.");
  }, [move]);

  const stopRecording = useCallback(() => {
    micNode.current?.port.close();
    micNode.current?.disconnect();
    micStream.current?.getTracks().forEach((t) => t.stop());
    micNode.current = null;
    micStream.current = null;
  }, []);

  /** Run a turn on audio already in hand. Used by the mic and by the end-to-end check. */
  const submit = useCallback(
    async (audio: Float32Array) => {
      if (!models.current || !store.current) return;
      entryId.current ??= store.current.startEntry();
      turnAbort.current = new AbortController();
      move("thinking");
      try {
        await runTurn(models.current, store.current, entryId.current, audio, onEvent, turnAbort.current.signal);
      } catch (error) {
        move("idle", error instanceof Error ? error.message : String(error));
      }
    },
    [move, onEvent],
  );

  const press = useCallback(async () => {
    if (state === "idle") {
      playback.current?.resume();
      await startRecording();
    } else if (state === "recording") {
      stopRecording();
      await submit(concat(chunks.current));
    } else if (state === "speaking") {
      turnAbort.current?.abort();
      stopPlayback();
      move("idle");
      setAskMood(true);
    }
  }, [state, startRecording, stopRecording, submit, stopPlayback, move]);

  const setMood = useCallback((value: number) => {
    if (store.current && entryId.current !== null) store.current.setMood(entryId.current, value);
  }, []);

  const clearTurns = useCallback(() => setTurns([]), []);

  return { phase, progress, load, unsupportedReason, state, status, turns, press, submit, askMood, setMood, clearTurns, store };
}
