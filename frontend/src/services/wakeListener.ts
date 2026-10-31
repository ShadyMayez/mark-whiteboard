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
    score: 1.5,
    threshold: 0.25,
    matches: [
      { tokens: ["M", "AA1", "R", "K"] },
      { tokens: ["M", "AA2", "R", "K"] },
      { tokens: ["M", "AA0", "R", "K"] },
      { tokens: ["M", "AH1", "R", "K"] },
      { tokens: ["M", "AE1", "R", "K"] },
    ],
  },
];

export const DEFAULT_STOP_KEYWORDS: readonly KeywordEntry[] = [
  {
    label: "Mark stop",
    score: 1.5,
    threshold: 0.25,
    matches: [
      { tokens: ["M", "AA1", "R", "K", "S", "T", "AA1", "P"] },
      { tokens: ["M", "AA2", "R", "K", "S", "T", "AA1", "P"] },
      { tokens: ["M", "AA1", "R", "K", "S", "T", "AO1", "P"] },
    ],
  },
  {
    label: "Mark end",
    score: 1.5,
    threshold: 0.25,
    matches: [
      { tokens: ["M", "AA1", "R", "K", "EH1", "N", "D"] },
      { tokens: ["M", "AA2", "R", "K", "EH1", "N", "D"] },
    ],
  },
  {
    label: "Mark cancel",
    score: 1.5,
    threshold: 0.25,
    matches: [
      { tokens: ["M", "AA1", "R", "K", "K", "AE1", "N", "S", "AH0", "L"] },
      { tokens: ["M", "AA2", "R", "K", "K", "AE1", "N", "S", "AH1", "L"] },
    ],
  },
];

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
    keywordsScore: numeric(import.meta.env.VITE_MARK_KEYWORDS_SCORE ?? import.meta.env.VITE_FRIDAY_KEYWORDS_SCORE, 1.5),
    keywordsThreshold: numeric(import.meta.env.VITE_MARK_KEYWORDS_THRESHOLD ?? import.meta.env.VITE_FRIDAY_KEYWORDS_THRESHOLD, 0.25),
    stopScore: numeric(import.meta.env.VITE_MARK_STOP_SCORE ?? import.meta.env.VITE_FRIDAY_STOP_SCORE, 1.5),
    stopThreshold: numeric(import.meta.env.VITE_MARK_STOP_THRESHOLD ?? import.meta.env.VITE_FRIDAY_STOP_THRESHOLD, 0.25),
    silenceMs: numeric(import.meta.env.VITE_MARK_SILENCE_MS ?? import.meta.env.VITE_FRIDAY_SILENCE_MS, 1_000),
    preSpeechPadMs: numeric(import.meta.env.VITE_MARK_PRE_SPEECH_PAD_MS ?? import.meta.env.VITE_FRIDAY_PRE_SPEECH_PAD_MS, 300),
    minSpeechMs: numeric(import.meta.env.VITE_MARK_MIN_SPEECH_MS ?? import.meta.env.VITE_FRIDAY_MIN_SPEECH_MS, 250),
    maxCommandMs: numeric(import.meta.env.VITE_MARK_MAX_COMMAND_MS ?? import.meta.env.VITE_FRIDAY_MAX_COMMAND_MS, 600_000),
    requirePause: flag(import.meta.env.VITE_MARK_REQUIRE_PAUSE, true),
    leadingSilenceMs: numeric(import.meta.env.VITE_MARK_LEADING_SILENCE_MS, 300),
    wakeWindowMs: numeric(import.meta.env.VITE_MARK_WAKE_WINDOW_MS, 1_600),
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
  cleaned = cleaned.replace(/^(?:mark|مارك|friday|فرايدي)\b[\s,:.-]*/iu, "").trim();
  cleaned = cleaned
    .replace(
      /[\s,:.-]*(?:(?:mark|مارك|friday|فرايدي)\s+)?(?:stop|end|finish|cancel|ستوب|اند|إند|انتهى|انتهي|كانسل)[\s.?!]*$/iu,
      "",
    )
    .trim();

  return cleaned;
}

export const cleanFridayTranscript = cleanMarkTranscript;

const EXACT_WAKE_TOKENS = new Set(["mark", "marc", "marck", "marks", "marky", "مارك", "ماركو"]);
const normalizeToken = (word: string) => word.replace(/[^\w\u0600-\u06ff]/gu, "").toLowerCase();

/**
 * Looks at the first words of the live transcript (aligned to the utterance onset)
 * and returns a reason when the keyword spotter clearly matched part of a longer
 * word — "market", "remark", "bookmark", "مركز", "ماركت" … — instead of "Mark".
 * Unknown transcripts return null: we only reject when we are sure.
 */
export function detectFalseWake(text: string): string | null {
  const tokens = text.trim().split(/\s+/).map(normalizeToken).filter(Boolean).slice(0, 3);
  if (tokens.length === 0) return null;
  if (tokens.some((token) => EXACT_WAKE_TOKENS.has(token))) return null;
  for (const token of tokens.slice(0, 2)) {
    if (/mar[ck]/.test(token)) return `heard "${token}", not "Mark"`;
    if (/^(?:ال)?م(?:ا|َ)?رك/.test(token)) return `heard "${token}", not "مارك"`;
  }
  return null;
}

const browserRuntime: WakeRuntime = {
  initialize: async (config, callbacks, signal) => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser does not support microphone input.");
    let stream: MediaStream | null = null;
    let audioContext: AudioContext | null = null;
    let vad: MicVAD | null = null;
    let spotter: KeywordSpotter | null = null;
    const frameQueue = new SerialFrameQueue<Awaited<ReturnType<KeywordSpotter["processAudio"]>>>();
    let keywordEnabled = true;

    try {
      console.info("Mark initialization: requesting microphone");
      let microphoneTimedOut = false;
      const microphoneRequest = navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, autoGainControl: true, noiseSuppression: true },
      });
      microphoneRequest.then((lateStream) => {
        if (microphoneTimedOut || signal.aborted) lateStream.getTracks().forEach((track) => track.stop());
      }).catch(() => undefined);

      try {
        stream = await untilAborted(within(microphoneRequest, 20_000, "Microphone permission timed out. Allow microphone access, then enable Mark again."), signal);
      } catch (reason) {
        microphoneTimedOut = true;
        throw reason;
      }

      console.info("Mark initialization: loading local KWS assets");
      const [dataResponse, metadataResponse] = await Promise.all([
        fetchRequired(config.modelDataPath, "Sherpa KWS model"),
        fetchRequired(config.modelMetadataPath, "Sherpa KWS metadata"),
      ]);

      const { wake: initialKeywords } = createKeywordsForConfig(config);
      const worker = new Worker(new URL("../workers/fridayKws.worker.ts", import.meta.url), { type: "module" });
      const controller = new AbortController();
      signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });

      const initializeSpotter = createKeywordSpotter({
        model: { data: await dataResponse.arrayBuffer(), metadata: await metadataResponse.json() },
        keywords: initialKeywords,
        maxActivePaths: 6,
        maxPendingAudio: 4,
        signal: controller.signal,
      }, { worker });

      console.info("Mark initialization: starting sherpa-onnx WASM");
      spotter = await within(initializeSpotter, 90_000, "The local Mark keyword engine did not finish starting.").catch((reason) => {
        controller.abort(reason);
        throw reason;
      });

      console.info("Mark initialization: starting local audio stream");
      audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
      if (audioContext.state === "suspended") {
        void audioContext.resume().catch(() => undefined);
        const resumeAudio = () => {
          if (audioContext && audioContext.state === "suspended") {
            void audioContext.resume().catch(() => undefined);
          }
        };
        window.addEventListener("click", resumeAudio, { once: true });
        window.addEventListener("keydown", resumeAudio, { once: true });
      }
      const vadOptions: Partial<RealTimeVADOptions> = {
        model: "v5",
        processorType: "AudioWorklet",
        startOnLoad: false,
        audioContext,
        baseAssetPath: config.vadAssetPath,
        onnxWASMBasePath: "./",
        positiveSpeechThreshold: 0.5,
        negativeSpeechThreshold: 0.35,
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
          const frame = sanitizePcmSamples(new Float32Array(rawFrame));
          callbacks.onAudioFrame(frame, probabilities.isSpeech);
          if (!keywordEnabled) return;
          frameQueue.enqueue(
            frame,
            (samples) => spotter!.processAudio(sanitizePcmSamples(samples), SAMPLE_RATE),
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
      vad = await MicVAD.new(vadOptions);
      signal.throwIfAborted();
      await vad.start();
      console.info("Mark initialization: ready");
    } catch (reason) {
      spotter?.dispose();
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
        await spotter!.setKeywords(keywords, { maxActivePaths: 6 });
      },
      resetKeyword: async () => {
        frameQueue.invalidate();
        await spotter!.reset();
      },
      setKeywordEnabled: (enabled) => {
        frameQueue.invalidate();
        keywordEnabled = enabled;
      },
      dispose: async () => {
        keywordEnabled = false;
        frameQueue.dispose();
        spotter?.dispose();
        await vad?.destroy().catch(() => undefined);
        stream?.getTracks().forEach((track) => track.stop());
        await audioContext?.close().catch(() => undefined);
        vad = null; stream = null; audioContext = null;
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
  // Utterance tracking from VAD probabilities (hysteresis 0.5 / 0.35).
  private hasSpeechProbability = false;
  private speaking = false;
  private silenceSamples = Number.POSITIVE_INFINITY;
  private samplesSinceOnset = Number.POSITIVE_INFINITY;
  private framesSinceOnset = Number.POSITIVE_INFINITY;
  private onsetQualified = false;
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
    const wasSpeaking = this.speaking;
    if (probability >= 0.5) this.speaking = true;
    else if (probability < 0.35) this.speaking = false;
    if (this.speaking && !wasSpeaking) {
      this.onsetQualified = this.silenceSamples >= this.samplesFor(this.config.leadingSilenceMs ?? 300);
      this.samplesSinceOnset = 0;
      this.framesSinceOnset = 0;
    }
    this.silenceSamples = this.speaking ? 0 : this.silenceSamples + samples;
    this.samplesSinceOnset += samples;
    this.framesSinceOnset += 1;
  }

  /** "Mark" is only a wake word at the start of a new utterance, never inside a sentence. */
  private wakeAllowed(): boolean {
    if (this.config.requirePause === false || !this.hasSpeechProbability) return true;
    return this.onsetQualified && this.samplesSinceOnset <= this.samplesFor(this.config.wakeWindowMs ?? 1_600);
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
    if (!this.hasSpeechProbability || !Number.isFinite(this.framesSinceOnset)) {
      const padSamples = this.samplesFor(this.config.preSpeechPadMs);
      const frames: Float32Array[] = [];
      let total = 0;
      for (let index = this.preRollBuffer.length - 1; index >= 0 && total < padSamples; index -= 1) {
        frames.unshift(this.preRollBuffer[index]);
        total += this.preRollBuffer[index].length;
      }
      return frames;
    }
    const padFrames = 4; // ~128 ms of lead-in at 512-sample VAD frames
    const count = Math.min(this.preRollBuffer.length, this.framesSinceOnset + padFrames);
    return this.preRollBuffer.slice(this.preRollBuffer.length - count);
  }

  /** Returns false (and drops the recording) when the transcript proves the wake was a false match. */
  private verifyWakeTranscript(text: string): boolean {
    if (this.wakeVerified || this.state !== "recording_command") return true;
    if (this.runtime.now() - this.recordingStartedAt > (this.config.verifyWakeMs ?? 3_000)) {
      this.wakeVerified = true;
      return true;
    }
    const reason = detectFalseWake(text);
    if (reason) {
      console.info(`[Mark KWS] False wake rejected: ${reason}`);
      void this.abandonRecording(() => this.callbacks.onFalseWake?.(reason));
      return false;
    }
    if (text.trim().split(/\s+/).filter(Boolean).length >= 3) this.wakeVerified = true;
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

