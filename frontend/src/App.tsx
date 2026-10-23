import { useEffect, useRef, useState } from "react";
import { CaptureUpdateAction, Excalidraw } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import "@excalidraw/excalidraw/index.css";
import { CommandInput } from "./components/CommandInput";
import type { Graph } from "./graph/types";
import { mermaidRenderer } from "./graph/mermaidRenderer";
import { getHealth, interpretCommand, transcribeAudio, type HealthResponse } from "./services/api";
import { recordAudio, stopRecording, type RecorderState } from "./services/audioRecorder";
import "./styles.css";

const BOARD_STORAGE_KEY = "jarvis-whiteboard-board-v2";
const LEGACY_STORAGE_KEY = "jarvis-whiteboard-board-v1";
const MAX_HISTORY = 20;

interface PersistedBoard { graph: Graph; graphHistory: Graph[]; elements: ExcalidrawElement[]; }
interface LoadedBoard extends PersistedBoard { migrated: boolean; }

const emptyGraph = (): Graph => ({ version: 1, title: "", nodes: [], edges: [], next_node: 1, next_edge: 1 });

function isGraph(value: unknown): value is Graph {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<Graph>;
  return candidate.version === 1 && typeof candidate.title === "string" && Array.isArray(candidate.nodes) && Array.isArray(candidate.edges)
    && typeof candidate.next_node === "number" && typeof candidate.next_edge === "number";
}

function loadBoard(): LoadedBoard {
  try {
    const stored = localStorage.getItem(BOARD_STORAGE_KEY);
    if (stored) {
      const parsed: unknown = JSON.parse(stored);
      if (parsed && typeof parsed === "object") {
        const candidate = parsed as Partial<PersistedBoard>;
        if (isGraph(candidate.graph) && Array.isArray(candidate.graphHistory) && candidate.graphHistory.every(isGraph) && Array.isArray(candidate.elements)) {
          return { graph: candidate.graph, graphHistory: candidate.graphHistory.slice(-MAX_HISTORY), elements: candidate.elements as ExcalidrawElement[], migrated: false };
        }
      }
    }
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      const parsed: unknown = JSON.parse(legacy);
      if (Array.isArray(parsed)) return { graph: emptyGraph(), graphHistory: [], elements: parsed as ExcalidrawElement[], migrated: true };
    }
  } catch { /* corrupt storage is treated as an empty board */ }
  return { graph: emptyGraph(), graphHistory: [], elements: [], migrated: false };
}

function sameGraph(left: Graph, right: Graph): boolean { return JSON.stringify(left) === JSON.stringify(right); }

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [loaded] = useState(loadBoard);
  const [graph, setGraph] = useState<Graph>(loaded.graph);
  const [graphHistory, setGraphHistory] = useState<Graph[]>(loaded.graphHistory);
  const [elements, setElements] = useState<ExcalidrawElement[]>(loaded.elements);
  const [command, setCommand] = useState("");
  const [status, setStatus] = useState<"idle" | "understanding" | "rendering">("idle");
  const [message, setMessage] = useState(loaded.graph.title || "");
  const [clarification, setClarification] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recorderState, setRecorderState] = useState<RecorderState>("idle");
  const saveTimer = useRef<number | null>(null);

  useEffect(() => { getHealth().then(setHealth).catch((reason: unknown) => setHealthError(reason instanceof Error ? reason.message : "Backend unavailable")); }, []);
  useEffect(() => {
    if (loaded.migrated) localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify({ graph, graphHistory, elements } satisfies PersistedBoard));
  }, [loaded.migrated]);
  useEffect(() => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const persisted: PersistedBoard = { graph, graphHistory: graphHistory.slice(-MAX_HISTORY), elements: elements.filter((element) => !element.isDeleted) };
      localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify(persisted));
    }, 300);
    return () => { if (saveTimer.current !== null) window.clearTimeout(saveTimer.current); };
  }, [graph, graphHistory, elements]);

  const renderGraph = async (nextGraph: Graph): Promise<ExcalidrawElement[]> => nextGraph.nodes.length === 0 ? [] : mermaidRenderer.render(nextGraph, { direction: "TD" });
  const commitGraph = async (nextGraph: Graph, previousGraph: Graph, addHistory: boolean) => {
    setStatus("rendering");
    const managed = await renderGraph(nextGraph);
    const preserved = (api?.getSceneElements() ?? elements).filter((element) => element.customData?.jarvis !== true);
    const nextElements = [...preserved, ...managed];
    api?.updateScene({ elements: nextElements, captureUpdate: CaptureUpdateAction.NEVER });
    setElements(nextElements);
    setGraph(nextGraph);
    if (addHistory && !sameGraph(previousGraph, nextGraph)) setGraphHistory((history) => [...history, previousGraph].slice(-MAX_HISTORY));
    if (managed.length > 0) api?.scrollToContent(managed, { fitToViewport: true, animate: true });
    setStatus("idle");
  };

  const runCommand = async () => {
    const transcript = command.trim();
    if (!transcript || status !== "idle") return;
    setStatus("understanding"); setError(null); setClarification(null);
    try {
      const result = await interpretCommand(transcript, graph);
      if (result.status === "clarification") { setClarification(result.question ?? "Jarvis needs more detail."); setStatus("idle"); return; }
      if (result.status !== "applied" || !result.graph) { setError("Jarvis couldn't apply that change."); setStatus("idle"); return; }
      await commitGraph(result.graph, graph, true);
      setMessage(result.summary ?? result.reply ?? "Done"); setCommand("");
    } catch (reason: unknown) { console.error("Jarvis command failed", reason); setError("Jarvis is unavailable. Please try again."); setStatus("idle"); }
  };

  const toggleRecording = async () => {
    if (recorderState === "recording") { stopRecording(); return; }
    if (recorderState !== "idle" || busy) return;
    try {
      setError(null);
      const recording = await recordAudio(setRecorderState);
      setRecorderState("transcribing");
      const result = await transcribeAudio(recording);
      setCommand(result.text);
      setError(null);
      setMessage("Transcript ready. Review it, then click Run Jarvis.");
    } catch (reason: unknown) {
      console.error("Voice transcription failed", reason);
      setError(reason instanceof Error && reason.message.includes("Microphone") ? "Microphone access is required for voice input." : "Voice transcription is unavailable. You can still type your command.");
    } finally { setRecorderState("idle"); }
  };

  const undoAiChange = async () => {
    if (status !== "idle" || graphHistory.length === 0) return;
    const previous = graphHistory[graphHistory.length - 1];
    try { await commitGraph(previous, graph, false); setGraphHistory((history) => history.slice(0, -1)); setMessage(previous.title || "Restored previous workflow"); setClarification(null); setError(null); }
    catch (reason: unknown) { console.error("AI graph undo failed", reason); setError("Unable to restore the previous workflow."); setStatus("idle"); }
  };

  const clearBoard = () => {
    if (!window.confirm("Clear the whiteboard? This removes all saved elements and workflow history.")) return;
    api?.updateScene({ elements: [], captureUpdate: CaptureUpdateAction.NEVER });
    setElements([]); setGraph(emptyGraph()); setGraphHistory([]); setMessage(""); setClarification(null); setError(null); localStorage.removeItem(BOARD_STORAGE_KEY);
  };

  const triggerHistory = (testId: "button-undo" | "button-redo") => {
    document.querySelector<HTMLButtonElement>(`.excalidraw [data-testid="${testId}"]`)?.click();
  };

  const backendStatus = health ? "Connected" : healthError ? "Disconnected" : "Checking…";
  const busy = status !== "idle";
  return <main className="app-shell">
    <header className="topbar">
      <div className="brand"><h1>Jarvis</h1><span>Voice-to-Whiteboard Demo</span>{graph.title && <small>{graph.title}</small>}</div>
      <div className="backend-status" aria-label={`Backend ${backendStatus}`}><span>Backend</span><span className={`status-dot ${health ? "connected" : healthError ? "disconnected" : "checking"}`} aria-hidden="true" /><strong className={health ? "connected" : healthError ? "disconnected" : "checking"}>{backendStatus}</strong></div>
      <div className="history-controls"><button type="button" aria-label="Undo AI Change" title="Undo AI Change" disabled={graphHistory.length === 0 || busy} onClick={() => void undoAiChange()}>↶ <span>AI</span></button><button type="button" aria-label="Undo" title="Undo (Ctrl+Z)" onClick={() => triggerHistory("button-undo")}>↶</button><button type="button" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" onClick={() => triggerHistory("button-redo")}>↷</button></div>
      <button className="clear-board" type="button" onClick={clearBoard}>Clear Board</button>
    </header>
    {(error || clarification || message || busy) && <p className={error ? "error-banner" : clarification ? "clarification-banner" : "diagram-status"}>{busy ? (status === "understanding" ? "Jarvis is understanding…" : "Updating board…") : clarification ? `Jarvis needs clarification: ${clarification}` : error ?? message}</p>}
    <section className="whiteboard" aria-label="Whiteboard"><Excalidraw initialData={{ elements }} excalidrawAPI={setApi} onChange={(next) => setElements(next as ExcalidrawElement[])} /></section>
    <CommandInput command={command} busy={busy} recorderState={recorderState} onChange={setCommand} onSubmit={() => void runCommand()} onMicToggle={() => void toggleRecording()} />
  </main>;
}
