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
import { emptyGraph, loadWorkspace, MAX_HISTORY, newSession, newWorkflow, summarizeGraph, WORKSPACE_STORAGE_KEY, type Session, type Workflow, type Workspace } from "./workspace";
import "./styles.css";

function sameGraph(left: Graph, right: Graph): boolean { return JSON.stringify(left) === JSON.stringify(right); }
function sceneFingerprint(elements: readonly ExcalidrawElement[]): string { return elements.map((element) => `${element.id}:${element.version}:${element.isDeleted ? 1 : 0}`).join("|"); }
function tagElements(elements: readonly ExcalidrawElement[], workflowId: string): ExcalidrawElement[] {
  const idMap = new Map(elements.map((element) => [element.id, `jv-${workflowId}-${element.id}`]));
  return elements.map((element) => {
    const source = element as any;
    const startBinding = source.startBinding ? { ...source.startBinding, elementId: idMap.get(source.startBinding.elementId) ?? source.startBinding.elementId } : source.startBinding;
    const endBinding = source.endBinding ? { ...source.endBinding, elementId: idMap.get(source.endBinding.elementId) ?? source.endBinding.elementId } : source.endBinding;
    const boundElements = source.boundElements?.map((binding: any) => ({ ...binding, id: idMap.get(binding.id) ?? binding.id }));
    return { ...source, id: idMap.get(source.id) ?? source.id, containerId: source.containerId ? idMap.get(source.containerId) ?? source.containerId : source.containerId, startBinding, endBinding, boundElements, groupIds: [...(source.groupIds ?? []), `jv-group-${workflowId}`], customData: { ...(source.customData ?? {}), workflowId } } as ExcalidrawElement;
  });
}
function offsetElements(elements: readonly ExcalidrawElement[], dx: number, dy = 0): ExcalidrawElement[] {
  return elements.map((element) => ({ ...element, x: element.x + dx, y: element.y + dy } as ExcalidrawElement));
}
function elementBounds(elements: readonly ExcalidrawElement[]) {
  return elements.reduce((bounds, element) => ({ left: Math.min(bounds.left, element.x), right: Math.max(bounds.right, element.x + element.width) }), { left: Infinity, right: -Infinity });
}
const defaultExcalidrawAppState = { gridModeEnabled: true, zenModeEnabled: true } as const;

async function renderSession(session: Session, workflows = session.workflows): Promise<ExcalidrawElement[]> {
  const manual = session.boardElements.filter((element) => element.customData?.jarvis !== true && !element.isDeleted);
  const rendered: ExcalidrawElement[] = [];
  let cursor = 80;
  for (const workflow of workflows) {
    if (!workflow.graph.nodes.length) continue;
    const local = tagElements(await dagreRenderer.render(workflow.graph), workflow.id);
    const bounds = elementBounds(local);
    const shifted = offsetElements(local, cursor - bounds.left, 40);
    rendered.push(...shifted);
    cursor += Math.max(520, bounds.right - bounds.left + 180);
  }
  return [...manual, ...rendered];
}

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
  const upgradedSessionIds = useRef(new Set<string>());
  const rightPressTimer = useRef<number | null>(null);
  const rightPressStartedAt = useRef<number | null>(null);
  const longRightPress = useRef(false);
  const activeSession = useMemo(() => workspace.sessions.find((item) => item.id === workspace.activeSessionId) ?? null, [workspace]);
  const activeWorkflow = useMemo(() => activeSession?.workflows.find((item) => item.id === workspace.activeWorkflowId) ?? activeSession?.workflows[0] ?? null, [activeSession, workspace.activeWorkflowId]);

  useEffect(() => { getHealth().then(setHealth).catch((reason: unknown) => setHealthError(reason instanceof Error ? reason.message : "Backend unavailable")); }, []);
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".whiteboard");
    if (!root) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 2) return;
      rightPressStartedAt.current = performance.now();
      longRightPress.current = false;
      rightPressTimer.current = window.setTimeout(() => {
        longRightPress.current = true;
        api?.updateScene({ appState: { activeTool: { type: "hand", customType: null } } as never });
      }, 900);
    };
    const finishRightPress = () => {
      if (rightPressStartedAt.current === null) return;
      if (rightPressTimer.current !== null) window.clearTimeout(rightPressTimer.current);
      if (longRightPress.current) api?.updateScene({ appState: { activeTool: { type: "selection", customType: null } } as never });
      rightPressStartedAt.current = null;
    };
    const onContextMenu = (event: MouseEvent) => {
      const elapsed = rightPressStartedAt.current === null ? 0 : performance.now() - rightPressStartedAt.current;
      if (longRightPress.current || elapsed >= 900) {
        event.preventDefault();
        longRightPress.current = false;
        finishRightPress();
      }
    };
    root.addEventListener("pointerdown", onPointerDown, true);
    root.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("pointerup", finishRightPress, true);
    window.addEventListener("pointercancel", finishRightPress, true);
    window.addEventListener("mouseup", finishRightPress, true);
    return () => {
      if (rightPressTimer.current !== null) window.clearTimeout(rightPressTimer.current);
      root.removeEventListener("pointerdown", onPointerDown, true);
      root.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("pointerup", finishRightPress, true);
      window.removeEventListener("pointercancel", finishRightPress, true);
      window.removeEventListener("mouseup", finishRightPress, true);
    };
  }, [api]);
  useEffect(() => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const persisted = { ...workspace, sessions: workspace.sessions.map((session) => ({ ...session, workflows: session.workflows.map((workflow) => ({ ...workflow, graphHistory: workflow.graphHistory.slice(-MAX_HISTORY), elements: workflow.elements.filter((element) => !element.isDeleted) })), boardElements: session.boardElements.filter((element) => !element.isDeleted) })) };
      localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(persisted));
    }, 300);
    return () => { if (saveTimer.current !== null) window.clearTimeout(saveTimer.current); };
  }, [workspace]);

  const setSessionBoardElements = (sessionId: string, elements: readonly ExcalidrawElement[]) => {
    setWorkspace((current) => {
      const existing = current.sessions.find((session) => session.id === sessionId);
      if (!existing || sceneFingerprint(existing.boardElements) === sceneFingerprint(elements)) return current;
      return { ...current, sessions: current.sessions.map((session) => session.id === sessionId ? { ...session, boardElements: [...elements] as ExcalidrawElement[], updatedAt: new Date().toISOString() } : session) };
    });
  };

  useEffect(() => {
    if (!api || !activeSession || activeSession.workflows.length === 0 || upgradedSessionIds.current.has(activeSession.id)) return;
    const managed = activeSession.boardElements.filter((element) => element.customData?.jarvis === true);
    if (managed.length > 0 && managed.every((element) => element.customData?.source === "dagre")) { upgradedSessionIds.current.add(activeSession.id); return; }
    upgradedSessionIds.current.add(activeSession.id);
    void renderSession(activeSession).then((elements) => { setSessionBoardElements(activeSession.id, elements); api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER }); if (elements.length) api.scrollToContent(elements, { fitToViewport: true, animate: false }); }).catch((reason) => { console.error("Dagre session render failed", reason); setError("Unable to render this session's workflows."); });
  }, [api, activeSession?.id]);

  const commitExistingWorkflow = async (workflow: Workflow, nextGraph: Graph, addHistory: boolean) => {
    if (!activeSession) return;
    setStatus("rendering");
    const updated: Workflow = { ...workflow, title: nextGraph.title || workflow.title, summary: summarizeGraph(nextGraph), graph: nextGraph, graphHistory: addHistory && !sameGraph(workflow.graph, nextGraph) ? [...workflow.graphHistory, workflow.graph].slice(-MAX_HISTORY) : workflow.graphHistory, updatedAt: new Date().toISOString() };
    const updatedSession = { ...activeSession, workflows: activeSession.workflows.map((item) => item.id === workflow.id ? updated : item) };
    const elements = await renderSession(updatedSession, updatedSession.workflows);
    setWorkspace((current) => ({ ...current, activeSessionId: activeSession.id, activeWorkflowId: workflow.id, sessions: current.sessions.map((session) => session.id === activeSession.id ? { ...updatedSession, boardElements: elements } : session) }));
    setCreatingNew(false); setSessionBoardElements(activeSession.id, elements);
    api?.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER }); if (elements.length) api?.scrollToContent(elements, { fitToViewport: true, animate: true });
    setStatus("idle");
  };

  const commitNewWorkflow = async (nextGraph: Graph) => {
    if (!activeSession) return;
    setStatus("rendering");
    const managed = await dagreRenderer.render(nextGraph);
    const added = newWorkflow(workspace, nextGraph, managed, activeSession.id);
    const newSessionState = added.workspace.sessions.find((session) => session.id === activeSession.id)!;
    const elements = await renderSession(newSessionState, newSessionState.workflows);
    setWorkspace((current) => ({ ...added.workspace, sessions: added.workspace.sessions.map((session) => session.id === activeSession.id ? { ...session, boardElements: elements } : session) }));
    setCreatingNew(false); setSessionBoardElements(activeSession.id, elements); api?.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER }); if (elements.length) api?.scrollToContent(elements, { fitToViewport: true, animate: true }); setStatus("idle");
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
      const metadata = (activeSession?.workflows ?? []).map((workflow) => ({ id: workflow.id, title: workflow.title, summary: workflow.summary, node_labels: workflow.graph.nodes.map((node) => node.label) }));
      const route = await routeWorkflow(transcript, metadata, workspace.activeWorkflowId);
      if (route.action === "clarification") { setClarification(route.question ?? "Which workflow do you want to update?"); setRouteCandidates(route.candidates); setPendingTranscript(transcript); setStatus("idle"); return; }
      const target = route.action === "existing_workflow" ? activeSession?.workflows.find((item) => item.id === route.workflow_id) ?? null : null;
      await executeCommand(transcript, target);
    } catch (reason: unknown) { console.error("Jarvis command failed", reason); setError("Jarvis is unavailable. Please try again."); setStatus("idle"); }
  };

  const chooseWorkflow = async (workflowId: string) => { const target = activeSession?.workflows.find((item) => item.id === workflowId); if (!target || !pendingTranscript) return; setWorkspace((current) => ({ ...current, activeWorkflowId: workflowId })); setStatus("understanding"); setClarification(null); setRouteCandidates([]); try { await executeCommand(pendingTranscript, target); } catch (reason) { console.error(reason); setError("Jarvis is unavailable. Please try again."); setStatus("idle"); } };
  const toggleRecording = async () => { if (recorderState === "recording") { stopRecording(); return; } if (recorderState !== "idle" || status !== "idle") return; try { setError(null); const recording = await recordAudio(setRecorderState); setRecorderState("transcribing"); const result = await transcribeAudio(recording); setCommand(result.text); setError(null); setMessage("Transcript ready. Review it, then click Run Jarvis."); } catch (reason: unknown) { console.error("Voice transcription failed", reason); setError(reason instanceof Error && reason.message.includes("Microphone") ? "Microphone access is required for voice input." : "Voice transcription is unavailable. You can still type your command."); } finally { setRecorderState("idle"); } };
  const undoAiChange = async () => { if (!activeWorkflow || status !== "idle" || activeWorkflow.graphHistory.length === 0) return; const previous = activeWorkflow.graphHistory[activeWorkflow.graphHistory.length - 1]; const trimmed = { ...activeWorkflow, graphHistory: activeWorkflow.graphHistory.slice(0, -1) }; try { await commitExistingWorkflow(trimmed, previous, false); setMessage(previous.title || "Restored previous workflow"); setClarification(null); setError(null); } catch (reason) { console.error(reason); setError("Unable to restore the previous workflow."); setStatus("idle"); } };
  const clearWorkflow = () => { if (!activeSession || !activeWorkflow || !window.confirm(`Clear ${activeWorkflow.title}?`)) return; const cleared = { ...activeWorkflow, graph: emptyGraph(), graphHistory: [], elements: [], summary: "Empty workflow.", updatedAt: new Date().toISOString() }; const elements = activeSession.boardElements.filter((element) => element.customData?.workflowId !== activeWorkflow.id); setWorkspace((current) => ({ ...current, sessions: current.sessions.map((session) => session.id === activeSession.id ? { ...session, boardElements: elements, workflows: session.workflows.map((item) => item.id === cleared.id ? cleared : item) } : session) })); api?.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER }); setMessage("Workflow cleared"); setError(null); };
  const deleteWorkflow = (workflowId: string) => { if (!activeSession) return; const workflow = activeSession.workflows.find((item) => item.id === workflowId); if (!workflow || !window.confirm(`Delete ${workflow.title}? This cannot be undone.`)) return; const workflows = activeSession.workflows.filter((item) => item.id !== workflowId); const elements = activeSession.boardElements.filter((element) => element.customData?.workflowId !== workflowId); const nextWorkflowId = workspace.activeWorkflowId === workflowId ? workflows[0]?.id ?? null : workspace.activeWorkflowId; setWorkspace((current) => ({ ...current, activeWorkflowId: nextWorkflowId, sessions: current.sessions.map((session) => session.id === activeSession.id ? { ...session, workflows, boardElements: elements, updatedAt: new Date().toISOString() } : session) })); api?.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER }); };
  const deleteSession = (sessionId: string) => { const session = workspace.sessions.find((item) => item.id === sessionId); if (!session || !window.confirm(`Delete session ${session.title}? This removes its workflows and drawings.`)) return; const sessions = workspace.sessions.filter((item) => item.id !== sessionId); const nextSession = workspace.activeSessionId === sessionId ? sessions[0] : sessions.find((item) => item.id === workspace.activeSessionId); setWorkspace((current) => ({ ...current, activeSessionId: nextSession?.id ?? null, activeWorkflowId: nextSession?.workflows[0]?.id ?? null, sessions })); };
  const switchWorkflow = (id: string) => { setCreatingNew(false); setWorkspace((current) => ({ ...current, activeWorkflowId: id })); setMessage(""); setError(null); setClarification(null); };
  const switchSession = (session: Session) => { setCreatingNew(false); setWorkspace((current) => ({ ...current, activeSessionId: session.id, activeWorkflowId: session.workflows[0]?.id ?? null })); setMessage(""); setError(null); setClarification(null); };
  const beginNewWorkflow = () => { if (!activeSession) return; setCreatingNew(true); setMessage("Describe the new workflow. It will be added beside the workflows in this session."); setError(null); setClarification(null); };
  const beginNewSession = () => { const created = newSession(workspace); setWorkspace(created.workspace); setCreatingNew(true); setMessage("Describe the first workflow for this new session."); setError(null); setClarification(null); };
  const triggerHistory = (testId: "button-undo" | "button-redo") => document.querySelector<HTMLButtonElement>(`.excalidraw [data-testid="${testId}"]`)?.click();
  const backendStatus = health ? "Connected" : healthError ? "Disconnected" : "Checking…"; const busy = status !== "idle";

  return <main className="app-shell"><header className="topbar"><div className="brand"><h1>Jarvis</h1><span>Voice-to-Whiteboard Demo</span>{activeSession && <small>{activeSession.title}</small>}</div><div className="backend-status" aria-label={`Backend ${backendStatus}`}><span>Backend</span><span className={`status-dot ${health ? "connected" : healthError ? "disconnected" : "checking"}`} /><strong className={health ? "connected" : healthError ? "disconnected" : "checking"}>{backendStatus}</strong></div><div className="history-controls"><button type="button" aria-label="Undo AI Change" disabled={!activeWorkflow?.graphHistory.length || busy} onClick={() => void undoAiChange()}>↶ <span>AI</span></button><button type="button" aria-label="Undo" onClick={() => triggerHistory("button-undo")}>↶</button><button type="button" aria-label="Redo" onClick={() => triggerHistory("button-redo")}>↷</button></div><button className="clear-board" type="button" disabled={!activeWorkflow} onClick={clearWorkflow}>Clear Workflow</button></header>
    {(error || clarification || message || busy) && <div className={error ? "error-banner" : clarification ? "clarification-banner" : "diagram-status"}><span>{busy ? (status === "understanding" ? "Jarvis is routing and understanding…" : "Updating workflow…") : clarification ? clarification : error ?? message}</span>{clarification && routeCandidates.length > 0 && <div className="workflow-choices">{routeCandidates.map((id) => { const item = activeSession?.workflows.find((workflow) => workflow.id === id); return item ? <button key={id} onClick={() => void chooseWorkflow(id)}>{item.title}</button> : null; })}</div>}</div>}
    <div className="workspace-layout"><aside className="workflow-sidebar" aria-label="Sessions"><div className="sidebar-heading"><strong>Sessions</strong><span>{workspace.sessions.length}</span></div><div className="session-list">{workspace.sessions.map((session) => <div className="session-row" key={session.id}><button className={`session-card ${session.id === workspace.activeSessionId ? "active" : ""}`} onClick={() => switchSession(session)}><strong>{session.title}</strong><small>{session.workflows.length} workflows</small></button><button className="card-menu" aria-label={`Session menu for ${session.title}`} onClick={(event) => { event.stopPropagation(); deleteSession(session.id); }}>⋮</button></div>)}</div>{activeSession && <><div className="sidebar-subheading">Workflows in this session</div><div className="workflow-list">{activeSession.workflows.map((workflow) => <div className="workflow-row" key={workflow.id}><button className={`workflow-card ${workflow.id === workspace.activeWorkflowId && !creatingNew ? "active" : ""}`} onClick={() => switchWorkflow(workflow.id)}><strong>{workflow.title}</strong><span>{workflow.summary}</span><small>{workflow.graph.nodes.length} nodes</small></button><button className="card-menu" aria-label={`Workflow menu for ${workflow.title}`} onClick={(event) => { event.stopPropagation(); deleteWorkflow(workflow.id); }}>⋮</button></div>)}</div><button className={`new-workflow ${creatingNew ? "active" : ""}`} onClick={beginNewWorkflow}>+ New Workflow</button></>}<button className="new-session" onClick={beginNewSession}>+ New Session</button></aside>
      <section className="whiteboard" aria-label="Whiteboard"><div className="active-workflow-title">{creatingNew ? "New workflow in session" : activeSession ? `${activeSession.title} · ${activeSession.workflows.length} workflows` : "No session yet"}</div><Excalidraw key={creatingNew ? `new-${activeSession?.id ?? "session"}` : activeSession?.id ?? "empty"} initialData={{ elements: activeSession?.boardElements ?? [], appState: defaultExcalidrawAppState }} excalidrawAPI={setApi} onChange={(next) => { if (activeSession) setSessionBoardElements(activeSession.id, next as ExcalidrawElement[]); }} /></section></div>
    <CommandInput command={command} busy={busy} recorderState={recorderState} onChange={setCommand} onSubmit={() => void runCommand()} onMicToggle={() => void toggleRecording()} /></main>;
}
