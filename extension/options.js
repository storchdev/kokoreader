/**
 * KokoReader — Options Page Script
 */

// ---------------------------------------------------------------------------
// Voice lists (mirrors backend DEFAULT_VOICES)
// ---------------------------------------------------------------------------
const VOICES = {
  a: ["af_heart", "af_bella", "af_nicole", "af_sarah", "af_sky", "am_adam", "am_michael"],
  b: ["bf_emma", "bf_isabella", "bm_george", "bm_lewis"],
  e: ["ef_dora", "em_alex", "em_santa"],
  f: ["ff_siwis"],
  h: ["hf_alpha", "hf_beta", "hm_omega", "hm_psi"],
  i: ["if_sara", "im_nicola"],
  j: ["jf_alpha", "jf_gongitsune", "jf_nezuko", "jm_kumo"],
  p: ["pf_dora", "pm_alex", "pm_santa"],
  z: ["zf_xiaobei", "zf_xiaoni", "zf_xiaoxiao", "zf_xiaoyi", "zm_yunjian"],
};

const DEFAULTS = {
  hotkey:     "Alt+R",
  backendUrl: "http://localhost:8000",
  langCode:   "a",
  voice:      "af_heart",
  speed:      1.0,
};

// ---------------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------------
const hotkeyInput  = document.getElementById("hotkey-input");
const backendUrl   = document.getElementById("backend-url");
const langCodeSel  = document.getElementById("lang-code");
const voiceSel     = document.getElementById("voice");
const speedRange   = document.getElementById("speed");
const speedVal     = document.getElementById("speed-val");
const btnSave      = document.getElementById("btn-save");
const btnReset     = document.getElementById("btn-reset");
const btnTest      = document.getElementById("btn-test");
const testResult   = document.getElementById("test-result");
const saveStatus   = document.getElementById("save-status");

// ---------------------------------------------------------------------------
// Hotkey recorder
// ---------------------------------------------------------------------------
let isRecording = false;
let currentHotkey = DEFAULTS.hotkey;

hotkeyInput.addEventListener("click", () => {
  isRecording = true;
  hotkeyInput.classList.add("recording");
  hotkeyInput.textContent = "Press keys…";
});

hotkeyInput.addEventListener("keydown", (e) => {
  if (!isRecording) return;
  e.preventDefault();
  e.stopPropagation();

  // Ignore bare modifier presses
  if (["Control", "Alt", "Shift", "Meta"].includes(e.key)) return;

  const parts = [];
  if (e.ctrlKey)  parts.push("Ctrl");
  if (e.altKey)   parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey)  parts.push("Meta");
  parts.push(e.key === " " ? "Space" : e.key);

  currentHotkey = parts.join("+");
  hotkeyInput.textContent = currentHotkey;
  hotkeyInput.classList.remove("recording");
  isRecording = false;
});

hotkeyInput.addEventListener("blur", () => {
  if (isRecording) {
    hotkeyInput.textContent = currentHotkey;
    hotkeyInput.classList.remove("recording");
    isRecording = false;
  }
});

// ---------------------------------------------------------------------------
// Voice select
// ---------------------------------------------------------------------------
function populateVoices(langCode, selectedVoice) {
  voiceSel.innerHTML = "";
  const voices = VOICES[langCode] ?? [];
  voices.forEach((v) => {
    const opt = document.createElement("option");
    opt.value = v;
    opt.textContent = v;
    if (v === selectedVoice) opt.selected = true;
    voiceSel.appendChild(opt);
  });
  // If nothing selected, pick first
  if (!voiceSel.value && voices.length) voiceSel.value = voices[0];
}

langCodeSel.addEventListener("change", () => {
  populateVoices(langCodeSel.value, VOICES[langCodeSel.value]?.[0]);
});

// Also try to fetch voices from backend (so custom voices appear)
async function tryFetchVoices(url, langCode) {
  try {
    const res = await fetch(`${url}/voices?lang_code=${langCode}`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return;
    const data = await res.json();
    const voices = data.voices?.[langCode];
    if (!voices?.length) return;

    // Merge backend list with local list (deduplicate)
    const current = Array.from(voiceSel.options).map((o) => o.value);
    voices.forEach((v) => {
      if (!current.includes(v)) {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = v + " (backend)";
        voiceSel.appendChild(opt);
      }
    });
  } catch (_) { /* ignore if backend offline */ }
}

// ---------------------------------------------------------------------------
// Speed range
// ---------------------------------------------------------------------------
speedRange.addEventListener("input", () => {
  speedVal.textContent = parseFloat(speedRange.value).toFixed(2) + "×";
});

// ---------------------------------------------------------------------------
// Load saved settings
// ---------------------------------------------------------------------------
async function loadSettings() {
  const s = await chrome.storage.sync.get(DEFAULTS);

  currentHotkey         = s.hotkey;
  hotkeyInput.textContent = s.hotkey;
  backendUrl.value        = s.backendUrl;
  langCodeSel.value       = s.langCode;
  speedRange.value        = s.speed;
  speedVal.textContent    = parseFloat(s.speed).toFixed(2) + "×";

  populateVoices(s.langCode, s.voice);
  tryFetchVoices(s.backendUrl, s.langCode);
}

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------
btnSave.addEventListener("click", async () => {
  const settings = {
    hotkey:     currentHotkey,
    backendUrl: backendUrl.value.replace(/\/$/, ""),
    langCode:   langCodeSel.value,
    voice:      voiceSel.value,
    speed:      parseFloat(speedRange.value),
  };

  try {
    await chrome.storage.sync.set(settings);
    showStatus("Settings saved.", "ok");
  } catch (err) {
    showStatus("Error: " + err.message, "err");
  }
});

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------
btnReset.addEventListener("click", async () => {
  await chrome.storage.sync.set(DEFAULTS);
  await loadSettings();
  showStatus("Settings reset to defaults.", "ok");
});

// ---------------------------------------------------------------------------
// Test backend
// ---------------------------------------------------------------------------
btnTest.addEventListener("click", async () => {
  const url = backendUrl.value.replace(/\/$/, "");
  testResult.className = "";
  testResult.textContent = "Testing…";
  testResult.style.display = "block";
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const data = await res.json();
      const loaded = data.loaded_pipelines ?? [];
      testResult.textContent = loaded.length
        ? `Connected! Active pipelines: ${loaded.join(", ")}`
        : "Connected! Backend is up.";
      testResult.className = "ok";
    } else {
      throw new Error(`HTTP ${res.status}`);
    }
  } catch (err) {
    testResult.textContent = "Connection failed: " + err.message;
    testResult.className = "err";
  }
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function showStatus(msg, type) {
  saveStatus.textContent = msg;
  saveStatus.className = type;
  setTimeout(() => { saveStatus.className = ""; saveStatus.style.display = "none"; }, 3000);
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
loadSettings();
