/**
 * KokoReader — Content Script
 *
 * Listens for the configured hotkey, grabs selected text, sends it to the
 * background service worker which calls the backend and plays audio via an
 * offscreen document (avoiding page CSP restrictions on blob: URLs).
 */

(function () {
  "use strict";

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------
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
  // Request synthesis from background; audio plays in the offscreen document
  // -------------------------------------------------------------------------
  async function speak(text) {
    if (isSpeaking) {
      // Second press while speaking → stop
      chrome.runtime.sendMessage({ type: "STOP" });
      isSpeaking = false;
      showBadge("KokoReader: stopped");
      return;
    }

    showBadge("KokoReader: synthesizing…");
    isSpeaking = true;

    try {
      const response = await chrome.runtime.sendMessage({
        type: "SYNTHESIZE",
        text,
      });

      if (response?.error) {
        showBadge("KokoReader: " + response.error, true);
        isSpeaking = false;
        return;
      }

      showBadge("KokoReader: speaking…");
    } catch (err) {
      showBadge("KokoReader: " + err.message, true);
      isSpeaking = false;
    }
  }

  // -------------------------------------------------------------------------
  // Receive playback status forwarded from background → offscreen
  // -------------------------------------------------------------------------
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "STOP") {
      isSpeaking = false;
      return;
    }
    if (msg.type === "PLAYBACK_ENDED") {
      isSpeaking = false;
      return;
    }
    if (msg.type === "PLAYBACK_ERROR") {
      showBadge("KokoReader: playback error", true);
      isSpeaking = false;
      return;
    }
  });

  // -------------------------------------------------------------------------
  // Hotkey matching
  // -------------------------------------------------------------------------
  function matchesHotkey(e, hotkey) {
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
    true,
  );
})();
