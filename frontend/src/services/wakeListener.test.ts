import { describe, expect, it, vi } from "vitest";
import {
  MarkAssistant,
  FridayAssistant,
  SerialFrameQueue,
  cleanMarkTranscript,
  cleanFridayTranscript,
  sanitizePcmSamples,
  type WakeCaptureMetrics,
  type WakeConfig,
  type WakeRuntime,
  type WakeVoiceSession,
} from "./wakeListener";

const config: WakeConfig = {
  modelDataPath: "/wakeword/sherpa/preload.data",
  modelMetadataPath: "/wakeword/sherpa/preload.js.metadata",
  keywordConfigPath: "/wakeword/mark.json",
  vadAssetPath: "/wakeword/vad/",
  keywordsScore: 3.0,
  keywordsThreshold: 0.10,
  stopScore: 1.5,
  stopThreshold: 0.25,
  silenceMs: 1_000,
  preSpeechPadMs: 300,
  minSpeechMs: 250,
  maxCommandMs: 45_000,
};

function harness() {
  let callbacks: Parameters<WakeRuntime["initialize"]>[1] | undefined;
  let now = 1000;
  let timerCallback: (() => void) | undefined;
  const session: WakeVoiceSession = {
    setKeywords: vi.fn(async () => undefined),
    resetKeyword: vi.fn(async () => undefined),
    setKeywordEnabled: vi.fn(),
    dispose: vi.fn(async () => undefined),
  };
  const runtime: WakeRuntime = {
    initialize: vi.fn(async (_config, nextCallbacks) => {
      callbacks = nextCallbacks;
      return session;
    }),
    now: () => now,
    setTimer: vi.fn((callback) => {
      timerCallback = callback;
      return 1;
    }),
    clearTimer: vi.fn(),
  };
  return {
    runtime,
    session,
    detect: (label: string) => {
      now += 600;
      callbacks?.onDetection(label);
    },
    audioFrame: (frame: Float32Array) => callbacks?.onAudioFrame(frame),
    fail: (error = new Error("test failure")) => callbacks?.onError(error),
    timeout: () => timerCallback?.(),
    setNow: (value: number) => { now = value; },
  };
}

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe("MarkAssistant", () => {
  it("enables once without duplicate sessions and fully disables", async () => {
    const test = harness();
    const states: string[] = [];
    const assistant = new MarkAssistant(
      { onState: (state) => states.push(state), onCommand: vi.fn(), onError: vi.fn() },
      config,
      test.runtime,
    );
    await assistant.enable();
    await assistant.enable();
    expect(test.runtime.initialize).toHaveBeenCalledTimes(1);
    expect(states).toEqual(["initializing", "waiting"]);
    await assistant.disable();
    expect(test.session.dispose).toHaveBeenCalledTimes(1);
    expect(assistant.currentState).toBe("disabled");
  });

  it("transitions waiting + Mark -> recording_command and switches keywords to stop set", async () => {
    const test = harness();
    const states: string[] = [];
    const assistant = new MarkAssistant(
      { onState: (state) => states.push(state), onCommand: vi.fn(), onError: vi.fn() },
      config,
      test.runtime,
    );
    await assistant.enable();
    expect(assistant.currentState).toBe("waiting");

    test.detect("Mark");
    await flush();

    expect(assistant.currentState).toBe("recording_command");
    expect(states).toContain("recording_command");
    expect(test.session.setKeywords).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ label: "Mark stop" }),
        expect.objectContaining({ label: "Mark end" }),
      ]),
    );
  });

  it("plain Mark while recording remains in recording_command", async () => {
    const test = harness();
    const states: string[] = [];
    const onCommand = vi.fn();
    const assistant = new MarkAssistant(
      { onState: (state) => states.push(state), onCommand, onError: vi.fn() },
      config,
      test.runtime,
    );
    await assistant.enable();
    test.detect("Mark");
    await flush();
    expect(assistant.currentState).toBe("recording_command");

    // Plain Mark during recording must NOT restart or stop
    test.detect("Mark");
    await flush();
    expect(assistant.currentState).toBe("recording_command");
    expect(onCommand).not.toHaveBeenCalled();
  });

  it("buffers audio frames between Mark and Mark stop, and sends complete audio once", async () => {
    const test = harness();
    const onCommand = vi.fn(async (_audio: Blob, _metrics: WakeCaptureMetrics) => undefined);
    const assistant = new MarkAssistant(
      { onState: vi.fn(), onCommand, onError: vi.fn() },
      config,
      test.runtime,
    );
    await assistant.enable();

    // In waiting state, audio only fills rolling pre-roll
    const preRollFrame = new Float32Array(1600).fill(0.1);
    test.audioFrame(preRollFrame);

    // Detect Mark
    test.setNow(100);
    test.detect("Mark");
    await flush();
    expect(assistant.currentState).toBe("recording_command");
    expect(onCommand).not.toHaveBeenCalled();

    // Command audio frames
    const cmd1 = new Float32Array(16_000).fill(0.2); // 1s
    const cmd2 = new Float32Array(16_000).fill(0.3); // 1s
    const cmd3 = new Float32Array(16_000).fill(0.4); // 1s
    test.audioFrame(cmd1);
    test.audioFrame(cmd2);
    test.audioFrame(cmd3);

    // Stop phrase detected
    test.setNow(3100);
    test.detect("Mark stop");
    await flush();

    expect(assistant.currentState).toBe("transcribing");
    expect(onCommand).toHaveBeenCalledTimes(1);
    const audioBlob = onCommand.mock.calls[0][0] as Blob;
    expect(audioBlob).toBeInstanceOf(Blob);
    expect(audioBlob.type).toBe("audio/wav");
    expect(audioBlob.size).toBeGreaterThan(44);

    const metrics = onCommand.mock.calls[0][1] as WakeCaptureMetrics;
    expect(metrics.commandAudioMs).toBeGreaterThan(1000);
  });

  it("transitions recording_command + Mark end -> transcribing", async () => {
    const test = harness();
    const onCommand = vi.fn(async () => undefined);
    const assistant = new MarkAssistant(
      { onState: vi.fn(), onCommand, onError: vi.fn() },
      config,
      test.runtime,
    );
    await assistant.enable();
    test.detect("Mark");
    await flush();

    test.audioFrame(new Float32Array(16_000).fill(0.2));
    test.detect("Mark end");
    await flush();

    expect(assistant.currentState).toBe("transcribing");
    expect(onCommand).toHaveBeenCalledTimes(1);
  });

  it("discards recording and returns to waiting on Mark cancel without calling onCommand", async () => {
    const test = harness();
    const onCommand = vi.fn();
    const onCancel = vi.fn();
    const assistant = new MarkAssistant(
      { onState: vi.fn(), onCommand, onCancel, onError: vi.fn() },
      config,
      test.runtime,
    );
    await assistant.enable();
    test.detect("Mark");
    await flush();

    test.audioFrame(new Float32Array(16_000).fill(0.5));
    test.detect("Mark cancel");
    await flush();

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommand).not.toHaveBeenCalled();
    expect(assistant.currentState).toBe("waiting");
    // Keywords restored to wake
    expect(test.session.setKeywords).toHaveBeenLastCalledWith(
      expect.arrayContaining([expect.objectContaining({ label: "Mark" })]),
    );
  });

  it("pauses / natural silence do NOT stop recording", async () => {
    const test = harness();
    const onCommand = vi.fn();
    const assistant = new MarkAssistant(
      { onState: vi.fn(), onCommand, onError: vi.fn() },
      config,
      test.runtime,
    );
    await assistant.enable();
    test.detect("Mark");
    await flush();

    // User speaks, then 2 seconds of silence, then speaks again
    test.audioFrame(new Float32Array(16_000).fill(0.2));
    test.audioFrame(new Float32Array(32_000).fill(0)); // 2s pause
    test.audioFrame(new Float32Array(16_000).fill(0.3));

    // Still recording!
    expect(assistant.currentState).toBe("recording_command");
    expect(onCommand).not.toHaveBeenCalled();

    test.detect("Mark stop");
    await flush();
    expect(assistant.currentState).toBe("transcribing");
    expect(onCommand).toHaveBeenCalledTimes(1);
  });

  it("maximum duration safety timeout stops recording safely", async () => {
    const test = harness();
    const onCommand = vi.fn();
    const onMaxTimeout = vi.fn();
    const assistant = new MarkAssistant(
      { onState: vi.fn(), onCommand, onMaxTimeout, onError: vi.fn() },
      config,
      test.runtime,
    );
    await assistant.enable();
    test.detect("Mark");
    await flush();

    test.audioFrame(new Float32Array(32_000).fill(0.2));
    test.timeout();
    await flush();

    expect(onMaxTimeout).toHaveBeenCalledTimes(1);
    expect(assistant.currentState).toBe("transcribing");
    expect(onCommand).toHaveBeenCalledTimes(1);
  });

  it("cleans up after a runtime error and can recover", async () => {
    const test = harness();
    const onError = vi.fn();
    const assistant = new MarkAssistant(
      { onState: vi.fn(), onCommand: vi.fn(), onError },
      config,
      test.runtime,
    );
    await assistant.enable();
    test.fail(new Error("mic error"));
    await flush();

    expect(assistant.currentState).toBe("error");
    expect(onError).toHaveBeenCalledTimes(1);
    expect(test.session.dispose).toHaveBeenCalledTimes(1);
  });

  it("rearm returns to waiting and restores wake keywords", async () => {
    const test = harness();
    const onCommand = vi.fn(async () => undefined);
    const assistant = new MarkAssistant(
      { onState: vi.fn(), onCommand, onError: vi.fn() },
      config,
      test.runtime,
    );
    await assistant.enable();
    test.detect("Mark");
    await flush();
    test.audioFrame(new Float32Array(16_000));
    test.detect("Mark stop");
    await flush();

    expect(assistant.currentState).toBe("transcribing");

    await assistant.rearm();
    expect(assistant.currentState).toBe("waiting");
    expect(test.session.resetKeyword).toHaveBeenCalled();
    expect(test.session.setKeywords).toHaveBeenLastCalledWith(
      expect.arrayContaining([expect.objectContaining({ label: "Mark" })]),
    );
  });

  it("FridayAssistant alias behaves identically to MarkAssistant", () => {
    expect(FridayAssistant).toBe(MarkAssistant);
  });
});

describe("cleanMarkTranscript", () => {
  it("removes leading Mark and trailing Mark stop", () => {
    expect(
      cleanMarkTranscript("Mark اعمل flow جديد اسمه User Onboarding Mark stop"),
    ).toBe("اعمل flow جديد اسمه User Onboarding");
  });

  it("removes trailing Mark end", () => {
    expect(
      cleanMarkTranscript("اعمل flow جديد اسمه User Onboarding Mark end"),
    ).toBe("اعمل flow جديد اسمه User Onboarding");
  });

  it("removes Arabic stop phrases", () => {
    expect(
      cleanMarkTranscript("اعمل flow جديد اسمه User Onboarding مارك ستوب"),
    ).toBe("اعمل flow جديد اسمه User Onboarding");
    expect(
      cleanMarkTranscript("اعمل flow جديد اسمه User Onboarding مارك اند"),
    ).toBe("اعمل flow جديد اسمه User Onboarding");
  });

  it("preserves command content with no control markers", () => {
    expect(
      cleanMarkTranscript("اعمل flow جديد اسمه Support Ticket"),
    ).toBe("اعمل flow جديد اسمه Support Ticket");
  });

  it("returns empty string when transcript is only control words", () => {
    expect(cleanMarkTranscript("Mark stop")).toBe("");
    expect(cleanMarkTranscript("Mark end")).toBe("");
    expect(cleanMarkTranscript("End Mark end")).toBe("");
    expect(cleanMarkTranscript("Mark cancel")).toBe("");
    expect(cleanMarkTranscript("مارك ستوب")).toBe("");
  });

  it("cleanFridayTranscript is an alias for cleanMarkTranscript", () => {
    expect(cleanFridayTranscript("Mark اعمل flow جديد Mark stop")).toBe("اعمل flow جديد");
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

  it("drops queued and late frame work after invalidation", async () => {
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

describe("sanitizePcmSamples", () => {
  it("clamps values outside [-1, 1] to -1 or 1", () => {
    const raw = new Float32Array([1.5, -2.4, 0.5, -0.75, 1.0001, -1.0001]);
    const clamped = sanitizePcmSamples(raw);
    expect(Array.from(clamped)).toEqual([1, -1, 0.5, -0.75, 1, -1]);
  });

  it("replaces non-finite values (NaN, Infinity, -Infinity) with 0", () => {
    const raw = new Float32Array([NaN, Infinity, -Infinity, 0.25]);
    const clamped = sanitizePcmSamples(raw);
    expect(Array.from(clamped)).toEqual([0, 0, 0, 0.25]);
  });
});
