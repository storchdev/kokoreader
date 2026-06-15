/**
 * KokoReader — Options Page Script (in-browser TTS edition)
 */

// ---------------------------------------------------------------------------
// Voice lists (all voices available in kokoro-js 1.2.x)
// Language-code prefix determines the language:
//   a = American English, b = British English, e = Spanish, f = French,
//   h = Hindi, i = Italian, j = Japanese, p = Brazilian Portuguese, z = Mandarin
// ---------------------------------------------------------------------------
const VOICES = {
  a: [
    "af_heart", "af_bella", "af_nicole", "af_sarah", "af_sky",
    "af_alloy", "af_aoede", "af_jessica", "af_kore", "af_nova", "af_river",
    "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam",
    "am_michael", "am_onyx", "am_puck", "am_santa",
  ],
  b: [
    "bf_alice", "bf_emma", "bf_isabella", "bf_lily",
    "bm_daniel", "bm_fable", "bm_george", "bm_lewis",
  ],
  e: ["ef_dora", "em_alex", "em_santa"],
  f: ["ff_siwis"],
  h: ["hf_alpha", "hf_beta", "hm_omega", "hm_psi"],
  i: ["if_sara", "im_nicola"],
  j: ["jf_alpha", "jf_gongitsune", "jf_nezumi", "jf_tebukuro", "jm_kumo"],
  p: ["pf_dora", "pm_alex", "pm_santa"],
  z: [
    "zf_xiaobei", "zf_xiaoni", "zf_xiaoxiao", "zf_xiaoyi",
    "zm_yunjian", "zm_yunxia", "zm_yunxi", "zm_yunyang",
  ],
};

const DEFAULTS = {
  hotkey:  "Alt+R",
  langCode: "a",
  voice:   "af_heart",
  speed:   1.0,
  device:  "webgpu",
};

// ---------------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------------
const hotkeyInput  = document.getElementById("hotkey-input");
const langCodeSel  = document.getElementById("lang-code");
const voiceSel     = document.getElementById("voice");
const speedRange   = document.getElementById("speed");
const speedVal     = document.getElementById("speed-val");
const btnSave      = document.getElementById("btn-save");
const btnReset     = document.getElementById("btn-reset");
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
  if (!voiceSel.value && voices.length) voiceSel.value = voices[0];
}

langCodeSel.addEventListener("change", () => {
  populateVoices(langCodeSel.value, VOICES[langCodeSel.value]?.[0]);
});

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

  currentHotkey           = s.hotkey;
  hotkeyInput.textContent = s.hotkey;
  langCodeSel.value       = s.langCode;
  speedRange.value        = s.speed;
  speedVal.textContent    = parseFloat(s.speed).toFixed(2) + "×";

  // Device radio
  const deviceRadio = document.querySelector(`input[name="device"][value="${s.device}"]`);
  if (deviceRadio) deviceRadio.checked = true;

  populateVoices(s.langCode, s.voice);
}

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------
btnSave.addEventListener("click", async () => {
  const selectedDevice = document.querySelector('input[name="device"]:checked')?.value ?? "webgpu";

  const settings = {
    hotkey:   currentHotkey,
    langCode: langCodeSel.value,
    voice:    voiceSel.value,
    speed:    parseFloat(speedRange.value),
    device:   selectedDevice,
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
