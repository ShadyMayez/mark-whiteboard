interface CommandInputProps {
  command: string;
  busy: boolean;
  recorderState: "idle" | "recording" | "transcribing";
  autoRunVoice: boolean;
  wakeStatus: "off" | "starting" | "armed" | "command" | "processing" | "error";
  onWakeToggle: () => void;
  onAutoRunVoiceChange: (enabled: boolean) => void;
  onChange: (command: string) => void;
  onSubmit: () => void;
  onMicToggle: () => void;
}

export function CommandInput({ command, busy, recorderState, autoRunVoice, wakeStatus, onWakeToggle, onAutoRunVoiceChange, onChange, onSubmit, onMicToggle }: CommandInputProps) {
  return <form className="command-panel" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
    <textarea
      dir="auto"
      aria-label="Jarvis command"
      value={command}
      disabled={busy}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); onSubmit(); }
      }}
      placeholder="مثال: بين activation و welcome message ضيف Create Customer Profile"
      rows={2}
    />
    <button className={`mic-button ${recorderState}`} type="button" aria-label={recorderState === "recording" ? "Stop recording" : "Record voice command"} disabled={busy || recorderState === "transcribing" || ["starting", "armed", "command", "processing"].includes(wakeStatus)} onClick={onMicToggle}>{recorderState === "recording" ? "⏹" : recorderState === "transcribing" ? "…" : "🎤"}</button>
    <button type="submit" disabled={busy || !command.trim()}>{busy ? "Understanding…" : "Run Jarvis"}</button>
    <label className="auto-run-toggle"><input type="checkbox" checked={autoRunVoice} onChange={(event) => onAutoRunVoiceChange(event.target.checked)} /> Auto-run voice commands</label>
    <button className={`wake-toggle ${wakeStatus}`} type="button" onClick={onWakeToggle} disabled={wakeStatus === "starting"}>{wakeStatus === "armed" || wakeStatus === "command" || wakeStatus === "processing" ? "Turn off Jarvis listening" : "Enable always-listening Jarvis"}</button>
  </form>;
}
