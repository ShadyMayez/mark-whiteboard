import type { FridayState } from "../services/fridayState";

interface CommandInputProps {
  command: string;
  busy: boolean;
  recorderState: "idle" | "recording" | "transcribing";
  autoRunVoice: boolean;
  fridayState: FridayState;
  onFridayToggle: () => void;
  onAutoRunVoiceChange: (enabled: boolean) => void;
  onChange: (command: string) => void;
  onSubmit: () => void;
  onMicToggle: () => void;
}

export function CommandInput({ command, busy, recorderState, autoRunVoice, fridayState, onFridayToggle, onAutoRunVoiceChange, onChange, onSubmit, onMicToggle }: CommandInputProps) {
  const fridayEnabled = fridayState !== "disabled" && fridayState !== "error";
  return <form className="command-panel" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
    <textarea
      dir="auto"
      aria-label="Friday command"
      value={command}
      disabled={busy}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); onSubmit(); }
      }}
      placeholder="مثال: بين activation و welcome message ضيف Create Customer Profile"
      rows={2}
    />
    <button className={`mic-button ${recorderState}`} type="button" aria-label={recorderState === "recording" ? "Stop recording" : "Record voice command"} title="Manual voice recording fallback" disabled={busy || recorderState === "transcribing" || fridayEnabled} onClick={onMicToggle}>{recorderState === "recording" ? "⏹" : recorderState === "transcribing" ? "…" : "🎤"}</button>
    <button type="submit" disabled={busy || !command.trim()}>{busy ? "Understanding…" : "Run Friday"}</button>
    <label className="auto-run-toggle"><input type="checkbox" checked={autoRunVoice} onChange={(event) => onAutoRunVoiceChange(event.target.checked)} /> Auto-run voice commands</label>
    <button className={`wake-toggle ${fridayState}`} type="button" onClick={onFridayToggle} disabled={fridayState === "initializing"}>{fridayEnabled ? "Disable Friday" : fridayState === "error" ? "Reset Friday" : "Enable Friday"}</button>
  </form>;
}
