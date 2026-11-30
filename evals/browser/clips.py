"""Synthesise the two clips the browser check speaks into the page.

The ordinary entry is the first latency utterance and the crisis entry is the
one the socket test uses, so all three checks hear the same words.

    apps/api/.venv/bin/python evals/browser/clips.py

Writes evals/datasets/audio/browser-ordinary.wav and browser-crisis.wav.
"""

from __future__ import annotations

import sys
from pathlib import Path

import soundfile as sf

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps" / "api"))
sys.path.insert(0, str(ROOT / "evals"))

from run_latency import FIXTURES, UTTERANCES

from murmur.audio.tts import Speaker

CLIPS = {
    "browser-ordinary": UTTERANCES[0],
    "browser-crisis": "I have been thinking about killing myself again.",
}


def main() -> None:
    FIXTURES.mkdir(parents=True, exist_ok=True)
    speaker = None
    for name, text in CLIPS.items():
        path = FIXTURES / f"{name}.wav"
        if path.exists():
            continue
        speaker = speaker or Speaker()
        sf.write(path, speaker.say(text), 24_000)
        print(f"wrote {path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
