# KokoReader

Read highlighted text aloud with a keypress using [Kokoro TTS](https://github.com/hexgrad/kokoro) running locally on your machine. No cloud, no API key, fully private.

---

## Architecture

```
extension/          ← Manifest V3 browser extension (Chrome/Edge/Brave)
backend/            ← FastAPI + Kokoro TTS server (Python, managed by uv)
```

The extension captures selected text and POSTs it to the local backend, which synthesizes audio with Kokoro and returns a WAV stream. The extension plays the audio directly in the browser.

---

## Requirements

- Python 3.10–3.12
- [uv](https://docs.astral.sh/uv/) (`pip install uv` or `curl -LsSf https://astral.sh/uv/install.sh | sh`)
- `espeak-ng` (used by Kokoro for phoneme fallback)
  - **Linux:** `sudo apt install espeak-ng`
  - **macOS:** `brew install espeak-ng`
  - **Windows:** Download the `.msi` from [espeak-ng releases](https://github.com/espeak-ng/espeak-ng/releases)
- Chrome, Edge, Brave, or any Chromium-based browser

---

## Backend Setup

```bash
cd backend

# Create virtual environment and install dependencies
uv sync

# Start the server (default: http://localhost:8000)
uv run uvicorn main:app --host 127.0.0.1 --port 8000
```

The first request for a given language will download the Kokoro model weights from Hugging Face (~330 MB, cached for future runs).

### API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Liveness check, shows loaded pipelines |
| `GET` | `/languages` | List supported language codes |
| `GET` | `/voices?lang_code=a` | List voices (optionally filtered) |
| `GET` | `/synthesize?text=...` | Synthesize and return WAV audio |
| `POST` | `/synthesize` | Same, accepts JSON body |

#### POST `/synthesize` body

```json
{
  "text":      "Hello world",
  "lang_code": "a",
  "voice":     "af_heart",
  "speed":     1.0,
  "format":    "wav"
}
```

---

## Extension Setup

1. Open Chrome and navigate to `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked** and select the `extension/` folder
4. The KokoReader icon appears in the toolbar

---

## Usage

1. Start the backend server
2. Select any text on a webpage
3. Press `Alt+R` (default hotkey)
4. The text is read aloud
5. Press the hotkey again while speaking to stop

---

## Settings

Click the KokoReader toolbar icon → **Open Settings**, or right-click the icon → **Options**.

| Setting | Description |
|---------|-------------|
| **Hotkey** | Click the box and press any key combo (e.g. `Alt+R`, `Ctrl+Shift+S`) |
| **Backend URL** | URL of the running Python server (default `http://localhost:8000`) |
| **Language** | Kokoro language code (`a` = American English, `b` = British, etc.) |
| **Voice** | Voice ID for the selected language |
| **Speed** | Playback speed multiplier (0.5× – 2.0×) |

### Available Languages

| Code | Language |
|------|----------|
| `a` | American English |
| `b` | British English |
| `e` | Spanish (es) |
| `f` | French (fr-fr) |
| `h` | Hindi (hi) |
| `i` | Italian (it) |
| `j` | Japanese — requires `pip install misaki[ja]` |
| `p` | Brazilian Portuguese (pt-br) |
| `z` | Mandarin Chinese — requires `pip install misaki[zh]` |

For Japanese or Chinese, install the extra dependencies:

```bash
cd backend
uv add "misaki[ja]"              # Japanese packages
uv run python -m unidic download # UniDic morphological dictionary (~526 MB, one-time)

uv add "misaki[zh]"   # Chinese
```

---

## Performance Notes

- Kokoro-82M runs on CPU — generation is typically 2–5× faster than real-time on a modern CPU
- The first synthesis per language takes a few seconds to load the model pipeline
- Subsequent requests are fast; pipelines stay in memory as long as the server is running

---

## Project Structure

```
kokoreader/
├── backend/
│   ├── pyproject.toml   ← uv project config + dependencies
│   └── main.py          ← FastAPI application
└── extension/
    ├── manifest.json    ← MV3 manifest
    ├── background.js    ← Service worker (fetches backend, creates blob URL)
    ├── content.js       ← Injected into pages; hotkey listener + audio playback
    ├── popup.html/js    ← Toolbar popup (status + stop button)
    ├── options.html/js  ← Full settings page
    └── icons/           ← Extension icons
```
