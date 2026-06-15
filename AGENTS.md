# KokoReader — Agent Context

This document is the single source of truth for any agent working on this repo. Read this before touching any file.

---

## What this project is

A browser extension + local Python backend that reads highlighted text aloud using [Kokoro TTS](https://github.com/hexgrad/kokoro) (Kokoro-82M, 82M param open-weight model). No cloud, no API key. CPU inference is fine and typical.

**Flow:** User selects text → presses hotkey or right-clicks and chooses "Speak selected text" → extension sends text to background service worker → service worker fetches local backend → backend synthesizes WAV with kokoro → service worker returns base64 audio to content script → content script decodes and plays it.

---

## Repo layout

```
kokoreader/
├── AGENTS.md               ← this file
├── README.md               ← user-facing setup instructions
├── docker-compose.yml      ← runs the backend as a Docker service
├── backend/
│   ├── Dockerfile          ← builds the backend image (Python 3.12-slim)
│   ├── .dockerignore       ← excludes .venv/ and __pycache__ from build context
│   ├── pyproject.toml      ← uv project (Python 3.10–3.12)
│   └── main.py             ← FastAPI TTS server
└── extension/
    ├── manifest.json       ← MV3
    ├── background.js       ← service worker: fetches backend, delegates playback to offscreen doc
    ├── content.js          ← injected into pages: hotkey, badge UI, stop
    ├── offscreen.html/js   ← extension-owned audio playback context (avoids page CSP)
    ├── popup.html/js       ← toolbar popup: status + stop button
    ├── options.html/js     ← full settings page
    └── icons/              ← icon16/48/128.png
```

---

## Backend

### Running

**With Docker (recommended):**

```bash
docker compose up --build
```

The first build takes several minutes (compiles `pyopenjtalk`, downloads torch CPU wheels). Subsequent starts reuse the Docker layer cache. Model weights are stored in a named Docker volume (`hf-cache`) so they survive rebuilds.

**Without Docker:**

```bash
cd backend
uv sync
uv run uvicorn main:app --host 127.0.0.1 --port 8000
```

Default URL: `http://localhost:4467`. First synthesis per language downloads Kokoro model weights from HuggingFace (~330 MB, cached at `~/.cache/huggingface/`).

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
- **`pyopenjtalk` (pulled in by `misaki[ja]`) builds from source** — it requires `build-essential` (gcc/g++/make) and `cmake` at image build time. The Dockerfile installs these via `apt`. Do not remove them.
- **Missing language deps are caught gracefully** — `get_pipeline()` wraps `KPipeline(lang_code=...)` in a `try/except ModuleNotFoundError` and returns HTTP 422 with a clear install message rather than crashing the server.
- **NNPACK warnings are harmless** — `[W] Could not initialize NNPACK! Reason: Unsupported hardware.` is torch falling back to standard CPU path; safe to ignore.
- **Audio sample rate is always 24000 Hz** — hardcoded by kokoro; do not change.
- **MP3 output is not supported** — `soundfile` cannot write MP3. The endpoint accepts `format=mp3` but silently returns WAV. This is documented in the code and is a known limitation.
- **Docker image binds to `0.0.0.0`** — uvicorn inside the container listens on all interfaces so Docker port mapping works. The non-Docker dev command uses `127.0.0.1` instead.
- **`UV_TORCH_BACKEND=cpu`** — set in the Dockerfile so uv pulls CPU-only torch wheels, saving ~1 GB versus the default CUDA variant.

---

## Extension

### Loading

`chrome://extensions` → Developer mode ON → Load unpacked → select `extension/`

Targets: Chrome/Chromium (Manifest V3). Should also work in Edge and Brave.

### Architecture

**`manifest.json`** — MV3. Permissions: `storage`, `activeTab`, `scripting`, `offscreen`, `contextMenus`. Host permissions: `http://localhost/*` and `http://127.0.0.1/*` (required to fetch the backend from the service worker).

**`background.js`** (service worker)
- Registers context menu items on `onInstalled`: "Speak selected text" (shown when text is selected) and "Stop speaking" (shown always)
- Handles `chrome.contextMenus.onClicked`: extracts `info.selectionText` and calls `handleSynthesize` directly (no content script involved for the context menu path)
- Listens for `{type: "SYNTHESIZE", text}` messages from content scripts
- Reads settings from `chrome.storage.sync`
- GETs `/synthesize` on the backend
- Converts `ArrayBuffer` response → base64 string via chunked `String.fromCharCode` + `btoa()`
- Creates the offscreen document (if not already open) via `chrome.offscreen.createDocument`
- Sends `{target: "offscreen", type: "PLAY", audioBase64, mimeType}` to the offscreen doc
- Forwards `PLAYBACK_ENDED` / `PLAYBACK_ERROR` messages from offscreen back to the originating tab's content script

**`content.js`** (injected into every page)
- Listens for `keydown` in capture phase (before page handlers)
- On hotkey match: gets `window.getSelection().toString()`, sends `SYNTHESIZE` message
- Second hotkey press while speaking sends `STOP` to background
- Shows a small fixed badge overlay for status/error feedback
- Listens for `PLAYBACK_ENDED` and `PLAYBACK_ERROR` forwarded from the background to update badge/state

**`offscreen.html` / `offscreen.js`** (extension-owned document)
- Created on demand by the background service worker
- Receives `PLAY` / `STOP` messages (identified by `target: "offscreen"`)
- Decodes base64 audio, creates a `Blob`, calls `URL.createObjectURL`, plays with `new Audio()`
- Sends `PLAYBACK_ENDED` / `PLAYBACK_ERROR` back to the background on completion
- Runs in an extension-owned context so the page's `media-src` CSP cannot block `blob:` URLs

**`popup.js`** — reads hotkey from storage, shows it; "Stop Speaking" sends `STOP` to active tab; "Open Settings" calls `chrome.runtime.openOptionsPage()`; runs a `/health` fetch to show backend status.

**`options.js`** — full settings UI: hotkey recorder (click box + press keys), backend URL + test button, language selector (repopulates voice list on change), speed range slider. Saves to `chrome.storage.sync`.

### `chrome.storage.sync` keys

| Key | Default | Description |
|-----|---------|-------------|
| `hotkey` | `"Alt+R"` | Stored as `"Modifier+Key"` e.g. `"Ctrl+Shift+S"` |
| `backendUrl` | `"http://localhost:4467"` | Trailing slash stripped on save |
| `langCode` | `"a"` | Kokoro language code |
| `voice` | `"af_heart"` | Voice ID |
| `speed` | `1.0` | Float, 0.5–2.0 |

### Known gotchas — extension

- **`URL.createObjectURL` is NOT available in service workers** — this is a Window/DOM API. The background service worker cannot call it. Audio is decoded and played in the offscreen document instead.
- **Pages with strict `media-src` CSPs (e.g. GitHub) block `blob:` URLs** — content scripts run in the page's context and are subject to its CSP. The offscreen document is extension-owned and exempt from page CSPs; this is why audio playback was moved there.
- **`URL.revokeObjectURL` is called in the offscreen document** — in both the `ended` and `error` audio event handlers.
- **Hotkey matching is case-insensitive** — stored as `"Alt+R"`, compared with `.toLowerCase()` on both sides. Single-character keys use `e.key` (not `e.code`), so layout-dependent.
- **Settings are read fresh on each keydown** — intentional, so changes in the options page take effect immediately without reloading the extension.
- **`background.js` uses `type: "module"`** in manifest — this is required for top-level `await` and ES module syntax in the service worker.

---

## Non-obvious design decisions

1. **Why GET `/synthesize` instead of POST from the extension?** GET is simpler for the background→backend call and works without setting `Content-Type` headers. POST is also available for other clients.

2. **Why base64 and not a data URL directly?** `new Audio("data:audio/wav;base64,...")` works but data URIs can be blocked by some CSPs on pages. A `blob:` URL (created in the content script) is more robust.

3. **Why an offscreen document for audio playback?** Content scripts run in the page's context and inherit its CSP. Sites like GitHub have `media-src` policies that block `blob:` URLs, preventing audio from playing. The offscreen document is an extension-owned context that Chrome manages outside of any page CSP.

4. **Why lazy-load pipelines?** Loading a `KPipeline` takes 2–5 seconds and downloads model weights. Doing it on first use means the server starts instantly and only pays the cost for languages actually requested.

5. **Why one pipeline per language, not one global?** `KPipeline` is not language-agnostic — each instance is initialized with a `lang_code` that wires up the correct G2P/phonemizer chain.

6. **Why `misaki[en]` as a core dep and not leave it to kokoro?** The `kokoro` package lists `misaki` as a dependency but does not pin the extras. Without `misaki[en]`, English phonemization silently degrades or errors on OOD text.
