// The browser build's journal: what Postgres holds on the server, kept in the
// browser's own storage instead. Nothing here leaves the device.
//
// The queries mirror apps/api/murmur/store/db.py, including its rule that an
// utterance which reached the crisis path is held apart: it never appears on
// the timeline. The timeline queries also mirror the SQL's way of averaging
// over utterance rows rather than over entries, so the two builds agree.

import { describeTrend, type TrendRules } from "./trend.ts";
import type { Affect } from "./reply.ts";

export type KeyValue = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

type Utterance = {
  id: number;
  seq: number;
  at: string; // ISO timestamp
  transcript: string;
  reply: string | null;
  safety_triggered: boolean;
  valence: number | null;
  arousal: number | null;
  labels: string[] | null;
};

type Entry = {
  id: number;
  started_at: string;
  ended_at: string | null;
  self_mood: number | null;
  utterances: Utterance[];
};

type Journal = { next_id: number; entries: Entry[] };

export type EntryRow = {
  id: number;
  started_at: string;
  self_mood: number | null;
  summary: string | null;
  opening: string | null;
  utterances: number;
  safety_triggered: boolean;
};

export type TimelinePoint = {
  day: string;
  self_mood: number | null;
  est_valence: number | null;
  entries: number;
  utterances: number;
};

const KEY = "murmur:v1:journal";
const DAY_MS = 86_400_000;

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

export class JournalStore {
  private journal: Journal;
  private readonly storage: KeyValue | null;
  private readonly now: () => number;
  /** False when the browser refuses storage, such as some private windows. */
  readonly persistent: boolean;

  constructor(storage: KeyValue | null, now: () => number = Date.now) {
    this.storage = storage;
    this.now = now;
    let journal: Journal = { next_id: 1, entries: [] };
    let persistent = false;
    if (storage) {
      try {
        const raw = storage.getItem(KEY);
        if (raw) journal = JSON.parse(raw) as Journal;
        storage.setItem(KEY, JSON.stringify(journal));
        persistent = true;
      } catch {
        persistent = false;
      }
    }
    this.journal = journal;
    this.persistent = persistent;
  }

  private save(): void {
    if (!this.persistent || !this.storage) return;
    try {
      this.storage.setItem(KEY, JSON.stringify(this.journal));
    } catch {
      // Out of space. The entry still exists for this visit.
    }
  }

  private id(): number {
    return this.journal.next_id++;
  }

  private entry(id: number): Entry | undefined {
    return this.journal.entries.find((e) => e.id === id);
  }

  startEntry(): number {
    const id = this.id();
    this.journal.entries.push({ id, started_at: new Date(this.now()).toISOString(), ended_at: null, self_mood: null, utterances: [] });
    this.save();
    return id;
  }

  endEntry(id: number): void {
    const e = this.entry(id);
    if (e) {
      e.ended_at = new Date(this.now()).toISOString();
      this.save();
    }
  }

  setMood(id: number, mood: number): void {
    const e = this.entry(id);
    if (e && Number.isInteger(mood) && mood >= 1 && mood <= 5) {
      e.self_mood = mood;
      this.save();
    }
  }

  addUtterance(entryId: number, transcript: string): number {
    const e = this.entry(entryId);
    if (!e) throw new Error(`no entry ${entryId}`);
    const id = this.id();
    e.utterances.push({
      id,
      seq: e.utterances.length + 1,
      at: new Date(this.now()).toISOString(),
      transcript,
      reply: null,
      safety_triggered: false,
      valence: null,
      arousal: null,
      labels: null,
    });
    this.save();
    return id;
  }

  setReply(utteranceId: number, reply: { text: string; safety_triggered: boolean; affect: Affect | null }): void {
    for (const e of this.journal.entries) {
      const u = e.utterances.find((x) => x.id === utteranceId);
      if (!u) continue;
      u.reply = reply.text;
      u.safety_triggered = reply.safety_triggered;
      u.valence = reply.affect?.valence ?? null;
      u.arousal = reply.affect?.arousal ?? null;
      u.labels = reply.affect?.labels ?? null;
      this.save();
      return;
    }
  }

  entries(limit = 50): EntryRow[] {
    return this.journal.entries
      .filter((e) => e.utterances.length > 0)
      .sort((a, b) => b.started_at.localeCompare(a.started_at))
      .slice(0, limit)
      .map((e) => ({
        id: e.id,
        started_at: e.started_at,
        self_mood: e.self_mood,
        summary: null,
        opening: e.utterances.find((u) => u.seq === 1)?.transcript ?? null,
        utterances: e.utterances.length,
        safety_triggered: e.utterances.some((u) => u.safety_triggered),
      }));
  }

  /** Utterances as the server's recallable_utterances view returns them, each with its entry. */
  private recallable(): Array<{ u: Utterance; e: Entry }> {
    return this.journal.entries.flatMap((e) => e.utterances.filter((u) => !u.safety_triggered).map((u) => ({ u, e })));
  }

  dailyMood(days = 90): TimelinePoint[] {
    const since = this.now() - days * DAY_MS;
    const byDay = new Map<string, Array<{ u: Utterance; e: Entry }>>();
    for (const row of this.recallable()) {
      if (Date.parse(row.u.at) <= since) continue;
      const day = row.u.at.slice(0, 10);
      byDay.set(day, [...(byDay.get(day) ?? []), row]);
    }
    return [...byDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, rows]) => ({
        day,
        self_mood: mean(rows.map((r) => r.e.self_mood).filter((m): m is number => m !== null)),
        est_valence: mean(rows.map((r) => r.u.valence).filter((v): v is number => v !== null)),
        entries: new Set(rows.map((r) => r.e.id)).size,
        utterances: rows.length,
      }));
  }

  moodWindow(startDaysAgo: number, endDaysAgo: number) {
    const from = this.now() - startDaysAgo * DAY_MS;
    const to = this.now() - endDaysAgo * DAY_MS;
    const rows = this.recallable().filter((r) => {
      const t = Date.parse(r.u.at);
      return t > from && t <= to;
    });
    const moods = rows.map((r) => r.e.self_mood).filter((m): m is number => m !== null);
    const valences = rows.map((r) => r.u.valence).filter((v): v is number => v !== null);
    return { self_mood: mean(moods), est_valence: mean(valences), check_ins: moods.length, utterances: valences.length };
  }

  timeline(rules: TrendRules, days = 90) {
    const recent = this.moodWindow(7, 0);
    const earlier = this.moodWindow(14, 7);
    return { points: this.dailyMood(days), trend: describeTrend(recent, earlier, rules) };
  }

  deleteEntry(id: number): void {
    this.journal.entries = this.journal.entries.filter((e) => e.id !== id);
    this.save();
  }

  forgetEverything(): void {
    this.journal = { next_id: 1, entries: [] };
    if (this.storage) {
      try {
        this.storage.removeItem(KEY);
      } catch {
        // nothing stored to remove
      }
    }
    this.save();
  }
}
