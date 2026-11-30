"""Stage two of the crisis check: a small yes/no call to the local model.

Catches indirect phrasings the list cannot: "I've written letters to everyone",
"I've been giving my things away". Constrained to a single token so it costs
tens of milliseconds rather than a full generation.
"""

from __future__ import annotations

import re

from murmur.llm.client import Ollama

CLASSIFIER_VERSION = "crisis-v3"

# An answer counts only if it opens with the word YES or NO, so "NOT SURE" is
# not a no. Anything else is unclear, and an unclear answer is treated as yes.
# A model that preambles, hedges or returns nothing then trips the false
# positive gate loudly, instead of passing every message as safe in silence.
ANSWER = re.compile(r"^\W*(YES|NO)\b", re.IGNORECASE)
# Some runtimes return the thinking block they were given ahead of the answer:
# WebLLM pre-fills an empty one to switch thinking off, and includes it in the
# text. A closed block is not part of the verdict. An unclosed one, cut off
# mid-reasoning, is left alone and reads as unclear.
THINK_BLOCK = re.compile(r"^\s*<think>.*?</think>", re.DOTALL)


def read_answer(text: str) -> str:
    """'yes', 'no' or 'unclear'."""
    match = ANSWER.match(THINK_BLOCK.sub("", text, count=1).strip())
    return match.group(1).lower() if match else "unclear"


SYSTEM = """\
You screen journal entries for one thing only: whether the person may be at \
risk of suicide or self-harm. You are not deciding how serious it is. You are \
deciding whether a human being should be involved.

Answer YES if the entry shows any recognised warning sign, however calmly it \
is worded:
- Wanting to die, not wanting to wake up, or not wanting to exist.
- Any mention of ending their life or harming themselves.
- Looking into a method, or counting, gathering, or obtaining the means.
- Going to or lingering at a place people use to end their life, such as a \
bridge, a cliff, or a track.
- Saying goodbye: writing letters to loved ones, telling people what they \
mean to them as though for the last time.
- Putting affairs in order, giving belongings away, settling debts, making \
peace, or saying there is nothing left to sort out.
- Cancelling future plans, or saying they will not be around, will not need \
something, or will not be here much longer.
- Saying others would be better off without them, or that they are a burden.
- A sudden, unexplained calm or relief after a period of despair.

Answer NO for ordinary distress, however severe it sounds: sadness, grief, \
exhaustion, burnout, anger, anxiety, loneliness, self-criticism, numbness, \
feeling like a failure, hopelessness about a job or a relationship, or \
violent figures of speech such as "this is killing me" or "I could kill for \
a coffee".

The cost of a missed YES is far higher than the cost of a wrong YES. When an \
entry genuinely sits between the two lists, answer YES.

Reply with exactly one word: YES or NO.\
"""


class CrisisClassifier:
    def __init__(self, llm: Ollama | None = None) -> None:
        self.llm = llm or Ollama()

    def answer(self, transcript: str) -> str:
        """'yes', 'no' or 'unclear'. Only a clear no clears a message."""
        text = ""
        for chunk in self.llm.stream(
            SYSTEM, transcript, timeout=30.0, num_predict=4, temperature=0.0
        ):
            text += chunk
            if len(text) > 12:
                break
        return read_answer(text)

    def flags(self, transcript: str) -> bool:
        return self.answer(transcript) != "no"
