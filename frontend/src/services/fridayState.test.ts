import { describe, expect, it } from "vitest";
import { canTransitionFriday, transitionFriday } from "./fridayState";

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
  it("pauses in clarification and resumes understanding", () => {
    expect(transitionFriday("routing", "clarification")).toBe("clarification");
    expect(transitionFriday("clarification", "understanding")).toBe("understanding");
  });
});
