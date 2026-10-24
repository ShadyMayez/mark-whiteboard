export type WakeState =
  | "disabled"
  | "initializing"
  | "waiting"
  | "recording_command"
  | "transcribing"
  | "routing"
  | "understanding"
  | "updating"
  | "clarification"
  | "error";

export type FridayState = WakeState;

const transitions: Record<WakeState, readonly WakeState[]> = {
  disabled: ["initializing", "error"],
  initializing: ["waiting", "error", "disabled"],
  waiting: ["recording_command", "error", "disabled"],
  recording_command: ["transcribing", "waiting", "error", "disabled"],
  transcribing: ["routing", "waiting", "error", "disabled"],
  routing: ["understanding", "clarification", "waiting", "error", "disabled"],
  understanding: ["updating", "clarification", "waiting", "error", "disabled"],
  updating: ["waiting", "error", "disabled"],
  clarification: ["understanding", "waiting", "error", "disabled"],
  error: ["initializing", "waiting", "disabled"],
};

export function canTransitionWakeState(from: WakeState, to: WakeState): boolean {
  return from === to || transitions[from].includes(to);
}

export function transitionWakeState(from: WakeState, to: WakeState): WakeState {
  if (!canTransitionWakeState(from, to)) throw new Error(`Invalid wake transition: ${from} -> ${to}`);
  return to;
}

export const canTransitionFriday = canTransitionWakeState;
export const transitionFriday = transitionWakeState;
