import { MicVAD, type RealTimeVADOptions } from "@ricky0123/vad-web";
import { createKeywordSpotter, type KeywordEntry, type KeywordSpotter } from "@sherpaw/kws";
import { transitionFriday, type FridayState } from "./fridayState";

const SAMPLE_RATE = 16_000;
const ORT_WASM_MODULE_URL = new URL("../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs", import.meta.url).href;
const ORT_WASM_BINARY_URL = new URL("../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm", import.meta.url).href;

export interface FridayConfig {
  modelDataPath: string;
  modelMetadataPath: string;
  keywordConfigPath: string;
  vadAssetPath: string;
  keywordsScore: number;
  keywordsThreshold: number;
  silenceMs: number;
  preSpeechPadMs: number;
  minSpeechMs: number;
  maxCommandMs: number;
}

export interface FridayCaptureMetrics {
  wakeToListeningMs: number;
  commandAudioMs: number;
  endpointDelayMs: number;
}

export interface FridayAssistantCallbacks {
  onState: (state: FridayState) => void;
  onCommand: (audio: Blob, metrics: FridayCaptureMetrics) => Promise<void>;
  onNoSpeech?: () => void;
  onError: (error: Error) => void;
}

interface FridayVoiceSession {
  resetKeyword: () => Promise<void>;
  setKeywordEnabled: (enabled: boolean) => void;
  dispose: () => Promise<void>;
}

interface FridayRuntimeCallbacks {
  onWake: () => void;
  onSpeechStart: () => void;
  onSpeechEnd: (samples: Float32Array) => void;
  onVadMisfire: () => void;
  onError: (error: Error) => void;
}

export interface FridayRuntime {
  initialize: (config: FridayConfig, callbacks: FridayRuntimeCallbacks, signal: AbortSignal) => Promise<FridayVoiceSession>;
  now: () => number;
  setTimer: (callback: () => void, milliseconds: number) => number;
  clearTimer: (timer: number) => void;
}

interface KeywordAsset {
  label: string;
  tokens: string[];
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

export function fridayConfigFromEnvironment(): FridayConfig {
  return {
    modelDataPath: import.meta.env.VITE_FRIDAY_KWS_DATA_PATH?.trim() || "/wakeword/sherpa/preload.data",
    modelMetadataPath: import.meta.env.VITE_FRIDAY_KWS_METADATA_PATH?.trim() || "/wakeword/sherpa/preload.js.metadata",
    keywordConfigPath: import.meta.env.VITE_FRIDAY_KEYWORD_CONFIG_PATH?.trim() || "/wakeword/friday.json",
    vadAssetPath: import.meta.env.VITE_FRIDAY_VAD_ASSET_PATH?.trim() || "/wakeword/vad/",
    keywordsScore: numeric(import.meta.env.VITE_FRIDAY_KEYWORDS_SCORE, 1),
    keywordsThreshold: numeric(import.meta.env.VITE_FRIDAY_KEYWORDS_THRESHOLD, 0.25),
    silenceMs: numeric(import.meta.env.VITE_FRIDAY_SILENCE_MS, 1_000),
    preSpeechPadMs: numeric(import.meta.env.VITE_FRIDAY_PRE_SPEECH_PAD_MS, 300),
    minSpeechMs: numeric(import.meta.env.VITE_FRIDAY_MIN_SPEECH_MS, 250),
    maxCommandMs: numeric(import.meta.env.VITE_FRIDAY_MAX_COMMAND_MS, 40_000),
  };
}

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
  if (signal.aborted) throw signal.reason ?? new DOMException("Friday initialization was cancelled.", "AbortError");
  return await new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Friday initialization was cancelled.", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
  };
  writeText(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); writeText(8, "WAVE");
  writeText(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  writeText(36, "data"); view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (const value of samples) {
    const sample = Math.max(-1, Math.min(1, value));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

const browserRuntime: FridayRuntime = {
  initialize: async (config, callbacks, signal) => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser does not support microphone input.");
    let stream: MediaStream | null = null;
    let audioContext: AudioContext | null = null;
    let vad: MicVAD | null = null;
    let spotter: KeywordSpotter | null = null;
    const frameQueue = new SerialFrameQueue<Awaited<ReturnType<KeywordSpotter["processAudio"]>>>();
    let keywordEnabled = true;
    let wakePending = false;
    try {
      console.info("Friday initialization: requesting microphone");
      let microphoneTimedOut = false;
      const microphoneRequest = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, autoGainControl: true, noiseSuppression: true } });
      microphoneRequest.then((lateStream) => { if (microphoneTimedOut || signal.aborted) lateStream.getTracks().forEach((track) => track.stop()); }).catch(() => undefined);
      try {
        stream = await untilAborted(within(microphoneRequest, 20_000, "Microphone permission timed out. Allow microphone access, then enable Friday again."), signal);
      } catch (reason) {
        microphoneTimedOut = true;
        throw reason;
      }

      console.info("Friday initialization: loading local KWS assets");
      const [dataResponse, metadataResponse, keywordResponse] = await Promise.all([
        fetchRequired(config.modelDataPath, "Sherpa KWS model"),
        fetchRequired(config.modelMetadataPath, "Sherpa KWS metadata"),
        fetchRequired(config.keywordConfigPath, "Friday keyword configuration"),
      ]);
      const keywordAsset = await keywordResponse.json() as KeywordAsset;
      if (!keywordAsset.label || !Array.isArray(keywordAsset.tokens) || keywordAsset.tokens.length === 0) {
        throw new Error("Friday keyword configuration is invalid.");
      }
      const keyword: KeywordEntry = {
        label: keywordAsset.label,
        score: config.keywordsScore,
        threshold: config.keywordsThreshold,
        matches: [{ tokens: keywordAsset.tokens }],
      };
      const worker = new Worker(new URL("../workers/fridayKws.worker.ts", import.meta.url), { type: "module" });
      const controller = new AbortController();
      signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
      const initializeSpotter = createKeywordSpotter({
        model: { data: await dataResponse.arrayBuffer(), metadata: await metadataResponse.json() },
        keywords: [keyword],
        maxActivePaths: 4,
        maxPendingAudio: 2,
        signal: controller.signal,
      }, { worker });
      console.info("Friday initialization: starting sherpa-onnx WASM");
      spotter = await within(initializeSpotter, 90_000, "The local Friday keyword engine did not finish starting.").catch((reason) => {
        controller.abort(reason);
        throw reason;
      });

      console.info("Friday initialization: starting local VAD");
      audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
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
        onSpeechStart: callbacks.onSpeechStart,
        onSpeechEnd: callbacks.onSpeechEnd,
        onVADMisfire: callbacks.onVadMisfire,
        onFrameProcessed: (_probabilities, frame) => {
          if (!keywordEnabled || wakePending) return;
          frameQueue.enqueue(
            frame,
            (samples) => spotter!.processAudio(samples, SAMPLE_RATE),
            (detections) => {
            if (detections.some((detection) => detection.label.toLowerCase() === keywordAsset.label.toLowerCase())) {
              wakePending = true;
              keywordEnabled = false;
              frameQueue.invalidate();
              callbacks.onWake();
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
      console.info("Friday initialization: ready");
    } catch (reason) {
      spotter?.dispose();
      await vad?.destroy().catch(() => undefined);
      stream?.getTracks().forEach((track) => track.stop());
      await audioContext?.close().catch(() => undefined);
      if (reason instanceof DOMException && reason.name === "NotAllowedError") {
        throw new Error("Microphone access was denied. Allow it for this page, then reset Friday.");
      }
      if (reason instanceof DOMException && reason.name === "NotFoundError") {
        throw new Error("No microphone was found. Connect one, then reset Friday.");
      }
      throw reason;
    }

    return {
      resetKeyword: async () => { frameQueue.invalidate(); await spotter!.reset(); wakePending = false; },
      setKeywordEnabled: (enabled) => { frameQueue.invalidate(); keywordEnabled = enabled; if (!enabled) wakePending = true; },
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

export class FridayAssistant {
  private session: FridayVoiceSession | null = null;
  private state: FridayState = "disabled";
  private enabled = false;
  private captureEnding = false;
  private discardWakeSegment = false;
  private wakeDetectedAt = 0;
  private listeningStartedAt = 0;
  private maxTimer: number | null = null;
  private initializeController: AbortController | null = null;

  constructor(
    private readonly callbacks: FridayAssistantCallbacks,
    private readonly config: FridayConfig = fridayConfigFromEnvironment(),
    private readonly runtime: FridayRuntime = browserRuntime,
  ) {}

  get currentState(): FridayState { return this.state; }
  private setState(next: FridayState) { this.state = transitionFriday(this.state, next); this.callbacks.onState(next); }

  async enable(): Promise<void> {
    if (this.enabled || this.state === "initializing") return;
    this.setState("initializing");
    const controller = new AbortController();
    this.initializeController = controller;
    try {
      this.session = await this.runtime.initialize(this.config, {
        onWake: () => { void this.handleWake(); },
        onSpeechStart: () => undefined,
        onSpeechEnd: (samples) => { void this.handleSpeechEnd(samples); },
        onVadMisfire: () => undefined,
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
    this.initializeController?.abort(new DOMException("Friday initialization was cancelled.", "AbortError"));
    this.initializeController = null;
    this.enabled = false;
    this.captureEnding = false;
    this.discardWakeSegment = false;
    this.clearMaxTimer();
    const session = this.session;
    this.session = null;
    await session?.dispose().catch(() => undefined);
    this.setState("disabled");
  }

  async rearm(): Promise<void> {
    if (!this.enabled || !this.session || this.state === "waiting") return;
    try {
      await this.session.resetKeyword();
      this.session.setKeywordEnabled(true);
      this.discardWakeSegment = false;
      this.captureEnding = false;
      this.clearMaxTimer();
      this.setState("waiting");
    } catch (reason) { this.fail(reason); }
  }

  private async handleWake(): Promise<void> {
    if (!this.enabled || !this.session || this.state !== "waiting") return;
    this.session.setKeywordEnabled(false);
    this.wakeDetectedAt = this.runtime.now();
    this.discardWakeSegment = true;
    this.setState("wake_detected");
    this.listeningStartedAt = this.runtime.now();
    this.setState("listening_command");
    this.maxTimer = this.runtime.setTimer(() => { void this.finishWithoutSpeech(); }, this.config.maxCommandMs);
  }

  private async handleSpeechEnd(samples: Float32Array): Promise<void> {
    if (!this.enabled || this.state !== "listening_command" || this.captureEnding) return;
    if (this.discardWakeSegment) {
      this.discardWakeSegment = false;
      return;
    }
    this.captureEnding = true;
    this.clearMaxTimer();
    try {
      const audio = encodeWav(samples, SAMPLE_RATE);
      this.setState("transcribing");
      await this.callbacks.onCommand(audio, {
        wakeToListeningMs: this.listeningStartedAt - this.wakeDetectedAt,
        commandAudioMs: samples.length / SAMPLE_RATE * 1_000,
        endpointDelayMs: this.config.silenceMs,
      });
    } catch (reason) { this.fail(reason); } finally { this.captureEnding = false; }
  }

  private async finishWithoutSpeech(): Promise<void> {
    if (!this.enabled || this.state !== "listening_command" || this.captureEnding) return;
    this.callbacks.onNoSpeech?.();
    await this.rearm();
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
    this.setState("error");
    this.callbacks.onError(error);
    const session = this.session;
    this.session = null;
    void session?.dispose().catch(() => undefined);
  }
}
