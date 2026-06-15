/**
 * KokoReader — Offscreen Document
 *
 * Handles audio playback in an extension-owned context so the page's
 * Content Security Policy cannot block blob: URLs used for audio.
 */

let currentAudio = null;

chrome.runtime.onMessage.addListener((message) => {
  if (message.target !== "offscreen") return;

  if (message.type === "PLAY") {
    playAudio(message.audioBase64, message.mimeType);
  } else if (message.type === "STOP") {
    stopAudio();
  }
});

function playAudio(audioBase64, mimeType) {
  stopAudio();

  const binary = atob(audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const blob = new Blob([bytes], { type: mimeType });
  const audioUrl = URL.createObjectURL(blob);

  currentAudio = new Audio(audioUrl);

  currentAudio.addEventListener("ended", () => {
    URL.revokeObjectURL(audioUrl);
    currentAudio = null;
    chrome.runtime.sendMessage({ type: "PLAYBACK_ENDED" });
  });

  currentAudio.addEventListener("error", (e) => {
    URL.revokeObjectURL(audioUrl);
    currentAudio = null;
    chrome.runtime.sendMessage({ type: "PLAYBACK_ERROR", error: e.message ?? "unknown playback error" });
  });

  currentAudio.play().catch((err) => {
    URL.revokeObjectURL(audioUrl);
    currentAudio = null;
    chrome.runtime.sendMessage({ type: "PLAYBACK_ERROR", error: err.message });
  });
}

function stopAudio() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.src = "";
    currentAudio = null;
  }
}
