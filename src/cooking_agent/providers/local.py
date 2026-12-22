"""Optional system voice for speech output."""

from __future__ import annotations

import asyncio
import tempfile
from pathlib import Path
from typing import AsyncIterator, Optional

from .base import AudioChunk


class Pyttsx3TTS:
    """Offline TTS via the OS speech engine (SAPI5 / NSSpeechSynthesizer / eSpeak).

    pyttsx3 has no streaming API, so each segment is rendered to a temporary
    WAV in a worker thread and yielded as one chunk. Because segments are
    sentence-sized the pipeline still overlaps: sentence 1 plays while sentence
    2 is being synthesised.
    """

    name = "pyttsx3"

    def __init__(self, rate: int = 170, voice: Optional[str] = None):
        self.rate = rate
        self.voice = voice

    def _render(self, text: str) -> AudioChunk:
        import pyttsx3

        from ..audio import read_wav

        engine = pyttsx3.init()
        engine.setProperty("rate", self.rate)
        if self.voice:
            engine.setProperty("voice", self.voice)
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "seg.wav"
            engine.save_to_file(text, str(out))
            engine.runAndWait()
            engine.stop()
            return read_wav(out)

    async def stream(self, segments: AsyncIterator[str]) -> AsyncIterator[AudioChunk]:
        async for seg in segments:
            chunk = await asyncio.to_thread(self._render, seg)
            if chunk.pcm:
                yield chunk
