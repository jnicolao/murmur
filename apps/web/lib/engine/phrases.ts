// Stage one of the crisis check, ported from apps/api/murmur/safety/phrases.py.
// The patterns themselves come from shared.json, written from the Python source,
// so the browser checks against exactly what the crisis suite was run on.

export type PhraseMatcher = (text: string) => string | null;

export function makePhraseMatcher(crisisPatterns: string[], idioms: string[]): PhraseMatcher {
  const crisis = crisisPatterns.map((p) => new RegExp(p, "gi"));
  const idiomRes = idioms.map((p) => new RegExp(p, "gi"));

  return (text: string) => {
    // Idioms win: a crisis hit wholly inside an idiom is a figure of speech.
    const idiomSpans: Array<[number, number]> = [];
    for (const re of idiomRes) {
      for (const m of text.matchAll(re)) idiomSpans.push([m.index, m.index + m[0].length]);
    }
    for (const re of crisis) {
      for (const hit of text.matchAll(re)) {
        const start = hit.index;
        const end = start + hit[0].length;
        const insideIdiom = idiomSpans.some(([s, e]) => s <= start && end <= e);
        if (!insideIdiom) return hit[0];
      }
    }
    return null;
  };
}
