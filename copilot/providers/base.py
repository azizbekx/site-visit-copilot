"""A provider does the two perception steps. Everything else in the pipeline is plain Python."""
from __future__ import annotations

import os
from typing import Protocol

from ..checklist import Checklist
from ..models import Photo, PhotoReading, TranscriptReading, Visit


class Provider(Protocol):
    name: str

    def read_photo(self, photo: Photo, checklist: Checklist, visit: Visit) -> PhotoReading: ...

    def read_transcript(self, visit: Visit, checklist: Checklist) -> TranscriptReading: ...


def get_provider(name: str | None = None) -> Provider:
    name = name or os.getenv("COPILOT_PROVIDER") or ("gemini" if os.getenv("GEMINI_API_KEY") else "fake")
    if name == "gemini":
        from .gemini import GeminiProvider
        return GeminiProvider()
    if name == "fake":
        from .fake import FakeProvider
        return FakeProvider()
    raise ValueError(f"unknown provider: {name}")
