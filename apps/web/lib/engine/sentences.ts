// Speech-unit splitting, ported from apps/api/murmur/audio/sentences.py.
// Kokoro returns no audio until a whole unit is synthesised, so a long first
// sentence is cut at a clause boundary to get the first sound out sooner.

export type SentenceRules = {
  sentence_end: string;
  clause_end: string;
  min_chars: number;
  clause_after: number;
};

export class SentenceSplitter {
  private buffer = "";
  private rules: SentenceRules;
  constructor(rules: SentenceRules) {
    this.rules = rules;
  }

  /** Feed a token; get back any speech units it completed. */
  push(token: string): string[] {
    this.buffer += token;
    const units: string[] = [];
    for (;;) {
      const cut = this.findCut();
      if (cut === null) break;
      const unit = this.buffer.slice(0, cut).trim();
      this.buffer = this.buffer.slice(cut);
      if (unit) units.push(unit);
    }
    return units;
  }

  /** Whatever is left once the model stops. */
  flush(): string[] {
    const tail = this.buffer.trim();
    this.buffer = "";
    return tail ? [tail] : [];
  }

  private findCut(): number | null {
    const b = this.buffer;
    const { sentence_end, clause_end, min_chars, clause_after } = this.rules;
    for (let i = 0; i < b.length; i++) {
      if (i + 1 < min_chars) continue;
      const isSentence = sentence_end.includes(b[i]);
      const isClause = clause_end.includes(b[i]) && i + 1 >= clause_after;
      if (!isSentence && !isClause) continue;
      // A terminator as the last character may still be a decimal point or an
      // abbreviation, so wait for the next token.
      if (i + 1 === b.length) return null;
      if (b[i + 1] === " " || b[i + 1] === "\n") return i + 1;
    }
    return null;
  }
}
