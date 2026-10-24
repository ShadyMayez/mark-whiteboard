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
  | "error";

const transitions: Record<FridayState, readonly FridayState[]> = {
  disabled: ["initializing", "error"],
  initializing: ["waiting", "error", "disabled"],
  waiting: ["wake_detected", "error", "disabled"],
  wake_detected: ["listening_command", "error", "disabled"],
  listening_command: ["transcribing", "waiting", "error", "disabled"],
  transcribing: ["routing", "waiting", "error", "disabled"],
  routing: ["understanding", "waiting", "error", "disabled"],
  understanding: ["updating", "waiting", "error", "disabled"],
  updating: ["waiting", "error", "disabled"],
  error: ["initializing", "waiting", "disabled"],
};

export function canTransitionFriday(from: FridayState, to: FridayState): boolean {
  return from === to || transitions[from].includes(to);
}

export function transitionFriday(from: FridayState, to: FridayState): FridayState {
  if (!canTransitionFriday(from, to)) throw new Error(`Invalid Friday transition: ${from} -> ${to}`);
  return to;
}

export class SpeechEndpoint {
  private speechStarted = false;
  private lastSpeechAt = 0;

  constructor(private readonly threshold: number, private readonly silenceMs: number) {}

  get hasSpeech(): boolean { return this.speechStarted; }

  observe(probability: number, now: number): { speechStarted: boolean; ended: boolean; endpointDelayMs: number } {
    if (probability >= this.threshold) {
      this.speechStarted = true;
      this.lastSpeechAt = now;
      return { speechStarted: true, ended: false, endpointDelayMs: 0 };
    }
    const endpointDelayMs = this.speechStarted ? now - this.lastSpeechAt : 0;
    return { speechStarted: this.speechStarted, ended: this.speechStarted && endpointDelayMs >= this.silenceMs, endpointDelayMs };
  }
}
