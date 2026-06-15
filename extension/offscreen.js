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

import { KokoroTTS } from "./kokoro-bundle.js";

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

  chrome.runtime.sendMessage({ type: "MODEL_LOADING", device }).catch(() => {});

  ttsLoadPromise = KokoroTTS.from_pretrained(MODEL_ID, {
    dtype: device === "webgpu" ? "fp32" : "q8",
    device,
  }).then((instance) => {
    tts = instance;
    ttsLoadPromise = null;
    chrome.runtime.sendMessage({ type: "MODEL_READY", device }).catch(() => {});
    return tts;
  }).catch((err) => {
    ttsLoadPromise = null;
    chrome.runtime.sendMessage({ type: "MODEL_ERROR", error: err.message, device }).catch(() => {});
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
    chrome.runtime.sendMessage({ type: "PLAYBACK_ENDED" }).catch(() => {});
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
    chrome.runtime.sendMessage({ type: "PLAYBACK_ERROR", error: err.message }).catch(() => {});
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
