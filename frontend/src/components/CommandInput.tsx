interface CommandInputProps {
  command: string;
  busy: boolean;
  onChange: (command: string) => void;
  onSubmit: () => void;
}

export function CommandInput({ command, busy, onChange, onSubmit }: CommandInputProps) {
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
    <button type="submit" disabled={busy || !command.trim()}>{busy ? "Understanding…" : "Run Jarvis"}</button>
  </form>;
}
