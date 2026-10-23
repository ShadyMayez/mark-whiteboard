import { useEffect, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { getHealth, type HealthResponse } from "./services/api";
import "./styles.css";

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getHealth().then(setHealth).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : "Backend unavailable");
    });
  }, []);

  const status = health ? "Connected" : error ? "Disconnected" : "Checking…";
  const statusClass = health ? "connected" : error ? "disconnected" : "checking";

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
    </header>
    {error && <p className="error-banner">{error}</p>}
    <section className="whiteboard" aria-label="Whiteboard">
      <Excalidraw />
    </section>
  </main>;
}
