import { MicVAD, type RealTimeVADOptions } from "@ricky0123/vad-web";
import { createKeywordSpotter, type KeywordEntry, type KeywordSpotter } from "@sherpaw/kws";
import { transitionWakeState, type WakeState, type FridayState } from "./fridayState";
import { ElevenLabsRealtimeSession } from "./elevenlabsRealtime";

const SAMPLE_RATE = 16_000;
const ORT_WASM_MODULE_URL = new URL("../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs", import.meta.url).href;
const ORT_WASM_BINARY_URL = new URL("../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm", import.meta.url).href;

export const WAKE_WORD = "Mark";
export const STOP_KEYWORDS = ["Mark stop", "Mark end", "Mark cancel"] as const;

export interface WakeConfig {
  modelDataPath: string;
  modelMetadataPath: string;
  keywordConfigPath: string;
  vadAssetPath: string;
  keywordsScore: number;
  keywordsThreshold: number;
  stopScore: number;
  stopThreshold: number;
  silenceMs: number;
  preSpeechPadMs: number;
  minSpeechMs: number;
  maxCommandMs: number;
  /** Only accept "Mark" when it starts a new utterance (after a pause). Kills mid-sentence false wakes. */
  requirePause?: boolean;
  /** Minimum silence before the utterance that contains "Mark". */
  leadingSilenceMs?: number;
  /** "Mark" must be detected within this window from the utterance onset. */
  wakeWindowMs?: number;
  /** Cancel silently when nothing is said after the wake word for this long. */
  noCommandMs?: number;
  /** Window in which the live transcript may still reject a wake (e.g. "market", "مركز"). */
  verifyWakeMs?: number;
}

export type FridayConfig = WakeConfig;

export interface WakeCaptureMetrics {
  wakeToListeningMs: number;
  commandAudioMs: number;
  endpointDelayMs: number;
}

export type FridayCaptureMetrics = WakeCaptureMetrics;

export interface WakeAssistantCallbacks {
  onState: (state: WakeState) => void;
  onCommand: (audio: Blob, metrics: WakeCaptureMetrics, transcript?: string) => Promise<void>;
  onPartialTranscript?: (text: string) => void;
  onCancel?: () => void;
  onMaxTimeout?: () => void;
  onNoSpeech?: () => void;
  onFalseWake?: (reason: string) => void;
  onError: (error: Error) => void;
}

export type FridayAssistantCallbacks = WakeAssistantCallbacks;

export interface WakeVoiceSession {
  setKeywords: (keywords: readonly KeywordEntry[]) => Promise<void>;
  resetKeyword: () => Promise<void>;
  setKeywordEnabled: (enabled: boolean) => void;
  dispose: () => Promise<void>;
}

export type FridayVoiceSession = WakeVoiceSession;

export interface WakeRuntimeCallbacks {
  onDetection: (label: string) => void;
  /** speechProbability is the VAD's per-frame speech probability, when available. */
  onAudioFrame: (frame: Float32Array, speechProbability?: number) => void;
  onError: (error: Error) => void;
}

export type FridayRuntimeCallbacks = WakeRuntimeCallbacks;

export interface WakeRuntime {
  initialize: (config: WakeConfig, callbacks: WakeRuntimeCallbacks, signal: AbortSignal) => Promise<WakeVoiceSession>;
  now: () => number;
  setTimer: (callback: () => void, milliseconds: number) => number;
  clearTimer: (timer: number) => void;
}

export type FridayRuntime = WakeRuntime;

export const DEFAULT_WAKE_KEYWORDS: readonly KeywordEntry[] = [
  {
    label: "Mark",
    score: 2.2,
    threshold: 0.16,
    matches: [
      { tokens: ["M", "AA1", "R", "K"] },
      { tokens: ["M", "AA2", "R", "K"] },
      { tokens: ["M", "AA0", "R", "K"] },
      { tokens: ["M", "AH1", "R", "K"] },
      { tokens: ["M", "AE1", "R", "K"] },
      { tokens: ["M", "AO1", "R", "K"] },
    ],
  },
];

export const DEFAULT_STOP_KEYWORDS: readonly KeywordEntry[] = [
  {
    label: "Mark stop",
    score: 2.2,
    threshold: 0.16,
    matches: [
      { tokens: ["M", "AA1", "R", "K", "S", "T", "AA1", "P"] },
      { tokens: ["M", "AA2", "R", "K", "S", "T", "AA1", "P"] },
      { tokens: ["M", "AA1", "R", "K", "S", "T", "AO1", "P"] },
      { tokens: ["M", "AH1", "R", "K", "S", "T", "AA1", "P"] },
    ],
  },
  {
    label: "Mark end",
    score: 2.2,
    threshold: 0.16,
    matches: [
      { tokens: ["M", "AA1", "R", "K", "EH1", "N", "D"] },
      { tokens: ["M", "AA2", "R", "K", "EH1", "N", "D"] },
      { tokens: ["M", "AH1", "R", "K", "EH1", "N", "D"] },
      { tokens: ["M", "AE1", "R", "K", "EH1", "N", "D"] },
      { tokens: ["M", "AA1", "R", "K", "IH1", "N", "D"] },
    ],
  },
  {
    label: "Mark cancel",
    score: 2.2,
    threshold: 0.16,
    matches: [
      { tokens: ["M", "AA1", "R", "K", "K", "AE1", "N", "S", "AH0", "L"] },
      { tokens: ["M", "AA2", "R", "K", "K", "AE1", "N", "S", "AH1", "L"] },
    ],
  },
];

/**
 * Speech-aware automatic gain control ported from Jarvis (`crates/jarvis-core/src/agc.rs`).
 * Tracks the background noise floor and steers speech frames toward -26 dBFS with a soft
 * limiter above 0.7 so quiet laptop mics detect wake words cleanly on the first syllable.
 */
export class MicAgc {
  public gain: number;
  private noise = 0;

  constructor(
    initialGain = 4.0,
    private readonly maxGain = 40.0,
    private readonly target = 0.05,
    private readonly enabled = true,
  ) {
    this.gain = Math.max(0.1, Math.min(Math.max(1.0, maxGain), initialGain));
  }

  get noiseFloor(): number {
    return this.noise;
  }

  process(frame: Float32Array): Float32Array {
    if (frame.length === 0) return frame;
    let sum = 0;
    for (let i = 0; i < frame.length; i += 1) {
      sum += frame[i] * frame[i];
    }
    const level = Math.sqrt(sum / frame.length);

    if (this.enabled) {
      if (this.noise === 0) {
        this.noise = level;
      } else if (level < this.noise) {
        this.noise = 0.7 * this.noise + 0.3 * level;
      } else {
        this.noise *= 1.002;
      }
      if (level > this.noise * 4.0 && level > 1e-4) {
        const desired = Math.max(1.0, Math.min(this.maxGain, this.target / level));
        if (desired < this.gain) {
          this.gain = 0.6 * this.gain + 0.4 * desired;
        } else {
          this.gain += (desired - this.gain) * 0.03;
        }
      }
    }

    const g = this.gain;
    for (let i = 0; i < frame.length; i += 1) {
      const v = frame[i] * g;
      if (Math.abs(v) <= 0.7) {
        frame[i] = v;
      } else {
        frame[i] = Math.sign(v) * (0.7 + 0.3 * Math.tanh((Math.abs(v) - 0.7) / 0.3));
      }
    }
    return frame;
  }
}

export function sanitizePcmSamples(samples: Float32Array): Float32Array {
  for (let i = 0; i < samples.length; i++) {
    const val = samples[i];
    if (!Number.isFinite(val)) {
      samples[i] = 0;
    } else if (val > 1.0) {
      samples[i] = 1.0;
    } else if (val < -1.0) {
      samples[i] = -1.0;
    }
  }
  return samples;
}

export class SerialFrameQueue<Result> {
  private tail: Promise<void> = Promise.resolve();
  private generation = 0;
  private active = true;

  enqueue(
    frame: Float32Array,
    process: (samples: Float32Array) => Promise<Result>,
    onResult: (result: Result) => void,
    onError: (error: unknown) => void,
  ) {
    if (!this.active) return;
    const generation = this.generation;
    const samples = new Float32Array(frame);
    this.tail = this.tail.then(async () => {
      if (!this.active || generation !== this.generation) return;
      try {
        const result = await process(samples);
        if (this.active && generation === this.generation) onResult(result);
      } catch (reason) {
        if (this.active && generation === this.generation) onError(reason);
      }
    });
  }

  invalidate() { this.generation += 1; }
  dispose() { this.active = false; this.invalidate(); }
  whenIdle() { return this.tail; }
}

const numeric = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const flag = (value: string | undefined, fallback: boolean) => {
  if (value === undefined || value.trim() === "") return fallback;
  return !["0", "false", "no", "off"].includes(value.trim().toLowerCase());
};

export function wakeConfigFromEnvironment(): WakeConfig {
  return {
    modelDataPath: import.meta.env.VITE_MARK_KWS_DATA_PATH?.trim() || import.meta.env.VITE_FRIDAY_KWS_DATA_PATH?.trim() || "/wakeword/sherpa/preload.data",
    modelMetadataPath: import.meta.env.VITE_MARK_KWS_METADATA_PATH?.trim() || import.meta.env.VITE_FRIDAY_KWS_METADATA_PATH?.trim() || "/wakeword/sherpa/preload.js.metadata",
    keywordConfigPath: import.meta.env.VITE_MARK_KEYWORD_CONFIG_PATH?.trim() || "/wakeword/mark.json",
    vadAssetPath: import.meta.env.VITE_MARK_VAD_ASSET_PATH?.trim() || import.meta.env.VITE_FRIDAY_VAD_ASSET_PATH?.trim() || "/wakeword/vad/",
    keywordsScore: numeric(import.meta.env.VITE_MARK_KEYWORDS_SCORE ?? import.meta.env.VITE_FRIDAY_KEYWORDS_SCORE, 2.2),
    keywordsThreshold: numeric(import.meta.env.VITE_MARK_KEYWORDS_THRESHOLD ?? import.meta.env.VITE_FRIDAY_KEYWORDS_THRESHOLD, 0.16),
    stopScore: numeric(import.meta.env.VITE_MARK_STOP_SCORE ?? import.meta.env.VITE_FRIDAY_STOP_SCORE, 2.2),
    stopThreshold: numeric(import.meta.env.VITE_MARK_STOP_THRESHOLD ?? import.meta.env.VITE_FRIDAY_STOP_THRESHOLD, 0.16),
    silenceMs: numeric(import.meta.env.VITE_MARK_SILENCE_MS ?? import.meta.env.VITE_FRIDAY_SILENCE_MS, 1_000),
    preSpeechPadMs: numeric(import.meta.env.VITE_MARK_PRE_SPEECH_PAD_MS ?? import.meta.env.VITE_FRIDAY_PRE_SPEECH_PAD_MS, 300),
    minSpeechMs: numeric(import.meta.env.VITE_MARK_MIN_SPEECH_MS ?? import.meta.env.VITE_FRIDAY_MIN_SPEECH_MS, 250),
    maxCommandMs: numeric(import.meta.env.VITE_MARK_MAX_COMMAND_MS ?? import.meta.env.VITE_FRIDAY_MAX_COMMAND_MS, 600_000),
    requirePause: flag(import.meta.env.VITE_MARK_REQUIRE_PAUSE, true),
    leadingSilenceMs: numeric(import.meta.env.VITE_MARK_LEADING_SILENCE_MS, 200),
    wakeWindowMs: numeric(import.meta.env.VITE_MARK_WAKE_WINDOW_MS, 2_000),
    noCommandMs: numeric(import.meta.env.VITE_MARK_NO_COMMAND_MS, 6_000),
    verifyWakeMs: numeric(import.meta.env.VITE_MARK_VERIFY_WAKE_MS, 3_000),
  };
}

export const fridayConfigFromEnvironment = wakeConfigFromEnvironment;

async function fetchRequired(path: string, description: string): Promise<Response> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${description} is missing at ${path}.`);
  return response;
}

async function within<T>(promise: Promise<T>, milliseconds: number, message: string): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = window.setTimeout(() => reject(new Error(message)), milliseconds);
      }),
    ]);
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

async function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw signal.reason ?? new DOMException("Wake word initialization was cancelled.", "AbortError");
  return await new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Wake word initialization was cancelled.", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
  };
  writeText(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); writeText(8, "WAVE");
  writeText(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  writeText(36, "data"); view.setUint32(40, samples.length * 2, true);

  const pcm16 = new Int16Array(buffer, 44, samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const raw = samples[index];
    const sample = !Number.isFinite(raw) ? 0 : Math.max(-1, Math.min(1, raw));
    pcm16[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export function createKeywordsForConfig(config: WakeConfig) {
  const wake: KeywordEntry[] = DEFAULT_WAKE_KEYWORDS.map((k) => ({
    ...k,
    score: config.keywordsScore,
    threshold: config.keywordsThreshold,
  }));
  const stop: KeywordEntry[] = DEFAULT_STOP_KEYWORDS.map((k) => ({
    ...k,
    score: config.stopScore,
    threshold: config.stopThreshold,
  }));
  return { wake, stop };
}

const CONTROL_WORDS = new Set([
  "mark",
  "stop",
  "end",
  "finish",
  "cancel",
  "friday",
  "مارك",
  "ستوب",
  "اند",
  "إند",
  "انتهى",
  "انتهي",
  "كانسل",
  "فرايدي",
]);

export function cleanMarkTranscript(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";

  const rawTokens = trimmed
    .split(/\s+/)
    .map((w) => w.replace(/[^\w\u0600-\u06ff]/gu, "").toLowerCase())
    .filter(Boolean);
  if (rawTokens.length > 0 && rawTokens.every((w) => CONTROL_WORDS.has(w))) {
    return "";
  }

  let cleaned = trimmed;
  cleaned = cleaned.replace(/^(?:(?:hey|hi|ok|okay|يا|اه|أه|تمام|طيب)\s+)?(?:mark|marc|marck|marks|marque|مارك|friday|فرايدي)\b[\s,:.-]*/iu, "").trim();
  cleaned = cleaned
    .replace(
      /[\s,:.-]*(?:(?:mark|marc|marck|مارك|friday|فرايدي)\s+)?(?:stop|end|finish|cancel|ستوب|اند|إند|انتهى|انتهي|كانسل)[\s.?!]*$/iu,
      "",
    )
    .trim();

  return cleaned;
}

export const cleanFridayTranscript = cleanMarkTranscript;

const EXACT_WAKE_TOKENS = new Set(["mark", "marc", "marck", "marks", "marque", "marke", "marco", "مارك", "ماركو", "مرك", "مارق", "ماك"]);
// How speech-to-text tends to spell a spoken "Mark": mak, mac, mack, merk, murk, maark, mork…
const MARK_LIKE_EN = /^m[aeiouh]{1,3}r?[ckgq]{1,2}s?$/;
const isMarkLike = (token: string) => EXACT_WAKE_TOKENS.has(token) || MARK_LIKE_EN.test(token);
const WAKE_GREETINGS = new Set(["hey", "hi", "ok", "okay", "oh", "ya", "يا", "اه", "أه", "تمام", "طيب"]);
const TRAILING_STOP_RE = /(?:^|\s)(?:mark|marc|marck|مارك|friday|فرايدي)\s+(?:end|stop|cancel|اند|إند|ستوب|انتهى|انتهي|كانسل)[\s.?!،]*$/iu;
const normalizeToken = (word: string) => word.replace(/[^\w\u0600-\u06ff]/gu, "").toLowerCase();

/**
 * Looks at the opening words of the transcript (aligned to the utterance onset)
 * and returns a reason when the keyword spotter matched part of a longer word
 * ("market", "remark", "مركز") or, when `requireMark` is true, when the
 * opening words are clearly not "Mark" at all.
 */
export function detectFalseWake(text: string, requireMark = false): string | null {
  const tokens = text.trim().split(/\s+/).map(normalizeToken).filter(Boolean).slice(0, 4);
  if (tokens.length === 0) return null;
  const start = tokens.length > 1 && WAKE_GREETINGS.has(tokens[0]) ? 1 : 0;
  const opening = tokens.slice(start, start + 2);
  if (opening.some(isMarkLike)) return null;
  for (const token of opening) {
    if (/mar[ck]/.test(token)) return `heard "${token}", not "Mark"`;
    // A longer Arabic word that starts like Mark: مركز, ماركت, مركب, المركز…
    if (/^(?:ال)?م(?:ا|َ)?رك[\u0600-\u06ff]+/.test(token)) return `heard "${token}", not "مارك"`;
  }
  if (requireMark && opening.length > 0) {
    return `heard "${opening[0]}", not "Mark"`;
  }
  return null;
}

const browserRuntime: WakeRuntime = {
  initialize: async (config, callbacks, signal) => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser does not support microphone input.");
    let stream: MediaStream | null = null;
    let audioContext: AudioContext | null = null;
    let vad: MicVAD | null = null;
    let wakeSpotter: KeywordSpotter | null = null;
    let stopSpotter: KeywordSpotter | null = null;
    let stopSpotterPromise: Promise<KeywordSpotter> | null = null;
    let activeSpotter: KeywordSpotter | null = null;
    const agc = new MicAgc(4.0, 40.0, 0.05, true);
    const frameQueue = new SerialFrameQueue<Awaited<ReturnType<KeywordSpotter["processAudio"]>>>();
    let keywordEnabled = true;
    const controller = new AbortController();
    signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });

    try {
      console.info("Mark initialization: requesting microphone and preloading assets");
      let microphoneTimedOut = false;
      const microphoneRequest = navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, autoGainControl: false, noiseSuppression: false },
      });
      microphoneRequest.then((lateStream) => {
        if (microphoneTimedOut || signal.aborted) lateStream.getTracks().forEach((track) => track.stop());
      }).catch(() => undefined);

      // Fetch KWS assets (and warm VAD/ORT cache) in parallel with mic permission
      const assetsPromise = Promise.all([
        fetchRequired(config.modelDataPath, "Sherpa KWS model").then((r) => r.arrayBuffer()),
        fetchRequired(config.modelMetadataPath, "Sherpa KWS metadata").then((r) => r.json()),
      ]);
      void fetch(`${config.vadAssetPath}silero_vad_v5.onnx`).catch(() => undefined);
      void fetch(ORT_WASM_BINARY_URL).catch(() => undefined);

      try {
        stream = await untilAborted(within(microphoneRequest, 20_000, "Microphone permission timed out. Allow microphone access, then enable Mark again."), signal);
      } catch (reason) {
        microphoneTimedOut = true;
        throw reason;
      }

      const [modelBytes, modelMetadata] = await assetsPromise;
      signal.throwIfAborted();

      const { wake: initialKeywords, stop: stopKeywords } = createKeywordsForConfig(config);
      const wakeWorker = new Worker(new URL("../workers/fridayKws.worker.ts", import.meta.url), { type: "module" });

      const initializeWake = createKeywordSpotter({
        model: { data: modelBytes.slice(0), metadata: modelMetadata },
        keywords: initialKeywords,
        maxActivePaths: 6,
        maxPendingAudio: 4,
        signal: controller.signal,
      }, { worker: wakeWorker });

      console.info("Mark initialization: starting local audio stream + sherpa-onnx WASM");
      audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
      if (audioContext.state === "suspended") {
        // Browsers keep audio paused until the page is interacted with. Resume on the very first
        // pointer, touch, key, or focus, and keep retrying briefly in case the policy allows it.
        const context = audioContext;
        const resumeAudio = () => {
          if (context.state !== "suspended") { stopResuming(); return; }
          void context.resume().then(() => { if (context.state === "running") stopResuming(); }).catch(() => undefined);
        };
        const events = ["pointerdown", "touchstart", "keydown", "focus", "visibilitychange"] as const;
        const retry = window.setInterval(resumeAudio, 1_000);
        const stopResuming = () => {
          window.clearInterval(retry);
          events.forEach((name) => window.removeEventListener(name, resumeAudio, true));
        };
        events.forEach((name) => window.addEventListener(name, resumeAudio, true));
        signal.addEventListener("abort", stopResuming, { once: true });
        resumeAudio();
      }
      const vadOptions: Partial<RealTimeVADOptions> = {
        model: "v5",
        processorType: "AudioWorklet",
        startOnLoad: false,
        audioContext,
        baseAssetPath: config.vadAssetPath,
        onnxWASMBasePath: "./",
        positiveSpeechThreshold: 0.35,
        negativeSpeechThreshold: 0.2,
        redemptionMs: config.silenceMs,
        preSpeechPadMs: config.preSpeechPadMs,
        minSpeechMs: config.minSpeechMs,
        submitUserSpeechOnPause: false,
        getStream: async () => stream as MediaStream,
        pauseStream: async () => undefined,
        resumeStream: async () => stream as MediaStream,
        onSpeechStart: () => undefined,
        onSpeechEnd: () => undefined,
        onVADMisfire: () => undefined,
        onFrameProcessed: (probabilities, rawFrame) => {
          const frame = agc.process(sanitizePcmSamples(new Float32Array(rawFrame)));
          callbacks.onAudioFrame(frame, probabilities.isSpeech);
          if (!keywordEnabled || !activeSpotter) return;
          const targetSpotter = activeSpotter;
          frameQueue.enqueue(
            frame,
            (samples) => targetSpotter.processAudio(sanitizePcmSamples(samples), SAMPLE_RATE),
            (detections) => {
              for (const detection of detections) {
                callbacks.onDetection(detection.label);
              }
            },
            (reason) => callbacks.onError(reason instanceof Error ? reason : new Error(String(reason))),
          );
        },
        ortConfig: (ort) => {
          ort.env.wasm.numThreads = 1;
          ort.env.wasm.wasmPaths = { mjs: ORT_WASM_MODULE_URL, wasm: ORT_WASM_BINARY_URL };
        },
      };

      // Initialize wake spotter and Silero VAD concurrently so "Mark" is ready as fast as possible
      [wakeSpotter, vad] = await within(
        Promise.all([initializeWake, MicVAD.new(vadOptions)]),
        90_000,
        "The local Mark keyword engine did not finish starting.",
      ).catch((reason) => {
        controller.abort(reason);
        throw reason;
      });
      signal.throwIfAborted();
      activeSpotter = wakeSpotter;
      await vad.start();

      // Warm stopSpotter in the background after Mark is already listening for "Mark"
      const stopWorker = new Worker(new URL("../workers/fridayKws.worker.ts", import.meta.url), { type: "module" });
      stopSpotterPromise = createKeywordSpotter({
        model: { data: modelBytes, metadata: modelMetadata },
        keywords: stopKeywords,
        maxActivePaths: 6,
        maxPendingAudio: 4,
        signal: controller.signal,
      }, { worker: stopWorker }).then((spotter) => {
        stopSpotter = spotter;
        return spotter;
      });
      void stopSpotterPromise.catch(() => undefined);

      console.info("Mark initialization: ready");
    } catch (reason) {
      controller.abort(reason);
      wakeSpotter?.dispose();
      (stopSpotter as KeywordSpotter | null)?.dispose();
      await vad?.destroy().catch(() => undefined);
      stream?.getTracks().forEach((track) => track.stop());
      await audioContext?.close().catch(() => undefined);
      if (reason instanceof DOMException && reason.name === "NotAllowedError") {
        throw new Error("Microphone access was denied. Allow it for this page, then reset Mark.");
      }
      if (reason instanceof DOMException && reason.name === "NotFoundError") {
        throw new Error("No microphone was found. Connect one, then reset Mark.");
      }
      throw reason;
    }

    return {
      setKeywords: async (keywords) => {
        frameQueue.invalidate();
        const isStop = keywords.some((k) => {
          const l = k.label.toLowerCase();
          return l.includes("stop") || l.includes("end") || l.includes("cancel");
        });
        const nextSpotter = isStop
          ? (stopSpotter ?? (stopSpotterPromise ? await stopSpotterPromise : wakeSpotter!))
          : wakeSpotter!;
        activeSpotter = nextSpotter;
        await nextSpotter.reset();
      },
      resetKeyword: async () => {
        frameQueue.invalidate();
        await activeSpotter?.reset();
      },
      setKeywordEnabled: (enabled) => {
        frameQueue.invalidate();
        keywordEnabled = enabled;
      },
      dispose: async () => {
        keywordEnabled = false;
        activeSpotter = null;
        controller.abort(new DOMException("Wake word disposed", "AbortError"));
        frameQueue.dispose();
        wakeSpotter?.dispose();
        stopSpotter?.dispose();
        await vad?.destroy().catch(() => undefined);
        stream?.getTracks().forEach((track) => track.stop());
        await audioContext?.close().catch(() => undefined);
        vad = null; stream = null; audioContext = null; wakeSpotter = null; stopSpotter = null;
      },
    };
  },
  now: () => performance.now(),
  setTimer: (callback, milliseconds) => window.setTimeout(callback, milliseconds),
  clearTimer: (timer) => window.clearTimeout(timer),
};

export class MarkAssistant {
  private session: WakeVoiceSession | null = null;
  private sttSession: ElevenLabsRealtimeSession | null = null;
  private state: WakeState = "disabled";
  private enabled = false;
  private wakeDetectedAt = 0;
  private recordingStartedAt = 0;
  private maxTimer: number | null = null;
  private initializeController: AbortController | null = null;
  private preRollBuffer: Float32Array[] = [];
  private commandFrames: Float32Array[] = [];
  // Recent VAD speech probabilities, one per audio frame (newest last). Kept across
  // re-arms because the microphone stream is continuous.
  private hasSpeechProbability = false;
  private speechHistory: number[] = [];
  private frameMs = 32;
  /** Frames from the newest frame back to where the accepted wake utterance began. */
  private wakeLeadFrames = 0;
  private speaking = false;
  // Post-wake guards.
  private wakeVerified = false;
  private commandSpeechSamples = 0;
  private commandSilenceSamples = 0;
  private readonly wakeKeywords: readonly KeywordEntry[];
  private readonly stopKeywords: readonly KeywordEntry[];

  constructor(
    private readonly callbacks: WakeAssistantCallbacks,
    private readonly config: WakeConfig = wakeConfigFromEnvironment(),
    private readonly runtime: WakeRuntime = browserRuntime,
  ) {
    const { wake, stop } = createKeywordsForConfig(config);
    this.wakeKeywords = wake;
    this.stopKeywords = stop;
  }

  get currentState(): WakeState { return this.state; }
  private setState(next: WakeState) {
    this.state = transitionWakeState(this.state, next);
    this.callbacks.onState(next);
  }

  async enable(): Promise<void> {
    if (this.enabled || this.state === "initializing") return;
    this.setState("initializing");
    const controller = new AbortController();
    this.initializeController = controller;
    try {
      this.session = await this.runtime.initialize(this.config, {
        onDetection: (label) => { void this.handleDetection(label); },
        onAudioFrame: (frame, speechProbability) => { this.handleAudioFrame(frame, speechProbability); },
        onError: (error) => this.fail(error),
      }, controller.signal);
      if (controller.signal.aborted) {
        await this.session.dispose().catch(() => undefined);
        this.session = null;
        return;
      }
      this.enabled = true;
      this.setState("waiting");
    } catch (reason) {
      if (!controller.signal.aborted) this.fail(reason);
    } finally {
      if (this.initializeController === controller) this.initializeController = null;
    }
  }

  async disable(): Promise<void> {
    this.initializeController?.abort(new DOMException("Mark initialization was cancelled.", "AbortError"));
    this.initializeController = null;
    this.enabled = false;
    this.clearMaxTimer();
    this.preRollBuffer = [];
    this.commandFrames = [];
    if (this.sttSession) {
      this.sttSession.close();
      this.sttSession = null;
    }
    const session = this.session;
    this.session = null;
    await session?.dispose().catch(() => undefined);
    this.setState("disabled");
  }

  async rearm(): Promise<void> {
    if (!this.enabled || !this.session) return;
    try {
      this.clearMaxTimer();
      this.preRollBuffer = [];
      this.commandFrames = [];
      this.wakeVerified = false;
      if (this.sttSession) {
        this.sttSession.close();
        this.sttSession = null;
      }
      await this.session.setKeywords(this.wakeKeywords);
      await this.session.resetKeyword();
      this.session.setKeywordEnabled(true);
      if (this.state !== "waiting") {
        this.setState("waiting");
      }
    } catch (reason) {
      this.fail(reason);
    }
  }

  async cancel(): Promise<void> {
    if (!this.enabled) return;
    this.clearMaxTimer();
    this.commandFrames = [];
    this.preRollBuffer = [];
    if (this.sttSession) {
      this.sttSession.close();
      this.sttSession = null;
    }
    this.callbacks.onCancel?.();
    await this.rearm();
  }

  async stop(): Promise<void> {
    if (!this.enabled) return;
    if (this.state === "recording_command") {
      await this.finishRecording("stop");
    } else {
      await this.cancel();
    }
  }

  private samplesFor(milliseconds: number): number {
    return Math.round(SAMPLE_RATE * (milliseconds / 1000));
  }

  private trackSpeech(samples: number, probability: number): void {
    this.hasSpeechProbability = true;
    this.frameMs = (samples / SAMPLE_RATE) * 1000 || this.frameMs;
    this.speechHistory.push(probability);
    const keep = Math.ceil(4_000 / this.frameMs);
    if (this.speechHistory.length > keep) this.speechHistory.splice(0, this.speechHistory.length - keep);
    if (probability >= 0.4) this.speaking = true;
    else if (probability < 0.25) this.speaking = false;
  }

  /**
   * Looks back from the moment "Mark" was spotted and finds where its utterance began.
   * "Mark" counts when the speech holding it started after a short pause, so it fires on the
   * first try even when the VAD barely registers a short word, yet never mid-sentence
   * ("…the market…") or on noise with no speech at all. Returns frames from the newest
   * frame back to the utterance start, or null to ignore the detection.
   */
  private findWakeUtteranceStart(): number | null {
    const history = this.speechHistory;
    const leadMs = this.config.leadingSilenceMs ?? 200;
    const windowMs = this.config.wakeWindowMs ?? 2_000;
    const VOICED = 0.15;
    const SILENT = 0.3;
    let heardWord = false;
    let silentRun = 0;
    let sawShortGap = false;
    for (let back = 1; back <= history.length; back += 1) {
      const probability = history[history.length - back];
      const msBack = back * this.frameMs;
      if (!heardWord) {
        // Skip the quiet tail between the end of "Mark" and the detection arriving.
        if (probability >= VOICED) heardWord = true;
        else if (msBack > 900) return null;
        continue;
      }
      if (probability < SILENT) {
        silentRun += 1;
        if (silentRun * this.frameMs >= leadMs) return back - silentRun;
      } else {
        if (silentRun > 0) sawShortGap = true;
        silentRun = 0;
        if (msBack > windowMs) return null;
      }
    }
    // Listening only just started: accept when all we heard is this one utterance.
    return heardWord && !sawShortGap ? history.length : null;
  }

  /** "Mark" is only a wake word at the start of a new utterance, never inside a sentence. */
  private wakeAllowed(): boolean {
    if (this.config.requirePause === false || !this.hasSpeechProbability) {
      this.wakeLeadFrames = 0;
      return true;
    }
    const start = this.findWakeUtteranceStart();
    if (start === null) return false;
    this.wakeLeadFrames = start;
    return true;
  }

  private handleAudioFrame(frame: Float32Array, speechProbability?: number): void {
    if (speechProbability !== undefined) this.trackSpeech(frame.length, speechProbability);
    if (this.state === "waiting") {
      this.pushPreRoll(frame);
    } else if (this.state === "recording_command") {
      this.commandFrames.push(new Float32Array(frame));
      this.sttSession?.sendAudioFrame(frame);
      if (speechProbability !== undefined) this.guardEmptyCommand(frame.length);
    }
  }

  /** A false wake followed by silence should not leave Mark recording for minutes. */
  private guardEmptyCommand(samples: number): void {
    if (this.speaking) {
      this.commandSpeechSamples += samples;
      this.commandSilenceSamples = 0;
      return;
    }
    this.commandSilenceSamples += samples;
    const noCommand = this.samplesFor(this.config.noCommandMs ?? 6_000);
    if (this.commandSilenceSamples >= noCommand && this.commandSpeechSamples < this.samplesFor(400)) {
      void this.abandonRecording(() => this.callbacks.onNoSpeech?.());
    }
  }

  private pushPreRoll(frame: Float32Array): void {
    // Keep enough history to replay the whole wake utterance to the transcriber.
    const keepMs = Math.max(this.config.preSpeechPadMs, (this.config.wakeWindowMs ?? 1_600) + 400);
    const maxPreRollSamples = Math.round(SAMPLE_RATE * (keepMs / 1000));
    this.preRollBuffer.push(new Float32Array(frame));
    let currentSamples = this.preRollBuffer.reduce((acc, f) => acc + f.length, 0);
    while (currentSamples > maxPreRollSamples && this.preRollBuffer.length > 1) {
      const removed = this.preRollBuffer.shift()!;
      currentSamples -= removed.length;
    }
  }

  private async handleDetection(label: string): Promise<void> {
    if (!this.enabled) return;
    const normalized = label.trim().toLowerCase();
    console.info(`[Mark KWS] Detected keyword: "${label}" in state: "${this.state}"`);

    if (this.state === "waiting") {
      if (normalized === "mark" || normalized === "friday") {
        if (!this.wakeAllowed()) {
          console.info("[Mark KWS] Ignored: wake word was not at the start of an utterance");
          return;
        }
        this.wakeVerified = false;
        this.commandSpeechSamples = 0;
        this.commandSilenceSamples = 0;
        this.wakeDetectedAt = this.runtime.now();
        this.recordingStartedAt = this.runtime.now();
        this.setState("recording_command");

        // Start ElevenLabs Realtime STT session immediately on wake
        try {
          const stt = new ElevenLabsRealtimeSession({
            onPartialTranscript: (text) => {
              if (this.verifyWakeTranscript(text)) this.callbacks.onPartialTranscript?.(text);
            },
            onError: (err) => console.warn("[MarkAssistant] Scribe Realtime error:", err.message),
          });
          this.sttSession = stt;
          void stt.connect().catch((err) => {
            console.warn("[MarkAssistant] Scribe Realtime connect deferred/error:", err);
          });
          // Replay the utterance from its onset so the transcript starts at the wake word
          for (const frame of this.wakeUtteranceFrames()) {
            stt.sendAudioFrame(frame);
          }
        } catch (err) {
          console.warn("[MarkAssistant] Could not initialize Scribe session:", err);
        }

        // Seed command recording with the wake utterance
        this.commandFrames = this.wakeUtteranceFrames();
        this.preRollBuffer = [];

        this.clearMaxTimer();
        this.maxTimer = this.runtime.setTimer(() => {
          void this.handleMaxTimeout();
        }, this.config.maxCommandMs);

        // Switch to stop keywords
        if (this.session) {
          try {
            await this.session.setKeywords(this.stopKeywords);
            await this.session.resetKeyword();
          } catch (reason) {
            this.fail(reason);
          }
        }
      }
    } else if (this.state === "recording_command") {
      const elapsed = this.runtime.now() - this.recordingStartedAt;
      if (elapsed < 500) {
        // Discard any residual audio detections within 500ms of wake to prevent wake-word phonetic bleed from triggering stop
        return;
      }
      if (normalized === "mark stop" || normalized === "mark end" || normalized === "friday stop" || normalized === "friday end") {
        await this.finishRecording("stop");
      } else if (normalized === "mark cancel" || normalized === "friday cancel") {
        await this.cancelRecording();
      }
      // If plain "mark" is detected while recording, ignore and stay in recording_command
    }
  }

  /** Frames from just before the utterance onset; falls back to the plain pre-roll window. */
  private wakeUtteranceFrames(): Float32Array[] {
    if (!this.hasSpeechProbability || this.wakeLeadFrames === 0) {
      const padSamples = this.samplesFor(this.config.preSpeechPadMs);
      const frames: Float32Array[] = [];
      let total = 0;
      for (let index = this.preRollBuffer.length - 1; index >= 0 && total < padSamples; index -= 1) {
        frames.unshift(this.preRollBuffer[index]);
        total += this.preRollBuffer[index].length;
      }
      return frames;
    }
    const padFrames = 8; // ~256 ms of lead-in at 512-sample VAD frames so "M" in "Mark" is never clipped
    const count = Math.min(this.preRollBuffer.length, this.wakeLeadFrames + padFrames);
    return this.preRollBuffer.slice(this.preRollBuffer.length - count);
  }

  /** Returns false (and drops the recording) when the transcript proves the wake was not "Mark". */
  private verifyWakeTranscript(text: string): boolean {
    if (this.state !== "recording_command") return true;
    const elapsed = this.runtime.now() - this.recordingStartedAt;
    if (!this.wakeVerified) {
      const tokens = text.trim().split(/\s+/).map(normalizeToken).filter(Boolean);
      // Only call it "not Mark" once there are enough words to be sure; a single word or a
      // slow transcript must never throw away a real wake.
      const enoughWords = tokens.length >= 3;
      const reason = detectFalseWake(text, enoughWords);
      if (reason) {
        console.info(`[Mark KWS] False wake rejected: ${reason}`);
        void this.abandonRecording(() => this.callbacks.onFalseWake?.(reason));
        return false;
      }
      if (enoughWords || tokens.some(isMarkLike) || elapsed >= (this.config.verifyWakeMs ?? 3_000)) {
        this.wakeVerified = true;
      }
    }
    if (this.wakeVerified && elapsed >= 1_000 && TRAILING_STOP_RE.test(text)) {
      console.info("[Mark STT] Detected trailing stop phrase in live transcript");
      void this.finishRecording("stop");
    }
    return true;
  }

  private abandoning = false;

  private async abandonRecording(notify: () => void): Promise<void> {
    if (!this.enabled || this.state !== "recording_command" || this.abandoning) return;
    this.abandoning = true;
    this.clearMaxTimer();
    this.commandFrames = [];
    this.preRollBuffer = [];
    if (this.sttSession) {
      this.sttSession.close();
      this.sttSession = null;
    }
    notify();
    try {
      await this.rearm();
    } finally {
      this.abandoning = false;
    }
  }

  private async finishRecording(reason: "stop" | "timeout"): Promise<void> {
    if (!this.enabled || this.state !== "recording_command") return;
    this.clearMaxTimer();
    this.session?.setKeywordEnabled(false);
    this.setState("transcribing");

    let realtimeTranscript: string | undefined;
    if (this.sttSession) {
      try {
        const full = await this.sttSession.commitAndFinalize(4000);
        if (full && full.trim()) {
          realtimeTranscript = full.trim();
        }
      } catch (err) {
        console.warn("[MarkAssistant] Scribe finalize error:", err);
      }
      this.sttSession = null;
    }

    if (!this.wakeVerified && realtimeTranscript) {
      const finalTokens = realtimeTranscript.trim().split(/\s+/).filter(Boolean);
      const reason = detectFalseWake(realtimeTranscript, finalTokens.length >= 3);
      if (reason) {
        console.info(`[Mark KWS] Final false wake rejected: ${reason}`);
        this.commandFrames = [];
        this.preRollBuffer = [];
        this.callbacks.onFalseWake?.(reason);
        await this.rearm();
        return;
      }
    }

    const totalLength = this.commandFrames.reduce((acc, f) => acc + f.length, 0);
    const merged = new Float32Array(totalLength);
    let offset = 0;
    for (const f of this.commandFrames) {
      merged.set(f, offset);
      offset += f.length;
    }
    this.commandFrames = [];
    this.preRollBuffer = [];

    // Trim trailing stop-phrase audio if stopped via keyword
    let commandSamples = merged;
    if (reason === "stop" && merged.length > 0) {
      // "Mark stop" or "Mark end" takes ~0.7-0.9s (11,000-14,400 samples)
      const maxTrim = Math.floor(SAMPLE_RATE * 0.9);
      const trimAmount = Math.min(maxTrim, Math.max(0, Math.floor(merged.length * 0.4)));
      const keepLength = Math.max(0, merged.length - trimAmount);
      commandSamples = merged.subarray(0, keepLength);
    }

    try {
      const audio = encodeWav(commandSamples, SAMPLE_RATE);
      const now = this.runtime.now();
      await this.callbacks.onCommand(
        audio,
        {
          wakeToListeningMs: this.recordingStartedAt - this.wakeDetectedAt,
          commandAudioMs: (commandSamples.length / SAMPLE_RATE) * 1000,
          endpointDelayMs: now - this.recordingStartedAt,
        },
        realtimeTranscript,
      );
    } catch (reason) {
      this.fail(reason);
    }
  }

  private async cancelRecording(): Promise<void> {
    if (!this.enabled || this.state !== "recording_command") return;
    this.clearMaxTimer();
    this.commandFrames = [];
    this.preRollBuffer = [];
    if (this.sttSession) {
      this.sttSession.close();
      this.sttSession = null;
    }
    this.callbacks.onCancel?.();
    await this.rearm();
  }

  private async handleMaxTimeout(): Promise<void> {
    if (!this.enabled || this.state !== "recording_command") return;
    this.callbacks.onMaxTimeout?.();
    const totalLength = this.commandFrames.reduce((acc, f) => acc + f.length, 0);
    if (totalLength > SAMPLE_RATE * 0.5) {
      await this.finishRecording("timeout");
    } else {
      this.callbacks.onNoSpeech?.();
      await this.rearm();
    }
  }

  private clearMaxTimer() {
    if (this.maxTimer !== null) this.runtime.clearTimer(this.maxTimer);
    this.maxTimer = null;
  }

  private fail(reason: unknown) {
    const error = reason instanceof Error ? reason : new Error(String(reason));
    this.enabled = false;
    this.initializeController?.abort(error);
    this.initializeController = null;
    this.clearMaxTimer();
    this.preRollBuffer = [];
    this.commandFrames = [];
    this.setState("error");
    this.callbacks.onError(error);
    const session = this.session;
    this.session = null;
    void session?.dispose().catch(() => undefined);
  }
}

export const FridayAssistant = MarkAssistant;
export type FridayAssistant = MarkAssistant;

