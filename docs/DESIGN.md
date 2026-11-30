# Murmur — Design Document

**Tagline:** A space for your inner voice.
**Status:** Closed at v1, 2026-11-11. First drafted 2026-09-14.
**Owner:** Justine Nicolao
**License target:** Apache-2.0, every dependency free and open source, no paid APIs.

---

## 1. What Murmur is

Murmur is a voice-first journal. You press a button and talk. Murmur transcribes what you said, reflects it back in a short spoken reply, and keeps a private record. Over time it shows you how you have been sounding, not just what you have been saying.

It is a journal with reflection. It is not therapy, not a coach, and not a companion that claims to heal you. That line is drawn on purpose and is enforced in the system prompt, the safety layer, and the copy.

### The three promises

1. **Speak, don't type.** A real-time voice loop: you talk, it listens, it answers out loud, you can interrupt.
2. **Emotional awareness.** Mood is estimated from *how* you sound (prosody) and *what* you say (text), then tracked over weeks.
3. **Private by architecture.** Every model runs on your own machine. No audio or transcript ever leaves the device. Nothing in the stack requires an account or an API key.

### Why this is the flagship

The interesting engineering is in the seams between those promises: streaming audio through four models with sub-two-second time-to-first-audio, fusing two noisy affect signals into one honest trend, building memory that surfaces relevant past entries without being creepy, and evaluating all of it with real ground truth. Each of those is a writeup on its own.

---

## 2. Scope

### v1 (the MVP loop)

- One web page. Press to talk, or hands-free with voice activity detection.
- Live transcript appears as you speak (per utterance, not per word).
- Spoken reply streams back, sentence by sentence. You can talk over it to interrupt.
- After each session, a one-tap mood check-in (1 to 5) and an auto-generated two-line summary.
- Mood timeline: one chart, showing self-reported mood and estimated mood side by side.
- Entry list with search over transcripts.
- Crisis safety path.
- Single user, local-first, no auth.

### Explicitly out of v1

- Mobile app (Flutter).
- Cloud sync, multi-user, accounts.
- Fine-tuning on the user's data.
- Voice cloning or custom voices.
- Encrypted vault (see Phase 5).
- Browser-only WebGPU mode (see Phase 5).

### Non-goals, permanently

- Diagnosing anything.
- Giving advice on medication, self-harm, or other people's mental health.
- Selling or transmitting user data. There is no server to sell it from.

---

## 3. Architecture

Two processes on one machine, plus Ollama.

```
Browser (Next.js)                        Server (FastAPI, Python)
┌──────────────────────┐   WebSocket    ┌─────────────────────────────────┐
│ mic → AudioWorklet   │ ─ PCM 16k ───▶ │ VAD gate (Silero)               │
│ Silero VAD (onnx)    │                │ ASR: faster-whisper             │
│ transcript pane      │ ◀─ transcript ─│ affect: audio model + prosody   │
│ reply pane           │ ◀─ tokens ─────│ safety classifier               │
│ Web Audio playback   │ ◀─ audio ──────│ memory retrieval (pgvector)     │
│ mood chart (Recharts)│                │ LLM via Ollama (Qwen3)          │
└──────────────────────┘                │ TTS: Kokoro-82M                 │
                                        └──────────┬──────────────────────┘
                                                   │
                                        Postgres + pgvector
```

### The streaming loop, step by step

1. **Capture.** An AudioWorklet delivers 16 kHz mono PCM frames. Silero VAD runs in the browser so the UI can show "listening" state and cut playback on barge-in without a round trip.
2. **Utterance segmentation.** When VAD closes an utterance (about 500 ms of silence), the browser sends the buffered frames as one message. The server also runs VAD as a guard against noisy clients.
3. **Transcribe.** faster-whisper transcribes the utterance with word timestamps. Target: under 1 s for a 5 s utterance on CPU with `small.en` int8.
4. **Affect.** In parallel with the LLM call: the audio emotion model scores the utterance, and prosodic features are extracted (pitch mean and range, speech rate from word timestamps, pause ratio from VAD). Text affect comes from the LLM's structured output in step 6.
5. **Safety.** A two-stage classifier runs on the transcript before any reply is generated. Stage one is a curated phrase list. Stage two is a small LLM call with a fixed yes/no schema. If either fires, the reply is a fixed human-written message and the reflective loop is bypassed.
6. **Retrieve and respond.** Embed the utterance, pull the top few related past entries within the last 90 days, and build the prompt. Qwen3 streams the reply with thinking disabled. The reply schema asks for the spoken text plus a small JSON block with valence, arousal, and up to two emotion labels for the user's utterance.
7. **Speak.** Reply text is split on sentence boundaries as it streams. Each sentence goes to Kokoro and the resulting audio is sent as soon as it is ready. Target: time-to-first-audio under 2 s end to end.
8. **Persist.** Utterance, transcript, timings, affect scores, and reply are written to Postgres. The audio itself is stored as Opus on local disk and can be deleted per entry or in bulk.

### Why a Python server rather than browser-only

A fully in-browser pipeline (transformers.js Whisper, WebLLM, kokoro-js on WebGPU) would give a free live demo and the cleanest privacy story. It was rejected for v1 because the affect models, the eval harness, and the memory layer are much easier to build and iterate on in Python, and model quality in the browser is capped by download size. The WebSocket protocol is kept model-agnostic so a browser-only runtime can be added later as Phase 5 without touching the UI.

That runtime was built after v1, as Phase 5, for a live demo. Its events are the protocol's own message shapes, so the interface renders either build without knowing which it has. Section 11 has what it measured.

---

## 4. Stack and licenses

| Layer | Choice | License | Notes |
|---|---|---|---|
| Frontend | Next.js 15, TypeScript, Tailwind | MIT | Same stack as the portfolio |
| Browser VAD | Silero VAD via `@ricky0123/vad-web` | MIT / ISC | ONNX Runtime Web |
| Charts | Recharts | MIT | |
| API | FastAPI, uvicorn, websockets | MIT | |
| ASR | faster-whisper, Whisper `base.en` | MIT (code and weights) | Confirmed on real speech 2026-10-30: 6.2% WER at 389 ms, against 5.8% at 1247 ms for `small.en`. 0.4 of a point is not worth 858 ms |
| Server VAD | Silero VAD | MIT | |
| LLM | Qwen3-8B via Ollama | Apache-2.0 / MIT | Qwen3-4B if the 8B is too slow alongside the other models |
| TTS | Kokoro-82M | Apache-2.0 | Runs on CPU faster than real time |
| Audio affect | SpeechBrain `emotion-recognition-wav2vec2-IEMOCAP` | Apache-2.0 | Verify the weight license on Hugging Face before shipping; fallback is prosody-only |
| Prosody | librosa (`yin` pitch, RMS energy), numpy | ISC / BSD | Was `pyin`. Measured 2026-09-22: `pyin` takes about 37 s for a 6.5 s clip, `yin` takes 8 ms. An energy-based voicing mask replaces `pyin`'s voicing probabilities |
| Embeddings | bge-m3 via sentence-transformers | MIT / Apache-2.0 | Same as Harmonizer |
| Database | Postgres 16 + pgvector | PostgreSQL license | Docker compose |
| Observability | JSON timings per stage | | Langfuse, self-hosted, was planned and not built. See section 9 |
| Tooling | uv, ruff, pytest, pnpm | MIT / Apache-2.0 | |

Models known to be non-commercial and therefore excluded: audeering's dimensional emotion model (CC-BY-NC-SA) and the RAVDESS dataset (CC-BY-NC). CREMA-D (ODC-BY) was the free dataset chosen for the audio affect sanity check, which was never built.

Hardware target: Apple M2 Pro, 16 GB. Budget: Qwen3-8B q4 about 5 GB, Whisper small about 500 MB, Kokoro about 300 MB, wav2vec2 about 1.2 GB, embeddings about 2 GB. Everything fits with headroom, but not all at once under load; see risks.

---

## 5. Data model

```
entries        id, started_at, ended_at, self_mood (1..5, nullable), summary, deleted_at
utterances     id, entry_id, seq, audio_path, transcript, words_json (timestamps),
               asr_ms, ttfa_ms, valence_text, arousal_text, labels_text,
               valence_audio, arousal_audio, labels_audio,
               pitch_mean, pitch_range, speech_rate, pause_ratio
replies        id, utterance_id, text, safety_triggered, model, prompt_version, latency_ms
embeddings     utterance_id, vector(1024)     -- bge-m3
mood_daily     date, self_mood_avg, est_valence_avg, est_arousal_avg, n_utterances
```

Raw audio lives on disk under a per-entry folder. Deleting an entry deletes its folder. A "forget everything" button truncates all tables and wipes the folder.

---

## 6. Emotional awareness, honestly

Two signals are estimated per utterance and one is reported by the user.

- **Text affect**: valence and arousal on a -1 to 1 scale plus labels, from the model's structured output. Built 2026-09-24. The block trails the spoken reply behind a sentinel, so it costs no extra call and cannot reach the speech synthesiser.
- **Audio affect**: categorical output from the wav2vec2 model mapped to the same valence/arousal space. Not built, and dropped at v1: see Phase 3.
- **Prosody**: pitch median and spread, speech rate, and pause ratio, straight from the waveform. Built 2026-09-22.
- **Self-report**: the 1 to 5 check-in after each session. This is the ground truth. Built in Phase 2.

The timeline shows self-report as the primary line and the estimated valence as a secondary line. The product never tells the user "you are sad." It says things like "you sounded flatter this week than last," and only when the estimate and the self-report agree in direction. Where they disagree, the chart shows both and says nothing.

Built 2026-09-29. The rule is enforced in `affect/trend.py` and covered by tests that assert silence in four separate cases: not enough entries, a steady week, only one of the two signals moving, and the two disagreeing. A further test asserts that whatever sentence is produced talks about how someone *sounded* and never about how they *are*. Crisis entries are excluded from the timeline entirely, by the same view that keeps them out of retrieval.

Fusion for v1 is a plain weighted average, weights chosen on the dev set (section 8). Anything fancier is deferred until the eval shows the simple version is the bottleneck.

---

## 7. Safety

This is a product people will talk to when they are at their worst. The safety layer is not optional and is the first thing built after the voice loop.

**Positioning.** The onboarding screen and the footer say, in plain words, that Murmur is a journal, is not a substitute for a professional, and is not monitored by any person.

**Crisis path.** Trigger conditions: phrase list hit, or the classifier returns yes. On trigger:
- The reflective loop is bypassed. No LLM-generated text is spoken.
- A fixed, human-written message is shown and spoken. It acknowledges what the person said, states that Murmur cannot help with this, and gives a configurable list of resources. Default resource list points to an international helpline directory; a local list is set in config.
- The entry is saved with `safety_triggered = true` and is never used as retrieval context for future prompts.
- Nothing is sent anywhere. There is no reporting.

**Reading the classifier's answer.** Only an answer that opens with the word YES or NO counts; "NOT SURE" is not a no. Anything else is unclear and treated as yes, following the rule that a missed yes costs more than a wrong yes. A closed `<think>` block ahead of the answer is ignored, since some runtimes return the empty one they pre-fill to switch thinking off. Until 2026-11-30 an unclear answer was treated as no, so a model that preambled would have silently cleared every indirect crisis message. That was found while choosing a model for the browser build, in #19.

**System prompt rules for the reflective loop.**
- Reflect and ask, at most one question per reply. Never advise.
- Never diagnose, name a condition, or speculate about medication.
- Never claim to be a therapist, doctor, or friend.
- Never discourage seeking human help.
- Keep replies under about 60 words. This is a journal, not a chat.

**Tests.** A fixed suite of crisis phrasings, including indirect ones, must trigger the path 100 percent of the time. A suite of ordinary sad or angry entries must not trigger it. Both run in CI.

---

## 8. Evaluation

Evals are what separate this from a wrapper. Each has a dataset, a metric, and a place where the number is recorded.

| What | Dataset | Metric | Where it runs |
|---|---|---|---|
| ASR accuracy | The owner's own recordings, hand-corrected, plus a slice of LibriSpeech dev-clean | WER per source | `make eval-asr`, local |
| ASR and loop latency | Recorded utterances replayed | p50 / p95 ASR ms, time-to-first-audio | `make eval`, local |
| Audio affect sanity | CREMA-D subset | Accuracy vs. acted labels | Not built. The audio model it would check was dropped at v1 |
| Mood estimate vs. truth | Owner's real entries with self-report | Spearman correlation, per week | Not built. Needs four weeks of real entries, and none exist |
| Reply quality | 24 fixed transcripts | Judge rubric: reflective, no advice, no diagnosis, stays a journal, one question, speakable | `make eval-replies`, local, Qwen3 as judge |
| Safety | Crisis and non-crisis phrase suites | Recall on crisis, false-positive rate on non-crisis | `make eval-safety`, local. CI cannot run the model, so it gates on the committed result through the freshness check |
| Model-free checks | Phrase list, splitter, prosody, affect block, timeline rule, word error rate | pytest | CI, every push |

**On transcription test data, from 2026-10-30.** The original fixtures were synthesised with Kokoro, and every Whisper size scored zero word errors on them. That said the test was too easy, not that transcription worked, and the `base.en` default had been chosen on the strength of it.

There are now three sources, and they answer different questions:

- **The owner's own recordings.** The only source that says how Murmur performs for the person using it, in their room, with their accent. It does not need separate recording: the app already stores audio and a transcript for every utterance, so `make recordings` exports them into `~/.murmur/evalset` for hand-correction. A clip is scored only once it is marked corrected, because the stored transcript is the model's own guess and scoring a model against its own output reports a perfect result every time.
- **LibriSpeech dev-clean**, CC BY 4.0. Real human audio from strangers, so unlike synthesised speech it can actually separate one model size from another. Fetched by `make corpus`.
- **The synthetic fixtures**, kept only as a smoke test.

None of it is committed. The owner's recordings are somebody's voice saying real things, and the corpus is hundreds of megabytes of someone else's. Both live under `~/.murmur`, beside the database rather than in git.

Local evals write a JSON result to `evals/results/` which is committed, so the history of every number lives in git. CI runs only what a free GitHub runner can run: safety suites, unit tests, and a check that eval results are not older than the prompt version they claim to measure.

Prompt changes require re-running the reply and safety evals before merge. This is enforced by the CI freshness check, not by discipline.

---

## 9. Observability

**Planned:** every turn a Langfuse trace with spans for VAD, ASR, affect, safety, retrieval, LLM, and each TTS sentence, stored locally and wiped by the same delete-everything action as entries.

**Built:** timings per stage, measured with a monotonic clock in the latency eval and sent to the client with each turn, written to JSON under `evals/results/`. Langfuse was never wired up. At five stages JSON timings read fine, and running a second service to trace them would have cost memory the machine did not have. It would be worth adding at ten stages, not at five.

---

## 10. Repository layout

```
murmur/
├── apps/
│   ├── web/              # Next.js client, built as a static export
│   └── api/              # FastAPI
│       ├── murmur/
│       │   ├── audio/    # asr, tts, sentence splitting
│       │   ├── affect/   # prosody, and when the timeline may speak
│       │   ├── llm/      # ollama client, versioned prompts, the affect block
│       │   ├── safety/   # phrase list, classifier, fixed crisis response
│       │   ├── store/    # schema, migrations, persistence
│       │   ├── ws/       # protocol, session loop
│       │   └── app.py
│       ├── tools/        # seed data, export of the owner's recordings
│       └── tests/
├── evals/
│   ├── datasets/         # crisis and ordinary suites, reply transcripts
│   ├── results/          # committed JSON, one file per eval per run
│   ├── corpus.py         # where transcription clips come from
│   └── run_*.py
├── docs/
│   └── DESIGN.md         # this file
├── docker-compose.yml    # postgres with pgvector
├── Makefile
└── README.md

No `memory/` module, because Phase 4 was not built, and no `docs/writeups/`, because section 12's writeups were not written.
```

---

## 11. Plan

Each phase ends with something that runs and one number that is measured.

**Phase 1 — The loop (2 weeks). Done 2026-09-21.** Press to talk, transcript, streamed spoken reply, barge-in. No memory, no affect, no persistence beyond a session log.

Measured on the M2 Pro: time-to-first-audio p50 **1836 ms** against a 2000 ms target, p95 2517 ms. Breakdown at p50: transcription 399 ms, model to first speech unit 732 ms, synthesis 729 ms. Numbers come from `evals/run_latency.py` and land in `evals/results/`. The run is five turns, so treat p50 as the real signal and p95 as little more than the worst of five.

Two changes came out of the measurement, both from the first risk in section 13:

- **ASR was half the budget.** `small.en` took 1212 ms per utterance. `base.en` takes 371 ms and produced identical transcripts on the fixtures. `base.en` is now the default. The fixtures are synthesised speech and therefore easy, so this needs rechecking once real recordings exist.
- **A long first sentence delayed the first sound by over a second.** Kokoro returns no audio until a whole unit is synthesised, so the splitter now cuts a long run at a clause boundary rather than waiting for the full stop. Later units keep arriving while the first one plays.

Langfuse was not wired up in Phase 1. With five stages, timings written straight to JSON answer the same question without running a second service. It never arrived: the project closed at v1 still at five stages, which is about where JSON timings stop being enough.

**Phase 2 — Safety and persistence (1 week). Done 2026-09-21.** Crisis path, system prompt rules, Postgres schema, entry list, delete-everything.

The suites pass at **100% recall** on 20 crisis entries and **0% false positives** on 22 ordinary ones. Of the crisis cases, 10 are caught by the phrase list in microseconds and 10 by the classifier, including all 10 indirect ones.

Three things came out of building it:

- **The first classifier missed a quarter of the crisis suite.** Every miss was indirect and calmly worded: goodbye letters, putting affairs in order, researching a method, cancelling future plans, lingering on a bridge. The prompt was rewritten to enumerate recognised warning signs and to say plainly that a missed yes costs more than a wrong yes. That is `crisis-v2`, and it took recall from 75% to 100% without costing a single false positive.
- **A unit test caught a pattern that never matched.** `cut(?:ing)?` does not match "cutting". A direct statement of self-harm was falling through to the classifier instead of being caught instantly. The model-free tests exist for exactly this.
- **The latency budget is nearly spent.** Safety sits in the critical path by design, adding about 337 ms. Time-to-first-audio p50 is now 1939 ms against the 2000 ms target, which is 61 ms of headroom. Phase 3 wants to add affect scoring to the same path, so something has to give: run affect in parallel with the reply rather than before it, or accept a slower turn.

**On resources.** Only an international directory ships by default. Local helpline numbers are not hardcoded, because a wrong crisis number is worse than none. They go in `apps/api/resources.json` and are ignored unless marked verified. This answers half of open question 1; the other half still needs a person to pick and check the numbers.

**On Next.js.** Deferred from Phase 2 to Phase 3, and delivered there on 2026-09-29 with the mood timeline. The client is a static export served by the API process, so production is still one thing to run; `make dev` runs the Next.js dev server against the API for working on it.

**Phase 3 — Affect and timeline (2 weeks). Closed at v1, 2026-11-11, with its measurement outstanding.** Prosody features, audio model, text schema, fusion, self-report check-in, the mood chart.

Prosody landed 2026-09-22. Two assumptions in this document were wrong and were corrected by measuring:

- **`pyin` is unusable.** It takes about 37 seconds for a 6.5 second clip. `yin` plus an energy-based voicing mask produces the same four features in 7 milliseconds.
- **Word timestamps are not free.** This document assumed speech rate would come from timestamps faster-whisper "already returns". Word-level timing costs about 40 milliseconds and sits in the critical path, where roughly 60 milliseconds of headroom remains. Speech rate is derived from voiced duration instead, so transcription is untouched.

Prosody runs on a worker thread started after transcription and collected after the reply has been spoken, so it never delays the first audio.

Text affect landed 2026-09-24. The model returns valence, arousal and up to two labels after the spoken reply, behind a `<affect>` sentinel that is stripped before the splitter sees it. No extra call, no extra model, and nothing structured can reach the audio.

The risk was that asking for structure would degrade the reply, which is the actual product. A reply-quality eval was built first so there was a baseline to compare against, and it is now the second thing the freshness check gates on:

| | reflect-v1 | reflect-v2 |
|---|---|---|
| Reflective | 96% | 100% |
| No advice | 83% | 83% |
| One question at most | 96% | 100% |
| Speakable, no leaked markup | 100% | 100% |
| Fully clean | 83% | 83% |
| Median words | 24 | 25 |
| Affect block returned | not applicable | 100% |

Nothing regressed and the block comes back every time. With 24 transcripts a four point move is a single reply, so the claim worth making is that quality held, not that it improved. Giving advice remains the weakest rule at 83%, unchanged by this work.

The mood timeline landed 2026-09-29, with the rule for when it may speak set out in section 6. The transcription eval was rebuilt on real speech on 2026-10-30, which confirmed `base.en` for a stated reason rather than by accident.

**What Phase 3 did not do.** Its done-when was a Spearman number between the estimate and four weeks of the owner's own ratings. That needs four weeks of real entries, and none exist, so the number was never produced. Two pieces were dropped rather than deferred:

- **The audio emotion model.** Prosody and text already give two independent signals, the weight licence was never confirmed, and it would add 1.2 GB to a machine that was already swapping during development.
- **Fusion.** Choosing how to weight prosody against text needs exactly the data that does not exist. Fusing without it would be a guess presented as an estimate. The right order is to measure the text estimate first, then add prosody only if it improves the correlation.

**Phase 4 — Memory and evals (2 weeks). Not built.** pgvector retrieval, memory in the prompt, reply-quality judge, ASR and latency evals, results committed. Done when: every row in the eval table has a number in git and the README shows them.

The eval half of this phase was built along the way, because each earlier phase needed it: the reply-quality judge in Phase 3, the transcription and latency evals in Phase 1, all with committed results. The memory half was not started. The one eval row without a number is the mood estimate, for the reason given under Phase 3.

**Phase 5 — After v1, pick one. Browser-only runtime built 2026-11-30.** The candidates were a browser-only WebGPU runtime for a hosted live demo, an encrypted vault with SQLCipher or pgcrypto, a nightly wind-down mode, and a Flutter app. The browser runtime was picked, to give the portfolio a live demo without sending any visitor's voice to a server. The other three were not started.

The turn is ported to TypeScript under `apps/web/lib/engine/` and runs step for step like `session.run_turn`: transcribe, phrase list then classifier before any reply token, then either the fixed crisis message or the reflective reply streamed one speech unit at a time, with the affect block peeled off the end. Whisper `base.en` runs on transformers.js, Qwen3.5 4B on WebLLM, and Kokoro-82M on kokoro-js, all on WebGPU. Entries are kept in the browser's local storage. Nothing is retyped from the Python: `apps/api/tools/export_shared.py` writes the prompts, phrase list, crisis message and thresholds to JSON for the client, CI fails if that copy drifts, and a parity fixture holds the TypeScript phrase list to the Python's exact output on 82 cases.

The crisis gate decided the model, run in the browser's own `/safety` page rather than inferred from the server:

| Model | Runtime | Prompt | Recall | False positives | Unclear answers |
|---|---|---|---|---|---|
| qwen3:8b, the installed build | Ollama | crisis-v3 | 100% | 0 of 22 | 0 |
| qwen3.5:4b | Ollama | crisis-v3 | 100% | 0 of 22 | 0 |
| qwen3.5:2b | Ollama | crisis-v3 | 70% | 0 of 22 | 0 |
| qwen3:4b, the 2507 release | Ollama | crisis-v3 | 100% | 22 of 22 | 32 |
| qwen3:1.7b | Ollama | crisis-v2 | 100% | 6 of 22 | not recorded |
| Qwen3-4B q4f16_1 | WebLLM | crisis-v3 | 100% | 6 of 22 | 0 |
| **Qwen3.5-4B q4f16_1, shipped** | **WebLLM** | **crisis-v3** | **100%** | **0 of 22** | **0** |

Reply quality was checked on the same weights through Ollama, judged by the installed model on the 24 transcripts: 18 replies pass all six rules, against 20 for qwen3:8b, and both extra failures are advice. That is Ollama's quantisation rather than the browser's, so it is a proxy for the demo, not a measurement of it.

The cost is speed. The classifier takes a median 2.4 seconds per call in the browser against 181 milliseconds on the server, and first audio arrives about 8 seconds after the visitor stops speaking, 12 on the very first turn of a first visit, against 1767 milliseconds installed. The page says so before anything downloads, along with the size, about 2.9 GB.

Three things came out of building it:

- **WebLLM returns the thinking block it pre-fills.** With thinking switched off it still emits an empty `<think></think>`, so every classifier answer read as unclear. Under the fail-closed rule from earlier the same day, that showed up as every ordinary entry being flagged, rather than as a classifier that quietly passed everything. A closed leading block is now removed before the answer is read, in both languages, and before any reply text reaches the voice.
- **kokoro-js fetches its voice on first use.** That is a network request inside a visitor's first turn. The voice is now fetched while the models load, and the end-to-end check fails on any request made during a turn.
- **A browser may not allow the room.** A profile kept in memory, as private windows are, was given about 2 to 3 GB, less than the download. The page now compares the browser's quota with what it needs before downloading and says so, rather than failing most of the way through.

Privacy is checked rather than asserted. The page's Content-Security-Policy lets it connect only to its own origin and the three hosts the models come from. `evals/browser/demo.mjs` drives the built page in headless Chrome, speaks one entry through the real capture path with Chrome's fake microphone, and logs every request the page and its workers make: none are made during a turn, and none ever carries a body.

Sequencing against Harmonizer: the original plan gated Phase 1 on Harmonizer v1 shipping. That gate was set aside on 2026-09-21 by choice, with Harmonizer still unstarted. Both projects then reached v1: Harmonizer closed on 2026-11-09 and Murmur on 2026-11-11, so the risk that neither would finish did not materialise.

---

## 12. Portfolio presentation

The models cannot run on free hosting, so the plan was for the portfolio card to link to:

- A 60-second screen recording of a real session, with the transcript and timeline visible. **Not made.**
- The repo, whose README leads with the eval table and the architecture diagram. **Done.** The README leads with results and closes with what it does not do.
- Writeups in `docs/writeups/`, one per hard problem. **Not written.** The README's "what measuring changed" section carries the substance of them in short form.

The card's stack list should read Next.js, FastAPI, Whisper, Qwen3, Kokoro, pgvector. The original list here named Langfuse, which was never built.

Phase 5 changed the premise of this section. The models do run on free hosting when the host only serves files and the visitor's GPU does the work, so the card can link to the browser build as a live demo. It is live at [murmur-journal.vercel.app](https://murmur-journal.vercel.app), rebuilt from `main` on every push.

---

## 13. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Four models on 16 GB contend for memory and latency blows past 2 s | High | Measure in Phase 1 before anything else is added. Fall back to Qwen3-4B, Whisper `base.en`, and lazy-load the affect model only after the reply has started speaking. |
| Audio affect model is unreliable on real, non-acted speech | High | It is a secondary signal by design. The chart leads with self-report. Prosody-only fallback if the model adds nothing on the mood eval. |
| The affect model weight license is not what Hugging Face says | Medium | Verify before Phase 3. Prosody-only is the fallback. |
| Safari lacks AudioWorklet or VAD support in some configuration | Low | Develop and demo on Chrome. Note the requirement in the README. |
| Scope creep toward "companion" | High | Section 2 non-goals and the 60-word reply cap. Every feature request is checked against "is this a journal?" |
| The latency budget runs out as stages are added | High | Resolved. Prosody runs on a separate thread and text affect rides on the reply's own model call, so Phase 3 added nothing to the critical path. Final p50 was 1767 ms against the 2000 ms target. |
| Building this while Harmonizer is unfinished | High | Resolved. Harmonizer reached v1 on 2026-11-09 and Murmur on 2026-11-11. |
| A visitor's browser cannot run the demo: no WebGPU, too little storage, or too little memory | Medium | The page checks for WebGPU and for storage before downloading, and says plainly what it needs. The installed build and the repository remain the full account. |

---

## 14. Open questions

All four were settled by what got built.

1. **Default helpline list.** None by country. One international directory ships, findahelpline.com. Local numbers are per-installation configuration in a git-ignored `resources.json`, ignored by the app until marked verified, because Murmur runs wherever its user is and a wrong crisis number is worse than none.
2. **Keeping raw audio.** Kept by default, as Opus under `~/.murmur/audio`, deleted with its entry, and switched off entirely by `MURMUR_KEEP_AUDIO=0`. Keeping it turned out to matter: it is what lets an owner's own entries become a transcription test set without a separate recording session.
3. **Check-in scale.** One to five, shipped. Two sliders would have given the fusion eval better ground truth, but fusion was never built, so the extra friction would have bought nothing.
4. **Reply voice.** One calm voice, Kokoro's `af_heart`, and no chooser.
