import { describe, expect, it, vi } from "vitest";
import { FridayAssistant, SerialFrameQueue, type FridayCaptureMetrics, type FridayConfig, type FridayRuntime } from "./wakeListener";

const config: FridayConfig = {
  modelDataPath: "/wakeword/sherpa/preload.data",
  modelMetadataPath: "/wakeword/sherpa/preload.js.metadata",
  keywordConfigPath: "/wakeword/friday.json",
  vadAssetPath: "/wakeword/vad/",
  keywordsScore: 1,
  keywordsThreshold: 0.25,
  silenceMs: 1_000,
  preSpeechPadMs: 300,
  minSpeechMs: 250,
  maxCommandMs: 40_000,
};

function harness() {
  let callbacks: Parameters<FridayRuntime["initialize"]>[1] | undefined;
  let now = 0;
  let timerCallback: (() => void) | undefined;
  const session = {
    resetKeyword: vi.fn(async () => undefined),
    setKeywordEnabled: vi.fn(),
    dispose: vi.fn(async () => undefined),
  };
  const runtime: FridayRuntime = {
    initialize: vi.fn(async (_config, nextCallbacks) => { callbacks = nextCallbacks; return session; }),
    now: () => now,
    setTimer: vi.fn((callback) => { timerCallback = callback; return 1; }),
    clearTimer: vi.fn(),
  };
  return {
    runtime,
    session,
    wake: () => callbacks?.onWake(),
    speechEnd: (samples = new Float32Array(16_000)) => callbacks?.onSpeechEnd(samples),
    fail: (error = new Error("test failure")) => callbacks?.onError(error),
    timeout: () => timerCallback?.(),
    setNow: (value: number) => { now = value; },
  };
}

const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

describe("FridayAssistant", () => {
  it("enables once without duplicate sessions and fully disables", async () => {
    const test = harness();
    const states: string[] = [];
    const assistant = new FridayAssistant({ onState: (state) => states.push(state), onCommand: vi.fn(), onError: vi.fn() }, config, test.runtime);
    await assistant.enable();
    await assistant.enable();
    expect(test.runtime.initialize).toHaveBeenCalledTimes(1);
    expect(states).toEqual(["initializing", "waiting"]);
    await assistant.disable();
    expect(test.session.dispose).toHaveBeenCalledTimes(1);
    expect(assistant.currentState).toBe("disabled");
  });

  it("discards the Friday segment, captures the next speech segment, and rearms", async () => {
    const test = harness();
    const states: string[] = [];
    const onCommand = vi.fn(async (_audio: Blob, _metrics: FridayCaptureMetrics) => undefined);
    const assistant = new FridayAssistant({ onState: (state) => states.push(state), onCommand, onError: vi.fn() }, config, test.runtime);
    await assistant.enable();
    test.setNow(10); test.wake(); await flush();
    expect(assistant.currentState).toBe("listening_command");
    test.speechEnd(new Float32Array(8_000)); await flush();
    expect(onCommand).not.toHaveBeenCalled();
    test.speechEnd(new Float32Array(32_000)); await flush();
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand.mock.calls[0][1].commandAudioMs).toBe(2_000);
    expect(assistant.currentState).toBe("transcribing");
    await assistant.rearm();
    expect(test.session.resetKeyword).toHaveBeenCalledTimes(1);
    expect(test.session.setKeywordEnabled).toHaveBeenLastCalledWith(true);
    expect(assistant.currentState).toBe("waiting");
    expect(states).toContain("wake_detected");
  });

  it("returns to waiting when no command speech arrives", async () => {
    const test = harness();
    const onNoSpeech = vi.fn();
    const assistant = new FridayAssistant({ onState: vi.fn(), onCommand: vi.fn(), onNoSpeech, onError: vi.fn() }, config, test.runtime);
    await assistant.enable(); test.wake(); await flush(); test.timeout(); await flush();
    expect(onNoSpeech).toHaveBeenCalledTimes(1);
    expect(assistant.currentState).toBe("waiting");
  });

  it("cleans up after a runtime error", async () => {
    const test = harness();
    const onError = vi.fn();
    const assistant = new FridayAssistant({ onState: vi.fn(), onCommand: vi.fn(), onError }, config, test.runtime);
    await assistant.enable(); test.fail(); await flush();
    expect(assistant.currentState).toBe("error");
    expect(onError).toHaveBeenCalledTimes(1);
    expect(test.session.dispose).toHaveBeenCalledTimes(1);
  });

  it("can enable and disable repeatedly without retaining sessions", async () => {
    const test = harness();
    const assistant = new FridayAssistant({ onState: vi.fn(), onCommand: vi.fn(), onError: vi.fn() }, config, test.runtime);
    for (let index = 0; index < 3; index += 1) { await assistant.enable(); await assistant.disable(); }
    expect(test.runtime.initialize).toHaveBeenCalledTimes(3);
    expect(test.session.dispose).toHaveBeenCalledTimes(3);
  });

  it("can cancel while microphone initialization is pending", async () => {
    let release: (() => void) | undefined;
    const session = { resetKeyword: vi.fn(async () => undefined), setKeywordEnabled: vi.fn(), dispose: vi.fn(async () => undefined) };
    const runtime: FridayRuntime = {
      initialize: vi.fn(async (_config, _callbacks, signal) => {
        await new Promise<void>((resolve, reject) => {
          release = resolve;
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
        return session;
      }),
      now: () => 0,
      setTimer: vi.fn(() => 1),
      clearTimer: vi.fn(),
    };
    const onError = vi.fn();
    const assistant = new FridayAssistant({ onState: vi.fn(), onCommand: vi.fn(), onError }, config, runtime);
    const enabling = assistant.enable();
    await flush();
    await assistant.disable();
    release?.();
    await enabling;
    expect(assistant.currentState).toBe("disabled");
    expect(onError).not.toHaveBeenCalled();
    expect(session.dispose).not.toHaveBeenCalled();
  });
});

describe("SerialFrameQueue", () => {
  it("feeds KWS one frame at a time", async () => {
    const queue = new SerialFrameQueue<number>();
    let releaseFirst: (() => void) | undefined;
    const process = vi.fn(async (samples: Float32Array) => {
      if (samples[0] === 1) await new Promise<void>((resolve) => { releaseFirst = resolve; });
      return samples[0] ?? 0;
    });
    const results: number[] = [];
    queue.enqueue(new Float32Array([1]), process, (value) => results.push(value), vi.fn());
    queue.enqueue(new Float32Array([2]), process, (value) => results.push(value), vi.fn());
    await flush();
    expect(process).toHaveBeenCalledTimes(1);
    releaseFirst?.();
    await queue.whenIdle();
    expect(process).toHaveBeenCalledTimes(2);
    expect(results).toEqual([1, 2]);
  });

  it("drops queued and late frame work after wake invalidation", async () => {
    const queue = new SerialFrameQueue<number>();
    let rejectFrame: ((reason: Error) => void) | undefined;
    const onResult = vi.fn();
    const onError = vi.fn();
    queue.enqueue(new Float32Array([1]), async () => await new Promise<number>((_resolve, reject) => { rejectFrame = reject; }), onResult, onError);
    queue.enqueue(new Float32Array([2]), async () => 2, onResult, onError);
    await flush();
    queue.invalidate();
    rejectFrame?.(new Error("Keyword spotter has been disposed"));
    await queue.whenIdle();
    expect(onResult).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });
});
