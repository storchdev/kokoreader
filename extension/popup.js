/**
 * KokoReader — Popup Script
 */

(async function () {
  const settings = await chrome.storage.sync.get({
    hotkey:     "Alt+R",
    backendUrl: "http://localhost:8000",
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

  // ---- Backend health check -----------------------------------------------
  const statusEl = document.getElementById("backend-status");
  try {
    const res = await fetch(`${settings.backendUrl}/health`, {
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      const data = await res.json();
      const loaded = data.loaded_pipelines ?? [];
      statusEl.textContent = loaded.length
        ? `Backend ready (pipelines: ${loaded.join(", ")})`
        : "Backend ready";
      statusEl.className = "ok";
    } else {
      throw new Error(`HTTP ${res.status}`);
    }
  } catch (err) {
    statusEl.textContent = `Backend offline — ${err.message}`;
    statusEl.className = "err";
  }
})();
