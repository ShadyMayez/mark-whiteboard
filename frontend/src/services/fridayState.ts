export type FridayState =
  | "disabled"
  | "initializing"
  | "waiting"
  | "wake_detected"
  | "listening_command"
  | "transcribing"
  | "routing"
  | "understanding"
  | "updating"
  | "clarification"
  | "error";

const transitions: Record<FridayState, readonly FridayState[]> = {
  disabled: ["initializing", "error"],
  initializing: ["waiting", "error", "disabled"],
  waiting: ["wake_detected", "error", "disabled"],
  wake_detected: ["listening_command", "error", "disabled"],
  listening_command: ["transcribing", "waiting", "error", "disabled"],
  transcribing: ["routing", "waiting", "error", "disabled"],
  routing: ["understanding", "clarification", "waiting", "error", "disabled"],
  understanding: ["updating", "clarification", "waiting", "error", "disabled"],
  updating: ["waiting", "error", "disabled"],
  clarification: ["understanding", "waiting", "error", "disabled"],
  error: ["initializing", "waiting", "disabled"],
};

export function canTransitionFriday(from: FridayState, to: FridayState): boolean {
  return from === to || transitions[from].includes(to);
}

export function transitionFriday(from: FridayState, to: FridayState): FridayState {
  if (!canTransitionFriday(from, to)) throw new Error(`Invalid Friday transition: ${from} -> ${to}`);
  return to;
}
