import { describe, expect, it } from "vitest";
import { canTransitionFriday, transitionFriday } from "./fridayState";

describe("Friday state machine", () => {
  it("accepts the normal wake-to-update lifecycle", () => {
    const states = [
      "initializing",
      "waiting",
      "recording_command",
      "transcribing",
      "routing",
      "understanding",
      "updating",
      "waiting",
    ] as const;
    let current: Parameters<typeof transitionFriday>[0] = "disabled";
    for (const next of states) current = transitionFriday(current, next);
    expect(current).toBe("waiting");
  });

  it("transitions waiting + Friday -> recording_command", () => {
    expect(transitionFriday("waiting", "recording_command")).toBe("recording_command");
  });

  it("allows remaining in recording_command when plain Friday occurs", () => {
    expect(canTransitionFriday("recording_command", "recording_command")).toBe(true);
    expect(transitionFriday("recording_command", "recording_command")).toBe("recording_command");
  });

  it("transitions recording_command + Friday stop/end -> transcribing", () => {
    expect(canTransitionFriday("recording_command", "transcribing")).toBe(true);
    expect(transitionFriday("recording_command", "transcribing")).toBe("transcribing");
  });

  it("transitions recording_command + cancel -> waiting", () => {
    expect(canTransitionFriday("recording_command", "waiting")).toBe(true);
    expect(transitionFriday("recording_command", "waiting")).toBe("waiting");
  });

  it("rejects skipping from waiting directly to transcription", () => {
    expect(canTransitionFriday("waiting", "transcribing")).toBe(false);
    expect(() => transitionFriday("waiting", "transcribing")).toThrow(/Invalid wake transition/);
  });

  it("allows errors and disable from active states", () => {
    expect(canTransitionFriday("recording_command", "error")).toBe(true);
    expect(canTransitionFriday("recording_command", "disabled")).toBe(true);
    expect(canTransitionFriday("transcribing", "disabled")).toBe(true);
    expect(canTransitionFriday("transcribing", "error")).toBe(true);
  });

  it("pauses in clarification and resumes understanding", () => {
    expect(transitionFriday("routing", "clarification")).toBe("clarification");
    expect(transitionFriday("clarification", "understanding")).toBe("understanding");
  });

  it("allows error recovery directly back to waiting", () => {
    expect(canTransitionFriday("error", "waiting")).toBe(true);
    expect(transitionFriday("error", "waiting")).toBe("waiting");
  });
});
