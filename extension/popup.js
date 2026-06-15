/**
 * KokoReader — Popup Script (in-browser TTS edition)
 */

(async function () {
  const settings = await chrome.storage.sync.get({
    hotkey: "Alt+R",
    device: "webgpu",
  });

  document.getElementById("hotkey-label").textContent = settings.hotkey;
  document.getElementById("hotkey-kbd").textContent   = settings.hotkey;

  // ---- Stop button --------------------------------------------------------
  document.getElementById("btn-stop").addEventListener("click", async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
      chrome.tabs.sendMessage(tab.id, { type: "STOP" });
    }
    window.close();
  });

  // ---- Settings button ----------------------------------------------------
  document.getElementById("btn-settings").addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });

  // ---- Model status -------------------------------------------------------
  // The offscreen document sends MODEL_LOADING / MODEL_READY / MODEL_ERROR
  // messages back to the background, which re-broadcasts them. We listen here
  // to show whether the model has been loaded in the current session.
  const statusEl = document.getElementById("model-status");
  const deviceLabel = settings.device === "webgpu" ? "WebGPU" : "WASM";

  // Query whether the offscreen doc is already live (model loaded in session).
  // We can't query the offscreen doc directly from the popup, so we just show
  // a static status based on whether an offscreen document context exists.
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
    });
    if (contexts.length > 0) {
      statusEl.textContent = `Model active (${deviceLabel})`;
      statusEl.className = "ready";
    } else {
      statusEl.textContent = `Model not loaded yet — will load on first use (${deviceLabel})`;
      statusEl.className = "";
    }
  } catch (_) {
    statusEl.textContent = `${deviceLabel} — loads on first use`;
    statusEl.className = "";
  }

  // Listen for live model status updates
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "MODEL_LOADING") {
      statusEl.textContent = `Loading model (${msg.device ?? deviceLabel})…`;
      statusEl.className = "loading";
    } else if (msg.type === "MODEL_READY") {
      statusEl.textContent = `Model ready (${msg.device ?? deviceLabel})`;
      statusEl.className = "ready";
    } else if (msg.type === "MODEL_ERROR") {
      statusEl.textContent = `Model error: ${msg.error}`;
      statusEl.className = "err";
    }
  });
})();
