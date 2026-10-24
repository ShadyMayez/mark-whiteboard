import { describe, expect, it } from "vitest";
import { canTransitionFriday, SpeechEndpoint, transitionFriday } from "./fridayState";

describe("Friday state machine", () => {
  it("accepts the normal wake-to-update lifecycle", () => {
    const states = ["initializing", "waiting", "wake_detected", "listening_command", "transcribing", "routing", "understanding", "updating", "waiting"] as const;
    let current: Parameters<typeof transitionFriday>[0] = "disabled";
    for (const next of states) current = transitionFriday(current, next);
    expect(current).toBe("waiting");
  });
  it("rejects skipping from waiting directly to transcription", () => {
    expect(canTransitionFriday("waiting", "transcribing")).toBe(false);
    expect(() => transitionFriday("waiting", "transcribing")).toThrow(/Invalid Friday transition/);
  });
  it("allows errors and disable from active states", () => {
    expect(canTransitionFriday("listening_command", "error")).toBe(true);
    expect(canTransitionFriday("transcribing", "disabled")).toBe(true);
  });
});

describe("Cobra speech endpoint", () => {
  it("waits for speech and ignores idle silence", () => {
    const endpoint = new SpeechEndpoint(0.65, 1000);
    expect(endpoint.observe(0.1, 5000)).toEqual({ speechStarted: false, ended: false, endpointDelayMs: 0 });
  });
  it("ends after sustained silence but not a natural pause", () => {
    const endpoint = new SpeechEndpoint(0.65, 1000);
    endpoint.observe(0.9, 100);
    expect(endpoint.observe(0.2, 800).ended).toBe(false);
    expect(endpoint.observe(0.1, 1100).ended).toBe(true);
  });
});
