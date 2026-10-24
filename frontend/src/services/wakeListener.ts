import { CobraWorker } from "@picovoice/cobra-web";
import { PorcupineWorker, type PorcupineDetection } from "@picovoice/porcupine-web";
import { WebVoiceProcessor } from "@picovoice/web-voice-processor";
import { SpeechEndpoint, transitionFriday, type FridayState } from "./fridayState";

const DEFAULT_SAMPLE_RATE = 16_000;

interface VoiceEngine {
  frameLength?: number;
  sampleRate?: number;
  worker?: Worker;
  onmessage?: (event: MessageEvent) => void;
  release?: () => Promise<void>;
  terminate?: () => void;
}

export interface FridayConfig {
  accessKey: string;
  keywordPath: string;
  modelPath: string;
  sensitivity: number;
  vadThreshold: number;
  silenceMs: number;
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

export interface FridayRuntime {
  validateAsset: (path: string, description: string) => Promise<void>;
  createPorcupine: (config: FridayConfig, onWake: (detection: PorcupineDetection) => void, onError: (error: Error) => void) => Promise<VoiceEngine>;
  createCobra: (config: FridayConfig, onProbability: (probability: number) => void, onError: (error: Error) => void) => Promise<VoiceEngine>;
  configureAudio: (frameLength: number, sampleRate: number) => void;
  subscribe: (engines: VoiceEngine | VoiceEngine[]) => Promise<void>;
  unsubscribe: (engines: VoiceEngine | VoiceEngine[]) => Promise<void>;
  now: () => number;
  setTimer: (callback: () => void, milliseconds: number) => number;
  clearTimer: (timer: number) => void;
}

export function fridayConfigFromEnvironment(): FridayConfig {
  const numeric = (value: string | undefined, fallback: number) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  return {
    accessKey: import.meta.env.VITE_PICOVOICE_ACCESS_KEY?.trim() ?? "",
    keywordPath: import.meta.env.VITE_FRIDAY_KEYWORD_PATH?.trim() || "/wakeword/friday.ppn",
    modelPath: import.meta.env.VITE_PORCUPINE_MODEL_PATH?.trim() || "/wakeword/porcupine_params.pv",
    sensitivity: numeric(import.meta.env.VITE_FRIDAY_SENSITIVITY, 0.5),
    vadThreshold: numeric(import.meta.env.VITE_FRIDAY_VAD_THRESHOLD, 0.65),
    silenceMs: numeric(import.meta.env.VITE_FRIDAY_SILENCE_MS, 1000),
    maxCommandMs: numeric(import.meta.env.VITE_FRIDAY_MAX_COMMAND_MS, 40_000),
  };
}

const browserRuntime: FridayRuntime = {
  validateAsset: async (path, description) => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`${description} is missing at ${path}. See frontend/public/wakeword/README.md.`);
  },
  createPorcupine: (config, onWake, onError) => PorcupineWorker.create(
    config.accessKey,
    { publicPath: config.keywordPath, label: "friday", sensitivity: config.sensitivity },
    onWake,
    { publicPath: config.modelPath },
    { processErrorCallback: onError },
  ),
  createCobra: (config, onProbability, onError) => CobraWorker.create(config.accessKey, onProbability, { processErrorCallback: onError }),
  configureAudio: (frameLength, sampleRate) => WebVoiceProcessor.setOptions({ frameLength, outputSampleRate: sampleRate }),
  subscribe: (engines) => WebVoiceProcessor.subscribe(engines as any),
  unsubscribe: (engines) => WebVoiceProcessor.unsubscribe(engines as any),
  now: () => performance.now(),
  setTimer: (callback, milliseconds) => window.setTimeout(callback, milliseconds),
  clearTimer: (timer) => window.clearTimeout(timer),
};

function encodeWav(frames: readonly Int16Array[], sampleRate: number): Blob {
  const sampleCount = frames.reduce((total, frame) => total + frame.length, 0);
  const buffer = new ArrayBuffer(44 + sampleCount * 2);
  const view = new DataView(buffer);
  const writeText = (offset: number, value: string) => { for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index)); };
  writeText(0, "RIFF"); view.setUint32(4, 36 + sampleCount * 2, true); writeText(8, "WAVE");
  writeText(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  writeText(36, "data"); view.setUint32(40, sampleCount * 2, true);
  let offset = 44;
  for (const frame of frames) for (const sample of frame) { view.setInt16(offset, sample, true); offset += 2; }
  return new Blob([buffer], { type: "audio/wav" });
}

export class FridayAssistant {
  private porcupine: VoiceEngine | null = null;
  private cobra: VoiceEngine | null = null;
  private state: FridayState = "disabled";
  private enabled = false;
  private handoffPending = false;
  private captureEnding = false;
  private frames: Int16Array[] = [];
  private captureStartedAt = 0;
  private wakeDetectedAt = 0;
  private wakeToListeningMs = 0;
  private maxTimer: number | null = null;
  private endpoint: SpeechEndpoint;
  private readonly keeper: VoiceEngine = { onmessage: () => undefined };
  private readonly capture: VoiceEngine = { onmessage: (event) => {
    const frame = event.data?.inputFrame;
    if (this.state === "listening_command" && frame instanceof Int16Array) this.frames.push(new Int16Array(frame));
  } };

  constructor(private readonly callbacks: FridayAssistantCallbacks, private readonly config: FridayConfig = fridayConfigFromEnvironment(), private readonly runtime: FridayRuntime = browserRuntime) {
    this.endpoint = new SpeechEndpoint(config.vadThreshold, config.silenceMs);
  }

  get currentState(): FridayState { return this.state; }
  private setState(next: FridayState) { this.state = transitionFriday(this.state, next); this.callbacks.onState(next); }

  async enable(): Promise<void> {
    if (this.enabled || this.state === "initializing") return;
    if (!this.config.accessKey) { const error = new Error("Friday needs VITE_PICOVOICE_ACCESS_KEY in frontend/.env.local."); this.setState("error"); this.callbacks.onError(error); return; }
    this.setState("initializing");
    try {
      await Promise.all([this.runtime.validateAsset(this.config.keywordPath, "Friday Porcupine keyword model"), this.runtime.validateAsset(this.config.modelPath, "Porcupine parameter model")]);
      this.porcupine = await this.runtime.createPorcupine(this.config, () => { void this.handleWake(); }, (error) => this.fail(error));
      this.cobra = await this.runtime.createCobra(this.config, (probability) => this.handleProbability(probability), (error) => this.fail(error));
      const frameLength = this.porcupine.frameLength ?? 512;
      const sampleRate = this.porcupine.sampleRate ?? DEFAULT_SAMPLE_RATE;
      if ((this.cobra.frameLength ?? frameLength) !== frameLength || (this.cobra.sampleRate ?? sampleRate) !== sampleRate) throw new Error("Porcupine and Cobra require incompatible audio formats.");
      this.runtime.configureAudio(frameLength, sampleRate);
      await this.runtime.subscribe([this.keeper, this.porcupine]);
      this.enabled = true; this.setState("waiting");
    } catch (reason) { this.fail(reason); }
  }

  async disable(): Promise<void> {
    this.enabled = false; this.handoffPending = false; this.captureEnding = false; this.clearMaxTimer();
    const engines = [this.porcupine, this.cobra, this.capture, this.keeper].filter(Boolean) as VoiceEngine[];
    try { if (engines.length) await this.runtime.unsubscribe(engines); } catch { /* best-effort cleanup */ }
    await this.releaseEngines(); this.frames = []; this.setState("disabled");
  }

  async rearm(): Promise<void> {
    if (!this.enabled || !this.porcupine || this.state === "waiting") return;
    try { await this.runtime.subscribe(this.porcupine); this.setState("waiting"); } catch (reason) { this.fail(reason); }
  }

  private async handleWake(): Promise<void> {
    if (!this.enabled || this.state !== "waiting" || this.handoffPending || !this.porcupine || !this.cobra) return;
    this.handoffPending = true; this.wakeDetectedAt = this.runtime.now(); this.setState("wake_detected");
    try {
      this.frames = []; this.endpoint = new SpeechEndpoint(this.config.vadThreshold, this.config.silenceMs);
      await this.runtime.subscribe([this.capture, this.cobra]);
      await this.runtime.unsubscribe(this.porcupine);
      if (!this.enabled) return;
      this.captureStartedAt = this.runtime.now(); this.wakeToListeningMs = this.captureStartedAt - this.wakeDetectedAt;
      this.setState("listening_command");
      this.maxTimer = this.runtime.setTimer(() => { void this.finishCapture(0, this.endpoint.hasSpeech); }, this.config.maxCommandMs);
    } catch (reason) { this.fail(reason); } finally { this.handoffPending = false; }
  }

  private handleProbability(probability: number): void {
    if (this.state !== "listening_command" || this.captureEnding) return;
    const result = this.endpoint.observe(probability, this.runtime.now());
    if (result.ended) void this.finishCapture(result.endpointDelayMs, true);
  }

  private async finishCapture(endpointDelayMs: number, speechDetected: boolean): Promise<void> {
    if (this.captureEnding || this.state !== "listening_command" || !this.cobra) return;
    this.captureEnding = true; this.clearMaxTimer();
    try {
      await this.runtime.unsubscribe([this.capture, this.cobra]);
      const commandAudioMs = this.runtime.now() - this.captureStartedAt;
      if (this.frames.length === 0 || !speechDetected) { this.frames = []; this.callbacks.onNoSpeech?.(); await this.rearm(); return; }
      const audio = encodeWav(this.frames, this.porcupine?.sampleRate ?? DEFAULT_SAMPLE_RATE);
      this.frames = []; this.setState("transcribing");
      await this.callbacks.onCommand(audio, { wakeToListeningMs: this.wakeToListeningMs, commandAudioMs, endpointDelayMs });
    } catch (reason) { this.fail(reason); } finally { this.captureEnding = false; }
  }

  private clearMaxTimer() { if (this.maxTimer !== null) this.runtime.clearTimer(this.maxTimer); this.maxTimer = null; }
  private async releaseEngines() { for (const engine of [this.porcupine, this.cobra]) { if (!engine) continue; try { await engine.release?.(); } catch { /* worker may already be unavailable */ } engine.terminate?.(); } this.porcupine = null; this.cobra = null; }
  private fail(reason: unknown) {
    const error = reason instanceof Error ? reason : new Error(String(reason));
    this.enabled = false; this.clearMaxTimer(); this.setState("error"); this.callbacks.onError(error);
    const engines = [this.porcupine, this.cobra, this.capture, this.keeper].filter(Boolean) as VoiceEngine[];
    void this.runtime.unsubscribe(engines).catch(() => undefined).finally(() => { void this.releaseEngines(); });
  }
}
