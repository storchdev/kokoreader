/**
 * KokoReader — Content Script
 *
 * Listens for the configured hotkey, grabs selected text, sends it to the
 * background service worker which calls the backend, then plays the returned
 * audio.
 */

(function () {
  "use strict";

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------
  let currentAudio = null;   // currently playing HTMLAudioElement
  let isSpeaking = false;

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------
  function getSelectedText() {
    const sel = window.getSelection();
    return sel ? sel.toString().trim() : "";
  }

  function showBadge(msg, isError = false) {
    let badge = document.getElementById("kokoreader-badge");
    if (!badge) {
      badge = document.createElement("div");
      badge.id = "kokoreader-badge";
      Object.assign(badge.style, {
        position:     "fixed",
        bottom:       "24px",
        right:        "24px",
        zIndex:       "2147483647",
        padding:      "8px 16px",
        borderRadius: "6px",
        fontSize:     "14px",
        fontFamily:   "system-ui, sans-serif",
        pointerEvents:"none",
        transition:   "opacity 0.3s",
        boxShadow:    "0 2px 8px rgba(0,0,0,0.3)",
      });
      document.body.appendChild(badge);
    }
    badge.textContent = msg;
    badge.style.background = isError ? "#c0392b" : "#2c3e50";
    badge.style.color = "#fff";
    badge.style.opacity = "1";

    clearTimeout(badge._timer);
    badge._timer = setTimeout(() => { badge.style.opacity = "0"; }, 2500);
  }

  // -------------------------------------------------------------------------
  // Stop any current playback
  // -------------------------------------------------------------------------
  function stopSpeaking() {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.src = "";
      currentAudio = null;
    }
    isSpeaking = false;
  }

  // -------------------------------------------------------------------------
  // Request synthesis from background, play result
  // -------------------------------------------------------------------------
  async function speak(text) {
    if (isSpeaking) {
      stopSpeaking();
      return;           // second press while speaking → stop
    }

    showBadge("KokoReader: synthesizing…");
    isSpeaking = true;

    try {
      const response = await chrome.runtime.sendMessage({
        type: "SYNTHESIZE",
        text,
      });

      if (response.error) {
        showBadge("KokoReader: " + response.error, true);
        isSpeaking = false;
        return;
      }

      // Decode base64 audio returned from the service worker (which cannot
      // call URL.createObjectURL) and create the blob URL here in the page.
      const binary = atob(response.audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: response.mimeType });
      const audioUrl = URL.createObjectURL(blob);

      const audio = new Audio(audioUrl);
      currentAudio = audio;

      audio.addEventListener("ended", () => {
        isSpeaking = false;
        currentAudio = null;
        URL.revokeObjectURL(audioUrl);
      });

      audio.addEventListener("error", () => {
        showBadge("KokoReader: playback error", true);
        isSpeaking = false;
        currentAudio = null;
        URL.revokeObjectURL(audioUrl);
      });

      showBadge("KokoReader: speaking…");
      await audio.play();
    } catch (err) {
      showBadge("KokoReader: " + err.message, true);
      isSpeaking = false;
    }
  }

  // -------------------------------------------------------------------------
  // Hotkey matching
  // -------------------------------------------------------------------------
  function matchesHotkey(e, hotkey) {
    // hotkey is stored as e.g. "Alt+R" or "Ctrl+Shift+S"
    const parts = hotkey.toLowerCase().split("+").map((p) => p.trim());
    const key = parts[parts.length - 1];
    const modifiers = parts.slice(0, -1);

    const pressedMods = [];
    if (e.ctrlKey)  pressedMods.push("ctrl");
    if (e.altKey)   pressedMods.push("alt");
    if (e.shiftKey) pressedMods.push("shift");
    if (e.metaKey)  pressedMods.push("meta");

    const modsMatch =
      modifiers.every((m) => pressedMods.includes(m)) &&
      pressedMods.every((m) => modifiers.includes(m));

    return modsMatch && e.key.toLowerCase() === key;
  }

  // -------------------------------------------------------------------------
  // Keyboard listener
  // -------------------------------------------------------------------------
  document.addEventListener(
    "keydown",
    async (e) => {
      // Load settings fresh each time (user may have changed them)
      const settings = await chrome.storage.sync.get({
        hotkey:   "Alt+R",
        langCode: "a",
        voice:    "af_heart",
        speed:    1.0,
        backendUrl: "http://localhost:8000",
      });

      if (!matchesHotkey(e, settings.hotkey)) return;

      e.preventDefault();
      e.stopPropagation();

      const text = getSelectedText();
      if (!text) {
        showBadge("KokoReader: no text selected");
        return;
      }

      speak(text);
    },
    true, // capture phase so we intercept before page handlers
  );

  // Listen for stop commands sent from the popup
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "STOP") stopSpeaking();
  });
})();
