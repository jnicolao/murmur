// A leading <think>...</think> block must never reach the speech synthesiser.
// WebLLM pre-fills an empty one to switch thinking off and streams it back as
// the start of the reply. This holds text back only until it knows whether the
// reply opens with such a block, drops the block and the whitespace after it,
// then passes everything else straight through. An unclosed block, where the
// model was cut off mid-thought, is dropped entirely: nothing is spoken.

const OPEN = "<think>";
const CLOSE = "</think>";

export class LeadingThinkFilter {
  private held = "";
  private state: "deciding" | "inside" | "trimming" | "passing" = "deciding";

  push(token: string): string {
    if (this.state === "passing") return token;
    this.held += token;

    for (;;) {
      if (this.state === "deciding") {
        const trimmed = this.held.trimStart();
        if (trimmed === "" || OPEN.startsWith(trimmed)) return ""; // could still become <think>
        if (trimmed.startsWith(OPEN)) {
          this.state = "inside";
          continue;
        }
        this.state = "passing";
        const out = this.held;
        this.held = "";
        return out;
      }
      if (this.state === "inside") {
        const end = this.held.indexOf(CLOSE);
        if (end === -1) return "";
        this.held = this.held.slice(end + CLOSE.length);
        this.state = "trimming";
        continue;
      }
      // trimming: drop whitespace between the block and the reply
      this.held = this.held.trimStart();
      if (this.held === "") return "";
      this.state = "passing";
      const out = this.held;
      this.held = "";
      return out;
    }
  }

  finish(): string {
    const out = this.state === "inside" ? "" : this.held.trimStart() === "" ? "" : this.held;
    this.held = "";
    return out;
  }
}
