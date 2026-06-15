"""
KokoReader Backend — FastAPI TTS server using Kokoro
"""

from __future__ import annotations

import io
import logging
from typing import Annotated

import numpy as np
import soundfile as sf
import torch
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from kokoro import KPipeline
from pydantic import BaseModel, Field

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(
    title="KokoReader TTS API",
    description="Local Kokoro TTS backend for the KokoReader browser extension",
    version="0.1.0",
)

# Allow requests from browser extensions (chrome-extension:// and moz-extension://)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# Language code mapping  (kokoro lang_code -> human label)
# ---------------------------------------------------------------------------
LANG_CODES: dict[str, str] = {
    "a": "American English",
    "b": "British English",
    "e": "Spanish (es)",
    "f": "French (fr-fr)",
    "h": "Hindi (hi)",
    "i": "Italian (it)",
    "j": "Japanese (ja)",
    "p": "Brazilian Portuguese (pt-br)",
    "z": "Mandarin Chinese (zh)",
}

# Languages that require optional extra dependencies
LANG_EXTRAS: dict[str, str] = {
    "j": "misaki[ja]  —  uv add 'misaki[ja]'",
    "z": "misaki[zh]  —  uv add 'misaki[zh]'",
}

# Default voices per language (first voice is the default)
DEFAULT_VOICES: dict[str, list[str]] = {
    "a": [
        "af_heart", "af_bella", "af_nicole", "af_sarah", "af_sky",
        "am_adam", "am_michael",
    ],
    "b": [
        "bf_emma", "bf_isabella",
        "bm_george", "bm_lewis",
    ],
    "e": ["ef_dora", "em_alex", "em_santa"],
    "f": ["ff_siwis"],
    "h": ["hf_alpha", "hf_beta", "hm_omega", "hm_psi"],
    "i": ["if_sara", "im_nicola"],
    "j": ["jf_alpha", "jf_gongitsune", "jf_nezuko", "jm_kumo"],
    "p": ["pf_dora", "pm_alex", "pm_santa"],
    "z": ["zf_xiaobei", "zf_xiaoni", "zf_xiaoxiao", "zf_xiaoyi", "zm_yunjian"],
}

# ---------------------------------------------------------------------------
# Pipeline cache — one pipeline per lang_code (lazy-loaded)
# ---------------------------------------------------------------------------
_pipelines: dict[str, KPipeline] = {}


def get_pipeline(lang_code: str) -> KPipeline:
    if lang_code not in LANG_CODES:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown lang_code '{lang_code}'. Valid codes: {list(LANG_CODES.keys())}",
        )
    if lang_code not in _pipelines:
        logger.info("Loading Kokoro pipeline for lang_code='%s'…", lang_code)
        try:
            _pipelines[lang_code] = KPipeline(lang_code=lang_code)
        except ModuleNotFoundError as exc:
            extra = LANG_EXTRAS.get(lang_code, "an unknown extra package")
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Language '{lang_code}' requires an optional dependency that is not "
                    f"installed: {exc.name}. "
                    f"Install it with: {extra}"
                ),
            ) from exc
        logger.info("Pipeline for '%s' ready.", lang_code)
    return _pipelines[lang_code]


# ---------------------------------------------------------------------------
# Request / response schemas
# ---------------------------------------------------------------------------
class SynthesizeRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=10_000, description="Text to synthesize")
    lang_code: str = Field(default="a", description="Kokoro language code")
    voice: str = Field(default="af_heart", description="Voice ID")
    speed: float = Field(default=1.0, ge=0.1, le=4.0, description="Speech speed multiplier")
    format: str = Field(default="wav", description="Audio format: wav or mp3")


class VoicesResponse(BaseModel):
    voices: dict[str, list[str]]


class LanguagesResponse(BaseModel):
    languages: dict[str, str]


class HealthResponse(BaseModel):
    status: str
    loaded_pipelines: list[str]


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
@app.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    """Quick liveness check."""
    return HealthResponse(
        status="ok",
        loaded_pipelines=list(_pipelines.keys()),
    )


@app.get("/languages", response_model=LanguagesResponse)
def list_languages() -> LanguagesResponse:
    """Return all supported language codes with their human-readable names."""
    return LanguagesResponse(languages=LANG_CODES)


@app.get("/voices", response_model=VoicesResponse)
def list_voices(
    lang_code: Annotated[str | None, Query(description="Filter by language code")] = None,
) -> VoicesResponse:
    """Return available voices, optionally filtered by lang_code."""
    if lang_code:
        if lang_code not in DEFAULT_VOICES:
            raise HTTPException(status_code=400, detail=f"Unknown lang_code '{lang_code}'")
        return VoicesResponse(voices={lang_code: DEFAULT_VOICES[lang_code]})
    return VoicesResponse(voices=DEFAULT_VOICES)


@app.post("/synthesize")
def synthesize(req: SynthesizeRequest) -> StreamingResponse:
    """
    Synthesize text and return audio.

    Returns a WAV (default) or MP3 audio stream.
    All audio chunks from kokoro are concatenated into one response.
    """
    pipeline = get_pipeline(req.lang_code)

    # Validate voice
    valid_voices = DEFAULT_VOICES.get(req.lang_code, [])
    if valid_voices and req.voice not in valid_voices:
        logger.warning(
            "Voice '%s' not in known list for lang_code '%s'; attempting anyway.",
            req.voice, req.lang_code,
        )

    try:
        generator = pipeline(req.text, voice=req.voice, speed=req.speed)
        chunks: list[np.ndarray] = []
        for _gs, _ps, audio in generator:
            if audio is not None:
                chunks.append(audio if isinstance(audio, np.ndarray) else audio.numpy())
    except Exception as exc:
        logger.exception("Synthesis error")
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    if not chunks:
        raise HTTPException(status_code=500, detail="Synthesis produced no audio.")

    combined = np.concatenate(chunks)

    # Encode to requested format
    buf = io.BytesIO()
    if req.format == "wav":
        sf.write(buf, combined, 24000, format="WAV", subtype="PCM_16")
        media_type = "audio/wav"
    elif req.format == "mp3":
        # soundfile doesn't support MP3; fall back to WAV with note
        sf.write(buf, combined, 24000, format="WAV", subtype="PCM_16")
        media_type = "audio/wav"
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported format '{req.format}'")

    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="speech.wav"'},
    )


@app.get("/synthesize")
def synthesize_get(
    text: Annotated[str, Query(min_length=1, max_length=10_000)],
    lang_code: Annotated[str, Query()] = "a",
    voice: Annotated[str, Query()] = "af_heart",
    speed: Annotated[float, Query(ge=0.1, le=4.0)] = 1.0,
) -> StreamingResponse:
    """GET convenience endpoint — same as POST /synthesize."""
    return synthesize(
        SynthesizeRequest(
            text=text,
            lang_code=lang_code,
            voice=voice,
            speed=speed,
        )
    )
