import { useEffect, useRef, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import "@excalidraw/excalidraw/index.css";
import { getHealth, type HealthResponse } from "./services/api";
import "./styles.css";

const BOARD_STORAGE_KEY = "jarvis-whiteboard-board-v1";

function loadBoard(): ExcalidrawElement[] {
  try {
    const stored = localStorage.getItem(BOARD_STORAGE_KEY);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed as ExcalidrawElement[] : [];
  } catch {
    return [];
  }
}

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [initialElements] = useState(loadBoard);
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    getHealth().then(setHealth).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : "Backend unavailable");
    });
  }, []);

  const status = health ? "Connected" : error ? "Disconnected" : "Checking…";
  const statusClass = health ? "connected" : error ? "disconnected" : "checking";

  const persistBoard = (elements: readonly ExcalidrawElement[]) => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify(elements.filter((element) => !element.isDeleted)));
    }, 300);
  };

  const clearBoard = () => {
    if (!window.confirm("Clear the whiteboard? This removes all saved elements.")) return;
    localStorage.removeItem(BOARD_STORAGE_KEY);
    api?.updateScene({ elements: [] });
  };

  const triggerHistory = (testId: "button-undo" | "button-redo") => {
    document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)?.click();
  };

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand">
        <h1>Jarvis</h1>
        <span>Voice-to-Whiteboard Demo</span>
      </div>
      <div className="backend-status" aria-label={`Backend ${status}`}>
        <span>Backend</span>
        <span className={`status-dot ${statusClass}`} aria-hidden="true" />
        <strong className={statusClass}>{status}</strong>
      </div>
      <div className="history-controls" aria-label="History controls">
        <button type="button" aria-label="Undo" title="Undo (Ctrl+Z)" onClick={() => triggerHistory("button-undo")}>↶</button>
        <button type="button" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" onClick={() => triggerHistory("button-redo")}>↷</button>
      </div>
      <button className="clear-board" type="button" onClick={clearBoard}>Clear Board</button>
    </header>
    {error && <p className="error-banner">{error}</p>}
    <section className="whiteboard" aria-label="Whiteboard">
      <Excalidraw
        initialData={{ elements: initialElements }}
        excalidrawAPI={setApi}
        onChange={(elements) => persistBoard(elements)}
      />
    </section>
  </main>;
}
