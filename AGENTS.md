# KokoReader — Agent Context

This document is the single source of truth for any agent working on this repo. Read this before touching any file.

---

## What this project is

A browser extension + local Python backend that reads highlighted text aloud using [Kokoro TTS](https://github.com/hexgrad/kokoro) (Kokoro-82M, 82M param open-weight model). No cloud, no API key. CPU inference is fine and typical.

**Flow:** User selects text → presses hotkey → extension sends text to background service worker → service worker fetches local backend → backend synthesizes WAV with kokoro → service worker returns base64 audio to content script → content script decodes and plays it.

---

## Repo layout

```
kokoreader/
├── AGENTS.md               ← this file
├── README.md               ← user-facing setup instructions
├── backend/
│   ├── pyproject.toml      ← uv project (Python 3.10–3.12)
│   └── main.py             ← FastAPI TTS server
└── extension/
    ├── manifest.json       ← MV3
    ├── background.js       ← service worker: fetches backend, returns base64 audio
    ├── content.js          ← injected into pages: hotkey, decode audio, play
    ├── popup.html/js       ← toolbar popup: status + stop button
    ├── options.html/js     ← full settings page
    └── icons/              ← icon16/48/128.png
```

---

## Backend

### Running

```bash
cd backend
uv sync
uv run uvicorn main:app --host 127.0.0.1 --port 8000
```

Default URL: `http://localhost:8000`. First synthesis per language downloads Kokoro model weights from HuggingFace (~330 MB, cached at `~/.cache/huggingface/`).

### Stack

- **FastAPI** — chosen for async support, automatic OpenAPI docs, clean Pydantic validation
- **kokoro** (`KPipeline`) — main TTS engine; one pipeline instance per language code, lazy-loaded and cached in `_pipelines: dict[str, KPipeline]`
- **soundfile** — encodes numpy audio arrays to WAV (PCM_16, 24000 Hz)
- **uv** — dependency/venv manager; `pyproject.toml` uses `[dependency-groups]` (not deprecated `[tool.uv.dev-dependencies]`)

### API endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Returns `{"status":"ok","loaded_pipelines":[...]}` |
| GET | `/languages` | All supported lang codes → human names |
| GET | `/voices?lang_code=a` | Voice list, optionally filtered |
| GET | `/synthesize?text=...&lang_code=a&voice=af_heart&speed=1.0` | Returns WAV audio stream |
| POST | `/synthesize` | Same, JSON body: `{text, lang_code, voice, speed, format}` |

### Language codes

| Code | Language | Extra deps needed |
|------|----------|-------------------|
| `a` | American English | none (default) |
| `b` | British English | none |
| `e` | Spanish | none |
| `f` | French | none |
| `h` | Hindi | none |
| `i` | Italian | none |
| `j` | Japanese | `uv add 'misaki[ja]'` + `uv run python -m unidic download` |
| `p` | Brazilian Portuguese | none |
| `z` | Mandarin Chinese | `uv add 'misaki[zh]'` |

### Known gotchas — backend

- **`pyproject.toml` must not have `readme = "README.md"`** — the `README.md` is at the repo root, not inside `backend/`. Hatchling will fail the build if the path doesn't exist relative to `pyproject.toml`.
- **`misaki[en]` must be an explicit dependency** — kokoro's English pipeline uses it for phonemization and espeak fallback; it is not auto-installed by the `kokoro` package itself.
- **`misaki[ja]` requires UniDic** — after `uv add 'misaki[ja]'` you must also run `uv run python -m unidic download` (~526 MB, one-time). Without this, fugashi/pyopenjtalk will fail silently or with confusing errors.
- **Missing language deps are caught gracefully** — `get_pipeline()` wraps `KPipeline(lang_code=...)` in a `try/except ModuleNotFoundError` and returns HTTP 422 with a clear install message rather than crashing the server.
- **NNPACK warnings are harmless** — `[W] Could not initialize NNPACK! Reason: Unsupported hardware.` is torch falling back to standard CPU path; safe to ignore.
- **Audio sample rate is always 24000 Hz** — hardcoded by kokoro; do not change.
- **MP3 output is not supported** — `soundfile` cannot write MP3. The endpoint accepts `format=mp3` but silently returns WAV. This is documented in the code and is a known limitation.

---

## Extension

### Loading

`chrome://extensions` → Developer mode ON → Load unpacked → select `extension/`

Targets: Chrome/Chromium (Manifest V3). Should also work in Edge and Brave.

### Architecture

**`manifest.json`** — MV3. Permissions: `storage`, `activeTab`, `scripting`. Host permissions: `http://localhost/*` and `http://127.0.0.1/*` (required to fetch the backend from the service worker).

**`background.js`** (service worker)
- Listens for `{type: "SYNTHESIZE", text}` messages from content scripts
- Reads settings from `chrome.storage.sync`
- GETs `/synthesize` on the backend
- Converts `ArrayBuffer` response → base64 string via `btoa()`
- Returns `{audioBase64: string, mimeType: "audio/wav"}` to the content script

**`content.js`** (injected into every page)
- Listens for `keydown` in capture phase (before page handlers)
- On hotkey match: gets `window.getSelection().toString()`, sends `SYNTHESIZE` message
- Receives `{audioBase64, mimeType}`, decodes with `atob()`, creates `Blob`, calls `URL.createObjectURL()`, plays with `new Audio()`
- Second hotkey press while speaking stops playback
- Shows a small fixed badge overlay for status/error feedback
- Listens for `{type: "STOP"}` from popup

**`popup.js`** — reads hotkey from storage, shows it; "Stop Speaking" sends `STOP` to active tab; "Open Settings" calls `chrome.runtime.openOptionsPage()`; runs a `/health` fetch to show backend status.

**`options.js`** — full settings UI: hotkey recorder (click box + press keys), backend URL + test button, language selector (repopulates voice list on change), speed range slider. Saves to `chrome.storage.sync`.

### `chrome.storage.sync` keys

| Key | Default | Description |
|-----|---------|-------------|
| `hotkey` | `"Alt+R"` | Stored as `"Modifier+Key"` e.g. `"Ctrl+Shift+S"` |
| `backendUrl` | `"http://localhost:8000"` | Trailing slash stripped on save |
| `langCode` | `"a"` | Kokoro language code |
| `voice` | `"af_heart"` | Voice ID |
| `speed` | `1.0` | Float, 0.5–2.0 |

### Known gotchas — extension

- **`URL.createObjectURL` is NOT available in service workers** — this is a Window/DOM API. The background service worker cannot call it. The solution in this codebase is: background converts `ArrayBuffer` to base64 and sends the string; content script converts base64 back to `Blob` and calls `URL.createObjectURL` in page context. Do not revert this.
- **`URL.revokeObjectURL` must be called in the content script** — for the same reason; it's called in both the `ended` and `error` audio event handlers.
- **Hotkey matching is case-insensitive** — stored as `"Alt+R"`, compared with `.toLowerCase()` on both sides. Single-character keys use `e.key` (not `e.code`), so layout-dependent.
- **Settings are read fresh on each keydown** — intentional, so changes in the options page take effect immediately without reloading the extension.
- **`background.js` uses `type: "module"`** in manifest — this is required for top-level `await` and ES module syntax in the service worker.

---

## Non-obvious design decisions

1. **Why GET `/synthesize` instead of POST from the extension?** GET is simpler for the background→backend call and works without setting `Content-Type` headers. POST is also available for other clients.

2. **Why base64 and not a data URL directly?** `new Audio("data:audio/wav;base64,...")` works but data URIs can be blocked by some CSPs on pages. A `blob:` URL (created in the content script) is more robust.

3. **Why lazy-load pipelines?** Loading a `KPipeline` takes 2–5 seconds and downloads model weights. Doing it on first use means the server starts instantly and only pays the cost for languages actually requested.

4. **Why one pipeline per language, not one global?** `KPipeline` is not language-agnostic — each instance is initialized with a `lang_code` that wires up the correct G2P/phonemizer chain.

5. **Why `misaki[en]` as a core dep and not leave it to kokoro?** The `kokoro` package lists `misaki` as a dependency but does not pin the extras. Without `misaki[en]`, English phonemization silently degrades or errors on OOD text.
