import { useEffect, useState } from "react";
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

  return <main className="app-shell">
    <h1>Jarvis Voice-to-Whiteboard</h1>
    <p className="phase">Phase 1 — Application Scaffold</p>
    <p>Backend: <strong className={health ? "connected" : error ? "disconnected" : "checking"}>{health ? "Connected" : error ? "Disconnected" : "Checking…"}</strong></p>
    {health && <pre>{JSON.stringify(health, null, 2)}</pre>}
    {error && <p className="error">{error}</p>}
  </main>;
}
