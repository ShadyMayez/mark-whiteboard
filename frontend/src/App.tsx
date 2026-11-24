import { useEffect, useMemo, useRef, useState } from "react";
import { CaptureUpdateAction, Excalidraw } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import "@excalidraw/excalidraw/index.css";
import { CommandInput } from "./components/CommandInput";
import { EditingBarHistory } from "./components/EditingBarHistory";
import type { Graph } from "./graph/types";
import { dagreRenderer, RENDERER_SOURCE } from "./graph/dagreRenderer";
import { BOARD_BACKGROUND, MANUAL_STROKE_COLOR } from "./graph/theme";
import { getHealth, interpretCommand, parseCommand, routeWorkflow, transcribeAudio, type HealthResponse } from "./services/api";
import { recordAudio, stopRecording, type RecorderState } from "./services/audioRecorder";
import type { FridayState } from "./services/fridayState";
import { FridayAssistant, cleanFridayTranscript, type FridayCaptureMetrics } from "./services/wakeListener";
import { emptyGraph, MAX_HISTORY, newSession, newWorkflow, summarizeGraph, type Session, type Workflow, type Workspace } from "./workspace";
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
    return { ...source, id: idMap.get(source.id) ?? source.id, containerId: source.containerId ? idMap.get(source.containerId) ?? source.containerId : source.containerId, startBinding, endBinding, boundElements, groupIds: [...(source.groupIds ?? []).map((group: string) => `jv-${workflowId}-${group}`), `jv-group-${workflowId}`], customData: { ...(source.customData ?? {}), workflowId } } as ExcalidrawElement;
  });
}
function offsetElements(elements: readonly ExcalidrawElement[], dx: number, dy = 0): ExcalidrawElement[] {
  return elements.map((element) => ({ ...element, x: element.x + dx, y: element.y + dy } as ExcalidrawElement));
}
function elementBounds(elements: readonly ExcalidrawElement[]) {
  return elements.reduce((bounds, element) => ({ left: Math.min(bounds.left, element.x), right: Math.max(bounds.right, element.x + element.width) }), { left: Infinity, right: -Infinity });
}
const defaultExcalidrawAppState = {
  gridModeEnabled: false,
  zenModeEnabled: true,
  theme: "dark",
  viewBackgroundColor: BOARD_BACKGROUND,
  currentItemStrokeColor: MANUAL_STROKE_COLOR,
  currentItemFontFamily: 6,
  currentItemRoughness: 0,
  currentItemStrokeWidth: 2,
} as const;
type CommandOutcome = "applied" | "route_clarification" | "clarification" | "failed";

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

function extractChoicesFromQuestion(question: string): string[] {
  const match = question.match(/(?:connect\s+from|from)\s+(.+?)\s+to\s+(.+?),\s+or\s+(?:from\s+)?(.+?)\s+to\s+(.+?)(?:\?|$)/i);
  if (match) {
    const [, a, b, c, d] = match;
    return [`${a.trim()} → ${b.trim()}`, `${c.trim()} → ${d.trim()}`];
  }
  return [];
}

export interface AppProps {
  initialWorkspace: Workspace;
  /** Called (debounced) with the workspace to store: the browser in local mode, the user's container when signed in. */
  persistWorkspace: (workspace: Workspace) => void;
  account?: { email: string; onSignOut: () => void };
}

export function App({ initialWorkspace, persistWorkspace, account }: AppProps) {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>(initialWorkspace);
  const [command, setCommand] = useState("");
  const [status, setStatus] = useState<"idle" | "understanding" | "choosing" | "rendering">("idle");
  const [message, setMessage] = useState("");
  const [lastCommand, setLastCommand] = useState("");
  const [voiceStage, setVoiceStage] = useState<"listening" | "transcribing" | "understanding" | "choosing" | "updating" | "done" | null>(null);
  const [rawTranscript, setRawTranscript] = useState("");
  const [parsedTranscript, setParsedTranscript] = useState("");
  const [autoRunVoice, setAutoRunVoice] = useState(true);
  const [voiceMetrics, setVoiceMetrics] = useState<{ asrMs: number; wakeToListeningMs?: number; commandAudioMs?: number; endpointDelayMs?: number; plannerMs?: number; renderMs?: number; totalMs?: number } | null>(null);
  const [fridayState, setFridayState] = useState<FridayState>("disabled");
  const [clarification, setClarification] = useState<string | null>(null);
  const [clarificationChoices, setClarificationChoices] = useState<string[]>([]);
  const [routeCandidates, setRouteCandidates] = useState<string[]>([]);
  const [pendingTranscript, setPendingTranscript] = useState<string | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recorderState, setRecorderState] = useState<RecorderState>("idle");
  const [fridayDuration, setFridayDuration] = useState<number>(0);
  const [showTextInput, setShowTextInput] = useState(false);
  const [boardHost, setBoardHost] = useState<HTMLElement | null>(null);
  const undoAiRef = useRef<() => void>(() => undefined);
  const fridayTimerRef = useRef<number | null>(null);
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const typing = ["INPUT", "TEXTAREA"].includes((e.target as HTMLElement)?.tagName);
      if (e.key === "/" && !typing) {
        e.preventDefault();
        setShowTextInput((v) => !v);
      }
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === "KeyZ" && !typing) {
        e.preventDefault();
        e.stopPropagation();
        undoAiRef.current();
      }
    };
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, []);

  useEffect(() => {
    if (fridayState === "recording_command") {
      setFridayDuration(0);
      const started = performance.now();
      fridayTimerRef.current = window.setInterval(() => {
        setFridayDuration(Math.floor((performance.now() - started) / 1000));
      }, 1000);
    } else {
      if (fridayTimerRef.current !== null) {
        window.clearInterval(fridayTimerRef.current);
        fridayTimerRef.current = null;
      }
      setFridayDuration(0);
    }
    return () => {
      if (fridayTimerRef.current !== null) {
        window.clearInterval(fridayTimerRef.current);
        fridayTimerRef.current = null;
      }
    };
  }, [fridayState]);
  const voicePipelineStartedAt = useRef<number | null>(null);
  const fridayAssistant = useRef<FridayAssistant | null>(null);
  const runCommandRef = useRef<(command: string) => Promise<CommandOutcome>>(async () => "failed");
  const upgradedSessionIds = useRef(new Set<string>());
  const activeSession = useMemo(() => workspace.sessions.find((item) => item.id === workspace.activeSessionId) ?? null, [workspace]);
  const activeWorkflow = useMemo(() => activeSession?.workflows.find((item) => item.id === workspace.activeWorkflowId) ?? activeSession?.workflows[0] ?? null, [activeSession, workspace.activeWorkflowId]);

  useEffect(() => { getHealth().then(setHealth).catch((reason: unknown) => setHealthError(reason instanceof Error ? reason.message : "Backend unavailable")); }, []);
  useEffect(() => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const persisted = { ...workspace, sessions: workspace.sessions.map((session) => ({ ...session, workflows: session.workflows.map((workflow) => ({ ...workflow, graphHistory: workflow.graphHistory.slice(-MAX_HISTORY), elements: workflow.elements.filter((element) => !element.isDeleted) })), boardElements: session.boardElements.filter((element) => !element.isDeleted) })) };
      persistWorkspace(persisted as Workspace);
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
    if (managed.length > 0 && managed.every((element) => element.customData?.source === RENDERER_SOURCE)) { upgradedSessionIds.current.add(activeSession.id); return; }
    upgradedSessionIds.current.add(activeSession.id);
    void renderSession(activeSession).then((elements) => { setSessionBoardElements(activeSession.id, elements); api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER }); if (elements.length) api.scrollToContent(elements, { fitToViewport: true, viewportZoomFactor: 0.85, animate: false }); }).catch((reason) => { console.error("Dagre session render failed", reason); setError("Unable to render this session's workflows."); });
  }, [api, activeSession?.id]);

  const commitExistingWorkflow = async (workflow: Workflow, nextGraph: Graph, addHistory: boolean, fromFriday = false) => {
    if (fromFriday) setFridayState("updating");
    setStatus("rendering"); setVoiceStage((current) => current ? "updating" : null);
    try {
      const targetSession = activeSession ?? workspace.sessions.find((s) => s.workflows.some((w) => w.id === workflow.id)) ?? workspace.sessions[0];
      if (!targetSession) return;
      const updated: Workflow = { ...workflow, title: nextGraph.title || workflow.title, summary: summarizeGraph(nextGraph), graph: nextGraph, graphHistory: addHistory && !sameGraph(workflow.graph, nextGraph) ? [...workflow.graphHistory, workflow.graph].slice(-MAX_HISTORY) : workflow.graphHistory, updatedAt: new Date().toISOString() };
      const updatedSession = { ...targetSession, workflows: targetSession.workflows.map((item) => item.id === workflow.id ? updated : item) };
      const elements = await renderSession(updatedSession, updatedSession.workflows);
      setWorkspace((current) => ({ ...current, activeSessionId: targetSession.id, activeWorkflowId: workflow.id, sessions: current.sessions.map((session) => session.id === targetSession.id ? { ...updatedSession, boardElements: elements } : session) }));
      setCreatingNew(false); setSessionBoardElements(targetSession.id, elements);
      api?.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER }); if (elements.length) api?.scrollToContent(elements, { fitToViewport: true, viewportZoomFactor: 0.85, animate: true });
    } catch (reason) {
      console.error("Failed to commit existing workflow", reason);
    } finally {
      setStatus("idle");
    }
  };

  const commitNewWorkflow = async (nextGraph: Graph, fromFriday = false) => {
    if (fromFriday) setFridayState("updating");
    setStatus("rendering"); setVoiceStage((current) => current ? "updating" : null);
    try {
      const managed = await dagreRenderer.render(nextGraph);
      const targetSessionId = activeSession?.id ?? workspace.sessions[0]?.id ?? "s1";
      const added = newWorkflow(workspace, nextGraph, managed, targetSessionId);
      const effectiveSessionId = added.workspace.activeSessionId ?? targetSessionId;
      const newSessionState = added.workspace.sessions.find((session) => session.id === effectiveSessionId) ?? added.workspace.sessions[0];
      if (newSessionState) {
        const elements = await renderSession(newSessionState, newSessionState.workflows);
        setWorkspace({
          ...added.workspace,
          sessions: added.workspace.sessions.map((session) => session.id === newSessionState.id ? { ...session, boardElements: elements } : session),
        });
        setCreatingNew(false);
        setSessionBoardElements(newSessionState.id, elements);
        api?.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
        if (elements.length) api?.scrollToContent(elements, { fitToViewport: true, viewportZoomFactor: 0.85, animate: true });
      }
    } catch (reason) {
      console.error("Failed to render/commit new workflow", reason);
    } finally {
      setStatus("idle");
    }
  };

  const executeCommand = async (transcript: string, target: Workflow | null, fromFriday = false): Promise<CommandOutcome> => {
    const result = await interpretCommand(transcript, target?.graph ?? emptyGraph());
    if (result.status === "clarification") {
      const q = result.question ?? "Mark needs clarification.";
      const choices = (result.choices && result.choices.length > 0) ? result.choices : extractChoicesFromQuestion(q);
      setClarification(q);
      setClarificationChoices(choices);
      setStatus("idle");
      if (fromFriday) setFridayState("clarification");
      return "clarification";
    }
    if (result.status !== "applied" || !result.graph) {
      const errorMsg = result.errors.includes("AI planner is unavailable.") ? "AI planner is unavailable." : "I couldn't apply that workflow change.";
      setError(errorMsg);
      setStatus("idle");
      return "failed";
    }
    const renderStartedAt = performance.now();
    if (target) await commitExistingWorkflow(target, result.graph, true, fromFriday); else await commitNewWorkflow(result.graph, fromFriday);
    if (voicePipelineStartedAt.current !== null) {
      const totalMs = performance.now() - voicePipelineStartedAt.current;
      setVoiceMetrics((current) => ({ ...current, asrMs: current?.asrMs ?? 0, plannerMs: result.timings_ms.llm, renderMs: performance.now() - renderStartedAt, totalMs }));
      voicePipelineStartedAt.current = null;
    }
    const outcome = result.summary ?? result.reply ?? "Done";
    setMessage(outcome); setLastCommand(`${outcome} — ${target?.title ?? result.graph.title}`); setCommand(""); setPendingTranscript(null); setClarificationChoices([]); setRouteCandidates([]);
    return "applied";
  };

  const runCommand = async (requestedCommand = command, fromFriday = false): Promise<CommandOutcome> => {
    const transcript = requestedCommand.trim(); if (!transcript || status !== "idle") return "failed";
    setStatus("understanding"); setError(null); setClarification(null); setClarificationChoices([]); setRouteCandidates([]);
    try {
      if (fromFriday) setFridayState("routing");
      if (creatingNew) { if (fromFriday) setFridayState("understanding"); const outcome = await executeCommand(transcript, null, fromFriday); setVoiceStage((current) => current && outcome === "applied" ? "done" : null); return outcome; }
      setStatus("choosing"); setVoiceStage((current) => current ? "choosing" : null);
      const metadata = (activeSession?.workflows ?? []).map((workflow) => ({ id: workflow.id, title: workflow.title, summary: workflow.summary, node_labels: workflow.graph.nodes.map((node) => node.label) }));
      const route = await routeWorkflow(transcript, metadata, workspace.activeWorkflowId);
      if (route.action === "clarification") { setClarification(route.question ?? "Which workflow do you want to update?"); setRouteCandidates(route.candidates); setPendingTranscript(transcript); setStatus("idle"); setVoiceStage("choosing"); if (fromFriday) setFridayState("clarification"); return "route_clarification"; }
      const target = route.action === "existing_workflow" ? activeSession?.workflows.find((item) => item.id === route.workflow_id) ?? null : null;
      setStatus("understanding"); setVoiceStage((current) => current ? "understanding" : null);
      if (fromFriday) setFridayState("understanding");
      const outcome = await executeCommand(transcript, target, fromFriday);
      setVoiceStage((current) => current && outcome === "applied" ? "done" : null);
      return outcome;
    } catch (reason: unknown) { console.error("Mark command failed", reason); setError("Mark is unavailable. Please try again."); setStatus("idle"); return "failed"; }
  };
  runCommandRef.current = (nextCommand) => runCommand(nextCommand, true);

  const disableFriday = async () => {
    const assistant = fridayAssistant.current;
    fridayAssistant.current = null;
    if (assistant) await assistant.disable(); else setFridayState("disabled");
  };

  const processFridayCommand = async (audio: Blob, captureMetrics: FridayCaptureMetrics, realtimeTranscript?: string) => {
    voicePipelineStartedAt.current = performance.now();
    setVoiceStage("transcribing");
    try {
      let rawText = realtimeTranscript;
      let durationMs = captureMetrics.commandAudioMs;
      if (!rawText) {
        const result = await transcribeAudio(audio);
        rawText = result.text;
        durationMs = result.duration_ms;
      }
      setVoiceMetrics({ asrMs: durationMs, ...captureMetrics });
      setRawTranscript(rawText);
      const cleaned = cleanFridayTranscript(rawText);
      setParsedTranscript(cleaned);
      setCommand(cleaned);
      if (!cleaned) {
        setClarification("I didn't catch a command.");
        setVoiceStage(null);
        await fridayAssistant.current?.rearm();
        return;
      }
      const outcome = await runCommandRef.current(cleaned);
      if (outcome !== "route_clarification") await fridayAssistant.current?.rearm();
    } catch (reason) {
      console.error("Mark command transcription failed", reason);
      setFridayState("error");
      setVoiceStage(null);
      voicePipelineStartedAt.current = null;
      setError(reason instanceof Error ? reason.message : "Voice transcription is unavailable. You can still type your command.");
      await fridayAssistant.current?.rearm();
    }
  };

  const startMarkAssistant = async () => {
    if (fridayAssistant.current) {
      if (fridayAssistant.current.currentState === "disabled" || fridayAssistant.current.currentState === "error") {
        await fridayAssistant.current.enable().catch(() => undefined);
      }
      return;
    }
    const assistant = new FridayAssistant({
      onState: setFridayState,
      onCommand: processFridayCommand,
      onPartialTranscript: (text) => {
        if (text) {
          setCommand(text);
        }
      },
      onCancel: () => {
        setMessage("Command cancelled. Waiting for Mark…");
        setVoiceStage(null);
      },
      onMaxTimeout: () => {
        setMessage("Recording reached maximum duration.");
      },
      onNoSpeech: () => {
        setMessage("Mark did not hear a command. Waiting for Mark again.");
        setVoiceStage(null);
        setCommand("");
      },
      onFalseWake: () => {
        // Heard "market", "مركز", … rather than "Mark": drop it quietly.
        setVoiceStage(null);
        setCommand("");
      },
      onError: (reason) => {
        console.info("Mark wake listener error:", reason.message);
        if (reason.message.includes("Microphone access was denied") || reason.message.includes("permission")) {
          setError("Microphone permission required for Mark voice control.");
        }
      },
    });
    fridayAssistant.current = assistant;
    try {
      await assistant.enable();
    } catch (err) {
      console.warn("Auto-start Mark assistant deferred:", err);
    }
  };

  useEffect(() => {
    void startMarkAssistant();
    const handleGesture = () => {
      if (!fridayAssistant.current || fridayAssistant.current.currentState === "disabled" || fridayAssistant.current.currentState === "error") {
        void startMarkAssistant();
      }
    };
    window.addEventListener("click", handleGesture);
    window.addEventListener("keydown", handleGesture);
    return () => {
      window.removeEventListener("click", handleGesture);
      window.removeEventListener("keydown", handleGesture);
      void fridayAssistant.current?.disable();
      fridayAssistant.current = null;
    };
  }, []);

  const chooseWorkflow = async (workflowId: string) => { const target = activeSession?.workflows.find((item) => item.id === workflowId); if (!target || !pendingTranscript) return; const fromFriday = fridayState === "routing" || fridayState === "clarification"; setWorkspace((current) => ({ ...current, activeWorkflowId: workflowId })); setStatus("understanding"); setVoiceStage((current) => current ? "understanding" : null); if (fromFriday) setFridayState("understanding"); setClarification(null); setClarificationChoices([]); setRouteCandidates([]); try { const outcome = await executeCommand(pendingTranscript, target, fromFriday); setVoiceStage((current) => current && outcome === "applied" ? "done" : null); if (fromFriday && outcome !== "route_clarification") await fridayAssistant.current?.rearm(); } catch (reason) { console.error(reason); setError("Mark is unavailable. Please try again."); setStatus("idle"); if (fromFriday) await fridayAssistant.current?.rearm(); } };

  const handleClarificationChoice = async (choice: string) => {
    setClarification(null);
    setClarificationChoices([]);
    let cmd = choice;
    if (choice.includes("→")) {
      const [fromNode, toNode] = choice.split("→").map((s) => s.trim());
      cmd = `connect from ${fromNode} to ${toNode}`;
    }
    await runCommand(cmd);
  };
  const toggleRecording = async () => {
    if (recorderState === "recording") { voicePipelineStartedAt.current = performance.now(); stopRecording(); return; }
    if (recorderState !== "idle" || status !== "idle") return;
    try {
      setError(null); setVoiceStage("listening");
      const recording = await recordAudio(setRecorderState, (partial) => {
        if (partial) setCommand(partial);
      });
      setRecorderState("transcribing"); setVoiceStage("transcribing");
      let text = recording.transcript?.trim() ?? "";
      let durationMs = 0;
      if (!text) {
        const result = await transcribeAudio(recording.audio);
        text = result.text;
        durationMs = result.duration_ms;
      }
      setVoiceMetrics({ asrMs: durationMs });
      setRawTranscript(text);
      const parsed = await parseCommand(text);
      setParsedTranscript(parsed.command);
      setCommand(parsed.command);
      if (!parsed.command) { setClarification(parsed.clarification ?? "I didn't catch a command."); setMessage(""); setVoiceStage(null); return; }
      setError(null); setMessage(autoRunVoice ? "Transcript captured. Running Mark…" : "Transcript ready. Review it, then click Run Mark.");
      if (autoRunVoice) await runCommand(parsed.command);
    } catch (reason: unknown) {
      console.error("Voice transcription failed", reason);
      setVoiceStage(null);
      voicePipelineStartedAt.current = null;
      setError(reason instanceof Error && reason.message.includes("Microphone") ? "Microphone access is required for voice input." : "Voice transcription is unavailable. You can still type your command.");
    } finally { setRecorderState("idle"); }
  };
  const undoAiChange = async () => { if (!activeWorkflow || status !== "idle" || activeWorkflow.graphHistory.length === 0) return; const previous = activeWorkflow.graphHistory[activeWorkflow.graphHistory.length - 1]; const trimmed = { ...activeWorkflow, graphHistory: activeWorkflow.graphHistory.slice(0, -1) }; try { await commitExistingWorkflow(trimmed, previous, false); setMessage(previous.title || "Restored previous workflow"); setClarification(null); setClarificationChoices([]); setError(null); } catch (reason) { console.error(reason); setError("Unable to restore the previous workflow."); setStatus("idle"); } };
  const clearWorkflow = () => { if (!activeSession || !activeWorkflow || !window.confirm(`Clear ${activeWorkflow.title}?`)) return; const cleared = { ...activeWorkflow, graph: emptyGraph(), graphHistory: [], elements: [], summary: "Empty workflow.", updatedAt: new Date().toISOString() }; const elements = activeSession.boardElements.filter((element) => element.customData?.workflowId !== activeWorkflow.id); setWorkspace((current) => ({ ...current, sessions: current.sessions.map((session) => session.id === activeSession.id ? { ...session, boardElements: elements, workflows: session.workflows.map((item) => item.id === cleared.id ? cleared : item) } : session) })); api?.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER }); setMessage("Workflow cleared"); setClarificationChoices([]); setError(null); };
  const deleteWorkflow = (workflowId: string) => { if (!activeSession) return; const workflow = activeSession.workflows.find((item) => item.id === workflowId); if (!workflow || !window.confirm(`Delete ${workflow.title}? This cannot be undone.`)) return; const workflows = activeSession.workflows.filter((item) => item.id !== workflowId); const elements = activeSession.boardElements.filter((element) => element.customData?.workflowId !== workflowId); const nextWorkflowId = workspace.activeWorkflowId === workflowId ? workflows[0]?.id ?? null : workspace.activeWorkflowId; setWorkspace((current) => ({ ...current, activeWorkflowId: nextWorkflowId, sessions: current.sessions.map((session) => session.id === activeSession.id ? { ...session, workflows, boardElements: elements, updatedAt: new Date().toISOString() } : session) })); api?.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER }); };
  const deleteSession = (sessionId: string) => { const session = workspace.sessions.find((item) => item.id === sessionId); if (!session || !window.confirm(`Delete session ${session.title}? This removes its workflows and drawings.`)) return; const sessions = workspace.sessions.filter((item) => item.id !== sessionId); const nextSession = workspace.activeSessionId === sessionId ? sessions[0] : sessions.find((item) => item.id === workspace.activeSessionId); setWorkspace((current) => ({ ...current, activeSessionId: nextSession?.id ?? null, activeWorkflowId: nextSession?.workflows[0]?.id ?? null, sessions })); };
  const switchWorkflow = (id: string) => { setCreatingNew(false); setWorkspace((current) => ({ ...current, activeWorkflowId: id })); setMessage(""); setError(null); setClarification(null); setClarificationChoices([]); };
  const switchSession = (session: Session) => { setCreatingNew(false); setWorkspace((current) => ({ ...current, activeSessionId: session.id, activeWorkflowId: session.workflows[0]?.id ?? null })); setMessage(""); setError(null); setClarification(null); setClarificationChoices([]); };
  const beginNewWorkflow = () => { if (!activeSession) return; setCreatingNew(true); setMessage("Describe the new workflow. It will be added beside the workflows in this session."); setError(null); setClarification(null); setClarificationChoices([]); };
  const beginNewSession = () => { const created = newSession(workspace); setWorkspace(created.workspace); setCreatingNew(true); setMessage("Describe the first workflow for this new session."); setError(null); setClarification(null); setClarificationChoices([]); };
  undoAiRef.current = () => { void undoAiChange(); };
  const backendStatus = health ? "Connected" : healthError ? "Disconnected" : "Checking…"; const busy = status !== "idle";
  const stageLabel = voiceStage === "listening" ? "Listening…" : voiceStage === "transcribing" ? "Transcribing…" : voiceStage === "understanding" ? "Understanding…" : voiceStage === "choosing" ? "Choosing workflow…" : voiceStage === "updating" ? "Updating workflow…" : voiceStage === "done" ? "Done" : null;

  const stopMark = async () => {
    if (fridayAssistant.current?.currentState === "recording_command") {
      await fridayAssistant.current.cancel();
    } else if (recorderState === "recording") {
      stopRecording();
      setRecorderState("idle");
    }
    setStatus("idle");
    setVoiceStage(null);
    setFridayState("waiting");
    await fridayAssistant.current?.rearm();
    setMessage("");
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="vocus-logo" aria-label="vocus studios"><b>vocus</b><i /><em>studios</em></span>
          <span className="brand-divider" aria-hidden="true" />
          <h1>Mark</h1>
          <span>AI Voice Whiteboard</span>
          {activeSession && <small>{activeSession.title}</small>}
        </div>
        <div className="backend-status" aria-label={`Backend ${backendStatus}`}>
          <span>Backend</span>
          <span className={`status-dot ${health ? "connected" : healthError ? "disconnected" : "checking"}`} />
          <strong className={health ? "connected" : healthError ? "disconnected" : "checking"}>{backendStatus}</strong>
        </div>
        <button
          className="type-cmd-btn"
          type="button"
          title="Type a command manually (or press /)"
          onClick={() => setShowTextInput((v) => !v)}
        >
          ⌨ Type
        </button>
        <button className="clear-board" type="button" disabled={!activeWorkflow} onClick={clearWorkflow}>
          Clear Workflow
        </button>
        {account && (
          <div className="account-chip" title={account.email}>
            <span className="account-avatar" aria-hidden="true">{account.email.slice(0, 1).toUpperCase()}</span>
            <span className="account-email">{account.email}</span>
            <button type="button" className="account-signout" onClick={account.onSignOut}>Sign out</button>
          </div>
        )}
      </header>

      {(error || clarification) && (
        <div className={error ? "error-banner" : "clarification-banner"}>
          <span>{error ?? clarification}</span>
          {clarification && routeCandidates.length > 0 && (
            <div className="workflow-choices">
              {routeCandidates.map((id) => {
                const item = activeSession?.workflows.find((workflow) => workflow.id === id);
                return item ? (
                  <button key={id} onClick={() => void chooseWorkflow(id)}>
                    {item.title}
                  </button>
                ) : null;
              })}
            </div>
          )}
          {clarification && clarificationChoices.length > 0 && (
            <div className="clarification-choices">
              {clarificationChoices.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  className="choice-btn"
                  onClick={() => void handleClarificationChoice(choice)}
                >
                  {choice}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="dismiss-banner-btn"
            style={{ marginLeft: "auto", background: "transparent", border: 0, cursor: "pointer", fontWeight: "bold" }}
            onClick={() => { setError(null); setClarification(null); setClarificationChoices([]); }}
          >
            ✕
          </button>
        </div>
      )}

      <div className="workspace-layout">
        <aside className="workflow-sidebar" aria-label="Sessions">
          <div className="sidebar-heading">
            <strong>Sessions</strong>
            <span>{workspace.sessions.length}</span>
          </div>
          <div className="session-list">
            {workspace.sessions.map((session) => (
              <div className="session-row" key={session.id}>
                <button
                  className={`session-card ${session.id === workspace.activeSessionId ? "active" : ""}`}
                  onClick={() => switchSession(session)}
                >
                  <strong>{session.title}</strong>
                  <small>{session.workflows.length} workflows</small>
                </button>
                <button
                  className="card-menu"
                  aria-label={`Session menu for ${session.title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    deleteSession(session.id);
                  }}
                >
                  ⋮
                </button>
              </div>
            ))}
          </div>
          {activeSession && (
            <>
              <div className="sidebar-subheading">Workflows in this session</div>
              <div className="workflow-list">
                {activeSession.workflows.map((workflow) => (
                  <div className="workflow-row" key={workflow.id}>
                    <button
                      className={`workflow-card ${workflow.id === workspace.activeWorkflowId && !creatingNew ? "active" : ""}`}
                      onClick={() => switchWorkflow(workflow.id)}
                    >
                      <strong>{workflow.title}</strong>
                      <span>{workflow.summary}</span>
                      <small>{workflow.graph.nodes.length} nodes</small>
                    </button>
                    <button
                      className="card-menu"
                      aria-label={`Workflow menu for ${workflow.title}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        deleteWorkflow(workflow.id);
                      }}
                    >
                      ⋮
                    </button>
                  </div>
                ))}
              </div>
              <button className={`new-workflow ${creatingNew ? "active" : ""}`} onClick={beginNewWorkflow}>
                + New Workflow
              </button>
            </>
          )}
          <button className="new-session" onClick={beginNewSession}>
            + New Session
          </button>
        </aside>

        <section className="whiteboard" aria-label="Whiteboard" ref={setBoardHost}>
          <div className="active-workflow-title">
            {creatingNew
              ? "New workflow in session"
              : activeSession
              ? `${activeSession.title} · ${activeSession.workflows.length} workflows`
              : "No session yet"}
          </div>
          <Excalidraw
            key={creatingNew ? `new-${activeSession?.id ?? "session"}` : activeSession?.id ?? "empty"}
            theme="dark"
            initialData={{ elements: activeSession?.boardElements ?? [], appState: defaultExcalidrawAppState }}
            excalidrawAPI={setApi}
            onChange={(next) => {
              if (activeSession) setSessionBoardElements(activeSession.id, next as ExcalidrawElement[]);
            }}
          />
          <EditingBarHistory host={boardHost} canUndoAi={!!activeWorkflow?.graphHistory.length && !busy} onUndoAi={() => void undoAiChange()} />
        </section>
      </div>

      <CommandInput
        command={command}
        busy={busy}
        recorderState={recorderState}
        fridayState={fridayState}
        onChange={setCommand}
        onSubmit={() => void runCommand()}
        onStop={() => void stopMark()}
        onMicToggle={() => void toggleRecording()}
        showTextInput={showTextInput}
        onCloseTextInput={() => setShowTextInput(false)}
      />
    </main>
  );
}
