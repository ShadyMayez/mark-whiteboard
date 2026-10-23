import { useEffect, useMemo, useRef, useState } from "react";
import { CaptureUpdateAction, Excalidraw } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import "@excalidraw/excalidraw/index.css";
import { CommandInput } from "./components/CommandInput";
import type { Graph } from "./graph/types";
import { dagreRenderer } from "./graph/dagreRenderer";
import { getHealth, interpretCommand, routeWorkflow, transcribeAudio, type HealthResponse } from "./services/api";
import { recordAudio, stopRecording, type RecorderState } from "./services/audioRecorder";
import { emptyGraph, loadWorkspace, MAX_HISTORY, newWorkflow, summarizeGraph, WORKSPACE_STORAGE_KEY, type Workflow, type Workspace } from "./workspace";
import "./styles.css";

function sameGraph(left: Graph, right: Graph): boolean { return JSON.stringify(left) === JSON.stringify(right); }
function sceneFingerprint(elements: readonly ExcalidrawElement[]): string { return elements.map((element) => `${element.id}:${element.version}:${element.isDeleted ? 1 : 0}`).join("|"); }

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>(loadWorkspace);
  const [command, setCommand] = useState("");
  const [status, setStatus] = useState<"idle" | "understanding" | "rendering">("idle");
  const [message, setMessage] = useState("");
  const [clarification, setClarification] = useState<string | null>(null);
  const [routeCandidates, setRouteCandidates] = useState<string[]>([]);
  const [pendingTranscript, setPendingTranscript] = useState<string | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recorderState, setRecorderState] = useState<RecorderState>("idle");
  const saveTimer = useRef<number | null>(null);
  const upgradedWorkflowIds = useRef(new Set<string>());
  const activeWorkflow = useMemo(() => workspace.workflows.find((item) => item.id === workspace.activeWorkflowId) ?? null, [workspace]);

  useEffect(() => { getHealth().then(setHealth).catch((reason: unknown) => setHealthError(reason instanceof Error ? reason.message : "Backend unavailable")); }, []);
  useEffect(() => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const persisted = { ...workspace, workflows: workspace.workflows.map((workflow) => ({ ...workflow, graphHistory: workflow.graphHistory.slice(-MAX_HISTORY), elements: workflow.elements.filter((element) => !element.isDeleted) })) };
      localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(persisted));
    }, 300);
    return () => { if (saveTimer.current !== null) window.clearTimeout(saveTimer.current); };
  }, [workspace]);
  useEffect(() => {
    if (!api || !activeWorkflow || activeWorkflow.graph.nodes.length === 0 || upgradedWorkflowIds.current.has(activeWorkflow.id)) return;
    const managed = activeWorkflow.elements.filter((element) => element.customData?.jarvis === true);
    if (managed.length > 0 && managed.every((element) => element.customData?.source === "dagre")) { upgradedWorkflowIds.current.add(activeWorkflow.id); return; }
    upgradedWorkflowIds.current.add(activeWorkflow.id);
    void dagreRenderer.render(activeWorkflow.graph).then((rendered) => {
      const preserved = activeWorkflow.elements.filter((element) => element.customData?.jarvis !== true && !element.isDeleted);
      const nextElements = [...preserved, ...rendered];
      setWorkflowElements(activeWorkflow.id, nextElements);
      api.updateScene({ elements: nextElements, captureUpdate: CaptureUpdateAction.NEVER });
      api.scrollToContent(rendered, { fitToViewport: true, animate: false });
    }).catch((reason) => { console.error("Dagre migration render failed", reason); setError("Unable to upgrade this workflow's diagram layout."); });
  }, [api, activeWorkflow?.id]);

  const setWorkflowElements = (workflowId: string, elements: readonly ExcalidrawElement[]) => {
    setWorkspace((current) => {
      const existing = current.workflows.find((workflow) => workflow.id === workflowId);
      if (!existing || sceneFingerprint(existing.elements) === sceneFingerprint(elements)) return current;
      return { ...current, workflows: current.workflows.map((workflow) => workflow.id === workflowId ? { ...workflow, elements: [...elements] as ExcalidrawElement[], updatedAt: new Date().toISOString() } : workflow) };
    });
  };

  const renderGraph = async (graph: Graph) => graph.nodes.length ? dagreRenderer.render(graph) : [];

  const commitExistingWorkflow = async (workflow: Workflow, nextGraph: Graph, addHistory: boolean) => {
    setStatus("rendering");
    const managed = await renderGraph(nextGraph);
    const preserved = workflow.elements.filter((element) => element.customData?.jarvis !== true && !element.isDeleted);
    const nextElements = [...preserved, ...managed];
    const updated: Workflow = {
      ...workflow, title: nextGraph.title || workflow.title, summary: summarizeGraph(nextGraph), graph: nextGraph,
      graphHistory: addHistory && !sameGraph(workflow.graph, nextGraph) ? [...workflow.graphHistory, workflow.graph].slice(-MAX_HISTORY) : workflow.graphHistory,
      elements: nextElements, updatedAt: new Date().toISOString(),
    };
    setWorkspace((current) => ({ ...current, activeWorkflowId: workflow.id, workflows: current.workflows.map((item) => item.id === workflow.id ? updated : item) }));
    setCreatingNew(false);
    requestAnimationFrame(() => { api?.updateScene({ elements: nextElements, captureUpdate: CaptureUpdateAction.NEVER }); if (managed.length) api?.scrollToContent(managed, { fitToViewport: true, animate: true }); });
    setStatus("idle");
  };

  const commitNewWorkflow = async (nextGraph: Graph) => {
    setStatus("rendering");
    const managed = await renderGraph(nextGraph);
    setWorkspace((current) => newWorkflow(current, nextGraph, managed).workspace);
    setCreatingNew(false); setStatus("idle");
  };

  const executeCommand = async (transcript: string, target: Workflow | null) => {
    const result = await interpretCommand(transcript, target?.graph ?? emptyGraph());
    if (result.status === "clarification") { setClarification(result.question ?? "Jarvis needs more detail."); setStatus("idle"); return; }
    if (result.status !== "applied" || !result.graph) { setError("Jarvis couldn't apply that change."); setStatus("idle"); return; }
    if (target) await commitExistingWorkflow(target, result.graph, true); else await commitNewWorkflow(result.graph);
    setMessage(result.summary ?? result.reply ?? "Done"); setCommand(""); setPendingTranscript(null); setRouteCandidates([]);
  };

  const runCommand = async () => {
    const transcript = command.trim(); if (!transcript || status !== "idle") return;
    setStatus("understanding"); setError(null); setClarification(null); setRouteCandidates([]);
    try {
      if (creatingNew) { await executeCommand(transcript, null); return; }
      const metadata = workspace.workflows.map((workflow) => ({ id: workflow.id, title: workflow.title, summary: workflow.summary, node_labels: workflow.graph.nodes.map((node) => node.label) }));
      const route = await routeWorkflow(transcript, metadata, workspace.activeWorkflowId);
      if (route.action === "clarification") {
        setClarification(route.question ?? "Which workflow do you want to update?"); setRouteCandidates(route.candidates); setPendingTranscript(transcript); setStatus("idle"); return;
      }
      const target = route.action === "existing_workflow" ? workspace.workflows.find((item) => item.id === route.workflow_id) ?? null : null;
      await executeCommand(transcript, target);
    } catch (reason: unknown) { console.error("Jarvis command failed", reason); setError("Jarvis is unavailable. Please try again."); setStatus("idle"); }
  };

  const chooseWorkflow = async (workflowId: string) => {
    const target = workspace.workflows.find((item) => item.id === workflowId); if (!target || !pendingTranscript) return;
    setStatus("understanding"); setClarification(null); setRouteCandidates([]);
    try { await executeCommand(pendingTranscript, target); }
    catch (reason) { console.error(reason); setError("Jarvis is unavailable. Please try again."); setStatus("idle"); }
  };

  const toggleRecording = async () => {
    if (recorderState === "recording") { stopRecording(); return; }
    if (recorderState !== "idle" || status !== "idle") return;
    try {
      setError(null); const recording = await recordAudio(setRecorderState); setRecorderState("transcribing");
      const result = await transcribeAudio(recording); setCommand(result.text); setError(null); setMessage("Transcript ready. Review it, then click Run Jarvis.");
    } catch (reason: unknown) { console.error("Voice transcription failed", reason); setError(reason instanceof Error && reason.message.includes("Microphone") ? "Microphone access is required for voice input." : "Voice transcription is unavailable. You can still type your command."); }
    finally { setRecorderState("idle"); }
  };

  const undoAiChange = async () => {
    if (!activeWorkflow || status !== "idle" || activeWorkflow.graphHistory.length === 0) return;
    const previous = activeWorkflow.graphHistory[activeWorkflow.graphHistory.length - 1];
    const trimmed = { ...activeWorkflow, graphHistory: activeWorkflow.graphHistory.slice(0, -1) };
    try { await commitExistingWorkflow(trimmed, previous, false); setMessage(previous.title || "Restored previous workflow"); setClarification(null); setError(null); }
    catch (reason) { console.error(reason); setError("Unable to restore the previous workflow."); setStatus("idle"); }
  };

  const clearWorkflow = () => {
    if (!activeWorkflow || !window.confirm(`Clear ${activeWorkflow.title}? This removes only this workflow's graph, history, and canvas.`)) return;
    const cleared = { ...activeWorkflow, graph: emptyGraph(), graphHistory: [], elements: [], summary: "Empty workflow.", updatedAt: new Date().toISOString() };
    setWorkspace((current) => ({ ...current, workflows: current.workflows.map((item) => item.id === cleared.id ? cleared : item) }));
    api?.updateScene({ elements: [], captureUpdate: CaptureUpdateAction.NEVER }); setMessage("Workflow cleared"); setError(null);
  };

  const switchWorkflow = (id: string) => { setCreatingNew(false); setWorkspace((current) => ({ ...current, activeWorkflowId: id })); setMessage(""); setError(null); setClarification(null); };
  const beginNewWorkflow = () => { setCreatingNew(true); setMessage("Describe the new workflow, then run Jarvis. The card is created only after planning succeeds."); setError(null); setClarification(null); };
  const triggerHistory = (testId: "button-undo" | "button-redo") => document.querySelector<HTMLButtonElement>(`.excalidraw [data-testid="${testId}"]`)?.click();
  const backendStatus = health ? "Connected" : healthError ? "Disconnected" : "Checking…";
  const busy = status !== "idle";

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand"><h1>Jarvis</h1><span>Voice-to-Whiteboard Demo</span>{activeWorkflow && <small>{activeWorkflow.title}</small>}</div>
      <div className="backend-status" aria-label={`Backend ${backendStatus}`}><span>Backend</span><span className={`status-dot ${health ? "connected" : healthError ? "disconnected" : "checking"}`} /><strong className={health ? "connected" : healthError ? "disconnected" : "checking"}>{backendStatus}</strong></div>
      <div className="history-controls"><button type="button" aria-label="Undo AI Change" disabled={!activeWorkflow?.graphHistory.length || busy} onClick={() => void undoAiChange()}>↶ <span>AI</span></button><button type="button" aria-label="Undo" onClick={() => triggerHistory("button-undo")}>↶</button><button type="button" aria-label="Redo" onClick={() => triggerHistory("button-redo")}>↷</button></div>
      <button className="clear-board" type="button" disabled={!activeWorkflow} onClick={clearWorkflow}>Clear Workflow</button>
    </header>
    {(error || clarification || message || busy) && <div className={error ? "error-banner" : clarification ? "clarification-banner" : "diagram-status"}>
      <span>{busy ? (status === "understanding" ? "Jarvis is routing and understanding…" : "Updating workflow…") : clarification ? clarification : error ?? message}</span>
      {clarification && routeCandidates.length > 0 && <div className="workflow-choices">{routeCandidates.map((id) => { const item = workspace.workflows.find((workflow) => workflow.id === id); return item ? <button key={id} onClick={() => void chooseWorkflow(id)}>{item.title}</button> : null; })}</div>}
    </div>}
    <div className="workspace-layout">
      <aside className="workflow-sidebar" aria-label="Workflows"><div className="sidebar-heading"><strong>Workflows</strong><span>{workspace.workflows.length}</span></div>
        <div className="workflow-list">{workspace.workflows.map((workflow) => <button key={workflow.id} className={`workflow-card ${workflow.id === workspace.activeWorkflowId && !creatingNew ? "active" : ""}`} onClick={() => switchWorkflow(workflow.id)}><strong>{workflow.title}</strong><span>{workflow.summary}</span><small>{workflow.graph.nodes.length} nodes</small></button>)}</div>
        <button className={`new-workflow ${creatingNew ? "active" : ""}`} onClick={beginNewWorkflow}>+ New Workflow</button>
      </aside>
      <section className="whiteboard" aria-label="Whiteboard">
        <div className="active-workflow-title">{creatingNew ? "New workflow" : activeWorkflow?.title ?? "No workflow yet"}</div>
        <Excalidraw key={creatingNew ? "new" : activeWorkflow?.id ?? "empty"} initialData={{ elements: creatingNew ? [] : activeWorkflow?.elements ?? [] }} excalidrawAPI={setApi} onChange={(next) => { if (activeWorkflow && !creatingNew) setWorkflowElements(activeWorkflow.id, next as ExcalidrawElement[]); }} />
      </section>
    </div>
    <CommandInput command={command} busy={busy} recorderState={recorderState} onChange={setCommand} onSubmit={() => void runCommand()} onMicToggle={() => void toggleRecording()} />
  </main>;
}
