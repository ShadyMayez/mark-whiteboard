import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

export interface EditingBarHistoryProps {
  /** Element that contains the Excalidraw instance. */
  host: HTMLElement | null;
  canUndoAi: boolean;
  onUndoAi: () => void;
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Runs Excalidraw's own undo/redo. Zen mode hides Excalidraw's footer buttons,
 * so when they are not in the DOM we send the keyboard shortcut it listens for.
 */
function runCanvasHistory(host: HTMLElement | null, action: "undo" | "redo") {
  const button = host?.querySelector<HTMLButtonElement>(`[data-testid="button-${action}"]`);
  if (button) { button.click(); return; }
  const target = host?.querySelector<HTMLElement>(".excalidraw") ?? document.body;
  target.dispatchEvent(new KeyboardEvent("keydown", {
    key: "z",
    code: "KeyZ",
    ctrlKey: !isMac,
    metaKey: isMac,
    shiftKey: action === "redo",
    bubbles: true,
    cancelable: true,
  }));
}

/** Places Undo / Redo / Undo-AI inside Excalidraw's top editing toolbar. */
export function EditingBarHistory({ host, canUndoAi, onUndoAi }: EditingBarHistoryProps) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!host) return;
    let mounted: HTMLElement | null = null;
    const attach = () => {
      // The horizontal tool row inside the desktop toolbar island.
      const toolbar = host.querySelector<HTMLElement>(".App-toolbar:not(.App-toolbar--mobile) > .Stack_horizontal");
      if (!toolbar) return;
      if (mounted && mounted.parentElement === toolbar) return;
      mounted?.remove();
      mounted = document.createElement("div");
      mounted.className = "jv-toolbar-history";
      toolbar.appendChild(mounted);
      setSlot(mounted);
    };
    attach();
    // Excalidraw re-creates its toolbar when the board remounts or the layout changes.
    const observer = new MutationObserver(attach);
    observer.observe(host, { childList: true, subtree: true });
    return () => { observer.disconnect(); mounted?.remove(); setSlot(null); };
  }, [host]);

  if (!slot) return null;
  const shortcut = isMac ? "⌘" : "Ctrl+";
  return createPortal(
    <>
      <span className="jv-toolbar-divider" aria-hidden="true" />
      <button type="button" className="jv-tool" title={`Undo (${shortcut}Z)`} aria-label="Undo" onClick={() => runCanvasHistory(host, "undo")}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
      </button>
      <button type="button" className="jv-tool" title={`Redo (${shortcut}Shift+Z)`} aria-label="Redo" onClick={() => runCanvasHistory(host, "redo")}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg>
      </button>
      <button type="button" className="jv-tool jv-tool-ai" title={`Undo last AI change (${shortcut}Alt+Z)`} aria-label="Undo AI change" disabled={!canUndoAi} onClick={onUndoAi}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /><path d="M18.5 2.5v3M17 4h3" /></svg>
        <span>AI</span>
      </button>
    </>,
    slot,
  );
}
