/**
 * KokoReader — Background Service Worker
 *
 * Receives SYNTHESIZE requests from content scripts, calls the Python
 * backend, and delegates audio playback to the offscreen document (which
 * has a real DOM and is not subject to the page's Content Security Policy).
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
      if (activeSynthesisTabId !== null) {
        chrome.tabs.sendMessage(activeSynthesisTabId, {
          type:  "PLAYBACK_ERROR",
          error: err.message,
        }).catch(() => {});
      }
    });
  } else if (info.menuItemId === "kokoreader-stop") {
    stopOffscreen();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "SYNTHESIZE") {
    activeSynthesisTabId = sender.tab?.id ?? null;
    handleSynthesize(message).then(sendResponse).catch((err) => {
      sendResponse({ error: err.message });
    });
    return true; // keep the message channel open for async response
  }

  if (message.type === "STOP") {
    stopOffscreen();
    return;
  }

  // Messages forwarded from the offscreen document back to the content script
  if (message.type === "PLAYBACK_ENDED" || message.type === "PLAYBACK_ERROR") {
    if (activeSynthesisTabId !== null) {
      chrome.tabs.sendMessage(activeSynthesisTabId, message).catch(() => {});
    }
    return;
  }
});

async function handleSynthesize(message) {
  const settings = await chrome.storage.sync.get({
    backendUrl: "http://localhost:4467",
    langCode:   "a",
    voice:      "af_heart",
    speed:      1.0,
  });

  const url = new URL(`${settings.backendUrl}/synthesize`);
  url.searchParams.set("text",      message.text);
  url.searchParams.set("lang_code", settings.langCode);
  url.searchParams.set("voice",     settings.voice);
  url.searchParams.set("speed",     String(settings.speed));

  const res = await fetch(url.toString());

  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail ?? detail;
    } catch (_) { /* ignore */ }
    throw new Error(`Backend error ${res.status}: ${detail}`);
  }

  // Convert the response to base64 and send to the offscreen document for
  // playback. Chunked fromCharCode avoids stack overflow on large buffers.
  const arrayBuffer = await res.arrayBuffer();
  const uint8 = new Uint8Array(arrayBuffer);
  let binary = "";
  const CHUNK = 8192;
  for (let i = 0; i < uint8.byteLength; i += CHUNK) {
    binary += String.fromCharCode(...uint8.subarray(i, i + CHUNK));
  }
  const base64 = btoa(binary);

  await ensureOffscreen();
  chrome.runtime.sendMessage({
    target:      "offscreen",
    type:        "PLAY",
    audioBase64: base64,
    mimeType:    "audio/wav",
  });

  return { playing: true };
}

async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
  });
  if (existing.length === 0) {
    await chrome.offscreen.createDocument({
      url:    "offscreen.html",
      reasons: ["AUDIO_PLAYBACK"],
      justification: "Play TTS audio in an extension-owned context to avoid page CSP restrictions",
    });
  }
}

function stopOffscreen() {
  chrome.runtime.sendMessage({ target: "offscreen", type: "STOP" }).catch(() => {});
}
