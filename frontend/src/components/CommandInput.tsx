import type { WakeState } from "../services/fridayState";

export interface CommandInputProps {
  command: string;
  busy: boolean;
  recorderState: "idle" | "recording" | "transcribing";
  fridayState?: WakeState;
  onChange: (command: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  onMicToggle: () => void;
  showTextInput?: boolean;
  onCloseTextInput?: () => void;
}

export function CommandInput({
  command,
  busy,
  recorderState,
  fridayState,
  onChange,
  onSubmit,
  onStop,
  onMicToggle,
  showTextInput = false,
  onCloseTextInput,
}: CommandInputProps) {
  const isRecording = recorderState === "recording" || fridayState === "recording_command";
  const isThinking =
    busy ||
    recorderState === "transcribing" ||
    fridayState === "transcribing" ||
    fridayState === "routing" ||
    fridayState === "understanding" ||
    fridayState === "updating";

  const isVoiceActive = isRecording || isThinking;

  return (
    <>
      {/* Floating circular Mark mic & thinking widget: comes up on 'Mark', records, loads, disappears on graph */}
      <div
        className={`mark-floating-widget ${isVoiceActive ? "active" : "hidden"}`}
        aria-live="polite"
      >
        {isThinking ? (
          <button
            type="button"
            className="mark-circle-btn thinking"
            onClick={onStop}
            title="Mark is thinking… Click to stop"
            aria-label="Mark is thinking - click to stop"
          >
            <div className="thinking-waveform" aria-hidden="true">
              <span className="wave-bar bar-left" />
              <span className="wave-bar bar-center" />
              <span className="wave-bar bar-right" />
            </div>
          </button>
        ) : isRecording ? (
          <button
            type="button"
            className="mark-circle-btn recording"
            onClick={onStop}
            title="Recording… Click to stop"
            aria-label="Recording voice command - click to stop"
          >
            <span className="record-pulse-ring" />
            <svg className="mic-svg" viewBox="0 0 24 24" fill="currentColor" width="24" height="24">
              <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z" />
              <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z" />
            </svg>
          </button>
        ) : null}
      </div>

      {/* Optional manual text drawer only when user explicitly toggles it */}
      {showTextInput && (
        <form
          className="manual-text-prompt"
          onSubmit={(e) => {
            e.preventDefault();
            if (command.trim() && !isThinking) {
              onSubmit();
              onCloseTextInput?.();
            }
          }}
        >
          <input
            autoFocus
            dir="auto"
            aria-label="Command text"
            value={command}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Type your workflow command and press Enter…"
          />
          <button type="submit" disabled={!command.trim() || isThinking} title="Run command">
            ↵
          </button>
          <button type="button" className="close-text-btn" onClick={onCloseTextInput} title="Close">
            ✕
          </button>
        </form>
      )}
    </>
  );
}
