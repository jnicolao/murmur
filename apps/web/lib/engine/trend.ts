// When the timeline may say anything, ported from apps/api/murmur/affect/trend.py.
// Never tell someone how they feel. Speak only when the estimate and their own
// check-in move the same way; otherwise show both lines and say nothing.

export type TrendRules = {
  min_check_ins: number;
  min_utterances: number;
  mood_threshold: number;
  valence_threshold: number;
};

export type Window = {
  self_mood: number | null;
  est_valence: number | null;
  check_ins: number;
  utterances: number;
};

export type Trend = { text: string | null; reason: string };

function usable(w: Window, r: TrendRules): boolean {
  return (
    w.self_mood !== null &&
    w.est_valence !== null &&
    w.check_ins >= r.min_check_ins &&
    w.utterances >= r.min_utterances
  );
}

export function describeTrend(recent: Window, earlier: Window, r: TrendRules): Trend {
  if (!usable(recent, r) || !usable(earlier, r)) return { text: null, reason: "not enough entries yet" };

  const moodDelta = (recent.self_mood as number) - (earlier.self_mood as number);
  const valenceDelta = (recent.est_valence as number) - (earlier.est_valence as number);
  const moodMoved = Math.abs(moodDelta) >= r.mood_threshold;
  const valenceMoved = Math.abs(valenceDelta) >= r.valence_threshold;

  if (!moodMoved && !valenceMoved) return { text: null, reason: "steady" };
  if (!(moodMoved && valenceMoved)) return { text: null, reason: "only one of the two moved" };
  if (moodDelta > 0 !== valenceDelta > 0) {
    return { text: null, reason: "your check-ins and how you sounded disagree" };
  }
  return moodDelta > 0
    ? { text: "You have sounded lighter this week than last.", reason: "agree, upward" }
    : { text: "You have sounded flatter this week than last.", reason: "agree, downward" };
}
