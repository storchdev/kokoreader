# syntax=docker/dockerfile:1
FROM python:3.12-slim

# Build tools required by pyopenjtalk (misaki[ja] transitive dep) which builds from source via CMake.
# espeak-ng is required by misaki[en] for English phonemization.
# libsndfile1 is required by soundfile.
RUN apt-get update && apt-get install -y --no-install-recommends \
        build-essential \
        cmake \
        espeak-ng \
        libsndfile1 \
    && rm -rf /var/lib/apt/lists/*

# Install uv
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

WORKDIR /app

# Copy dependency manifests first for better layer caching
COPY pyproject.toml uv.lock ./

# Install dependencies (CPU-only torch to keep image lean)
# UV_TORCH_BACKEND=cpu tells uv to pull the CPU wheel index for torch
ENV UV_TORCH_BACKEND=cpu \
    UV_COMPILE_BYTECODE=1 \
    UV_NO_CACHE=0

RUN uv sync --frozen --no-dev

# Download UniDic dictionary required by misaki[ja] / fugashi / MeCab.
# Without this, Japanese synthesis fails with "no such file: mecabrc".
RUN uv run python -m unidic download

# Copy application source
COPY main.py ./

# HuggingFace model cache — mount a volume here to persist downloaded weights
ENV HF_HOME=/cache/huggingface \
    PORT=8000

EXPOSE ${PORT}

# Run with the project's venv
CMD uv run uvicorn main:app --host 0.0.0.0 --port "${PORT}"
