/**
 * KokoReader — Background Service Worker (in-browser TTS edition)
 *
 * Receives SYNTHESIZE requests from content scripts and the context menu,
 * then delegates synthesis + playback to the offscreen document which runs
 * KokoroTTS in-browser via WebGPU/WASM (kokoro-js + ONNX Runtime Web).
 *
 * No Python backend is required in this branch.
 */

// Track which tab is currently being spoken to so we can forward status back.
let activeSynthesisTabId = null;

// --- Context menu setup ---

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id:       "kokoreader-speak",
    title:    "Speak selected text",
    contexts: ["selection"],
  });
  chrome.contextMenus.create({
    id:       "kokoreader-stop",
    title:    "Stop speaking",
    contexts: ["all"],
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "kokoreader-speak") {
    const text = info.selectionText?.trim();
    if (!text) return;
    activeSynthesisTabId = tab?.id ?? null;
    handleSynthesize({ text }).catch((err) => {
      forwardToActiveTab({ type: "PLAYBACK_ERROR", error: err.message });
    });
  } else if (info.menuItemId === "kokoreader-stop") {
    stopOffscreen();
  }
});

// --- Message router ---

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "SYNTHESIZE") {
    activeSynthesisTabId = sender.tab?.id ?? null;
    handleSynthesize(message).then(sendResponse).catch((err) => {
      sendResponse({ error: err.message });
    });
    return true; // keep channel open for async response
  }

  if (message.type === "STOP") {
    stopOffscreen();
    return;
  }

  // Model status messages from offscreen → forward to popup listeners
  if (message.type === "MODEL_LOADING" || message.type === "MODEL_READY" || message.type === "MODEL_ERROR") {
    // These are handled by popup.js which listens on chrome.runtime.onMessage
    return;
  }

  // Playback status from offscreen → forward to the originating content script
  if (message.type === "PLAYBACK_ENDED" || message.type === "PLAYBACK_ERROR") {
    forwardToActiveTab(message);
    return;
  }
});

// --- Synthesis ---

async function handleSynthesize(message) {
  const settings = await chrome.storage.sync.get({
    voice:  "af_heart",
    speed:  1.0,
    device: "webgpu",
  });

  await ensureOffscreen();

  chrome.runtime.sendMessage({
    target: "offscreen",
    type:   "SYNTHESIZE",
    text:   message.text,
    voice:  settings.voice,
    speed:  settings.speed,
    device: settings.device,
  });

  return { synthesizing: true };
}

// --- Offscreen document helpers ---

async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
  });
  if (existing.length === 0) {
    await chrome.offscreen.createDocument({
      url:     "offscreen.html",
      reasons: ["AUDIO_PLAYBACK"],
      justification: "Run Kokoro TTS inference and play audio in an extension-owned context",
    });
  }
}

function stopOffscreen() {
  chrome.runtime.sendMessage({ target: "offscreen", type: "STOP" }).catch(() => {});
}

function forwardToActiveTab(message) {
  if (activeSynthesisTabId !== null) {
    chrome.tabs.sendMessage(activeSynthesisTabId, message).catch(() => {});
  }
}
