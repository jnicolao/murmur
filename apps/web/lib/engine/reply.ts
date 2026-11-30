// The trailing affect block, ported from apps/api/murmur/llm/reply.py.
// The model writes the spoken reply, then a sentinel, then a JSON block. The
// block must never reach the speech synthesiser, including when the sentinel
// arrives split across tokens. Everything here fails open.

export type AffectRules = { sentinel: string; max_labels: number; label_pattern: string };
export type Affect = { valence: number; arousal: number; labels: string[] };

export class ReplyStream {
  private buffer = "";
  private tail = "";
  private seen = false;
  private rules: AffectRules;
  constructor(rules: AffectRules) {
    this.rules = rules;
  }

  /** Feed a token; get back text that is safe to speak, possibly empty. */
  push(token: string): string {
    if (this.seen) {
      this.tail += token;
      return "";
    }
    this.buffer += token;
    const { sentinel } = this.rules;
    const cut = this.buffer.indexOf(sentinel);
    if (cut !== -1) {
      const spoken = this.buffer.slice(0, cut);
      this.tail = this.buffer.slice(cut + sentinel.length);
      this.buffer = "";
      this.seen = true;
      return spoken;
    }
    const keep = pendingPrefix(this.buffer, sentinel);
    const spoken = this.buffer.slice(0, this.buffer.length - keep);
    this.buffer = this.buffer.slice(this.buffer.length - keep);
    return spoken;
  }

  /** Call once the model stops. Returns any text still held back, and the reading. */
  finish(): { spoken: string; affect: Affect | null } {
    const spoken = this.seen ? "" : this.buffer;
    this.buffer = "";
    return { spoken, affect: this.seen ? parseAffect(this.tail, this.rules) : null };
  }
}

function pendingPrefix(buffer: string, sentinel: string): number {
  const longest = Math.min(buffer.length, sentinel.length - 1);
  for (let size = longest; size > 0; size--) {
    if (sentinel.startsWith(buffer.slice(-size))) return size;
  }
  return 0;
}

export function parseAffect(tail: string, rules: AffectRules): Affect | null {
  const match = tail.match(/\{[\s\S]*?\}/);
  if (!match) return null;
  let data: unknown;
  try {
    data = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;

  const valence = bounded(record.valence);
  const arousal = bounded(record.arousal);
  if (valence === null || arousal === null) return null;

  const pattern = new RegExp(rules.label_pattern);
  const labels: string[] = [];
  if (Array.isArray(record.labels)) {
    for (const item of record.labels.slice(0, rules.max_labels)) {
      if (typeof item !== "string") continue;
      const label = item.trim().toLowerCase();
      if (pattern.test(label)) labels.push(label);
    }
  }
  return { valence, arousal, labels };
}

function bounded(value: unknown): number | null {
  // Booleans are not numbers here, as in the Python; out-of-range is clamped.
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(Math.max(-1, Math.min(1, value)) * 1000) / 1000;
}
