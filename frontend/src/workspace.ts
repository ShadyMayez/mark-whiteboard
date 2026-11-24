import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { Graph } from "./graph/types";

export const WORKSPACE_STORAGE_KEY = "jarvis-whiteboard-workspace-v4";
export const WORKSPACE_V3_STORAGE_KEY = "jarvis-whiteboard-workspace-v3";
export const BOARD_V2_STORAGE_KEY = "jarvis-whiteboard-board-v2";
export const BOARD_V1_STORAGE_KEY = "jarvis-whiteboard-board-v1";
export const MAX_HISTORY = 20;

export interface Workflow {
  id: string;
  title: string;
  summary: string;
  graph: Graph;
  graphHistory: Graph[];
  elements: ExcalidrawElement[];
  createdAt: string;
  updatedAt: string;
}

export interface Session {
  id: string;
  title: string;
  workflows: Workflow[];
  boardElements: ExcalidrawElement[];
  createdAt: string;
  updatedAt: string;
}

export interface Workspace {
  version: 4;
  activeSessionId: string | null;
  activeWorkflowId: string | null;
  nextSession: number;
  nextWorkflow: number;
  sessions: Session[];
}

export const emptyGraph = (): Graph => ({ version: 1, title: "", nodes: [], edges: [], next_node: 1, next_edge: 1 });

export function isGraph(value: unknown): value is Graph {
  if (!value || typeof value !== "object") return false;
  const graph = value as Partial<Graph>;
  return graph.version === 1 && typeof graph.title === "string" && Array.isArray(graph.nodes) && Array.isArray(graph.edges)
    && typeof graph.next_node === "number" && typeof graph.next_edge === "number";
}

export function summarizeGraph(graph: Graph): string {
  if (!graph.nodes.length) return "Empty workflow.";
  const path = graph.nodes.slice(0, 8).map((node) => node.label).join(" → ");
  const nodeMap = new Map(graph.nodes.map((n, idx) => [n.id, { label: n.label, index: idx }]));

  const backEdges: string[] = [];
  for (const edge of graph.edges) {
    const src = nodeMap.get(edge.source);
    const tgt = nodeMap.get(edge.target);
    if (src && tgt && tgt.index <= src.index) {
      const condition = edge.label ? `${edge.label} ` : "";
      backEdges.push(`${condition}loops back to ${tgt.label}`);
    }
  }

  const loopText = backEdges.length ? ` ${backEdges.slice(0, 2).join(". ")}.` : "";
  const decisions = graph.nodes.filter((node) => node.type === "decision").map((node) => node.label);
  const decisionText = !backEdges.length && decisions.length ? ` Decisions: ${decisions.slice(0, 2).join(", ")}.` : "";

  let result = `${path}.${loopText || decisionText}`;
  result = result.replace(/\.\.+/g, ".").trim();
  if (result.length > 300) {
    result = `${result.slice(0, 297)}...`;
  }
  return result;
}


function createWorkflow(id: string, graph: Graph, graphHistory: Graph[], elements: ExcalidrawElement[]): Workflow {
  const now = new Date().toISOString();
  return { id, title: graph.title || "Untitled Workflow", summary: summarizeGraph(graph), graph, graphHistory: graphHistory.slice(-MAX_HISTORY), elements, createdAt: now, updatedAt: now };
}

function createSession(id: string, workflows: Workflow[], boardElements: ExcalidrawElement[], title = "Workspace Session"): Session {
  const now = new Date().toISOString();
  return { id, title, workflows, boardElements, createdAt: now, updatedAt: now };
}

function normalizeWorkflow(value: unknown): value is Workflow {
  const item = value as Partial<Workflow>;
  return Boolean(item && typeof item.id === "string" && isGraph(item.graph) && Array.isArray(item.graphHistory) && Array.isArray(item.elements));
}

function migrateWorkflows(workflows: Workflow[], activeWorkflowId: string | null, nextWorkflow: number): Workspace {
  const active = workflows.find((item) => item.id === activeWorkflowId) ?? workflows[0];
  const session = createSession("s1", workflows, workflows.flatMap((workflow) => workflow.elements));
  return { version: 4, activeSessionId: session.id, activeWorkflowId: active?.id ?? null, nextSession: 2, nextWorkflow: Math.max(nextWorkflow, workflows.length + 1), sessions: [session] };
}

/** Validates a stored v4 workspace (from the browser or the user's server-side container). */
export function parseWorkspace(value: unknown): Workspace | null {
  const parsed = value as Partial<Workspace> | null;
  if (!parsed || parsed.version !== 4 || !Array.isArray(parsed.sessions)) return null;
  const sessions = parsed.sessions.filter((session): session is Session => Boolean(session && typeof session.id === "string" && Array.isArray(session.workflows) && Array.isArray(session.boardElements)) && session.workflows.every(normalizeWorkflow));
  if (sessions.length === 0) return null;
  const activeSession = sessions.find((session) => session.id === parsed.activeSessionId) ?? sessions[0];
  const activeWorkflow = activeSession?.workflows.find((workflow) => workflow.id === parsed.activeWorkflowId) ?? activeSession?.workflows[0];
  return { version: 4, activeSessionId: activeSession?.id ?? null, activeWorkflowId: activeWorkflow?.id ?? null, nextSession: typeof parsed.nextSession === "number" ? parsed.nextSession : sessions.length + 1, nextWorkflow: typeof parsed.nextWorkflow === "number" ? parsed.nextWorkflow : 1, sessions };
}

export function emptyWorkspace(): Workspace {
  const defaultSession = createSession("s1", [], [], "Workspace Session");
  return { version: 4, activeSessionId: defaultSession.id, activeWorkflowId: null, nextSession: 2, nextWorkflow: 1, sessions: [defaultSession] };
}

export function loadWorkspace(): Workspace {
  try {
    const stored = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (stored) {
      const parsed = parseWorkspace(JSON.parse(stored));
      if (parsed) return parsed;
    }
    const v3 = localStorage.getItem(WORKSPACE_V3_STORAGE_KEY);
    if (v3) {
      const parsed = JSON.parse(v3) as { workflows?: unknown; activeWorkflowId?: string | null; nextWorkflow?: number };
      if (Array.isArray(parsed.workflows)) {
        const workflows = parsed.workflows.filter(normalizeWorkflow);
        if (workflows.length) return migrateWorkflows(workflows, parsed.activeWorkflowId ?? null, parsed.nextWorkflow ?? workflows.length + 1);
      }
    }
    const v2 = localStorage.getItem(BOARD_V2_STORAGE_KEY);
    if (v2) {
      const parsed = JSON.parse(v2) as { graph?: unknown; graphHistory?: unknown; elements?: unknown };
      if (isGraph(parsed.graph) && Array.isArray(parsed.graphHistory) && Array.isArray(parsed.elements) && (parsed.graph.nodes.length > 0 || parsed.elements.length > 0)) return migrateWorkflows([createWorkflow("w1", parsed.graph, parsed.graphHistory.filter(isGraph), parsed.elements as ExcalidrawElement[])], "w1", 2);
    }
    const v1 = localStorage.getItem(BOARD_V1_STORAGE_KEY);
    if (v1) {
      const elements = JSON.parse(v1);
      if (Array.isArray(elements) && elements.length > 0) return migrateWorkflows([createWorkflow("w1", emptyGraph(), [], elements)], "w1", 2);
    }
  } catch { /* corrupt storage starts as an empty workspace */ }
  return emptyWorkspace();
}

export function newSession(workspace: Workspace, title = "New Session"): { workspace: Workspace; session: Session } {
  const session = createSession(`s${workspace.nextSession}`, [], [], title);
  return { session, workspace: { ...workspace, activeSessionId: session.id, activeWorkflowId: null, nextSession: workspace.nextSession + 1, sessions: [...workspace.sessions, session] } };
}

export function newWorkflow(workspace: Workspace, graph: Graph, elements: ExcalidrawElement[], sessionId: string): { workspace: Workspace; workflow: Workflow } {
  const target = workspace.sessions.find((session) => session.id === sessionId) ?? workspace.sessions[0];
  const workflow = createWorkflow(`w${workspace.nextWorkflow}`, graph, [], elements);
  if (!target) {
    const created = newSession(workspace);
    const session = { ...created.session, workflows: [workflow], boardElements: elements };
    return { workflow, workspace: { ...created.workspace, activeWorkflowId: workflow.id, sessions: created.workspace.sessions.map((item) => item.id === session.id ? session : item), nextWorkflow: workspace.nextWorkflow + 1 } };
  }
  return { workflow, workspace: { ...workspace, activeSessionId: target.id, activeWorkflowId: workflow.id, nextWorkflow: workspace.nextWorkflow + 1, sessions: workspace.sessions.map((session) => session.id === target.id ? { ...session, workflows: [...session.workflows, workflow], boardElements: [...session.boardElements, ...elements], updatedAt: new Date().toISOString() } : session) } };
}
