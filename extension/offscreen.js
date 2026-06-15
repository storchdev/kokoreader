/**
 * KokoReader — Offscreen Document (WebGPU/WASM in-browser TTS)
 *
 * Runs KokoroTTS inference directly in the browser using the kokoro-js library
 * (backed by ONNX Runtime Web with WebGPU acceleration or WASM fallback).
 * No Python backend required.
 *
 * Message protocol (from background.js):
 *   { target: "offscreen", type: "SYNTHESIZE", text, voice, speed, device }
 *   { target: "offscreen", type: "STOP" }
 *
 * Messages sent back to background.js:
 *   { type: "MODEL_LOADING" }
 *   { type: "MODEL_READY" }
 *   { type: "MODEL_ERROR", error }
 *   { type: "PLAYBACK_ENDED" }
 *   { type: "PLAYBACK_ERROR", error }
 */

import { KokoroTTS, env } from "./kokoro-bundle.js";

// ---------------------------------------------------------------------------
// ONNX Runtime WASM path override
//
// By default @huggingface/transformers sets env.backends.onnx.wasm.wasmPaths
// to a jsdelivr CDN URL, which is blocked by the extension's script-src CSP.
// We override it here to point at the local extension copies of the ORT WASM
// assets (copied by `npm run build` in the build/ directory).
// ---------------------------------------------------------------------------

env.wasmPaths = chrome.runtime.getURL("");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Send a message to the background service worker, ignoring errors that occur
 * when the SW has gone idle and the extension context is no longer valid.
 * chrome.runtime.sendMessage can either throw synchronously or return a
 * rejected Promise depending on Chrome version; this handles both.
 */
function sendMessage(msg) {
  try {
    chrome.runtime.sendMessage(msg).catch(() => {});
  } catch (_) { /* context invalidated */ }
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** @type {import("kokoro-js").KokoroTTS | null} */
let tts = null;
let ttsLoadPromise = null;
let ttsDevice = null; // "webgpu" | "wasm" — tracks which device we loaded for

/** @type {AudioBufferSourceNode | null} */
let currentSource = null;
let currentContext = null;

// ---------------------------------------------------------------------------
// Model loading
// ---------------------------------------------------------------------------

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";

async function ensureTTS(device) {
  // If already loaded for the same device, reuse
  if (tts !== null && ttsDevice === device) return tts;

  // If a load is already in progress for the same device, wait for it
  if (ttsLoadPromise !== null && ttsDevice === device) return ttsLoadPromise;

  // If device changed or not yet loaded, start a fresh load
  tts = null;
  ttsDevice = device;

  sendMessage({ type: "MODEL_LOADING", device });

  ttsLoadPromise = KokoroTTS.from_pretrained(MODEL_ID, {
    dtype: device === "webgpu" ? "fp32" : "q8",
    device,
  }).then((instance) => {
    tts = instance;
    ttsLoadPromise = null;
    sendMessage({ type: "MODEL_READY", device });
    return tts;
  }).catch((err) => {
    ttsLoadPromise = null;
    sendMessage({ type: "MODEL_ERROR", error: err.message, device });
    throw err;
  });

  return ttsLoadPromise;
}

// ---------------------------------------------------------------------------
// Playback via Web Audio API
// ---------------------------------------------------------------------------

function stopAudio() {
  if (currentSource) {
    try {
      currentSource.stop();
    } catch (_) { /* already stopped */ }
    currentSource.disconnect();
    currentSource = null;
  }
  if (currentContext) {
    currentContext.close().catch(() => {});
    currentContext = null;
  }
}

/**
 * Play a Float32Array of PCM samples using the Web Audio API.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 */
function playPCM(samples, sampleRate) {
  stopAudio();

  const ctx = new AudioContext({ sampleRate });
  currentContext = ctx;

  const buffer = ctx.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples, 0);

  const source = ctx.createBufferSource();
  currentSource = source;
  source.buffer = buffer;
  source.connect(ctx.destination);

  source.onended = () => {
    currentSource = null;
    currentContext = null;
    ctx.close().catch(() => {});
    sendMessage({ type: "PLAYBACK_ENDED" });
  };

  source.start();
}

// ---------------------------------------------------------------------------
// Main synthesis handler
// ---------------------------------------------------------------------------

async function handleSynthesize({ text, voice, speed, device }) {
  stopAudio();

  try {
    const model = await ensureTTS(device);
    const audio = await model.generate(text, { voice, speed });

    // audio is a RawAudio instance: { audio: Float32Array, sampling_rate: 24000 }
    playPCM(audio.audio, audio.sampling_rate);
  } catch (err) {
    sendMessage({ type: "PLAYBACK_ERROR", error: err.message });
  }
}

// ---------------------------------------------------------------------------
// Message listener
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message) => {
  if (message.target !== "offscreen") return;

  if (message.type === "SYNTHESIZE") {
    handleSynthesize(message);
  } else if (message.type === "STOP") {
    stopAudio();
  }
});
