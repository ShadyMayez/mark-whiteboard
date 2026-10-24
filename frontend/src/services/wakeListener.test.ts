import { describe, expect, it, vi } from "vitest";
import { FridayAssistant, type FridayConfig, type FridayRuntime } from "./wakeListener";

const config: FridayConfig = {
  accessKey: "test-key",
  keywordPath: "/friday.ppn",
  modelPath: "/params.pv",
  sensitivity: 0.5,
  vadThreshold: 0.65,
  silenceMs: 1000,
  maxCommandMs: 40_000,
};

function harness() {
  let wake: (() => void) | undefined;
  let probability: ((value: number) => void) | undefined;
  let now = 0;
  const porcupine = { frameLength: 512, sampleRate: 16_000, worker: {} as Worker, release: vi.fn(async () => undefined), terminate: vi.fn() };
  const cobra = { frameLength: 512, sampleRate: 16_000, worker: {} as Worker, release: vi.fn(async () => undefined), terminate: vi.fn() };
  const runtime: FridayRuntime = {
    validateAsset: vi.fn(async () => undefined),
    createPorcupine: vi.fn(async (_config, callback) => { wake = () => callback({ index: 0, label: "friday" }); return porcupine; }),
    createCobra: vi.fn(async (_config, callback) => { probability = callback; return cobra; }),
    configureAudio: vi.fn(),
    subscribe: vi.fn(async () => undefined),
    unsubscribe: vi.fn(async () => undefined),
    now: () => now,
    setTimer: vi.fn(() => 1),
    clearTimer: vi.fn(),
  };
  return { runtime, porcupine, cobra, wake: () => wake?.(), probability: (value: number) => probability?.(value), setNow: (value: number) => { now = value; } };
}

const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

describe("FridayAssistant", () => {
  it("enables once without duplicate subscriptions and fully disables", async () => {
    const test = harness();
    const states: string[] = [];
    const assistant = new FridayAssistant({ onState: (state) => states.push(state), onCommand: vi.fn(), onError: vi.fn() }, config, test.runtime);
    await assistant.enable();
    await assistant.enable();
    expect(test.runtime.createPorcupine).toHaveBeenCalledTimes(1);
    expect(test.runtime.subscribe).toHaveBeenCalledTimes(1);
    expect(states).toEqual(["initializing", "waiting"]);
    await assistant.disable();
    expect(test.runtime.unsubscribe).toHaveBeenCalledTimes(1);
    expect(test.porcupine.release).toHaveBeenCalledTimes(1);
    expect(test.cobra.release).toHaveBeenCalledTimes(1);
    expect(assistant.currentState).toBe("disabled");
  });

  it("hands wake audio to Cobra, endpoints speech, and rearms", async () => {
    const test = harness();
    const states: string[] = [];
    const onCommand = vi.fn(async () => undefined);
    const assistant = new FridayAssistant({ onState: (state) => states.push(state), onCommand, onError: vi.fn() }, config, test.runtime);
    await assistant.enable();
    test.setNow(10); test.wake(); await flush();
    expect(assistant.currentState).toBe("listening_command");
    const captureSubscription = vi.mocked(test.runtime.subscribe).mock.calls[1][0] as Array<{ onmessage?: (event: MessageEvent) => void }>;
    const capture = captureSubscription.find((engine) => engine.onmessage);
    capture?.onmessage?.({ data: { inputFrame: new Int16Array(512) } } as MessageEvent);
    test.setNow(100); test.probability(0.9);
    test.setNow(1200); test.probability(0.1); await flush();
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(assistant.currentState).toBe("transcribing");
    await assistant.rearm();
    expect(assistant.currentState).toBe("waiting");
    expect(states).toContain("wake_detected");
    expect(states).toContain("listening_command");
  });
});
