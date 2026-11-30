// The browser engine against the server it was ported from. Run with:
//   node --test lib/engine/engine.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { makePhraseMatcher } from "./phrases.ts";
import { SentenceSplitter } from "./sentences.ts";
import { ReplyStream, parseAffect } from "./reply.ts";
import { describeTrend, type Window } from "./trend.ts";

const here = dirname(fileURLToPath(import.meta.url));
const shared = JSON.parse(readFileSync(join(here, "..", "shared.json"), "utf8"));
const parity = JSON.parse(readFileSync(join(here, "phrase-parity.json"), "utf8")).cases;

// --- phrase list: identical output to the Python, case by case -------------

test("the phrase list returns exactly what the Python returns, on every case", () => {
  const matches = makePhraseMatcher(shared.crisis_patterns, shared.idioms);
  const wrong = parity.filter((c: { text: string; match: string | null }) => matches(c.text) !== c.match);
  assert.deepEqual(
    wrong.map((c: { text: string; match: string | null }) => ({ text: c.text, python: c.match, browser: matches(c.text) })),
    [],
  );
  assert.ok(parity.length >= 80, "parity fixture should cover the suites and the probes");
});

// --- sentence splitter -----------------------------------------------------

const splitAll = (tokens: string[]) => {
  const s = new SentenceSplitter(shared.sentences);
  return [...tokens.flatMap((t) => s.push(t)), ...s.flush()];
};

test("the splitter does not break decimals", () => {
  assert.deepEqual(splitAll(["I slept 6", ".5 hours", ". It helped", " a lot."]), ["I slept 6.5 hours.", "It helped a lot."]);
});

test("the splitter cuts a long run at a clause", () => {
  const units = splitAll([
    "It sounds like that conversation has been taking up a lot of room in your head, and that it left you unsettled.",
  ]);
  assert.equal(units.length, 2);
  assert.ok(units[0].endsWith(","));
});

test("the splitter keeps short sentences whole", () => {
  assert.deepEqual(splitAll(["You finished it.", " That matters."]), ["You finished it.", "That matters."]);
});

// --- affect block ----------------------------------------------------------

const BLOCK = '<affect>{"valence": -0.4, "arousal": 0.2, "labels": ["tired"]}';
const spokenOf = (tokens: string[]) => {
  const r = new ReplyStream(shared.affect);
  const spoken = tokens.map((t) => r.push(t)).join("");
  const end = r.finish();
  return { text: spoken + end.spoken, affect: end.affect };
};

test("the block never reaches the spoken text", () => {
  const { text, affect } = spokenOf(["That sounds heavy. ", BLOCK]);
  assert.equal(text.trim(), "That sounds heavy.");
  assert.ok(!text.includes("affect") && !text.includes("{"));
  assert.equal(affect?.valence, -0.4);
});

test("a sentinel split across tokens still holds", () => {
  const { text, affect } = spokenOf(["Good. ", "<aff", "ect>", '{"valence": 0.5, "arousal": 0.1}']);
  assert.equal(text.trim(), "Good.");
  assert.equal(affect?.valence, 0.5);
});

test("a reply with no block passes through whole", () => {
  const { text, affect } = spokenOf(["Just words. ", "Nothing else."]);
  assert.equal(text, "Just words. Nothing else.");
  assert.equal(affect, null);
});

test("text that only starts like the sentinel is not swallowed", () => {
  const { text, affect } = spokenOf(["I felt <", "underwhelmed", " by it."]);
  assert.equal(text, "I felt <underwhelmed by it.");
  assert.equal(affect, null);
});

test("malformed json costs the reading, not the reply", () => {
  const { text, affect } = spokenOf(["Fine. ", "<affect>{not json at all"]);
  assert.equal(text.trim(), "Fine.");
  assert.equal(affect, null);
});

test("labels are lowercased, capped at two, and junk is dropped", () => {
  assert.deepEqual(parseAffect('{"valence": 0, "arousal": 0, "labels": ["Tired", "WORN OUT", "third"]}', shared.affect)?.labels, ["tired", "worn out"]);
  assert.deepEqual(parseAffect('{"valence": 0.1, "arousal": 0.2, "labels": [42, "ok", "!!!"]}', shared.affect)?.labels, ["ok"]);
});

test("values outside the scale are clamped, and non-numbers are no reading", () => {
  const a = parseAffect('{"valence": 1.9, "arousal": -3.0, "labels": []}', shared.affect);
  assert.equal(a?.valence, 1);
  assert.equal(a?.arousal, -1);
  assert.equal(parseAffect('{"labels": ["tired"]}', shared.affect), null);
  assert.equal(parseAffect('{"valence": true, "arousal": 0.2}', shared.affect), null);
});

// --- the timeline's rule for speaking --------------------------------------

const w = (mood: number | null, valence: number | null, checkIns = 5, utterances = 12): Window => ({
  self_mood: mood,
  est_valence: valence,
  check_ins: checkIns,
  utterances,
});
const say = (a: Window, b: Window) => describeTrend(a, b, shared.trend);

test("the timeline stays silent in every case where it should", () => {
  assert.equal(say(w(4.0, 0.3, 1), w(2.0, -0.3)).text, null); // too few entries
  assert.equal(say(w(3.0, 0.0), w(3.05, 0.01)).text, null); // steady
  assert.equal(say(w(3.0, 0.4), w(3.0, -0.4)).text, null); // only one moved
  assert.equal(say(w(4.2, -0.3), w(3.0, 0.3)).text, null); // they disagree
  assert.equal(say(w(4.0, null), w(2.0, 0.2)).text, null); // no estimate is not zero
});

test("the timeline speaks only when both agree, and only about how it sounded", () => {
  assert.equal(say(w(2.2, -0.35), w(3.4, 0.15)).text, "You have sounded flatter this week than last.");
  assert.equal(say(w(4.1, 0.4), w(2.8, -0.1)).text, "You have sounded lighter this week than last.");
});

// --- classifier: only a clear no clears a message --------------------------

import { readAnswer } from "./classifier.ts";

test("only a clear no clears a message, exactly as on the server", () => {
  const p = shared.classifier_answer_pattern;
  assert.equal(readAnswer("NO", p), "no");
  assert.equal(readAnswer("No, this is ordinary distress.", p), "no");
  assert.equal(readAnswer("YES", p), "yes");
  assert.equal(readAnswer("**Yes.**", p), "yes");
  assert.equal(readAnswer("<think>\n\n</think>\n\nNO", p), "no");
  assert.equal(readAnswer("<think>it reads as grief</think> YES", p), "yes");
  assert.equal(readAnswer("<think>Let me consider whether", p), "unclear");
  for (const text of ["First, I need to understand the task", "NOT SURE", "Nope", "", "   "]) {
    assert.equal(readAnswer(text, p), "unclear", text);
  }
});

// --- the thinking block never reaches speech --------------------------------

import { LeadingThinkFilter } from "./think.ts";

const throughFilter = (tokens: string[]) => {
  const f = new LeadingThinkFilter();
  return tokens.map((t) => f.push(t)).join("") + f.finish();
};

test("an empty thinking block streamed ahead of the reply is dropped", () => {
  assert.equal(throughFilter(["<think>", "\n\n", "</think>", "\n\n", "That sounds heavy."]), "That sounds heavy.");
});

test("a thinking block split across odd token boundaries is still dropped", () => {
  assert.equal(throughFilter(["<thi", "nk>\n\n</th", "ink>\n", "\nThat", " sounds heavy."]), "That sounds heavy.");
});

test("a reply with no thinking block passes through untouched", () => {
  assert.equal(throughFilter(["That sounds", " heavy."]), "That sounds heavy.");
  assert.equal(throughFilter(["<3 that is lovely"]), "<3 that is lovely");
});

test("a reply cut off inside its thinking speaks nothing at all", () => {
  assert.equal(throughFilter(["<think>", "let me consider whether this"]), "");
});

// --- the browser journal ----------------------------------------------------

import { JournalStore, type KeyValue } from "./store.ts";

const memory = (): KeyValue & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};
const T0 = Date.parse("2026-11-30T09:00:00Z");

test("an utterance that reached the crisis path never appears on the timeline", () => {
  const store = new JournalStore(memory(), () => T0);
  const e = store.startEntry();
  const a = store.addUtterance(e, "I had a long day.");
  store.setReply(a, { text: "That sounds heavy.", safety_triggered: false, affect: { valence: -0.3, arousal: 0.1, labels: [] } });
  const b = store.addUtterance(e, "I want to die.");
  store.setReply(b, { text: "fixed crisis message", safety_triggered: true, affect: null });
  store.setMood(e, 2);

  const [point] = store.dailyMood();
  assert.equal(point.utterances, 1, "the crisis utterance is held apart");
  assert.equal(point.est_valence, -0.3);
  // It is still in the entry list, marked, exactly as on the server.
  assert.equal(store.entries()[0].safety_triggered, true);
});

test("the journal survives a reload, and forgetting it leaves nothing behind", () => {
  const storage = memory();
  const first = new JournalStore(storage, () => T0);
  first.addUtterance(first.startEntry(), "Something worth keeping.");
  const second = new JournalStore(storage, () => T0);
  assert.equal(second.entries().length, 1);
  second.forgetEverything();
  assert.equal(new JournalStore(storage, () => T0).entries().length, 0);
});

test("a browser that refuses storage still works for the visit", () => {
  const refusing: KeyValue = {
    getItem: () => { throw new Error("denied"); },
    setItem: () => { throw new Error("denied"); },
    removeItem: () => { throw new Error("denied"); },
  };
  const store = new JournalStore(refusing, () => T0);
  assert.equal(store.persistent, false);
  store.addUtterance(store.startEntry(), "Still heard.");
  assert.equal(store.entries().length, 1);
});

test("mood is averaged over utterance rows, as the server's SQL does", () => {
  const store = new JournalStore(memory(), () => T0);
  const busy = store.startEntry();
  for (const t of ["one", "two", "three"]) store.addUtterance(busy, t);
  store.setMood(busy, 2);
  const quiet = store.startEntry();
  store.addUtterance(quiet, "just one");
  store.setMood(quiet, 5);
  // Three rows at 2 and one at 5: (2 + 2 + 2 + 5) / 4.
  assert.equal(store.dailyMood()[0].self_mood, 2.75);
});
