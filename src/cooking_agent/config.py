"""Environment-driven provider selection.

``auto`` picks the cloud provider when its key is set and falls back to the
offline one otherwise, so the agent degrades instead of crashing.
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass, replace
from typing import Optional

from .providers.base import LLMProvider, STTProvider, TTSProvider

log = logging.getLogger(__name__)

DEFAULT_RECIPE_DB = "~/.cooking-agent/recipes.db"


@dataclass
class Settings:
    tts: str = "auto"  # auto | deepgram | pyttsx3
    llm: str = "cloudflare"  # cloudflare | gemini
    gemini_model: Optional[str] = None
    gemini_recipe_model: Optional[str] = None
    gemini_thinking_level: Optional[str] = None
    cloudflare_model: Optional[str] = None
    deepgram_stt_model: str = "nova-3"
    deepgram_stt_language: str = "multi"
    deepgram_tts_model: str = "aura-2-thalia-en"
    deepgram_endpointing_ms: int = 300
    wake_word: Optional[str] = None
    barge_in: bool = True
    metrics_path: Optional[str] = None
    recipe_db: str = DEFAULT_RECIPE_DB

    @classmethod
    def from_env(cls) -> "Settings":
        e = os.environ.get

        def flag(name: str, default: bool) -> bool:
            v = e(name)
            return default if v is None else v.strip().lower() in {"1", "true", "yes", "on"}

        return cls(
            tts=e("TTS_PROVIDER", "auto").lower(),
            llm=e("LLM_PROVIDER", "cloudflare").lower(),
            gemini_model=e("GEMINI_MODEL") or None,
            gemini_recipe_model=e("GEMINI_RECIPE_MODEL") or None,
            gemini_thinking_level=e("GEMINI_THINKING_LEVEL") or None,
            cloudflare_model=e("CLOUDFLARE_MODEL") or None,
            deepgram_stt_model=e("DEEPGRAM_STT_MODEL", "nova-3"),
            deepgram_stt_language=e("DEEPGRAM_STT_LANGUAGE", "multi"),
            deepgram_tts_model=e("DEEPGRAM_TTS_MODEL", "aura-2-thalia-en"),
            deepgram_endpointing_ms=int(e("DEEPGRAM_ENDPOINTING_MS", "300")),
            wake_word=(e("WAKE_WORD") or None),
            barge_in=flag("BARGE_IN", True),
            metrics_path=e("METRICS_LOG") or None,
            recipe_db=e("RECIPE_DB") or DEFAULT_RECIPE_DB,
        )


def make_llm(s: Settings) -> LLMProvider:
    if s.llm == "gemini":
        from .providers.gemini import GeminiLLM

        return GeminiLLM(model=s.gemini_model, recipe_model=s.gemini_recipe_model,
                         thinking_level=s.gemini_thinking_level)
    if s.llm == "cloudflare":
        from .providers.cloudflare import CloudflareLLM, DEFAULT_MODEL

        return CloudflareLLM(account_id=os.environ.get("CLOUDFLARE_ACCOUNT_ID", "").strip(),
                             api_token=os.environ.get("CLOUDFLARE_API_TOKEN", "").strip(),
                             model=s.cloudflare_model or DEFAULT_MODEL)
    raise ValueError(f"unknown LLM_PROVIDER {s.llm!r}")


def make_import_llm(s: Settings) -> Optional[LLMProvider]:
    """The LLM for ``recipes add``: Gemini when its key is set (it can read
    photos, PDFs and recordings), else the configured LLM, else None (pages
    with recipe data and our own files need no LLM)."""
    if os.environ.get("GEMINI_API_KEY"):
        return make_llm(replace(s, llm="gemini"))
    try:
        return make_llm(s)
    except (RuntimeError, ValueError, ImportError):
        return None


def make_stt(s: Settings) -> STTProvider:
    from .providers.deepgram import DeepgramSTT

    return DeepgramSTT(model=s.deepgram_stt_model, endpointing_ms=s.deepgram_endpointing_ms,
                       language=s.deepgram_stt_language, language_hints=("en", "hi"))


def make_tts(s: Settings) -> TTSProvider:
    choice = s.tts
    if choice == "auto":
        choice = "deepgram" if os.environ.get("DEEPGRAM_API_KEY") else "pyttsx3"
    if choice == "deepgram":
        from .providers.deepgram import DeepgramTTS

        return DeepgramTTS(model=s.deepgram_tts_model)
    if choice == "pyttsx3":
        from .providers.local import Pyttsx3TTS

        return Pyttsx3TTS()
    raise ValueError(f"unknown TTS_PROVIDER {s.tts!r}")


def open_recipe_store(s: Settings):
    from .recipe_store import RecipeStore

    return RecipeStore(s.recipe_db)


def open_preferences(s: Settings):
    from .preferences import PreferenceStore

    return PreferenceStore(s.recipe_db)  # same local file as the recipe book
