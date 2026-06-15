/**
 * KokoReader — Background Service Worker
 *
 * Receives SYNTHESIZE requests from content scripts, calls the Python
 * backend, and returns the audio as a base64-encoded string.
 *
 * NOTE: URL.createObjectURL is NOT available in service workers, so the
 * blob URL must be created in the content script instead.
 */

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "SYNTHESIZE") {
    handleSynthesize(message).then(sendResponse).catch((err) => {
      sendResponse({ error: err.message });
    });
    return true; // keep the message channel open for async response
  }
});

async function handleSynthesize(message) {
  const settings = await chrome.storage.sync.get({
    backendUrl: "http://localhost:8000",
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

  // Convert the response to base64 — URL.createObjectURL is unavailable in
  // service workers, so we send raw bytes to the content script instead.
  const arrayBuffer = await res.arrayBuffer();
  const uint8 = new Uint8Array(arrayBuffer);
  let binary = "";
  for (let i = 0; i < uint8.byteLength; i++) {
    binary += String.fromCharCode(uint8[i]);
  }
  const base64 = btoa(binary);

  return { audioBase64: base64, mimeType: "audio/wav" };
}
